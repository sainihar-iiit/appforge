import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import type { Agent, AgentOutputType } from '@openai/agents';
import { z } from 'zod';
import { db } from '@/db';
import { projects } from '@/db/schema';
import { validateAppDataModel } from '@/lib/app-data-model';
import { applyExpoPreviewOverrides } from '@/lib/expo-preview-source';
import { ImageKitError, isProjectImageKitAssetUrl } from '@/lib/imagekit';
import {
  getCloudHikeScreenRun,
  getScreenGenerationWorkerUrl,
  startCloudHikeScreenRun,
  type CloudHikeJobRun,
  verifyCloudHikeJobRequest,
} from '@/lib/cloudhike-jobs';
import {
  getOwnedProject,
  saveProjectAgentState,
  updateProjectGenerationState,
} from '@/lib/project-agent-state';
import {
  APP_SCREEN_LIMIT,
  createGeneratedScreenEditAgent,
  createPlanningAgent,
  createScreenAgent,
  generatedScreenOutputSchema,
  getProjectAgentRunner,
  projectPlanOutputSchema,
  validateGeneratedScreen,
  validatePlanScreens,
  validateThemePackage,
} from '@/lib/project-agent';
import type {
  GeneratedScreen,
  EditableElementOverrides,
  PlannedScreen,
  ProjectAgentMessage,
  ProjectAgentState,
} from '@/lib/project-agent-types';
import { DEFAULT_THEME_PACKAGE } from '@/lib/project-agent-types';
import { getAuthenticatedCloudHikeUser } from '@/lib/require-user';

export const runtime = 'nodejs';
export const maxDuration = 300;

type RouteParams = { params: Promise<{ projectId: string }> };
type AgentEvent =
  | { type: 'heartbeat' }
  | { type: 'status'; status: ProjectAgentState['status']; message: string; screenId?: string }
  | { type: 'assistant-delta'; delta: string }
  | { type: 'screen-code-delta'; screenId: string; delta: string }
  | { type: 'state'; state: ProjectAgentState }
  | { type: 'error'; message: string };

const commandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('message'), message: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal('reorder'), screenIds: z.array(z.string().min(1)).min(1).max(10) }),
  z.object({ action: z.literal('confirm') }),
  z.object({
    action: z.literal('edit-component'),
    screenId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    elementId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    message: z.string().trim().min(1).max(2000),
  }),
  z.object({
    action: z.literal('edit-screen'),
    screenId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    message: z.string().trim().min(1).max(2000),
  }),
  z.object({
    action: z.literal('save-element'),
    screenId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    elementId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    overrides: z.object({
      text: z.string().max(500).optional(),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      backgroundColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      fontSize: z.number().min(8).max(80).optional(),
      fontWeight: z.enum(['400', '500', '600', '700']).optional(),
      textAlign: z.enum(['left', 'center', 'right']).optional(),
      padding: z.number().min(0).max(100).optional(),
      margin: z.number().min(0).max(100).optional(),
      width: z.number().min(1).max(1000).optional(),
      height: z.number().min(1).max(1000).optional(),
      flexDirection: z.enum(['row', 'column']).optional(),
      alignItems: z.enum(['flex-start', 'center', 'flex-end']).optional(),
      borderColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      borderWidth: z.number().min(0).max(20).optional(),
      borderRadius: z.number().min(0).max(120).optional(),
      opacity: z.number().min(0).max(1).optional(),
      imageUrl: z.string().url().max(2048).optional(),
    }).strict().refine((value) => Object.keys(value).length > 0),
  }),
]);
const screenJobPayloadSchema = z.object({
  projectId: z.string().uuid(),
  userId: z.string().min(1).max(255),
  generationId: z.string().uuid(),
});

function createMessage(role: ProjectAgentMessage['role'], content: string): ProjectAgentMessage {
  return { id: randomUUID(), role, content, createdAt: new Date().toISOString() };
}

function createInitialState(): ProjectAgentState {
  return {
    version: 2,
    status: 'planning',
    summary: null,
    plan: null,
    dataModel: null,
    themePackage: null,
    messages: [],
    generatedScreens: [],
    nextScreenIndex: 0,
    error: null,
    updatedAt: new Date().toISOString(),
  };
}

function getAgentFailureStatus(error: unknown) {
  return typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number'
    ? error.status
    : null;
}

function getAgentFailureMessage(error: unknown, fallback: string) {
  const status = getAgentFailureStatus(error);
  if (status === 401) return 'The AI provider rejected the configured API key. Update OPENAI_API_KEY in .env, restart the app, and retry.';
  if (status === 403) return 'The configured API key does not have access to this AI model. Check your provider and model settings, then retry.';
  if (status === 404) return 'The configured AI model or endpoint was not found. Check OPENAI_BASE_URL and OPENAI_MODELS, then retry.';
  if (status === 410) return 'The AI provider endpoint has moved. Update OPENAI_BASE_URL in .env, restart the app, and retry.';
  if (status === 429) return 'The AI provider limit was reached. Check your account quota and retry.';
  return fallback;
}

function createEventStream(
  request: NextRequest,
  task: (send: (event: AgentEvent) => void) => Promise<void>,
) {
  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: AgentEvent) => {
        if (!closed && !request.signal.aborted) {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        }
      };
      heartbeat = setInterval(() => send({ type: 'heartbeat' }), 15000);
      void task(send).catch((error: unknown) => {
        console.error('[project-agent] Request failed', {
          errorName: error instanceof Error ? error.name : 'UnknownError',
        });
        send({ type: 'error', message: 'The AI agent could not complete that step. Please try again.' });
      }).finally(() => {
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = undefined;
        if (!closed) {
          closed = true;
          controller.close();
        }
      });
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = undefined;
    },
  }), {
    headers: {
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'X-Accel-Buffering': 'no',
    },
  });
}

function streamedJsonStringPrefix(json: string, field: string) {
  const keyIndex = json.indexOf(JSON.stringify(field));
  if (keyIndex < 0) return '';

  let cursor = keyIndex + field.length + 2;
  while (/\s/.test(json[cursor] ?? '')) cursor += 1;
  if (json[cursor] !== ':') return '';
  cursor += 1;
  while (/\s/.test(json[cursor] ?? '')) cursor += 1;
  if (json[cursor] !== '"') return '';
  cursor += 1;

  const valueStart = cursor;
  while (cursor < json.length) {
    if (json[cursor] === '"') {
      return JSON.parse(`"${json.slice(valueStart, cursor)}"`) as string;
    }
    if (json[cursor] === '\\') {
      if (cursor + 1 >= json.length) break;
      if (json[cursor + 1] === 'u') {
        if (cursor + 6 > json.length || !/^[0-9a-f]{4}$/i.test(json.slice(cursor + 2, cursor + 6))) break;
        cursor += 6;
      } else {
        cursor += 2;
      }
    } else {
      cursor += 1;
    }
  }

  let safeEnd = cursor;
  if (json[safeEnd - 1] === '\\') safeEnd -= 1;
  if (json.slice(Math.max(valueStart, safeEnd - 5), safeEnd).match(/\\u[0-9a-f]{0,3}$/i)) {
    safeEnd = json.lastIndexOf('\\', safeEnd - 1);
  }
  return safeEnd <= valueStart
    ? ''
    : JSON.parse(`"${json.slice(valueStart, safeEnd)}"`) as string;
}

async function readStructuredOutput<TAgentOutput extends AgentOutputType>(
  request: NextRequest,
  send: (event: AgentEvent) => void,
  agent: Agent<unknown, TAgentOutput>,
  input: string,
  field: 'assistantMessage' | 'componentCode',
  screenId?: string,
) {
  const stream = await getProjectAgentRunner().run(agent, input, {
    stream: true,
    signal: request.signal,
    maxTurns: 3,
  });
  let raw = '';
  let sent = '';
  const textStream = stream.toTextStream({ compatibleWithNodeStreams: true });
  textStream.setEncoding('utf8');
  for await (const value of textStream) {
    raw += value;
    const next = streamedJsonStringPrefix(raw, field);
    if (next.length > sent.length && next.startsWith(sent)) {
      const delta = next.slice(sent.length);
      if (field === 'assistantMessage') send({ type: 'assistant-delta', delta });
      else if (screenId) send({ type: 'screen-code-delta', screenId, delta });
      sent = next;
    }
  }
  await stream.completed;
  if (stream.cancelled || stream.interruptions.length) {
    throw new Error('The AI agent run was interrupted.');
  }
  return stream.finalOutput;
}

function formatRecentConversation(messages: ProjectAgentMessage[]) {
  return messages.slice(-16).map((message) => `${message.role === 'user' ? 'User' : 'Assistant'}: ${message.content}`).join('\n\n');
}

function planInput(prompt: string, state: ProjectAgentState, userMessage?: string) {
  if (!state.plan) {
    return `Create the initial app development plan from this project brief:\n\n<project_brief>\n${prompt}\n</project_brief>`;
  }
  return `Revise the existing plan using the latest user feedback. Preserve details not affected by the request.

<project_brief>
${prompt}
</project_brief>

<current_plan>
${JSON.stringify({ summary: state.summary, screens: state.plan, dataModel: state.dataModel ?? null, themePackage: state.themePackage ?? null })}
</current_plan>

<recent_conversation>
${formatRecentConversation(state.messages)}
</recent_conversation>

<latest_user_feedback>
${userMessage ?? ''}
</latest_user_feedback>`;
}

async function runPlanning(
  request: NextRequest,
  send: (event: AgentEvent) => void,
  projectId: string,
  userId: string,
  prompt: string,
  initialState: ProjectAgentState,
  userMessage?: string,
) {
  let state = initialState;
  try {
    send({ type: 'status', status: 'planning', message: state.plan ? 'Updating your screen plan…' : 'Understanding your app idea…' });
    const output = await readStructuredOutput(
      request,
      send,
      createPlanningAgent(),
      planInput(prompt, state, userMessage),
      'assistantMessage',
    );
    const parsed = projectPlanOutputSchema.safeParse(output);
    if (
      !parsed.success
      || !validatePlanScreens(parsed.data.screens)
      || !validateThemePackage(parsed.data.themePackage)
      || !validateAppDataModel(parsed.data.dataModel)
    ) {
      throw new Error('The AI agent returned an invalid screen plan.');
    }

    state = {
      ...state,
      version: 2,
      status: 'awaiting_confirmation',
      summary: parsed.data.summary,
      plan: parsed.data.screens,
      dataModel: parsed.data.dataModel,
      themePackage: parsed.data.themePackage,
      messages: [...state.messages, createMessage('assistant', parsed.data.assistantMessage)],
      error: null,
    };
    await saveProjectAgentState(projectId, userId, state);
    send({ type: 'state', state });
  } catch (error) {
    const errorMessage = getAgentFailureMessage(error, 'I could not finish the plan just now. Please retry or adjust your request.');
    state = {
      ...state,
      status: state.plan ? 'awaiting_confirmation' : 'failed',
      error: errorMessage,
    };
    await saveProjectAgentState(projectId, userId, state);
    console.error('[project-agent] Planning failed', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
      errorStatus: getAgentFailureStatus(error),
    });
    send({ type: 'state', state });
    send({ type: 'error', message: errorMessage });
  }
}

function screenInput(
  prompt: string,
  summary: string,
  plan: PlannedScreen[],
  dataModel: ProjectAgentState['dataModel'],
  themePackage: ProjectAgentState['themePackage'],
  screen: PlannedScreen,
) {
  return `Implement this one screen from the user's confirmed mobile app plan.

<original_app_request>
${prompt}
</original_app_request>

<confirmed_app_plan>
${JSON.stringify({ summary, screens: plan, dataModel: dataModel ?? null })}
</confirmed_app_plan>

<shared_theme_package>
${JSON.stringify(themePackage)}
</shared_theme_package>

<relational_data_model>
${JSON.stringify(dataModel ?? null)}
</relational_data_model>

<generated_app_contract>
- The file is screens/${screen.id}.tsx.
- App.tsx registers all planned ids and provides AppScreenProps from ../types.
- The configured screen limit is ${APP_SCREEN_LIMIT}; this generation request implements only the current planned screen.
- Use AppDataProvider from ../data/AppDataProvider for persistent data via collection-based get/list/set/remove calls.
- Use only the exact table ids and fields in the confirmed data model below. Collection names must be table ids; never put an entire app dataset or nested records into one JSON record.
- Use the shared runtime ThemeProvider from ../theme. Theme changes update tokens without regenerating screens.
- Every navigation id must exist in the confirmed plan. Unknown ids are handled by the app shell with a missing-screen message.
- Stable testID values and the editableElements manifest are used by AppForge's inline editor. Keep each image entry attached to a React Native Image or ImageBackground component.
</generated_app_contract>

<screen_to_implement>
${JSON.stringify(screen)}
</screen_to_implement>`;
}

function generatedScreenEditInput(
  prompt: string,
  state: ProjectAgentState,
  screen: PlannedScreen,
  generatedScreen: GeneratedScreen,
  elementId: string | null,
  instruction: string,
) {
  const element = elementId
    ? generatedScreen.editableElements?.find((item) => item.id === elementId)
    : null;
  return `Update this completed mobile app screen according to the requested scope.

<original_app_request>
${prompt}
</original_app_request>

<screen_plan>
${JSON.stringify({ summary: state.summary, screen, dataModel: state.dataModel ?? null, themePackage: state.themePackage ?? null })}
</screen_plan>

<selected_component>
${element ? JSON.stringify(element) : 'No individual component selected. Apply the instruction to the screen-level design or behavior requested by the user.'}
</selected_component>

<editing_scope>
${element ? 'Keep changes focused on the selected component.' : 'Make the requested screen-level changes and preserve all unrelated screen content and behavior.'}
</editing_scope>

<current_screen_source>
${generatedScreen.componentCode}
</current_screen_source>

<user_edit_instruction>
${instruction}
</user_edit_instruction>`;
}

async function runGeneratedScreenEdit(
  request: NextRequest,
  send: (event: AgentEvent) => void,
  projectId: string,
  userId: string,
  prompt: string,
  state: ProjectAgentState,
  screenId: string,
  elementId: string | null,
  instruction: string,
) {
  const screen = state.plan?.find((item) => item.id === screenId);
  const generatedScreen = state.generatedScreens.find((item) => item.id === screenId);
  const element = elementId
    ? generatedScreen?.editableElements?.find((item) => item.id === elementId)
    : null;
  if (!screen || !generatedScreen || (elementId && !element)) {
    send({ type: 'error', message: 'That screen or component is no longer available. Refresh the workspace and select it again.' });
    return;
  }
  const targetLabel = element?.label ?? screen.name;

  try {
    send({ type: 'status', status: 'generating', message: `Updating ${targetLabel}…`, screenId });
    const output = await readStructuredOutput(
      request,
      send,
      createGeneratedScreenEditAgent(),
      generatedScreenEditInput(prompt, state, screen, generatedScreen, elementId, instruction),
      'componentCode',
      screenId,
    );
    const parsed = generatedScreenOutputSchema.safeParse(output);
    const previousElementIds = new Set((generatedScreen.editableElements ?? []).map((item) => item.id));
    const nextElementIds = new Set(parsed.success ? parsed.data.editableElements.map((item) => item.id) : []);
    if (
      !parsed.success
      || !validateGeneratedScreen(parsed.data, screen, state.plan ?? [])
      || [...previousElementIds].some((id) => !nextElementIds.has(id))
    ) {
      throw new Error(`The AI agent returned invalid changes for ${targetLabel}.`);
    }

    const imageOverrides: Record<string, EditableElementOverrides> = {};
    for (const [id, overrides] of Object.entries(state.elementOverrides?.[screenId] ?? {})) {
      if (overrides.imageUrl) imageOverrides[id] = { imageUrl: overrides.imageUrl };
    }
    const componentCode = Object.keys(imageOverrides).length
      ? applyExpoPreviewOverrides(parsed.data.componentCode, screenId, imageOverrides)
      : parsed.data.componentCode;
    const updatedScreen: GeneratedScreen = {
      ...generatedScreen,
      componentCode,
      navigationTargets: parsed.data.navigationTargets,
      editableElements: parsed.data.editableElements,
      generatedAt: new Date().toISOString(),
    };
    const userMessage = element
      ? `Edit ${element.label} on ${screen.name}: ${instruction}`
      : `Update ${screen.name}: ${instruction}`;
    const nextState: ProjectAgentState = {
      ...state,
      status: 'completed',
      generatedScreens: state.generatedScreens.map((item) => item.id === screenId ? updatedScreen : item),
      messages: [
        ...state.messages,
        createMessage('user', userMessage),
        createMessage('assistant', `Updated ${targetLabel}. Review the preview and continue editing whenever you're ready.`),
      ].slice(-40),
      error: null,
      liveScreenId: null,
      liveScreenCode: '',
      progressMessage: null,
      updatedAt: new Date().toISOString(),
    };
    const saved = await db.update(projects).set({
      agentState: nextState,
      updatedAt: new Date(),
    }).where(and(
      eq(projects.id, projectId),
      eq(projects.userId, userId),
      eq(projects.agentState, state),
    )).returning({ id: projects.id });
    if (!saved.length) {
      const latestState = (await getOwnedProject(projectId, userId))?.agentState ?? null;
      if (latestState) send({ type: 'state', state: latestState });
      send({ type: 'error', message: 'This screen changed in another workspace. Refresh and reapply your edit.' });
      return;
    }
    send({ type: 'status', status: 'completed', message: `${targetLabel} updated.`, screenId });
    send({ type: 'state', state: nextState });
  } catch (error) {
    const errorMessage = getAgentFailureMessage(error, `I couldn't update ${targetLabel}. Please try a different instruction.`);
    console.error('[project-agent] Generated screen edit failed', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
      errorStatus: getAgentFailureStatus(error),
      screenId,
      elementId,
    });
    send({ type: 'error', message: errorMessage });
  }
}

function createGenerationProgressPublisher(
  projectId: string,
  userId: string,
  generationId: string,
  screenId: string,
  initialState: ProjectAgentState,
) {
  let liveScreenCode = initialState.liveScreenCode ?? '';
  let progressMessage = initialState.progressMessage ?? '';
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writeChain: Promise<void> = Promise.resolve();
  let writeFailure: unknown;

  const flush = async () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (!dirty) {
      await writeChain;
      if (writeFailure) throw writeFailure;
      return;
    }

    dirty = false;
    const codeSnapshot = liveScreenCode;
    const messageSnapshot = progressMessage;
    writeChain = writeChain.then(async () => {
      const nextState = await updateProjectGenerationState(projectId, userId, generationId, (state) => ({
        ...state,
        liveScreenId: screenId,
        liveScreenCode: codeSnapshot,
        progressMessage: messageSnapshot,
      }));
      if (!nextState) throw new Error('The screen-generation job is no longer active.');
    }).catch((error: unknown) => {
      writeFailure = error;
      throw error;
    });
    await writeChain;
  };

  const scheduleFlush = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      void flush().catch((error: unknown) => {
        writeFailure = error;
        console.error('[project-agent] Could not persist streamed screen progress', {
          errorName: error instanceof Error ? error.name : 'UnknownError',
        });
      });
    }, 250);
  };

  const send = (event: AgentEvent) => {
    if (event.type === 'status' && event.status === 'generating') {
      progressMessage = event.message;
      dirty = true;
      scheduleFlush();
    } else if (event.type === 'screen-code-delta' && event.screenId === screenId) {
      liveScreenCode += event.delta;
      dirty = true;
      scheduleFlush();
    }
  };

  return { send, flush };
}

async function runScreenGeneration(
  request: NextRequest,
  send: (event: AgentEvent) => void,
  projectId: string,
  userId: string,
  prompt: string,
  initialState: ProjectAgentState,
  flushProgress?: () => Promise<void>,
) {
  let state = initialState;
  try {
    const plan = state.plan;
    if (!plan?.length) throw new Error('The project has no confirmed screen plan.');
    const themePackage = state.themePackage ?? DEFAULT_THEME_PACKAGE;
    const index = state.nextScreenIndex;
    const plannedScreen = plan[index];
    if (!plannedScreen) throw new Error('The next planned screen could not be found.');
    send({
      type: 'status',
      status: 'generating',
      message: `Building ${plannedScreen.name} · screen ${index + 1} of ${plan.length}`,
      screenId: plannedScreen.id,
    });

    const output = await readStructuredOutput(
      request,
      send,
      createScreenAgent(),
      screenInput(prompt, state.summary ?? '', plan, state.dataModel, themePackage, plannedScreen),
      'componentCode',
      plannedScreen.id,
    );
    const parsed = generatedScreenOutputSchema.safeParse(output);
    if (!parsed.success || !validateGeneratedScreen(parsed.data, plannedScreen, plan)) {
      throw new Error(`The AI agent returned invalid or incomplete code for ${plannedScreen.name}.`);
    }

    const generatedScreen: GeneratedScreen = {
      ...plannedScreen,
      componentCode: parsed.data.componentCode,
      navigationTargets: parsed.data.navigationTargets,
      editableElements: parsed.data.editableElements,
      generatedAt: new Date().toISOString(),
    };
    await flushProgress?.();
    const nextScreenIndex = index + 1;
    state = {
      ...state,
      version: 2,
      themePackage,
      status: nextScreenIndex < plan.length ? 'awaiting_generation' : 'completed',
      generatedScreens: [...state.generatedScreens.filter((screen) => screen.id !== plannedScreen.id), generatedScreen],
      nextScreenIndex,
      error: null,
      jobGenerationId: null,
      jobRunId: null,
      liveScreenId: null,
      liveScreenCode: '',
      progressMessage: null,
    };
    await saveProjectAgentState(projectId, userId, state);
    if (state.status === 'completed') {
      send({ type: 'status', status: 'completed', message: 'All planned screens are ready.' });
    }
    send({ type: 'state', state });
  } catch (error) {
    let failure = error;
    try {
      await flushProgress?.();
    } catch (progressError) {
      console.error('[project-agent] Could not persist streamed screen progress', {
        errorName: progressError instanceof Error ? progressError.name : 'UnknownError',
      });
      failure = progressError;
    }
    const errorMessage = getAgentFailureMessage(failure, 'Screen generation paused. Your completed screens are saved; retry to continue.');
    state = {
      ...state,
      status: 'failed',
      error: errorMessage,
      jobGenerationId: null,
      jobRunId: null,
      liveScreenId: null,
      liveScreenCode: '',
      progressMessage: null,
    };
    await saveProjectAgentState(projectId, userId, state);
    console.error('[project-agent] Screen generation failed', {
      errorName: failure instanceof Error ? failure.name : 'UnknownError',
      errorStatus: getAgentFailureStatus(failure),
      completedScreens: state.generatedScreens.length,
    });
    send({ type: 'state', state });
    send({ type: 'error', message: errorMessage });
  }
}

async function setGenerationFailed(
  projectId: string,
  userId: string,
  generationId: string,
  message: string,
) {
  return updateProjectGenerationState(projectId, userId, generationId, (state) => ({
    ...state,
    status: 'failed',
    error: message,
    jobGenerationId: null,
    jobRunId: null,
    liveScreenId: null,
    liveScreenCode: '',
    progressMessage: null,
  }));
}

function sendGenerationFailure(
  send: (event: AgentEvent) => void,
  state: ProjectAgentState | null,
  message: string,
) {
  if (state) send({ type: 'state', state });
  if (state?.status === 'failed') {
    send({ type: 'error', message: state.error ?? message });
  } else if (!state || !['awaiting_generation', 'completed'].includes(state.status)) {
    send({ type: 'error', message });
  }
}

async function attachCloudHikeRunId(
  projectId: string,
  userId: string,
  generationId: string,
  runId: string,
) {
  return updateProjectGenerationState(projectId, userId, generationId, (state) => {
    if (state.jobRunId && state.jobRunId !== runId) {
      throw new Error('A different CloudHike Jobs run is already attached to this screen.');
    }
    return { ...state, jobRunId: runId };
  });
}

async function runScreenGenerationJob(
  request: NextRequest,
  send: (event: AgentEvent) => void,
  projectId: string,
  userId: string,
  prompt: string,
  initialState: ProjectAgentState,
) {
  const generationId = initialState.jobGenerationId;
  const plannedScreen = initialState.plan?.[initialState.nextScreenIndex];
  if (!generationId || !plannedScreen) {
    throw new Error('The screen-generation job could not be started.');
  }

  try {
    const workerUrl = getScreenGenerationWorkerUrl(projectId);
    if (!workerUrl) {
      send({
        type: 'status',
        status: 'generating',
        message: 'CloudHike Jobs needs a public HTTPS callback URL. Running directly for local development.',
        screenId: plannedScreen.id,
      });
      await runScreenGeneration(request, send, projectId, userId, prompt, initialState);
      return;
    }

    send({
      type: 'status',
      status: 'generating',
      message: `Queueing ${plannedScreen.name} on CloudHike Jobs…`,
      screenId: plannedScreen.id,
    });
    const jobRun = await startCloudHikeScreenRun(workerUrl, { projectId, userId, generationId });
    await attachCloudHikeRunId(projectId, userId, generationId, jobRun.id);
    send({
      type: 'status',
      status: 'generating',
      message: `${plannedScreen.name} is queued on CloudHike Jobs.`,
      screenId: plannedScreen.id,
    });

    let sentCodeLength = 0;
    let lastProgressMessage = '';
    let lastJobStatus: CloudHikeJobRun['status'] | null = null;
    let nextJobPollAt = 0;
    let jobPollFailures = 0;
    let succeededAt: number | null = null;

    while (true) {
      const project = await getOwnedProject(projectId, userId);
      const state = project?.agentState;
      if (!state) throw new Error('The project state could not be read while waiting for screen generation.');

      if (state.status === 'failed') {
        sendGenerationFailure(send, state, 'Screen generation failed. Retry to continue.');
        return;
      }
      if (state.status === 'awaiting_generation' || state.status === 'completed') {
        const generatedScreen = state.generatedScreens.find((screen) => screen.id === plannedScreen.id);
        const finalCode = generatedScreen?.componentCode ?? '';
        if (finalCode.length > sentCodeLength && finalCode.startsWith(state.liveScreenCode ?? '')) {
          send({
            type: 'screen-code-delta',
            screenId: plannedScreen.id,
            delta: finalCode.slice(sentCodeLength),
          });
        } else if (sentCodeLength === 0 && finalCode) {
          send({ type: 'screen-code-delta', screenId: plannedScreen.id, delta: finalCode });
        }
        send({ type: 'state', state });
        return;
      }
      if (state.jobGenerationId !== generationId) {
        throw new Error('The screen-generation job was replaced before it finished.');
      }

      const liveCode = state.liveScreenId === plannedScreen.id ? state.liveScreenCode ?? '' : '';
      if (liveCode.length > sentCodeLength) {
        send({
          type: 'screen-code-delta',
          screenId: plannedScreen.id,
          delta: liveCode.slice(sentCodeLength),
        });
        sentCodeLength = liveCode.length;
      }
      if (state.progressMessage && state.progressMessage !== lastProgressMessage) {
        lastProgressMessage = state.progressMessage;
        send({
          type: 'status',
          status: 'generating',
          message: state.progressMessage,
          screenId: plannedScreen.id,
        });
      }

      if (Date.now() >= nextJobPollAt) {
        nextJobPollAt = Date.now() + 2000;
        let currentRun: CloudHikeJobRun | null = null;
        try {
          currentRun = await getCloudHikeScreenRun(jobRun.id);
          jobPollFailures = 0;
        } catch (error) {
          jobPollFailures += 1;
          if (jobPollFailures === 3) {
            console.error('[project-agent] CloudHike Jobs status polling is failing', {
              errorName: error instanceof Error ? error.name : 'UnknownError',
            });
            send({
              type: 'status',
              status: 'generating',
              message: 'Reconnecting to CloudHike Jobs while screen generation continues…',
              screenId: plannedScreen.id,
            });
          }
        }
        if (currentRun) {
          if (currentRun.status !== lastJobStatus) {
            lastJobStatus = currentRun.status;
            send({
              type: 'status',
              status: 'generating',
              message: currentRun.status === 'running'
                ? `Generating ${plannedScreen.name} on CloudHike Jobs…`
                : `${plannedScreen.name} is ${currentRun.status} on CloudHike Jobs.`,
              screenId: plannedScreen.id,
            });
          }
          if (currentRun.status === 'failed' || currentRun.status === 'cancelled') {
            const message = currentRun.status === 'cancelled'
              ? 'CloudHike Jobs cancelled screen generation. Retry to continue.'
              : 'CloudHike Jobs could not complete screen generation. Retry to continue.';
            const failedState = await setGenerationFailed(projectId, userId, generationId, message);
            sendGenerationFailure(send, failedState, message);
            return;
          }
          if (currentRun.status === 'succeeded') {
            succeededAt ??= Date.now();
            if (Date.now() - succeededAt > 15000) {
              const message = 'CloudHike Jobs finished without saving the generated screen. Retry to continue.';
              const failedState = await setGenerationFailed(projectId, userId, generationId, message);
              sendGenerationFailure(send, failedState, message);
              return;
            }
          } else {
            succeededAt = null;
          }
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'CloudHike Jobs could not complete screen generation.';
    const failedState = await setGenerationFailed(projectId, userId, generationId, message);
    sendGenerationFailure(send, failedState, message);
  }
}

async function claimCloudHikeGeneration(
  projectId: string,
  userId: string,
  generationId: string,
  runId: string,
) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const project = await getOwnedProject(projectId, userId);
    const state = project?.agentState;
    if (!state) return { status: 'stale' as const };
    if (state.handledJobRunIds?.includes(runId)) return { status: 'duplicate' as const, state };
    if (state.status !== 'generating' || state.jobGenerationId !== generationId) {
      return { status: 'stale' as const };
    }
    if (state.jobRunId && state.jobRunId !== runId) return { status: 'conflict' as const };

    const nextState: ProjectAgentState = {
      ...state,
      jobRunId: runId,
      handledJobRunIds: [...(state.handledJobRunIds ?? []), runId].slice(-20),
      progressMessage: 'CloudHike Jobs is generating your screen…',
      updatedAt: new Date().toISOString(),
    };
    const updatedAt = new Date();
    const claimed = await db.update(projects).set({
      agentState: nextState,
      updatedAt,
    }).where(and(
      eq(projects.id, projectId),
      eq(projects.userId, userId),
      eq(projects.agentState, state),
    )).returning({ id: projects.id });
    if (claimed.length) return { status: 'claimed' as const, state: nextState };
  }
  return { status: 'conflict' as const };
}

async function waitForDuplicateCloudHikeGeneration(
  request: NextRequest,
  projectId: string,
  userId: string,
  generationId: string,
) {
  const deadline = Date.now() + 270000;
  while (!request.signal.aborted && Date.now() < deadline) {
    const state = (await getOwnedProject(projectId, userId))?.agentState;
    if (!state || state.status === 'failed') return false;
    if (state.status === 'awaiting_generation' || state.status === 'completed') return true;
    if (state.jobGenerationId !== generationId) return false;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

async function handleCloudHikeScreenJob(request: NextRequest, routeProjectId: string) {
  const contentLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > 8192) {
    return NextResponse.json({ error: 'The screen-generation job request is too large.' }, { status: 413 });
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ error: 'The screen-generation job request could not be read.' }, { status: 400 });
  }
  if (rawBody.length > 8192) {
    return NextResponse.json({ error: 'The screen-generation job request is too large.' }, { status: 413 });
  }
  if (!verifyCloudHikeJobRequest(rawBody, request.headers.get('x-cloudhike-signature'))) {
    return NextResponse.json({ error: 'The CloudHike Jobs signature could not be verified.' }, { status: 401 });
  }

  const runId = request.headers.get('x-cloudhike-run-id')?.trim();
  if (!runId || !/^[a-zA-Z0-9._-]{1,128}$/.test(runId)) {
    return NextResponse.json({ error: 'The CloudHike Jobs run id is invalid.' }, { status: 400 });
  }

  let requestBody: unknown;
  try {
    requestBody = JSON.parse(rawBody) as unknown;
  } catch {
    return NextResponse.json({ error: 'The CloudHike Jobs request body is invalid.' }, { status: 400 });
  }
  const parsedPayload = screenJobPayloadSchema.safeParse(requestBody);
  if (!parsedPayload.success || parsedPayload.data.projectId.toLowerCase() !== routeProjectId.toLowerCase()) {
    return NextResponse.json({ error: 'The screen-generation job payload is invalid.' }, { status: 400 });
  }

  try {
    const { projectId, userId, generationId } = parsedPayload.data;
    const project = await getOwnedProject(projectId, userId);
    if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });

    const claim = await claimCloudHikeGeneration(projectId, userId, generationId, runId);
    if (claim.status === 'duplicate') {
      if (claim.state?.status === 'failed') {
        return NextResponse.json({ error: 'The original screen-generation run failed.' }, { status: 500 });
      }
      if (
        claim.state?.status === 'generating'
        && claim.state.jobGenerationId === generationId
        && !(await waitForDuplicateCloudHikeGeneration(request, projectId, userId, generationId))
      ) {
        return NextResponse.json({ error: 'The original CloudHike Jobs run did not finish.' }, { status: 500 });
      }
      return NextResponse.json({ ok: true, duplicate: true });
    }
    if (claim.status !== 'claimed' || !claim.state) {
      return NextResponse.json({ error: 'This screen-generation job is no longer active.' }, { status: 409 });
    }

    const plannedScreen = claim.state.plan?.[claim.state.nextScreenIndex];
    if (!plannedScreen) return NextResponse.json({ error: 'The planned screen could not be found.' }, { status: 409 });

    const progress = createGenerationProgressPublisher(
      projectId,
      userId,
      generationId,
      plannedScreen.id,
      claim.state,
    );
    await runScreenGeneration(
      request,
      progress.send,
      projectId,
      userId,
      project.prompt,
      claim.state,
      progress.flush,
    );

    const latestState = (await getOwnedProject(projectId, userId))?.agentState;
    if (latestState?.status === 'failed') {
      return NextResponse.json({ error: 'Screen generation failed.' }, { status: 500 });
    }
    if (latestState?.status !== 'awaiting_generation' && latestState?.status !== 'completed') {
      return NextResponse.json({ error: 'Screen generation did not finish.' }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[project-agent] CloudHike screen worker failed', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    return NextResponse.json({ error: 'The screen-generation worker could not finish.' }, { status: 500 });
  }
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  const authenticated = await getAuthenticatedCloudHikeUser();
  if (!authenticated) return NextResponse.json({ error: 'Sign in to access this project.' }, { status: 401 });

  const { projectId } = await params;
  const project = await getOwnedProject(projectId, authenticated.identity.id);
  if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });

  let state = project.agentState;
  if (state && ['planning', 'generating'].includes(state.status)) {
    const lastUpdatedAt = Date.parse(state.updatedAt);
    const staleAfterMs = state.jobGenerationId ? 10 * 60 * 1000 : 5 * 60 * 1000;
    if (Number.isFinite(lastUpdatedAt) && Date.now() - lastUpdatedAt > staleAfterMs) {
      state = {
        ...state,
        status: 'failed',
        error: 'The previous agent run was interrupted. Retry to continue.',
        updatedAt: new Date().toISOString(),
      };
      await saveProjectAgentState(projectId, authenticated.identity.id, state);
    }
  }
  return NextResponse.json({ state }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const cloudHikeSignature = request.headers.get('x-cloudhike-signature');
  if (cloudHikeSignature !== null) {
    const { projectId } = await params;
    return handleCloudHikeScreenJob(request, projectId);
  }

  const origin = request.headers.get('origin');
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'Request origin could not be verified.' }, { status: 403 });
  }

  const authenticated = await getAuthenticatedCloudHikeUser();
  if (!authenticated) return NextResponse.json({ error: 'Sign in to access this project.' }, { status: 401 });

  const { projectId } = await params;
  const project = await getOwnedProject(projectId, authenticated.identity.id);
  if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });

  let requestBody: unknown;
  try {
    requestBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Send a valid agent command.' }, { status: 400 });
  }
  const parsedCommand = commandSchema.safeParse(requestBody);
  if (!parsedCommand.success) {
    return NextResponse.json({ error: 'Choose a valid agent action and include a message of 2,000 characters or less.' }, { status: 400 });
  }
  const command = parsedCommand.data;
  const currentState = project.agentState;

  if (command.action === 'start') {
    if (currentState && currentState.status !== 'failed') {
      return NextResponse.json({ state: currentState }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (currentState?.plan) {
      return NextResponse.json({ state: currentState }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const initialState = createInitialState();
    const claim = await db.update(projects).set({
      agentState: initialState,
      updatedAt: new Date(),
    }).where(and(
      eq(projects.id, projectId),
      eq(projects.userId, authenticated.identity.id),
      currentState ? eq(projects.agentState, currentState) : isNull(projects.agentState),
    )).returning({ id: projects.id });
    if (!claim.length) {
      return NextResponse.json({ state: (await getOwnedProject(projectId, authenticated.identity.id))?.agentState ?? null }, { headers: { 'Cache-Control': 'no-store' } });
    }
    return createEventStream(request, (send) => runPlanning(
      request,
      send,
      projectId,
      authenticated.identity.id,
      project.prompt,
      initialState,
    ));
  }

  if (!currentState) {
    return NextResponse.json({ error: 'The agent has not started planning this project yet.' }, { status: 409 });
  }

  if (command.action === 'save-element') {
    const generatedScreen = currentState.generatedScreens.find((screen) => screen.id === command.screenId);
    const element = generatedScreen?.editableElements?.find((item) => item.id === command.elementId);
    if (currentState.status !== 'completed' || !generatedScreen || !element) {
      return NextResponse.json({ error: 'Select an editable component from a completed screen.' }, { status: 409 });
    }
    if (command.overrides.imageUrl !== undefined) {
      if (element.elementType !== 'image') {
        return NextResponse.json({ error: 'Only image components can use an image URL.' }, { status: 400 });
      }
      try {
        if (!isProjectImageKitAssetUrl(command.overrides.imageUrl, projectId, command.screenId, command.elementId)) {
          return NextResponse.json({ error: 'Choose an image managed by ImageKit for this component.' }, { status: 400 });
        }
      } catch (error) {
        if (error instanceof ImageKitError) {
          return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        throw error;
      }
    }
    const previousOverrides = currentState.elementOverrides?.[command.screenId]?.[command.elementId] ?? {};
    const elementOverrides: EditableElementOverrides = { ...previousOverrides, ...command.overrides };
    let generatedScreens = currentState.generatedScreens;
    if (command.overrides.imageUrl !== undefined) {
      try {
        const componentCode = applyExpoPreviewOverrides(
          generatedScreen.componentCode,
          generatedScreen.id,
          { [element.id]: { imageUrl: elementOverrides.imageUrl } },
        );
        generatedScreens = currentState.generatedScreens.map((screen) => screen.id === generatedScreen.id
          ? { ...screen, componentCode }
          : screen);
      } catch (error) {
        return NextResponse.json({
          error: error instanceof Error ? error.message : 'The selected image component could not be updated.',
        }, { status: 422 });
      }
    }
    const nextState: ProjectAgentState = {
      ...currentState,
      generatedScreens,
      elementOverrides: {
        ...currentState.elementOverrides,
        [command.screenId]: {
          ...currentState.elementOverrides?.[command.screenId],
          [command.elementId]: elementOverrides,
        },
      },
      updatedAt: new Date().toISOString(),
    };
    const saved = await db.update(projects).set({
      agentState: nextState,
      updatedAt: new Date(),
    }).where(and(
      eq(projects.id, projectId),
      eq(projects.userId, authenticated.identity.id),
      eq(projects.agentState, currentState),
    )).returning({ id: projects.id });
    if (!saved.length) {
      return NextResponse.json({
        error: 'The screen changed in another workspace. Refresh and try again.',
        state: (await getOwnedProject(projectId, authenticated.identity.id))?.agentState ?? null,
      }, { status: 409 });
    }
    return NextResponse.json({ state: nextState }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (command.action === 'edit-component' || command.action === 'edit-screen') {
    const elementId = command.action === 'edit-component' ? command.elementId : null;
    const screen = currentState.plan?.find((item) => item.id === command.screenId);
    const generatedScreen = currentState.generatedScreens.find((item) => item.id === command.screenId);
    const element = elementId ? generatedScreen?.editableElements?.find((item) => item.id === elementId) : null;
    if (currentState.status !== 'completed' || !screen || !generatedScreen || (elementId && !element)) {
      return NextResponse.json({ error: 'Select a generated screen before requesting an AI edit.' }, { status: 409 });
    }
    return createEventStream(request, (send) => runGeneratedScreenEdit(
      request,
      send,
      projectId,
      authenticated.identity.id,
      project.prompt,
      currentState,
      command.screenId,
      elementId,
      command.message,
    ));
  }

  if (command.action === 'message') {
    if (currentState.status !== 'awaiting_confirmation' || !currentState.plan) {
      return NextResponse.json({ error: 'You can revise the plan before confirming it.' }, { status: 409 });
    }
    const userMessage = command.message.trim();
    const updatedState: ProjectAgentState = {
      ...currentState,
      status: 'planning',
      messages: [...currentState.messages, createMessage('user', userMessage)].slice(-40),
      error: null,
      updatedAt: new Date().toISOString(),
    };
    const claim = await db.update(projects).set({
      agentState: updatedState,
      updatedAt: new Date(),
    }).where(and(
      eq(projects.id, projectId),
      eq(projects.userId, authenticated.identity.id),
      eq(projects.agentState, currentState),
    )).returning({ id: projects.id });
    if (!claim.length) {
      return NextResponse.json({
        error: 'The plan changed in another session. Refresh the workspace and try again.',
        state: (await getOwnedProject(projectId, authenticated.identity.id))?.agentState ?? null,
      }, { status: 409 });
    }
    return createEventStream(request, (send) => runPlanning(
      request,
      send,
      projectId,
      authenticated.identity.id,
      project.prompt,
      updatedState,
      userMessage,
    ));
  }

  if (command.action === 'reorder') {
    if (currentState.status !== 'awaiting_confirmation' || !currentState.plan) {
      return NextResponse.json({ error: 'Reorder screens before confirming the plan.' }, { status: 409 });
    }
    const currentIds = new Set(currentState.plan.map((screen) => screen.id));
    if (
      command.screenIds.length !== currentIds.size
      || new Set(command.screenIds).size !== currentIds.size
      || command.screenIds.some((id) => !currentIds.has(id))
    ) {
      return NextResponse.json({ error: 'The screen order must include each planned screen exactly once.' }, { status: 400 });
    }
    const screenById = new Map(currentState.plan.map((screen) => [screen.id, screen]));
    const reorderedState: ProjectAgentState = {
      ...currentState,
      plan: command.screenIds.map((id) => screenById.get(id)).filter((screen): screen is PlannedScreen => Boolean(screen)),
      updatedAt: new Date().toISOString(),
    };
    const claim = await db.update(projects).set({
      agentState: reorderedState,
      updatedAt: new Date(),
    }).where(and(
      eq(projects.id, projectId),
      eq(projects.userId, authenticated.identity.id),
      eq(projects.agentState, currentState),
    )).returning({ id: projects.id });
    if (!claim.length) {
      return NextResponse.json({
        error: 'The plan changed in another session. Refresh the workspace and try again.',
        state: (await getOwnedProject(projectId, authenticated.identity.id))?.agentState ?? null,
      }, { status: 409 });
    }
    return NextResponse.json({ state: reorderedState }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (currentState.status === 'generating' || currentState.status === 'completed') {
    return NextResponse.json({ state: currentState }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (!currentState.plan || !['awaiting_confirmation', 'awaiting_generation', 'failed'].includes(currentState.status)) {
    return NextResponse.json({ error: 'Review and confirm the plan before generating screens.' }, { status: 409 });
  }
  if (currentState.nextScreenIndex >= currentState.plan.length) {
    const completedState = { ...currentState, status: 'completed' as const, error: null };
    await saveProjectAgentState(projectId, authenticated.identity.id, completedState);
    return NextResponse.json({ state: completedState }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const generationState: ProjectAgentState = {
    ...currentState,
    status: 'generating',
    error: null,
    jobGenerationId: randomUUID(),
    jobRunId: null,
    liveScreenId: currentState.plan[currentState.nextScreenIndex].id,
    liveScreenCode: '',
    progressMessage: 'Preparing screen generation…',
    updatedAt: new Date().toISOString(),
  };
  const claim = await db.update(projects).set({
    agentState: generationState,
    updatedAt: new Date(),
  }).where(and(
    eq(projects.id, projectId),
    eq(projects.userId, authenticated.identity.id),
    eq(projects.agentState, currentState),
  )).returning({ id: projects.id });
  if (!claim.length) {
    return NextResponse.json({
      state: (await getOwnedProject(projectId, authenticated.identity.id))?.agentState ?? null,
    }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return createEventStream(request, (send) => runScreenGenerationJob(
    request,
    send,
    projectId,
    authenticated.identity.id,
    project.prompt,
    generationState,
  ));
}

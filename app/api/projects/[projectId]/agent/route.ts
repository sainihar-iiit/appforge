import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import type { Agent, AgentOutputType } from '@openai/agents';
import { z } from 'zod';
import { db } from '@/db';
import { projects } from '@/db/schema';
import {
  createPlanningAgent,
  createScreenAgent,
  generatedScreenOutputSchema,
  getProjectAgentRunner,
  projectPlanOutputSchema,
  validatePlanScreens,
} from '@/lib/project-agent';
import type {
  GeneratedScreen,
  PlannedScreen,
  ProjectAgentMessage,
  ProjectAgentState,
} from '@/lib/project-agent-types';
import { getAuthenticatedCloudHikeUser } from '@/lib/require-user';

export const runtime = 'nodejs';
export const maxDuration = 300;

type RouteParams = { params: Promise<{ projectId: string }> };
type AgentEvent =
  | { type: 'status'; status: ProjectAgentState['status']; message: string; screenId?: string }
  | { type: 'assistant-delta'; delta: string }
  | { type: 'screen-code-delta'; screenId: string; delta: string }
  | { type: 'state'; state: ProjectAgentState }
  | { type: 'error'; message: string };

const commandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('message'), message: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal('reorder'), screenIds: z.array(z.string().min(1)).min(3).max(10) }),
  z.object({ action: z.literal('confirm') }),
]);

function createMessage(role: ProjectAgentMessage['role'], content: string): ProjectAgentMessage {
  return { id: randomUUID(), role, content, createdAt: new Date().toISOString() };
}

function createInitialState(): ProjectAgentState {
  return {
    version: 1,
    status: 'planning',
    summary: null,
    plan: null,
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

async function saveState(projectId: string, userId: string, state: ProjectAgentState) {
  const updatedAt = new Date();
  state.updatedAt = updatedAt.toISOString();
  await db.update(projects).set({ agentState: state, updatedAt }).where(and(
    eq(projects.id, projectId),
    eq(projects.userId, userId),
  ));
}

async function getOwnedProject(projectId: string, userId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return null;
  const [project] = await db.select({
    id: projects.id,
    userId: projects.userId,
    prompt: projects.prompt,
    agentState: projects.agentState,
  }).from(projects).where(and(
    eq(projects.id, projectId),
    eq(projects.userId, userId),
  )).limit(1);
  return project ?? null;
}

function createEventStream(
  request: NextRequest,
  task: (send: (event: AgentEvent) => void) => Promise<void>,
) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (event: AgentEvent) => {
        if (!closed && !request.signal.aborted) {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        }
      };
      void task(send).catch((error: unknown) => {
        console.error('[project-agent] Request failed', {
          errorName: error instanceof Error ? error.name : 'UnknownError',
        });
        send({ type: 'error', message: 'The AI agent could not complete that step. Please try again.' });
      }).finally(() => {
        if (!closed) {
          closed = true;
          controller.close();
        }
      });
    },
    cancel() {},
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
${JSON.stringify({ summary: state.summary, screens: state.plan })}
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
    if (!parsed.success || !validatePlanScreens(parsed.data.screens)) {
      throw new Error('The AI agent returned an invalid screen plan.');
    }

    state = {
      ...state,
      status: 'awaiting_confirmation',
      summary: parsed.data.summary,
      plan: parsed.data.screens,
      messages: [...state.messages, createMessage('assistant', parsed.data.assistantMessage)],
      error: null,
    };
    await saveState(projectId, userId, state);
    send({ type: 'state', state });
  } catch (error) {
    const errorMessage = getAgentFailureMessage(error, 'I could not finish the plan just now. Please retry or adjust your request.');
    state = {
      ...state,
      status: state.plan ? 'awaiting_confirmation' : 'failed',
      error: errorMessage,
    };
    await saveState(projectId, userId, state);
    console.error('[project-agent] Planning failed', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
      errorStatus: getAgentFailureStatus(error),
    });
    send({ type: 'state', state });
    send({ type: 'error', message: errorMessage });
  }
}

function screenInput(prompt: string, summary: string, plan: PlannedScreen[], screen: PlannedScreen) {
  return `Implement this one screen from the user's confirmed mobile app plan.

<original_app_request>
${prompt}
</original_app_request>

<confirmed_app_plan>
${JSON.stringify({ summary, screens: plan })}
</confirmed_app_plan>

<screen_to_implement>
${JSON.stringify(screen)}
</screen_to_implement>`;
}

async function runScreenGeneration(
  request: NextRequest,
  send: (event: AgentEvent) => void,
  projectId: string,
  userId: string,
  prompt: string,
  initialState: ProjectAgentState,
) {
  let state = initialState;
  try {
    const plan = state.plan;
    if (!plan?.length) throw new Error('The project has no confirmed screen plan.');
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
      screenInput(prompt, state.summary ?? '', plan, plannedScreen),
      'componentCode',
      plannedScreen.id,
    );
    const parsed = generatedScreenOutputSchema.safeParse(output);
    if (!parsed.success) throw new Error(`The AI agent returned invalid code for ${plannedScreen.name}.`);

    const generatedScreen: GeneratedScreen = {
      ...plannedScreen,
      componentCode: parsed.data.componentCode,
      generatedAt: new Date().toISOString(),
    };
    const nextScreenIndex = index + 1;
    state = {
      ...state,
      status: nextScreenIndex < plan.length ? 'awaiting_generation' : 'completed',
      generatedScreens: [...state.generatedScreens.filter((screen) => screen.id !== plannedScreen.id), generatedScreen],
      nextScreenIndex,
      error: null,
    };
    await saveState(projectId, userId, state);
    if (state.status === 'completed') {
      send({ type: 'status', status: 'completed', message: 'All planned screens are ready.' });
    }
    send({ type: 'state', state });
  } catch (error) {
    const errorMessage = getAgentFailureMessage(error, 'Screen generation paused. Your completed screens are saved; retry to continue.');
    state = {
      ...state,
      status: 'failed',
      error: errorMessage,
    };
    await saveState(projectId, userId, state);
    console.error('[project-agent] Screen generation failed', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
      errorStatus: getAgentFailureStatus(error),
      completedScreens: state.generatedScreens.length,
    });
    send({ type: 'state', state });
    send({ type: 'error', message: errorMessage });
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
    if (Number.isFinite(lastUpdatedAt) && Date.now() - lastUpdatedAt > 5 * 60 * 1000) {
      state = {
        ...state,
        status: 'failed',
        error: 'The previous agent run was interrupted. Retry to continue.',
        updatedAt: new Date().toISOString(),
      };
      await saveState(projectId, authenticated.identity.id, state);
    }
  }
  return NextResponse.json({ state }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest, { params }: RouteParams) {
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
    await saveState(projectId, authenticated.identity.id, completedState);
    return NextResponse.json({ state: completedState }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const generationState: ProjectAgentState = {
    ...currentState,
    status: 'generating',
    error: null,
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
  return createEventStream(request, (send) => runScreenGeneration(
    request,
    send,
    projectId,
    authenticated.identity.id,
    project.prompt,
    generationState,
  ));
}

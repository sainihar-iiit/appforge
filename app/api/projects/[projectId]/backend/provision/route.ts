import { NextRequest, NextResponse } from 'next/server';
import { MCPServerStreamableHttp, type CallToolResult } from '@openai/agents';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { cloudHikeConnections, projectBackends, projects } from '@/db/schema';
import { appDataModelSchema, validateAppDataModel } from '@/lib/app-data-model';
import {
  CLOUDHIKE_MCP_URL,
  decryptCloudHikeToken,
  encryptCloudHikeSecret,
  getCloudHikeRedirectUri,
  isCloudHikeService,
  type CloudHikeService,
} from '@/lib/cloudhike-backend';
import { createCloudHikeAppTables, readCloudHikeAppEnvironment } from '@/lib/cloudhike-app-schema';
import { getGeneratedAppApiBaseUrl } from '@/lib/cloudhike-app-runtime';
import { createDataModelAgent, getProjectAgentRunner } from '@/lib/project-agent';
import type { AppDataModel } from '@/lib/project-agent-types';
import { getAuthenticatedCloudHikeUser } from '@/lib/require-user';

export const runtime = 'nodejs';
export const maxDuration = 120;

type RouteParams = { params: Promise<{ projectId: string }> };

type ToolValues = {
  name?: string;
  projectId?: string;
  services?: CloudHikeService[];
};

type CloudHikeTool = Awaited<ReturnType<MCPServerStreamableHttp['listTools']>>[number];

export async function POST(request: NextRequest, { params }: RouteParams) {
  const origin = request.headers.get('origin');
  let appOrigin: string;
  try {
    appOrigin = new URL(getCloudHikeRedirectUri()).origin;
  } catch {
    return NextResponse.json({ error: 'CloudHike callback URL is not configured.' }, { status: 503 });
  }
  if (!origin || origin !== appOrigin) {
    return NextResponse.json({ error: 'Request origin could not be verified.' }, { status: 403 });
  }

  const authenticated = await getAuthenticatedCloudHikeUser();
  if (!authenticated) return NextResponse.json({ error: 'Sign in to configure the backend.' }, { status: 401 });

  const { projectId } = await params;
  const [project] = await db.select({
    id: projects.id,
    title: projects.title,
    prompt: projects.prompt,
    agentState: projects.agentState,
  })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, authenticated.identity.id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  if (!getGeneratedAppApiBaseUrl()) {
    return NextResponse.json({
      error: 'Set NEXT_PUBLIC_APP_URL to the AppForge origin before connecting this app backend.',
    }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Choose the CloudHike services this app needs.' }, { status: 400 });
  }
  const requestedServices = (body as { services?: unknown } | null)?.services;
  if (
    !Array.isArray(requestedServices)
    || requestedServices.length === 0
    || requestedServices.length > 6
    || requestedServices.some((service) => !isCloudHikeService(service))
  ) {
    return NextResponse.json({ error: 'Select at least one supported CloudHike service.' }, { status: 400 });
  }
  const services = [...new Set(requestedServices)] as CloudHikeService[];
  const [existingSetup] = await db.select()
    .from(projectBackends)
    .where(eq(projectBackends.projectId, projectId))
    .limit(1);
  const provisionedServices = [...new Set([...(existingSetup?.services ?? []), ...services])];
  if (!provisionedServices.includes('postgres') || !provisionedServices.includes('auth')) {
    return NextResponse.json({
      error: 'Relational app data requires both CloudHike Postgres and CloudHike Auth. Select both services to continue.',
    }, { status: 400 });
  }

  const [connection] = await db.select()
    .from(cloudHikeConnections)
    .where(eq(cloudHikeConnections.userId, authenticated.identity.id))
    .limit(1);
  if (!connection) return NextResponse.json({ error: 'Connect your CloudHike account before configuring services.' }, { status: 409 });

  let dataModel: AppDataModel;
  try {
    dataModel = existingSetup?.dataModel ?? project.agentState?.dataModel ?? await generateAppDataModel(
      request,
      project.prompt,
      project.agentState?.summary ?? '',
      project.agentState?.plan ?? [],
    );
    if (!validateAppDataModel(dataModel)) throw new Error('The app data model did not pass validation.');
  } catch {
    return NextResponse.json({
      error: 'The AI agent could not create a safe relational data model for this app. Review the app plan and try again.',
    }, { status: 502 });
  }

  let accessToken: string;
  try {
    accessToken = decryptCloudHikeToken(connection);
  } catch {
    return NextResponse.json({ error: 'The saved CloudHike connection could not be unlocked. Reconnect your account and try again.' }, { status: 503 });
  }

  let cloudHikeProjectId = existingSetup?.cloudHikeProjectId ?? '';
  let ownsCreationLock = false;
  if (!existingSetup) {
    const [lock] = await db.insert(projectBackends).values({
      projectId,
      userId: authenticated.identity.id,
      cloudHikeProjectId: '',
      services,
      dataModel,
      status: 'creating',
    }).onConflictDoNothing().returning({ projectId: projectBackends.projectId });
    ownsCreationLock = Boolean(lock);
    if (!ownsCreationLock) {
      return NextResponse.json({ error: 'Backend setup is already in progress. Refresh the status before retrying.' }, { status: 409 });
    }
  } else if (!cloudHikeProjectId && existingSetup.status === 'creating') {
    return NextResponse.json({ error: 'Backend setup is already in progress. Refresh the status before retrying.' }, { status: 409 });
  } else if (!cloudHikeProjectId) {
    await db.update(projectBackends)
      .set({ status: 'creating', services, updatedAt: new Date() })
      .where(eq(projectBackends.projectId, projectId));
    ownsCreationLock = true;
  }

  const server = new MCPServerStreamableHttp({
    url: CLOUDHIKE_MCP_URL,
    name: 'cloudhike',
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    timeout: 60_000,
  });

  try {
    await server.connect();
    const tools = await server.listTools();
    const createTool = requireTool(tools, 'create_project');
    const deployTool = requireTool(tools, 'deploy_services');
    const waitTool = requireTool(tools, 'wait_for_services');

    if (!cloudHikeProjectId) {
      const safeName = project.title.trim().replace(/[\u0000-\u001f]/g, ' ').slice(0, 40);
      const createResult = await callCloudHikeTool(server, createTool, { name: safeName.length >= 2 ? safeName : 'AppForge app' });
      cloudHikeProjectId = findProjectId(createResult);
      if (!cloudHikeProjectId) throw new Error('CloudHike did not return a project identifier.');
      await db.update(projectBackends)
        .set({ cloudHikeProjectId, status: 'provisioning', updatedAt: new Date() })
        .where(eq(projectBackends.projectId, projectId));
    }

    const allServices = provisionedServices as CloudHikeService[];
    await db.update(projectBackends)
      .set({ services: allServices, dataModel, status: 'provisioning', updatedAt: new Date() })
      .where(eq(projectBackends.projectId, projectId));

    await callCloudHikeTool(server, deployTool, { projectId: cloudHikeProjectId, services: allServices });
    const waitResult = await callCloudHikeTool(server, waitTool, { projectId: cloudHikeProjectId, services: allServices });
    const status = readServiceStatus(waitResult);
    if (status === 'failed') throw new Error('CloudHike reported that one or more services failed.');
    if (status !== 'ready') {
      await db.update(projectBackends)
        .set({ status, updatedAt: new Date() })
        .where(eq(projectBackends.projectId, projectId));
      return NextResponse.json({ services: allServices, status, dataModel }, { status: 202 });
    }

    const environmentTool = requireTool(tools, 'get_environment');
    const environmentResult = await callCloudHikeTool(server, environmentTool, { projectId: cloudHikeProjectId });
    const appEnvironment = readCloudHikeAppEnvironment(environmentResult);
    await createCloudHikeAppTables(appEnvironment.DATABASE_URL, projectId, dataModel);
    const encryptedDatabaseUrl = encryptCloudHikeSecret(appEnvironment.DATABASE_URL);

    await db.update(projectBackends)
      .set({
        services: allServices,
        dataModel,
        encryptedDatabaseUrl: encryptedDatabaseUrl.ciphertext,
        databaseUrlIv: encryptedDatabaseUrl.iv,
        databaseUrlTag: encryptedDatabaseUrl.tag,
        authUrl: appEnvironment.AUTH_URL,
        authPublishableKey: appEnvironment.AUTH_PUBLISHABLE_KEY,
        status: 'ready',
        updatedAt: new Date(),
      })
      .where(eq(projectBackends.projectId, projectId));

    return NextResponse.json({ services: allServices, status: 'ready', dataModel });
  } catch {
    if (ownsCreationLock || cloudHikeProjectId) {
      await db.update(projectBackends)
        .set({ status: 'failed', updatedAt: new Date() })
        .where(eq(projectBackends.projectId, projectId));
    }

    async function generateAppDataModel(
      request: NextRequest,
      prompt: string,
      summary: string,
      plan: Array<{ id: string; name: string; purpose: string; keyFeatures: string[] }>,
    ) {
      const input = `Design the normalized database schema for this mobile app. Use the app requirements and screens below; do not return SQL.

    <app_request>
    ${prompt}
    </app_request>

    <confirmed_plan>
    ${JSON.stringify({ summary, screens: plan })}
    </confirmed_plan>`;
      const result = await getProjectAgentRunner().run(createDataModelAgent(), input, {
        signal: request.signal,
        maxTurns: 2,
      });
      const parsed = appDataModelSchema.safeParse(result.finalOutput);
      if (!parsed.success || !validateAppDataModel(parsed.data)) {
        throw new Error('The AI agent returned an invalid relational app data model.');
      }
      return parsed.data;
    }
    return NextResponse.json({
      error: 'CloudHike could not finish backend setup. Check your CloudHike connection and try again.',
    }, { status: 502 });
  } finally {
    await server.close();
  }
}

function requireTool(tools: CloudHikeTool[], name: string) {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`CloudHike MCP did not provide the ${name} tool.`);
  return tool;
}

function buildToolArguments(tool: CloudHikeTool, values: ToolValues) {
  const schema = tool.inputSchema as { properties?: Record<string, { type?: string }>; required?: string[] };
  const properties = schema.properties ?? {};
  const args: Record<string, unknown> = {};

  for (const [key, definition] of Object.entries(properties)) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (values.name && (normalized === 'name' || normalized === 'projectname')) {
      args[key] = values.name;
    } else if (values.projectId && ['projectid', 'id'].includes(normalized)) {
      args[key] = values.projectId;
    } else if (values.services && normalized.includes('service') && definition.type === 'array') {
      args[key] = values.services;
    }
  }

  const missing = (schema.required ?? []).filter((key) => !(key in args));
  if (missing.length) throw new Error(`CloudHike MCP ${tool.name} requires unsupported fields.`);
  return args;
}

async function callCloudHikeTool(server: MCPServerStreamableHttp, tool: CloudHikeTool, values: ToolValues) {
  if (!server.callToolResult) throw new Error('The MCP client cannot return structured tool results.');
  const result: CallToolResult = await server.callToolResult(tool.name, buildToolArguments(tool, values));
  if (result.isError) throw new Error(`CloudHike MCP ${tool.name} failed.`);
  return result;
}

function findProjectId(result: CallToolResult): string {
  const content: unknown[] = [];
  if (result.structuredContent) content.push(result.structuredContent);
  for (const item of result.content) {
    if (item.type === 'text' && typeof item.text === 'string') {
      try {
        content.push(JSON.parse(item.text) as unknown);
      } catch {
        continue;
      }
    }
  }

  const visit = (value: unknown, depth: number): string | null => {
    if (depth > 5 || !value || typeof value !== 'object') return null;
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = visit(item, depth + 1);
        if (found) return found;
      }
      return null;
    }
    const object = value as Record<string, unknown>;
    for (const [key, item] of Object.entries(object)) {
      if (['id', 'projectid'].includes(key.toLowerCase().replace(/[^a-z0-9]/g, '')) && typeof item === 'string' && item.trim()) {
        return item.trim();
      }
    }
    for (const item of Object.values(object)) {
      const found = visit(item, depth + 1);
      if (found) return found;
    }
    return null;
  };

  for (const item of content) {
    const found = visit(item, 0);
    if (found) return found;
  }
  return '';
}

function readServiceStatus(result: CallToolResult): 'ready' | 'provisioning' | 'failed' {
  const statusValues: string[] = [];
  const readStatuses = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach(readStatuses);
      return;
    }
    for (const [key, item] of Object.entries(value)) {
      if (key.toLowerCase() === 'status' && typeof item === 'string') statusValues.push(item.toLowerCase());
      else readStatuses(item);
    }
  };
  const textContent = result.content.flatMap((item) => (
    item.type === 'text' && typeof item.text === 'string' ? [item.text] : []
  ));
  readStatuses(result.structuredContent);
  for (const text of textContent) {
    try {
      readStatuses(JSON.parse(text) as unknown);
    } catch {
      continue;
    }
  }

  if (statusValues.some((status) => ['failed', 'error'].includes(status))) return 'failed';
  if (statusValues.some((status) => ['provisioning', 'pending', 'deploying', 'starting'].includes(status))) return 'provisioning';
  if (statusValues.length) {
    return statusValues.every((status) => ['ready', 'active', 'deployed', 'exists', 'healthy', 'succeeded'].includes(status))
      ? 'ready'
      : 'provisioning';
  }

  const text = textContent.join(' ').toLowerCase();
  if (/\b(failed|error)\b/.test(text)) return 'failed';
  if (/\b(provisioning|pending|deploying|starting)\b/.test(text)) return 'provisioning';
  return /\bready\b/.test(text) ? 'ready' : 'provisioning';
}

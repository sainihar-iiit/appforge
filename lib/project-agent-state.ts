import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { projects } from '@/db/schema';
import type { ProjectAgentState } from '@/lib/project-agent-types';

export async function getOwnedProject(projectId: string, userId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return null;
  const [project] = await db.select({
    id: projects.id,
    userId: projects.userId,
    title: projects.title,
    prompt: projects.prompt,
    agentState: projects.agentState,
  }).from(projects).where(and(
    eq(projects.id, projectId),
    eq(projects.userId, userId),
  )).limit(1);
  return project ?? null;
}

export async function saveProjectAgentState(projectId: string, userId: string, state: ProjectAgentState) {
  const updatedAt = new Date();
  state.updatedAt = updatedAt.toISOString();
  await db.update(projects).set({ agentState: state, updatedAt }).where(and(
    eq(projects.id, projectId),
    eq(projects.userId, userId),
  ));
}

export async function updateProjectGenerationState(
  projectId: string,
  userId: string,
  generationId: string,
  update: (state: ProjectAgentState) => ProjectAgentState,
) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const project = await getOwnedProject(projectId, userId);
    const currentState = project?.agentState;
    if (!currentState || currentState.jobGenerationId !== generationId) return currentState ?? null;

    const nextState = update(currentState);
    const updatedAt = new Date();
    nextState.updatedAt = updatedAt.toISOString();
    const updated = await db.update(projects).set({
      agentState: nextState,
      updatedAt,
    }).where(and(
      eq(projects.id, projectId),
      eq(projects.userId, userId),
      eq(projects.agentState, currentState),
    )).returning({ id: projects.id });
    if (updated.length) return nextState;
  }
  throw new Error('The screen-generation state changed too many times.');
}

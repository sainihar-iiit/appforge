import { and, eq } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { db } from '@/db';
import { projects } from '@/db/schema';
import { getAuthenticatedCloudHikeUser } from '@/lib/require-user';
import WorkspaceClient from './workspace-client';
import './workspace.css';

type WorkspacePageProps = { params: Promise<{ projectId: string }> };

export default async function WorkspacePage({ params }: WorkspacePageProps) {
  const authenticated = await getAuthenticatedCloudHikeUser();
  if (!authenticated) redirect('/');

  const { projectId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) notFound();

  const [project] = await db.select().from(projects).where(and(
    eq(projects.id, projectId),
    eq(projects.userId, authenticated.identity.id),
  )).limit(1);
  if (!project) notFound();

  return <WorkspaceClient projectId={project.id} projectTitle={project.title} projectPrompt={project.prompt} userName={authenticated.identity.name} />;
}

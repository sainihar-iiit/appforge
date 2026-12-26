import Link from 'next/link';
import { and, asc, eq } from 'drizzle-orm';
import { ArrowLeft, CheckCircle2, FileText, Image as ImageIcon, LockKeyhole, Smartphone } from 'lucide-react';
import { notFound, redirect } from 'next/navigation';
import { db } from '@/db';
import { projectAssets, projects } from '@/db/schema';
import { createProjectAssetUrl, getProjectStorageBucket } from '@/lib/project-storage';
import { getAuthenticatedCloudHikeUser } from '@/lib/require-user';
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

  const assets = await db.select().from(projectAssets)
    .where(and(eq(projectAssets.projectId, project.id), eq(projectAssets.userId, authenticated.identity.id)))
    .orderBy(asc(projectAssets.createdAt));

  let assetsWithUrls: Array<typeof assets[number] & { url: string | null }> = assets.map((asset) => ({ ...asset, url: null }));
  if (assets.length) {
    try {
      const bucket = getProjectStorageBucket();
      assetsWithUrls = await Promise.all(assets.map(async (asset) => ({
        ...asset,
        url: await createProjectAssetUrl(bucket, asset.objectKey).catch(() => null),
      })));
    } catch {
      // Project details remain available if storage is briefly unavailable.
    }
  }

  return (
    <main className="workspace-page">
      <header className="workspace-header">
        <Link className="workspace-back" href="/"><ArrowLeft size={16} /> AppForge</Link>
        <div className="workspace-private"><LockKeyhole size={13} /> Private workspace</div>
        <span className="workspace-avatar">{authenticated.identity.name.slice(0, 1).toUpperCase()}</span>
      </header>
      <div className="workspace-layout">
        <section className="workspace-main">
          <div className="workspace-breadcrumb"><Smartphone size={14} /> Mobile app <span>/</span> Project details</div>
          <div className="workspace-status"><span className="status-dot" /><CheckCircle2 size={15} /> Project created</div>
          <h1>{project.title}</h1>
          <p className="workspace-lede">Your project is saved and ready for the next step.</p>

          <section className="workspace-panel">
            <div className="workspace-panel-heading"><div><span className="workspace-eyebrow">YOUR BRIEF</span><h2>App idea</h2></div><span className="workspace-saved"><CheckCircle2 size={13} /> Saved</span></div>
            <p className="workspace-prompt">{project.prompt}</p>
          </section>

          <section className="workspace-panel assets-panel">
            <div className="workspace-panel-heading"><div><span className="workspace-eyebrow">REFERENCE MATERIAL</span><h2>Project assets <span className="asset-count">{assets.length}</span></h2></div></div>
            {assets.length ? <div className="workspace-assets">
              {assetsWithUrls.map((asset) => (
                <a className="workspace-asset" href={asset.url || undefined} target="_blank" rel="noreferrer" key={asset.id} aria-disabled={!asset.url}>
                  {asset.url && asset.contentType.startsWith('image/')
                    ? <img src={asset.url} alt={asset.fileName} />
                    : <span className="workspace-asset-icon">{asset.contentType.startsWith('image/') ? <ImageIcon size={20} /> : <FileText size={20} />}</span>}
                  <span className="workspace-asset-info"><strong>{asset.fileName}</strong><small>{asset.contentType} · {(asset.size / 1024).toFixed(0)} KB</small></span>
                  <span className="asset-open-label">{asset.url ? 'Open' : 'Unavailable'}</span>
                </a>
              ))}
            </div> : <div className="workspace-empty-assets"><div className="workspace-asset-icon"><ImageIcon size={19} /></div><div><strong>No reference files yet</strong><p>You can add assets to future projects when you create them.</p></div></div>}
          </section>

          <p className="workspace-next-step"><span className="next-step-icon"><Smartphone size={16} /></span><span><strong>Next up</strong><br />AI-powered app generation will be available here soon.</span></p>
        </section>
        <aside className="workspace-sidebar">
          <div className="sidebar-card"><span className="workspace-eyebrow">PROJECT STATUS</span><div className="sidebar-created"><CheckCircle2 size={16} /> Created</div><p>Your idea and reference assets are safely stored in your private workspace.</p><div className="sidebar-divider" /><div className="sidebar-meta"><span>Created</span><strong>{new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(project.createdAt)}</strong></div><div className="sidebar-meta"><span>References</span><strong>{assets.length} {assets.length === 1 ? 'file' : 'files'}</strong></div></div>
          <Link className="sidebar-new-project" href="/"><ArrowLeft size={14} /> Back to projects</Link>
        </aside>
      </div>
    </main>
  );
}

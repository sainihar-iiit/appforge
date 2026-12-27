'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  ArrowDownToLine,
  ArrowUp,
  Check,
  ChevronDown,
  Code2,
  FileCode2,
  FileJson2,
  Folder,
  FolderOpen,
  GripVertical,
  Layers3,
  MoreHorizontal,
  Palette,
  QrCode,
  Share2,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import { buildWorkspaceProjectFiles } from '@/lib/generated-app-files';
import { DEFAULT_THEME_PACKAGE, type PlannedScreen, type ProjectAgentMessage, type ProjectAgentState } from '@/lib/project-agent-types';

type WorkspaceClientProps = {
  projectId: string;
  projectTitle: string;
  projectPrompt: string;
  userName: string;
};

type AgentCommand =
  | { action: 'start' }
  | { action: 'message'; message: string }
  | { action: 'reorder'; screenIds: string[] }
  | { action: 'confirm' };

type AgentEvent =
  | { type: 'heartbeat' }
  | { type: 'status'; status: ProjectAgentState['status']; message: string; screenId?: string }
  | { type: 'assistant-delta'; delta: string }
  | { type: 'screen-code-delta'; screenId: string; delta: string }
  | { type: 'state'; state: ProjectAgentState }
  | { type: 'error'; message: string };

type CanvasThemeVariables = CSSProperties & {
  '--app-theme-primary': string;
  '--app-theme-primary-foreground': string;
  '--app-theme-background': string;
  '--app-theme-surface': string;
  '--app-theme-surface-alt': string;
  '--app-theme-text': string;
  '--app-theme-text-muted': string;
  '--app-theme-border': string;
  '--app-theme-accent': string;
};

function ScreenArtwork({ screen, projectTitle }: { screen: PlannedScreen; projectTitle: string }) {
  return (
    <div className="generated-screen-art">
      <div className="generated-art-status"><span>9:41</span><span>● ● ▰</span></div>
      <div className="generated-art-brand"><span className="generated-art-mark"><Sparkles size={9} /></span>{projectTitle}</div>
      <strong className="generated-art-title">{screen.name}</strong>
      <span className="generated-art-purpose">{screen.purpose}</span>
      <div className="generated-art-feature"><span className="generated-art-feature-mark"><Layers3 size={12} /></span><span /><span /><span /></div>
      <div className="generated-art-list">
        {screen.keyFeatures.slice(0, 3).map((feature, index) => <span key={`${screen.id}-${index}`}><i />{feature}</span>)}
      </div>
      <div className="generated-art-tabs"><span /><span /><span /><span /></div>
    </div>
  );
}

function DevicePreview({ screen, projectTitle }: { screen: PlannedScreen; projectTitle: string }) {
  return (
    <div className="device-frame">
      <div className="device-island" />
      <ScreenArtwork screen={screen} projectTitle={projectTitle} />
    </div>
  );
}

export default function WorkspaceClient({ projectId, projectTitle, projectPrompt, userName }: WorkspaceClientProps) {
  const [activeTab, setActiveTab] = useState<'preview' | 'code'>('preview');
  const [activeFile, setActiveFile] = useState('App.tsx');
  const [selectedScreen, setSelectedScreen] = useState('');
  const [activeThemeId, setActiveThemeId] = useState(DEFAULT_THEME_PACKAGE.defaultThemeId);
  const [draggedScreen, setDraggedScreen] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [agentState, setAgentState] = useState<ProjectAgentState | null>(null);
  const [agentLoaded, setAgentLoaded] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [composerText, setComposerText] = useState('');
  const [liveAssistantText, setLiveAssistantText] = useState('');
  const [liveCode, setLiveCode] = useState('');
  const [liveCodeScreenId, setLiveCodeScreenId] = useState('');
  const [progressMessage, setProgressMessage] = useState('');
  const [agentError, setAgentError] = useState('');
  const initializedProject = useRef<string | null>(null);
  const automaticScreenIndex = useRef<number | null>(null);

  const screens = agentState?.plan ?? [];
  const generatedScreens = agentState?.generatedScreens ?? [];
  const themePackage = agentState?.themePackage?.themes.length ? agentState.themePackage : DEFAULT_THEME_PACKAGE;
  const activeTheme = themePackage.themes.find((theme) => theme.id === activeThemeId)
    ?? themePackage.themes.find((theme) => theme.id === themePackage.defaultThemeId)
    ?? DEFAULT_THEME_PACKAGE.themes[0];
  const themeVariables: CanvasThemeVariables = {
    '--app-theme-primary': activeTheme.colors.primary,
    '--app-theme-primary-foreground': activeTheme.colors.onPrimary,
    '--app-theme-background': activeTheme.colors.background,
    '--app-theme-surface': activeTheme.colors.surface,
    '--app-theme-surface-alt': activeTheme.colors.surfaceAlt,
    '--app-theme-text': activeTheme.colors.text,
    '--app-theme-text-muted': activeTheme.colors.textMuted,
    '--app-theme-border': activeTheme.colors.border,
    '--app-theme-accent': activeTheme.colors.accent,
  };
  const activeScreenId = screens.some((screen) => screen.id === selectedScreen) ? selectedScreen : screens[0]?.id ?? '';
  const selectedScreenData = screens.find((screen) => screen.id === activeScreenId);
  const selectedGeneratedScreen = generatedScreens.find((screen) => screen.id === selectedScreenData?.id);
  const projectFiles = buildWorkspaceProjectFiles(screens, generatedScreens, themePackage, projectTitle);
  const activeProjectFile = projectFiles.find((file) => file.path === activeFile);
  const activeCodeScreenId = screens.find((screen) => `screens/${screen.id}.tsx` === activeFile)?.id;
  const visibleCode = liveCodeScreenId === activeCodeScreenId && liveCode
    ? liveCode
    : activeProjectFile?.content;
  const initial = userName.trim().charAt(0).toUpperCase() || 'A';

  useEffect(() => {
    if (!themePackage.themes.some((theme) => theme.id === activeThemeId)) {
      setActiveThemeId(themePackage.defaultThemeId);
    }
  }, [activeThemeId, themePackage]);

  const runAgentAction = useCallback(async (command: AgentCommand) => {
    setIsWorking(true);
    setAgentError('');
    setLiveAssistantText('');
    setLiveCode('');
    setLiveCodeScreenId('');
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/agent`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(command),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string; state?: ProjectAgentState | null } | null;
        if (payload && 'state' in payload) setAgentState(payload.state ?? null);
        throw new Error(payload?.error || 'The AI agent could not complete that step.');
      }

      if (response.headers.get('content-type')?.includes('application/json')) {
        const payload = await response.json() as { state?: ProjectAgentState | null };
        if ('state' in payload) setAgentState(payload.state ?? null);
        return;
      }

      if (!response.body) throw new Error('The AI response stream was unavailable. Please retry.');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      const handleEvent = (event: AgentEvent) => {
        if (event.type === 'status') {
          setProgressMessage(event.message);
          setAgentState((current) => current ? { ...current, status: event.status } : {
            version: 2,
            status: event.status,
            summary: null,
            plan: null,
            themePackage: null,
            messages: [],
            generatedScreens: [],
            nextScreenIndex: 0,
            error: null,
            updatedAt: new Date().toISOString(),
          });
          if (event.screenId) {
            setSelectedScreen(event.screenId);
            setActiveFile(`screens/${event.screenId}.tsx`);
            setLiveCodeScreenId(event.screenId);
          }
        } else if (event.type === 'assistant-delta') {
          setLiveAssistantText((current) => current + event.delta);
        } else if (event.type === 'screen-code-delta') {
          setLiveCodeScreenId(event.screenId);
          setLiveCode((current) => current + event.delta);
        } else if (event.type === 'state') {
          setAgentState(event.state);
          setAgentError(event.state.error ?? '');
          setLiveAssistantText('');
          setLiveCode('');
        } else if (event.type === 'error') {
          setAgentError(event.message);
        }
      };
      const handleLine = (line: string) => {
        if (line.trim()) handleEvent(JSON.parse(line) as AgentEvent);
      };

      while (true) {
        const { done, value } = await reader.read();
        pending += decoder.decode(value, { stream: !done });
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        lines.forEach(handleLine);
        if (done) break;
      }
      handleLine(pending);
    } catch (error) {
      setAgentError(error instanceof Error ? error.message : 'The AI agent could not complete that step.');
    } finally {
      setIsWorking(false);
    }
  }, [projectId]);

  useEffect(() => {
    let active = true;
    async function loadAgentState() {
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/agent`, {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => null) as { error?: string } | null;
          throw new Error(payload?.error || 'Could not load the AI agent for this project.');
        }
        const payload = await response.json() as { state: ProjectAgentState | null };
        if (!active) return;
        setAgentState(payload.state);
        setAgentError(payload.state?.error ?? '');
        setProgressMessage(payload.state?.progressMessage ?? '');
        if (payload.state?.liveScreenId) {
          setSelectedScreen(payload.state.liveScreenId);
          setActiveFile(`screens/${payload.state.liveScreenId}.tsx`);
          setLiveCodeScreenId(payload.state.liveScreenId);
          setLiveCode(payload.state.liveScreenCode ?? '');
        }
        setAgentLoaded(true);
        if (!payload.state && initializedProject.current !== projectId) {
          initializedProject.current = projectId;
          void runAgentAction({ action: 'start' });
        }
      } catch (error) {
        if (active) {
          setAgentError(error instanceof Error ? error.message : 'Could not load the AI agent for this project.');
          setAgentLoaded(true);
        }
      }
    }
    void loadAgentState();
    return () => { active = false; };
  }, [projectId, runAgentAction]);

  useEffect(() => {
    if (!agentState || !['planning', 'generating'].includes(agentState.status)) return;
    const timer = window.setInterval(() => {
      void fetch(`/api/projects/${encodeURIComponent(projectId)}/agent`, {
        credentials: 'same-origin',
        cache: 'no-store',
      }).then(async (response) => {
        if (!response.ok) return;
        const payload = await response.json() as { state: ProjectAgentState | null };
        if (payload.state) {
          setAgentState(payload.state);
          setAgentError(payload.state.error ?? '');
          if (!isWorking) {
            setProgressMessage(payload.state.progressMessage ?? '');
            if (payload.state.liveScreenId) {
              setSelectedScreen(payload.state.liveScreenId);
              setActiveFile(`screens/${payload.state.liveScreenId}.tsx`);
              setLiveCodeScreenId(payload.state.liveScreenId);
              setLiveCode(payload.state.liveScreenCode ?? '');
            } else if (payload.state.status !== 'generating') {
              setLiveCode('');
              setLiveCodeScreenId('');
            }
          }
        }
      }).catch(() => {
        setAgentError('Connection interrupted while checking agent progress. The run may still be working.');
      });
    }, 1800);
    return () => window.clearInterval(timer);
  }, [agentState?.status, isWorking, projectId]);

  useEffect(() => {
    if (agentState?.status !== 'awaiting_generation' || isWorking) return;
    if (automaticScreenIndex.current === agentState.nextScreenIndex) return;
    automaticScreenIndex.current = agentState.nextScreenIndex;
    void runAgentAction({ action: 'confirm' });
  }, [agentState?.status, agentState?.nextScreenIndex, isWorking, runAgentAction]);

  function moveScreen(targetId: string) {
    if (!draggedScreen || draggedScreen === targetId) return;
    if (agentState?.status !== 'awaiting_confirmation') return;
    const next = [...screens];
    const from = next.findIndex((screen) => screen.id === draggedScreen);
    const to = next.findIndex((screen) => screen.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setDraggedScreen(null);
    void runAgentAction({ action: 'reorder', screenIds: next.map((screen) => screen.id) });
  }

  function submitChatMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = composerText.trim();
    if (!message || isWorking || agentState?.status !== 'awaiting_confirmation') return;
    setComposerText('');
    setAgentState((current) => current ? {
      ...current,
      status: 'planning',
      messages: [...current.messages, {
        id: `pending-${Date.now()}`,
        role: 'user',
        content: message,
        createdAt: new Date().toISOString(),
      }],
    } : current);
    void runAgentAction({ action: 'message', message });
  }

  const canRevisePlan = agentState?.status === 'awaiting_confirmation';
  const isGenerating = agentState?.status === 'generating' || agentState?.status === 'awaiting_generation';
  const isPlanning = agentState?.status === 'planning';
  const plannedScreenCount = screens.length;
  const generatedScreenCount = generatedScreens.length;
  const currentPlanIndex = agentState?.nextScreenIndex ?? 0;

  return (
    <main className="workspace-page">
      <header className="workspace-header">
        <Link className="workspace-brand" href="/" aria-label="AppForge home">
          <span className="workspace-brand-mark"><Layers3 size={17} strokeWidth={2.2} /></span>
          <span>appforge</span>
        </Link>
        <div className="workspace-project-name" title={projectTitle}>
          <span className="project-name-dot" />
          <span>{projectTitle}</span>
          <ChevronDown size={14} />
        </div>
        <div className="workspace-header-actions">
          <span className="workspace-save-status"><span /> Saved</span>
          <button className="workspace-action workspace-action--share" type="button"><Share2 size={15} /><span>Share</span></button>
          <button className="workspace-action workspace-action--export" type="button"><ArrowDownToLine size={15} /><span>Export</span></button>
          <button className="workspace-user-avatar" type="button" aria-label={`Account for ${userName}`}>{initial}</button>
        </div>
      </header>

      <div className="workspace-body">
        <aside className="chat-panel">
          <div className="panel-heading chat-heading">
            <div><span className="panel-kicker">YOUR PROJECT</span><h1>Chat</h1></div>
            <button className="icon-button" type="button" aria-label="More chat options"><MoreHorizontal size={18} /></button>
          </div>
          <div className="chat-context"><span className="chat-context-icon"><Sparkles size={14} /></span><span><strong>Building from your idea</strong><small>{projectTitle}</small></span></div>
          <div aria-live="polite" className="chat-messages">
            <div className="user-message">
              <span className="message-author">Your app idea</span>
              <p>{projectPrompt}</p>
            </div>
            {agentState?.messages.map((message: ProjectAgentMessage) => (
              <div className={message.role === 'user' ? 'user-message' : 'assistant-message'} key={message.id}>
                {message.role === 'assistant' && <span className="assistant-avatar"><Sparkles size={13} /></span>}
                <div>
                  <span className="message-author">{message.role === 'assistant' ? 'AppForge assistant' : 'You'} <span>{new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(new Date(message.createdAt))}</span></span>
                  <p>{message.content}</p>
                </div>
              </div>
            ))}
            {liveAssistantText && (
              <div className="assistant-message assistant-message--streaming">
                <span className="assistant-avatar"><Sparkles size={13} /></span>
                <div><span className="message-author">AppForge assistant <span>writing</span></span><p>{liveAssistantText}<span className="streaming-caret" /></p></div>
              </div>
            )}
            {agentState?.plan && (
              <section className="agent-plan-card">
                <div className="agent-plan-heading"><span className="agent-plan-icon"><Layers3 size={13} /></span><span><strong>Screen plan</strong><small>{plannedScreenCount} screens · {canRevisePlan ? 'review the order' : isGenerating ? 'generating one at a time' : agentState.status === 'completed' ? 'components ready' : 'plan confirmed'}</small></span></div>
                <p className="agent-plan-summary">{agentState.summary}</p>
                <div className="agent-theme-package">
                  <div className="agent-theme-heading"><Palette size={13} /><span><strong>{themePackage.name}</strong><small>Theme package · switch without rebuilding screens</small></span></div>
                  <div className="agent-theme-options">
                    {themePackage.themes.map((theme) => (
                      <button
                        aria-label={`Use ${theme.name} theme`}
                        aria-pressed={activeTheme.id === theme.id}
                        className={activeTheme.id === theme.id ? 'agent-theme-option agent-theme-option--active' : 'agent-theme-option'}
                        key={theme.id}
                        onClick={() => setActiveThemeId(theme.id)}
                        type="button"
                      >
                        <span style={{ backgroundColor: theme.colors.primary }} />
                        {theme.name}
                      </button>
                    ))}
                  </div>
                </div>
                <ol className="agent-plan-list">
                  {screens.map((screen, index) => (
                    <li key={screen.id}>
                      <span className="agent-plan-number">{String(index + 1).padStart(2, '0')}</span>
                      <span className="agent-plan-screen-info"><strong>{screen.name}</strong><small>{screen.purpose}</small><small className="agent-plan-design">{screen.designNotes}</small><span className="agent-plan-features">{screen.keyFeatures.join(' · ')}</span></span>
                    </li>
                  ))}
                </ol>
                {canRevisePlan && <button className="confirm-plan-button" disabled={isWorking} onClick={() => void runAgentAction({ action: 'confirm' })} type="button"><Check size={14} /> Confirm plan &amp; generate screens <ArrowUp size={13} /></button>}
                {isGenerating && <div className="plan-generation-status"><span className="agent-spinner" /> Generating screen {Math.min(currentPlanIndex + 1, plannedScreenCount)} of {plannedScreenCount}</div>}
                {agentState.status === 'completed' && <div className="plan-generation-status plan-generation-status--complete"><Check size={13} /> All screens generated</div>}
              </section>
            )}
            {(isWorking || isPlanning || isGenerating) && <div className="agent-progress"><span className="agent-spinner" /><span>{progressMessage || (isPlanning ? 'Reviewing your app idea…' : isGenerating ? 'Building your screens one at a time…' : 'The AI agent is getting started…')}</span></div>}
            {agentError && <div className="agent-error" role="alert"><span>{agentError}</span>{(!agentState || agentState.status === 'failed' || agentState.status === 'awaiting_generation') && <button onClick={() => void runAgentAction(agentState?.plan ? { action: 'confirm' } : { action: 'start' })} type="button">Retry</button>}</div>}
            {!agentLoaded && <div className="agent-progress"><span className="agent-spinner" /><span>Connecting to your AI agent…</span></div>}
          </div>
          <form className={`chat-composer${!canRevisePlan ? ' chat-composer--locked' : ''}`} onSubmit={submitChatMessage}>
            <textarea aria-label="Message the AI assistant" disabled={!canRevisePlan || isWorking} onChange={(event) => setComposerText(event.target.value)} placeholder={canRevisePlan ? 'Ask for a change to the plan…' : 'You can request changes after the plan is ready.'} rows={3} value={composerText} />
            <div className="composer-footer">
              <span className="composer-hint">{canRevisePlan ? 'Your feedback updates the plan' : 'The agent will ask before generating'}</span>
              <button className="send-button" disabled={!canRevisePlan || isWorking || !composerText.trim()} type="submit" aria-label="Send message"><ArrowUp size={16} /></button>
            </div>
          </form>
          <div className="chat-footer-note"><span className={`online-dot${isWorking || isPlanning || isGenerating ? ' online-dot--working' : ''}`} />{isGenerating ? 'Generating screens one by one' : isPlanning ? 'Updating your app plan' : canRevisePlan ? 'Review your plan or ask for changes' : agentState?.status === 'completed' ? 'Your screen generation is complete' : agentState?.status === 'failed' ? 'The last step needs a retry' : 'AppForge is preparing your plan'}</div>
        </aside>

        <section className="canvas-panel" aria-label="Screen canvas" style={themeVariables}>
          <div className="canvas-toolbar">
            <div className="canvas-heading"><span className="panel-kicker">WORKSPACE</span><h2>Canvas <span className="canvas-count">{screens.length}</span></h2></div>
            <div className="canvas-actions">
              <label className="canvas-theme-control">
                <Palette size={13} />
                <span className="canvas-theme-swatch" style={{ backgroundColor: activeTheme.colors.primary }} />
                <span className="canvas-theme-label">Theme</span>
                <select aria-label="Canvas theme" onChange={(event) => setActiveThemeId(event.target.value)} value={activeTheme.id}>
                  {themePackage.themes.map((theme) => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
                </select>
              </label>
              <span className="canvas-hint"><GripVertical size={14} /> {canRevisePlan ? 'Drag to reorder' : 'Screen plan'}</span>
              <button className="canvas-icon-button" type="button" aria-label="Canvas options"><MoreHorizontal size={18} /></button>
            </div>
          </div>
          <div className="canvas-workarea">
            <div className="canvas-grid" />
            <div className="canvas-workarea-label"><span><span className="canvas-live-dot" /> {screens.length ? `${screens.length} planned screens` : 'Waiting for your plan'}</span><span>100%</span></div>
            {screens.length ? <div className="screen-board">
              {screens.map((screen, index) => (
                <button
                  aria-label={`${screen.name} screen${canRevisePlan ? ', drag to reorder' : ''}`}
                  aria-pressed={activeScreenId === screen.id}
                  className={`screen-card screen-card--planned${activeScreenId === screen.id ? ' screen-card--selected' : ''}${draggedScreen === screen.id ? ' screen-card--dragging' : ''}`}
                  draggable={canRevisePlan}
                  key={screen.id}
                  onClick={() => { setSelectedScreen(screen.id); setActiveFile(`screens/${screen.id}.tsx`); }}
                  onDragEnd={() => setDraggedScreen(null)}
                  onDragOver={(event) => event.preventDefault()}
                  onDragStart={(event) => {
                    if (!canRevisePlan) { event.preventDefault(); return; }
                    setDraggedScreen(screen.id);
                  }}
                  onDrop={() => moveScreen(screen.id)}
                  type="button"
                >
                  <span className="screen-card-top"><span>{canRevisePlan && <GripVertical size={13} />}{screen.name}</span><span className="screen-card-menu">{String(index + 1).padStart(2, '0')}</span></span>
                  <span className="screen-thumb"><ScreenArtwork screen={screen} projectTitle={projectTitle} /></span>
                  <span className="screen-card-bottom"><span><Smartphone size={11} /> iPhone</span><span className={`screen-state screen-state--${generatedScreens.some((generated) => generated.id === screen.id) ? 'ready' : isGenerating && index === currentPlanIndex ? 'building' : 'planned'}`}>{generatedScreens.some((generated) => generated.id === screen.id) ? 'Ready' : isGenerating && index === currentPlanIndex ? 'Building…' : 'Planned'}</span></span>
                </button>
              ))}
            </div> : (
              <div className="agent-canvas-empty">
                <span className="agent-canvas-icon"><Sparkles size={20} /></span>
                <strong>{agentLoaded ? 'Your screen plan is on its way' : 'Connecting to your AI agent'}</strong>
                <p>The agent will map your idea into a clear set of mobile screens before it builds anything.</p>
                {isWorking && <span className="agent-progress"><span className="agent-spinner" />{progressMessage || 'Understanding your app idea…'}</span>}
              </div>
            )}
            {screens.length > 0 && <div className="canvas-zoom"><button type="button" aria-label="Zoom out">−</button><span>100%</span><button type="button" aria-label="Zoom in">+</button></div>}
          </div>
          <div className="canvas-statusbar"><span><span className="canvas-status-indicator" />{agentState?.status === 'completed' ? 'All screens generated' : agentState?.status === 'awaiting_confirmation' ? 'Plan ready for review' : agentState?.status === 'failed' ? 'Agent run paused' : 'Agent is working'}</span><span>{generatedScreenCount} of {plannedScreenCount} screens · iPhone 16</span></div>
        </section>

        <aside className="preview-panel" style={themeVariables}>
          <div className="preview-topbar">
            <div className="preview-title"><span className="panel-kicker">LIVE OUTPUT</span><h2>Preview</h2></div>
            <button className="preview-device-select" type="button"><Smartphone size={14} /> iPhone 16 <ChevronDown size={13} /></button>
          </div>
          <div className="preview-tabs" role="tablist" aria-label="Preview mode">
            <button aria-selected={activeTab === 'preview'} className={activeTab === 'preview' ? 'preview-tab is-active' : 'preview-tab'} onClick={() => setActiveTab('preview')} role="tab" type="button"><Smartphone size={14} /> App Preview</button>
            <button aria-selected={activeTab === 'code'} className={activeTab === 'code' ? 'preview-tab is-active' : 'preview-tab'} onClick={() => setActiveTab('code')} role="tab" type="button"><Code2 size={14} /> Code</button>
          </div>

          {activeTab === 'preview' ? (
            <div className="preview-content" role="tabpanel">
              <div className="preview-stage">
                <div className="preview-stage-top"><span className="preview-stage-label"><span /> {selectedGeneratedScreen ? 'Screen generated' : 'Screen concept'}</span><button className="preview-refresh" type="button" aria-label="Preview options"><MoreHorizontal size={17} /></button></div>
                {selectedScreenData ? <DevicePreview screen={selectedScreenData} projectTitle={projectTitle} /> : (
                  <div className="device-empty"><Smartphone size={25} /><strong>App preview</strong><span>Your planned screens will appear here.</span></div>
                )}
                <div className="preview-caption"><span className="preview-build-dot" />{selectedGeneratedScreen ? 'Generated screen' : selectedScreenData ? 'Plan preview' : 'Waiting for screen plan'}{selectedScreenData && <> <span className="preview-divider">·</span> {selectedScreenData.name}</>}</div>
              </div>
              <div className="preview-lower-actions">
                <button className="expo-button" onClick={() => setShowQr(true)} type="button"><QrCode size={16} /><span><strong>Scan with Expo Go</strong><small>Connect a build to test on your device</small></span><span className="expo-arrow">↗</span></button>
                <div className="preview-utility-row"><span><span className="expo-status-dot" /> Expo Go preview</span><button type="button">Device settings <ChevronDown size={12} /></button></div>
              </div>
            </div>
          ) : (
            <div className="code-view" role="tabpanel">
              <div className="code-explorer">
                <div className="explorer-heading"><span>EXPLORER</span><MoreHorizontal size={16} /></div>
                <div className="file-tree" aria-label="Project files">
                  {projectFiles.map((file) => {
                    const isFolder = file.type === 'folder';
                    return (
                      <button
                        aria-current={!isFolder && activeFile === file.path ? 'page' : undefined}
                        className={`file-tree-item${!isFolder && activeFile === file.path ? ' file-tree-item--active' : ''}`}
                        key={file.path}
                        onClick={() => {
                          if (!isFolder) {
                            setActiveFile(file.path);
                            if (file.screenId) setSelectedScreen(file.screenId);
                          }
                        }}
                        style={{ paddingLeft: `${12 + file.depth * 15}px` }}
                        type="button"
                      >
                        {isFolder ? (file.path === 'screens' || file.path === 'data' ? <FolderOpen size={14} /> : <Folder size={14} />) : file.type === 'json' ? <FileJson2 size={14} /> : <FileCode2 size={14} />}
                        <span>{file.name}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="explorer-footer"><span>EXPO</span><span className="explorer-ready"><span /> Ready</span></div>
              </div>
              <div className="code-editor">
                <div className="editor-tab"><FileCode2 size={13} /><span>{activeProjectFile?.name ?? activeFile}</span><button type="button" aria-label="Close file"><X size={13} /></button></div>
                <div className="editor-content">
                  <pre><code>{visibleCode ?? activeProjectFile?.content ?? '// Choose a generated project file.'}</code></pre>
                </div>
                <div className="editor-statusbar"><span>TypeScript React</span><span>UTF-8&nbsp; · &nbsp;Ln 1, Col 1</span></div>
              </div>
            </div>
          )}
          <div className="preview-bottom-bar"><span><span className="bottom-ready-dot" /> Development build</span><button type="button">Open in Expo <ChevronDown size={12} /></button></div>
        </aside>
      </div>

      {showQr && (
        <div className="qr-overlay" onClick={() => setShowQr(false)}>
          <section aria-labelledby="qr-dialog-title" aria-modal="true" className="qr-dialog" onClick={(event) => event.stopPropagation()} role="dialog">
            <button aria-label="Close QR code dialog" className="qr-close" onClick={() => setShowQr(false)} type="button"><X size={18} /></button>
            <span className="qr-dialog-icon"><QrCode size={21} /></span>
            <span className="panel-kicker">TEST ON YOUR DEVICE</span>
            <h2 id="qr-dialog-title">Scan with Expo Go</h2>
            <p>When a development build is connected, scan its QR code with Expo Go to test your project on a real device.</p>
            <div aria-label="QR code placeholder" className="qr-placeholder">
              <span className="qr-finder qr-finder--top-left"><i /></span>
              <span className="qr-finder qr-finder--top-right"><i /></span>
              <span className="qr-finder qr-finder--bottom-left"><i /></span>
              <span className="qr-data-pattern" />
              <span className="qr-center-mark"><Layers3 size={18} /></span>
            </div>
            <span className="qr-note"><span className="expo-status-dot" /> Waiting for a development build</span>
            <button className="qr-done-button" onClick={() => setShowQr(false)} type="button">Done</button>
          </section>
        </div>
      )}
    </main>
  );
}

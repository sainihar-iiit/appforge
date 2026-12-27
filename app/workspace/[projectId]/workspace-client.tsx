'use client';

import Link from 'next/link';
import { useState } from 'react';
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
  Image,
  Layers3,
  MoreHorizontal,
  Paperclip,
  Plus,
  QrCode,
  Share2,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';

type WorkspaceClientProps = {
  projectTitle: string;
  projectPrompt: string;
  userName: string;
};

type Screen = { id: string; name: string; kind: 'home' | 'explore' | 'profile' };

const initialScreens: Screen[] = [
  { id: 'home', name: 'Home', kind: 'home' },
  { id: 'explore', name: 'Explore', kind: 'explore' },
  { id: 'profile', name: 'Profile', kind: 'profile' },
];

const sourceFiles = [
  { name: 'app', type: 'folder', depth: 0 },
  { name: '(tabs)', type: 'folder', depth: 1 },
  { name: 'index.tsx', type: 'tsx', depth: 2 },
  { name: 'explore.tsx', type: 'tsx', depth: 2 },
  { name: '_layout.tsx', type: 'tsx', depth: 1 },
  { name: 'components', type: 'folder', depth: 0 },
  { name: 'ui', type: 'folder', depth: 1 },
  { name: 'Button.tsx', type: 'tsx', depth: 2 },
  { name: 'constants', type: 'folder', depth: 0 },
  { name: 'theme.ts', type: 'ts', depth: 1 },
  { name: 'assets', type: 'folder', depth: 0 },
  { name: 'icon.png', type: 'image', depth: 1 },
  { name: 'app.json', type: 'json', depth: 0 },
];

function ScreenArtwork({ kind }: { kind: Screen['kind'] }) {
  return (
    <div className={`screen-art screen-art--${kind}`} aria-hidden="true">
      <div className="art-status"><span>9:41</span><span>● ● ▰</span></div>
      {kind === 'home' && <>
        <div className="art-brand"><span className="art-brand-icon"><Sparkles size={10} /></span><span>goodday</span><span className="art-avatar" /></div>
        <div className="art-title">A little better,<br />every day.</div>
        <div className="art-card art-card--green"><span className="art-label">TODAY'S FOCUS</span><strong>Make space<br />to breathe.</strong><span className="art-card-button">View your plan <span>↗</span></span></div>
        <div className="art-section-label"><strong>Your habits</strong><span>See all</span></div>
        <div className="art-habit"><span className="art-habit-icon">✦</span><span><strong>Morning stretch</strong><small>5 minutes</small></span><span className="art-check"><Check size={8} /></span></div>
        <div className="art-habit"><span className="art-habit-icon art-habit-icon--peach">☼</span><span><strong>Drink some water</strong><small>2 of 8 glasses</small></span><span className="art-check art-check--empty" /></div>
      </>}
      {kind === 'explore' && <>
        <div className="art-heading">Explore</div>
        <div className="art-search">⌕ <span>Find your next favorite</span></div>
        <div className="art-feature"><span>GOOD THINGS, GROWING</span><strong>Small steps.<br />Big feelings.</strong><span className="art-feature-image">✳</span></div>
        <div className="art-section-label"><strong>Find your rhythm</strong><span>See all</span></div>
        <div className="art-category-row"><span>✦<small>Mindful</small></span><span>☼<small>Energy</small></span><span>♧<small>Rest</small></span></div>
        <div className="art-section-label"><strong>Made for you</strong><span>···</span></div>
        <div className="art-explore-card"><span /><span><strong>Take a mindful pause</strong><small>4 min · Just for you</small></span></div>
      </>}
      {kind === 'profile' && <>
        <div className="art-heading">Your space</div>
        <div className="art-profile"><span className="art-profile-avatar">J</span><strong>Jamie Morgan</strong><small>Showing up for yourself since May</small></div>
        <div className="art-streak"><span>✦</span><span><small>YOUR CURRENT STREAK</small><strong>5 days in a row</strong></span><span>↗</span></div>
        <div className="art-section-label"><strong>Your progress</strong><span>This week⌄</span></div>
        <div className="art-progress"><span /><span /><span /><span /><span /><span /><span /></div>
        <div className="art-section-label"><strong>Settings</strong></div>
        <div className="art-setting"><span>◷</span><strong>Daily reminders</strong><span>›</span></div>
        <div className="art-setting"><span>✳</span><strong>Your preferences</strong><span>›</span></div>
      </>}
      <div className="art-tab-bar"><span className={kind === 'home' ? 'is-active' : ''}>⌂</span><span className={kind === 'explore' ? 'is-active' : ''}>⌕</span><span>♡</span><span className={kind === 'profile' ? 'is-active' : ''}>◉</span></div>
    </div>
  );
}

function DevicePreview({ kind }: { kind: Screen['kind'] }) {
  return (
    <div className="device-frame">
      <div className="device-island" />
      <ScreenArtwork kind={kind} />
    </div>
  );
}

export default function WorkspaceClient({ projectTitle, projectPrompt, userName }: WorkspaceClientProps) {
  const [activeTab, setActiveTab] = useState<'preview' | 'code'>('preview');
  const [activeFile, setActiveFile] = useState('index.tsx');
  const [selectedScreen, setSelectedScreen] = useState('home');
  const [screens, setScreens] = useState(initialScreens);
  const [draggedScreen, setDraggedScreen] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);

  const selectedScreenData = screens.find((screen) => screen.id === selectedScreen) ?? screens[0];
  const initial = userName.trim().charAt(0).toUpperCase() || 'A';

  function moveScreen(targetId: string) {
    if (!draggedScreen || draggedScreen === targetId) return;
    setScreens((current) => {
      const next = [...current];
      const from = next.findIndex((screen) => screen.id === draggedScreen);
      const to = next.findIndex((screen) => screen.id === targetId);
      if (from < 0 || to < 0) return current;
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
    setDraggedScreen(null);
  }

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
          <div className="chat-messages">
            <div className="assistant-message">
              <span className="assistant-avatar"><Sparkles size={13} /></span>
              <div><span className="message-author">AppForge assistant <span>just now</span></span><p>Let’s bring your idea to life. I’ve set up a workspace for <strong>{projectTitle}</strong> — tell me what you’d like to shape first.</p></div>
            </div>
            <div className="user-message">
              <span className="message-author">Your app idea</span>
              <p>{projectPrompt}</p>
            </div>
            <div className="assistant-message assistant-message--followup">
              <span className="assistant-avatar"><Sparkles size={13} /></span>
              <div><span className="message-author">AppForge assistant <span>just now</span></span><p>Your canvas is ready. We can refine the screens together as the app takes shape.</p></div>
            </div>
          </div>
          <div className="chat-composer">
            <textarea aria-label="Message the AI assistant" placeholder="Ask anything about your app..." rows={3} />
            <div className="composer-footer">
              <button className="composer-tool" type="button" aria-label="Attach a file"><Paperclip size={16} /></button>
              <span className="composer-hint">AI can make mistakes</span>
              <button className="send-button" type="button" aria-label="Send message"><ArrowUp size={16} /></button>
            </div>
          </div>
          <div className="chat-footer-note"><span className="online-dot" /> AppForge is ready to help</div>
        </aside>

        <section className="canvas-panel" aria-label="Screen canvas">
          <div className="canvas-toolbar">
            <div className="canvas-heading"><span className="panel-kicker">WORKSPACE</span><h2>Canvas <span className="canvas-count">{screens.length}</span></h2></div>
            <div className="canvas-actions">
              <span className="canvas-hint"><GripVertical size={14} /> Drag to arrange</span>
              <button className="canvas-icon-button" type="button" aria-label="Canvas options"><MoreHorizontal size={18} /></button>
            </div>
          </div>
          <div className="canvas-workarea">
            <div className="canvas-grid" />
            <div className="canvas-workarea-label"><span><span className="canvas-live-dot" /> {screens.length} screens</span><span>100%</span></div>
            <div className="screen-board">
              {screens.map((screen, index) => (
                <button
                  aria-label={`${screen.name} screen, drag to rearrange`}
                  aria-pressed={selectedScreen === screen.id}
                  className={`screen-card${selectedScreen === screen.id ? ' screen-card--selected' : ''}${draggedScreen === screen.id ? ' screen-card--dragging' : ''}`}
                  draggable
                  key={screen.id}
                  onClick={() => setSelectedScreen(screen.id)}
                  onDragEnd={() => setDraggedScreen(null)}
                  onDragOver={(event) => event.preventDefault()}
                  onDragStart={() => setDraggedScreen(screen.id)}
                  onDrop={() => moveScreen(screen.id)}
                  type="button"
                >
                  <span className="screen-card-top"><span><GripVertical size={13} /> {screen.name}</span><span className="screen-card-menu">{index === 0 ? '01' : `0${index + 1}`}</span></span>
                  <span className="screen-thumb"><ScreenArtwork kind={screen.kind} /></span>
                  <span className="screen-card-bottom"><span><Smartphone size={11} /> iPhone</span><span>Edit screen <span aria-hidden="true">↗</span></span></span>
                </button>
              ))}
              <button className="add-screen-card" type="button" aria-label="Add a screen">
                <span><Plus size={18} /></span><strong>Add screen</strong><small>Start with a blank screen</small>
              </button>
            </div>
            <div className="canvas-zoom"><button type="button" aria-label="Zoom out">−</button><span>100%</span><button type="button" aria-label="Zoom in">+</button></div>
          </div>
          <div className="canvas-statusbar"><span><span className="canvas-status-indicator" /> All changes saved</span><span>3 screens · iPhone 16</span></div>
        </section>

        <aside className="preview-panel">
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
                <div className="preview-stage-top"><span className="preview-stage-label"><span /> Preview</span><button className="preview-refresh" type="button" aria-label="Refresh preview"><MoreHorizontal size={17} /></button></div>
                <DevicePreview kind={selectedScreenData.kind} />
                <div className="preview-caption"><span className="preview-build-dot" /> Preview is ready <span className="preview-divider">·</span> {selectedScreenData.name}</div>
              </div>
              <div className="preview-lower-actions">
                <button className="expo-button" onClick={() => setShowQr(true)} type="button"><QrCode size={16} /><span><strong>Scan with Expo Go</strong><small>Try your app on a real device</small></span><span className="expo-arrow">↗</span></button>
                <div className="preview-utility-row"><span><span className="expo-status-dot" /> Expo Go preview</span><button type="button">Device settings <ChevronDown size={12} /></button></div>
              </div>
            </div>
          ) : (
            <div className="code-view" role="tabpanel">
              <div className="code-explorer">
                <div className="explorer-heading"><span>EXPLORER</span><MoreHorizontal size={16} /></div>
                <div className="file-tree" aria-label="Project files">
                  {sourceFiles.map((file) => {
                    const isFolder = file.type === 'folder';
                    return (
                      <button
                        aria-current={!isFolder && activeFile === file.name ? 'page' : undefined}
                        className={`file-tree-item${!isFolder && activeFile === file.name ? ' file-tree-item--active' : ''}`}
                        key={`${file.name}-${file.depth}`}
                        onClick={() => { if (!isFolder) setActiveFile(file.name); }}
                        style={{ paddingLeft: `${12 + file.depth * 15}px` }}
                        type="button"
                      >
                        {isFolder ? (file.name === 'app' ? <FolderOpen size={14} /> : <Folder size={14} />) : file.type === 'json' ? <FileJson2 size={14} /> : file.type === 'image' ? <Image size={14} /> : <FileCode2 size={14} />}
                        <span>{file.name}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="explorer-footer"><span>EXPO</span><span className="explorer-ready"><span /> Ready</span></div>
              </div>
              <div className="code-editor">
                <div className="editor-tab"><FileCode2 size={13} /><span>{activeFile}</span><button type="button" aria-label="Close file"><X size={13} /></button></div>
                <div className="editor-content">
                  {activeFile === 'app.json' ? (
                    <pre><code><span className="code-bracket">{'{'}</span>{'\n'}  <span className="code-key">"expo"</span>: <span className="code-bracket">{'{'}</span>{'\n'}    <span className="code-key">"name"</span>: <span className="code-string">"goodday"</span>,{'\n'}    <span className="code-key">"slug"</span>: <span className="code-string">"goodday"</span>,{'\n'}    <span className="code-key">"version"</span>: <span className="code-string">"1.0.0"</span>{'\n'}  <span className="code-bracket">{'}'}</span>{'\n'}<span className="code-bracket">{'}'}</span></code></pre>
                  ) : activeFile === 'theme.ts' ? (
                    <pre><code><span className="code-key">export const</span> theme = <span className="code-bracket">{'{'}</span>{'\n'}  colors: <span className="code-bracket">{'{'}</span>{'\n'}    primary: <span className="code-string">'#789052'</span>,{'\n'}    background: <span className="code-string">'#F8F8F2'</span>,{'\n'}    surface: <span className="code-string">'#FFFFFF'</span>,{'\n'}  <span className="code-bracket">{'}'}</span>,{'\n'}<span className="code-bracket">{'}'}</span>;</code></pre>
                  ) : (
                    <pre><code><span className="code-muted">1</span>  <span className="code-key">import</span> <span className="code-bracket">{'{'}</span> View, Text <span className="code-bracket">{'}'}</span> <span className="code-key">from</span> <span className="code-string">'react-native'</span>;{'\n'}<span className="code-muted">2</span>  <span className="code-key">import</span> <span className="code-bracket">{'{'}</span> SafeAreaView <span className="code-bracket">{'}'}</span> <span className="code-key">from</span> <span className="code-string">'react-native-safe-area-context'</span>;{'\n'}<span className="code-muted">3</span>{'\n'}<span className="code-muted">4</span>  <span className="code-key">export default function</span> <span className="code-function">{activeFile === 'explore.tsx' ? 'ExploreScreen' : 'HomeScreen'}</span>() <span className="code-bracket">{'{'}</span>{'\n'}<span className="code-muted">5</span>    <span className="code-key">return</span> ({'\n'}<span className="code-muted">6</span>      <span className="code-bracket">{'<'}</span><span className="code-tag">SafeAreaView</span><span className="code-bracket">{'>'}</span>{'\n'}<span className="code-muted">7</span>        <span className="code-bracket">{'<'}</span><span className="code-tag">View</span> <span className="code-attr">style</span>=<span className="code-bracket">{'{'}</span>styles.container<span className="code-bracket">{'}'}{'>'}</span>{'\n'}<span className="code-muted">8</span>          <span className="code-bracket">{'<'}</span><span className="code-tag">Text</span> <span className="code-attr">style</span>=<span className="code-bracket">{'{'}</span>styles.title<span className="code-bracket">{'}'}{'>'}</span>{'\n'}<span className="code-muted">9</span>            A little better, every day.{'\n'}<span className="code-muted">10</span>         <span className="code-bracket">{'<'}/</span><span className="code-tag">Text</span><span className="code-bracket">{'>'}</span>{'\n'}<span className="code-muted">11</span>         <span className="code-bracket">{'<'}</span><span className="code-tag">Text</span><span className="code-bracket">{'>'}</span>Your habits<span className="code-bracket">{'<'}/</span><span className="code-tag">Text</span><span className="code-bracket">{'>'}</span>{'\n'}<span className="code-muted">12</span>       <span className="code-bracket">{'<'}/</span><span className="code-tag">View</span><span className="code-bracket">{'>'}</span>{'\n'}<span className="code-muted">13</span>     <span className="code-bracket">{'<'}/</span><span className="code-tag">SafeAreaView</span><span className="code-bracket">{'>'}</span>{'\n'}<span className="code-muted">14</span>   );{'\n'}<span className="code-muted">15</span> <span className="code-bracket">{'}'}</span></code></pre>
                  )}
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

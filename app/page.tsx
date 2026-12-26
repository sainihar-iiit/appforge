'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  Command,
  FileText,
  Figma,
  Image as ImageIcon,
  LayoutGrid,
  LockKeyhole,
  Menu,
  Paperclip,
  Plus,
  Sparkles,
  Smartphone,
  X,
} from 'lucide-react';
import { authClient } from '@/lib/auth-client';

type Attachment = { id: string; file: File; preview?: string };
type Project = { id: string; title: string; prompt: string; createdAt: string };

const suggestions = [
  { icon: '✦', label: 'A habit tracker that feels like a game' },
  { icon: '↗', label: 'A clean app for splitting group expenses' },
  { icon: '◌', label: 'A cozy plant care companion' },
  { icon: '⌘', label: 'A simple meal planner for busy weeks' },
];

const communityProjects = [
  { title: 'Sunday Studio', category: 'Lifestyle', author: 'Maya Chen', initials: 'MC', tone: 'lavender', detail: 'A little space for slower mornings.' },
  { title: 'Goodwell', category: 'Health & fitness', author: 'Jordan Lee', initials: 'JL', tone: 'mint', detail: 'Small habits. Better days.' },
  { title: 'Pocket Places', category: 'Travel', author: 'Ari Rivera', initials: 'AR', tone: 'peach', detail: 'Keep your favorite places close.' },
];

export default function Home() {
  const { data: session, isPending } = authClient.useSession();
  const user = session?.user;
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [authOpen, setAuthOpen] = useState(false);
  const [createAccount, setCreateAccount] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authSuccess, setAuthSuccess] = useState('');
  const [notice, setNotice] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const attachmentRef = useRef<HTMLInputElement>(null);
  const attachmentCleanupRef = useRef<Attachment[]>([]);

  useEffect(() => {
    attachmentCleanupRef.current = attachments;
  }, [attachments]);

  useEffect(() => () => {
    attachmentCleanupRef.current.forEach((attachment) => {
      if (attachment.preview) URL.revokeObjectURL(attachment.preview);
    });
  }, []);

  const addAttachments = (files: FileList | null) => {
    if (!files) return;
    const next = Array.from(files).map((file) => ({
      id: `${file.name}-${file.lastModified}-${Math.random()}`,
      file,
      preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
    }));
    setAttachments((current) => [...current, ...next].slice(0, 5));
    if (Array.from(files).length + attachments.length > 5) {
      setNotice('You can attach up to 5 files.');
    }
  };

  const removeAttachment = (id: string) => {
    setAttachments((current) => {
      const removed = current.find((attachment) => attachment.id === id);
      if (removed?.preview) URL.revokeObjectURL(removed.preview);
      return current.filter((attachment) => attachment.id !== id);
    });
  };

  const submitPrompt = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const idea = prompt.trim();
    if (!idea) {
      setNotice('Add a few details about your app idea to get started.');
      return;
    }
    if (!user) {
      setAuthError('');
      setAuthOpen(true);
      setNotice('Sign in to save your app idea as a project.');
      return;
    }

    setProjects((current) => [{
      id: `${Date.now()}`,
      title: idea.split(/[.!?\n]/)[0].slice(0, 42) || 'Untitled project',
      prompt: idea,
      createdAt: 'Just now',
    }, ...current]);
    setPrompt('');
    setAttachments([]);
    setNotice('Your idea is saved as a new project.');
  };

  const submitAuth = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError('');
    setAuthSuccess('');
    const formData = new FormData(event.currentTarget);
    const email = String(formData.get('email') || '');
    const password = String(formData.get('password') || '');
    const name = String(formData.get('name') || '');

    try {
      const result = createAccount
        ? await authClient.signUp.email({ email, password, name })
        : await authClient.signIn.email({ email, password });
      if (result.error) {
        setAuthError(result.error.message || 'Something went wrong. Please try again.');
      } else {
        setAuthSuccess(createAccount ? 'Your account is ready.' : 'You’re signed in.');
        setAuthOpen(false);
        setNotice(createAccount ? 'Welcome to AppForge — your workspace is ready.' : 'Welcome back to AppForge.');
      }
    } catch {
      setAuthError('We couldn’t complete that request. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  };

  const signOut = async () => {
    await authClient.signOut();
    setProjects([]);
    setNotice('You’ve been signed out.');
  };

  return (
    <main className="appforge-page">
      <header className="site-header">
        <div className="header-inner">
          <a className="brand" href="#top" aria-label="AppForge home">
            <span className="brand-mark"><Command size={19} strokeWidth={2.4} /></span>
            <span>AppForge</span>
          </a>
          <button className="mobile-menu-toggle" type="button" aria-label="Toggle navigation" aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen((open) => !open)}>
            {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <nav className={`main-nav ${mobileMenuOpen ? 'main-nav--open' : ''}`} aria-label="Main navigation">
            <a href="#community" onClick={() => setMobileMenuOpen(false)}>Explore apps</a>
            <a href="#how-it-works" onClick={() => setMobileMenuOpen(false)}>How it works</a>
            <a href="#community" onClick={() => setMobileMenuOpen(false)}>Community</a>
          </nav>
          <div className="header-actions">
            {user ? (
              <>
                <a className="header-project-link" href="#my-projects"><LayoutGrid size={16} /> My projects</a>
                <button className="user-chip" type="button" onClick={signOut} title="Sign out">
                  <span className="user-avatar">{(user.name || user.email || 'A').slice(0, 1).toUpperCase()}</span>
                  <span className="user-name">{user.name || 'Account'}</span>
                  <ChevronDown size={15} />
                </button>
              </>
            ) : (
              <>
                <button className="sign-in-link" type="button" onClick={() => { setCreateAccount(false); setAuthOpen(true); }}>Sign in</button>
                <button className="header-cta" type="button" onClick={() => { setCreateAccount(true); setAuthOpen(true); }}>Get started <ArrowRight size={15} /></button>
              </>
            )}
          </div>
        </div>
      </header>

      <section className="hero-section" id="top">
        <div className="hero-copy">
          <div className="eyebrow"><span className="eyebrow-spark"><Sparkles size={13} /></span> YOUR IDEA, BUILT WITH AI</div>
          <h1>Make something<br /><span>people love.</span></h1>
          <p className="hero-subtitle">Describe the app you have in mind. AppForge turns your big idea into a beautiful first draft — no code required.</p>
        </div>

        <form className="prompt-card" onSubmit={submitPrompt}>
          <label className="sr-only" htmlFor="app-prompt">Describe the app you want to build</label>
          <textarea
            id="app-prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="I want to build an app that..."
            rows={3}
          />
          {attachments.length > 0 && (
            <div className="attachment-list" aria-label="Attached files">
              {attachments.map((attachment) => (
                <div className="attachment-preview" key={attachment.id}>
                  {attachment.preview ? <img src={attachment.preview} alt={`Preview of ${attachment.file.name}`} /> : <span className="attachment-file-icon"><FileText size={16} /></span>}
                  <span className="attachment-file-name">{attachment.file.name}</span>
                  <button type="button" aria-label={`Remove ${attachment.file.name}`} onClick={() => removeAttachment(attachment.id)}><X size={14} /></button>
                </div>
              ))}
            </div>
          )}
          <div className="prompt-footer">
            <div className="prompt-tools">
              <input ref={attachmentRef} className="sr-only" type="file" multiple accept="image/*,.pdf,.txt,.md,.fig,.figma" onChange={(event) => { addAttachments(event.target.files); event.currentTarget.value = ''; }} />
              <button className="tool-button" type="button" onClick={() => attachmentRef.current?.click()}><Paperclip size={16} /><span>Attach</span></button>
              <span className="tool-separator" />
              <button className="platform-button" type="button" aria-label="Target platform: iOS and Android"><Smartphone size={15} /><span>iOS & Android</span><ChevronDown size={14} /></button>
            </div>
            <button className="send-button" type="submit" aria-label="Create app"><ArrowUp size={18} /></button>
          </div>
        </form>
        <div className="prompt-hint"><LockKeyhole size={13} /> Your ideas are private until you choose to share them.</div>

        <div className="suggestion-block">
          <span className="suggestion-label">NEED A LITTLE INSPIRATION?</span>
          <div className="suggestion-list">
            {suggestions.map((suggestion) => (
              <button className="suggestion-chip" type="button" key={suggestion.label} onClick={() => { setPrompt(suggestion.label); document.getElementById('app-prompt')?.focus(); }}>
                <span>{suggestion.icon}</span>{suggestion.label}<ArrowDownRight className="chip-arrow" size={14} />
              </button>
            ))}
          </div>
        </div>
      </section>

      {notice && <div className="notice-toast" role="status"><Check size={15} />{notice}<button type="button" onClick={() => setNotice('')} aria-label="Dismiss notification"><X size={14} /></button></div>}

      <section className="projects-section" id={user ? 'my-projects' : 'community'}>
        <div className="section-heading">
          <div>
            <div className="section-kicker">{user ? 'YOUR WORKSPACE' : 'MADE WITH APPFORGE'}</div>
            <h2>{user ? 'Your projects' : 'A little inspiration'}</h2>
            <p>{user ? 'All your app ideas, in one place.' : 'See what the community is dreaming up.'}</p>
          </div>
          {user && projects.length > 0 && <button className="new-project-button" type="button" onClick={() => document.getElementById('app-prompt')?.focus()}><Plus size={16} /> New project</button>}
          {!user && <a className="see-all-link" href="#community">Explore the community <ArrowRight size={15} /></a>}
        </div>

        {user ? (
          projects.length > 0 ? (
            <div className="project-grid">
              {projects.map((project, index) => <article className="project-card" key={project.id}>
                <ProjectArtwork tone={['lavender', 'mint', 'peach'][index % 3]} />
                <div className="project-card-content"><div className="project-meta"><span>APP IDEA</span><span>{project.createdAt}</span></div><h3>{project.title}</h3><p>{project.prompt}</p></div>
              </article>)}
            </div>
          ) : (
            <div className="empty-projects"><div className="empty-icon"><Sparkles size={21} /></div><h3>Your next big idea goes here.</h3><p>Start with a prompt above and we’ll save your ideas in this workspace.</p><button type="button" onClick={() => document.getElementById('app-prompt')?.focus()}>Create your first app <ArrowRight size={15} /></button></div>
          )
        ) : (
          <div className="project-grid community-grid">
            {communityProjects.map((project) => <article className="project-card" key={project.title}>
              <ProjectArtwork tone={project.tone} />
              <div className="project-card-content"><div className="project-meta"><span>{project.category}</span><span className="featured-label"><Sparkles size={11} /> FEATURED</span></div><h3>{project.title}</h3><p>{project.detail}</p><div className="project-author"><span className={`author-avatar author-avatar--${project.tone}`}>{project.initials}</span><span>Made by <strong>{project.author}</strong></span><ArrowRight size={14} /></div></div>
            </article>)}
          </div>
        )}
      </section>

      <section className="how-section" id="how-it-works">
        <div className="how-heading"><span className="section-kicker">FROM THOUGHT TO APP</span><h2>It starts with a sentence.</h2><p>No blank canvas, no complicated setup. Just a clear path from idea to something real.</p></div>
        <div className="steps-row">
          <div className="step-card"><span className="step-number">01</span><div className="step-icon"><Sparkles size={19} /></div><h3>Describe your idea</h3><p>Tell us what you want to make, in your own words.</p></div>
          <div className="step-connector"><span /></div>
          <div className="step-card"><span className="step-number">02</span><div className="step-icon"><Figma size={19} /></div><h3>Make it yours</h3><p>Shape the first draft until it feels just right.</p></div>
          <div className="step-connector"><span /></div>
          <div className="step-card"><span className="step-number">03</span><div className="step-icon"><Smartphone size={19} /></div><h3>Bring it to life</h3><p>Turn your concept into an app ready to share.</p></div>
        </div>
      </section>

      <footer className="site-footer"><a className="brand footer-brand" href="#top"><span className="brand-mark"><Command size={17} /></span><span>AppForge</span></a><span>Make room for your next big idea.</span><span className="footer-note">© 2025 AppForge</span></footer>

      {authOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAuthOpen(false); }}>
        <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
          <button className="modal-close" type="button" aria-label="Close sign in dialog" onClick={() => setAuthOpen(false)}><X size={18} /></button>
          <div className="modal-brand-mark"><Command size={21} /></div>
          <span className="section-kicker">WELCOME TO APPFORGE</span>
          <h2 id="auth-title">{createAccount ? 'Make it yours.' : 'Welcome back.'}</h2>
          <p className="modal-subtitle">{createAccount ? 'Create an account to save your ideas and projects.' : 'Sign in to pick up where your ideas left off.'}</p>
          <form className="auth-form" onSubmit={submitAuth}>
            {createAccount && <label>Your name<input name="name" type="text" autoComplete="name" placeholder="Alex Morgan" required /></label>}
            <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@example.com" required /></label>
            <label>Password<input name="password" type="password" autoComplete={createAccount ? 'new-password' : 'current-password'} placeholder="At least 8 characters" minLength={8} required /></label>
            {authError && <p className="auth-error" role="alert">{authError}</p>}
            <button className="auth-submit" type="submit" disabled={authBusy}>{authBusy ? 'Please wait…' : createAccount ? 'Create account' : 'Sign in'} <ArrowRight size={16} /></button>
          </form>
          <p className="auth-switch">{createAccount ? 'Already have an account?' : 'New to AppForge?'} <button type="button" onClick={() => { setCreateAccount((creating) => !creating); setAuthError(''); }}>{createAccount ? 'Sign in' : 'Create an account'}</button></p>
          <p className="auth-privacy"><LockKeyhole size={12} /> Your projects are private to you.</p>
        </section>
      </div>}
      {isPending && <span className="sr-only" aria-live="polite">Checking your sign-in status</span>}
      {authSuccess && <span className="sr-only" aria-live="polite">{authSuccess}</span>}
    </main>
  );
}

function ProjectArtwork({ tone }: { tone: string }) {
  return <div className={`project-artwork artwork--${tone}`} aria-hidden="true">
    <div className="artwork-window"><div className="artwork-window-top"><i /><i /><i /><span /></div><div className="artwork-content"><div className="artwork-sidebar"><b /><i /><i /><i /><i /></div><div className="artwork-main"><div className="artwork-heading"><span /><b /><i /></div><div className="artwork-hero-card"><span /><i /><i /></div><div className="artwork-cards"><i /><i /><i /></div></div></div></div>
    <div className="artwork-device"><div className="device-speaker" /><div className="device-screen"><span /><b /><i /><i /><div /></div></div>
  </div>;
}

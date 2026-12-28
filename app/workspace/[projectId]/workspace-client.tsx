'use client';

import Link from 'next/link';
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowUp,
  Boxes,
  Brush,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Cloud,
  Code2,
  CornerDownRight,
  Database,
  Expand,
  FileCode2,
  FileJson2,
  Folder,
  FolderOpen,
  GripVertical,
  HardDrive,
  Layers,
  KeyRound,
  Layout,
  Layers3,
  Mail,
  Move,
  MoreHorizontal,
  Palette,
  Pencil,
  QrCode,
  Server,
  Share2,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Square,
  Type,
  X,
  type LucideIcon,
} from 'lucide-react';
import { buildWorkspaceProjectFiles, type GeneratedAppBackendConfig } from '@/lib/generated-app-files';
import {
  DEFAULT_THEME_PACKAGE,
  type AppDataModel,
  type EditableElement,
  type EditableElementOverrides,
  type PlannedScreen,
  type ProjectAgentMessage,
  type ProjectAgentState,
} from '@/lib/project-agent-types';
import { CLOUDHIKE_SERVICES, type CloudHikeService } from '@/lib/cloudhike-services';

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
  | { action: 'confirm' }
  | { action: 'save-element'; screenId: string; elementId: string; overrides: EditableElementOverrides }
  | { action: 'edit-component'; screenId: string; elementId: string; message: string }
  | { action: 'edit-screen'; screenId: string; message: string };

type AgentEvent =
  | { type: 'heartbeat' }
  | { type: 'status'; status: ProjectAgentState['status']; message: string; screenId?: string }
  | { type: 'assistant-delta'; delta: string }
  | { type: 'screen-code-delta'; screenId: string; delta: string }
  | { type: 'state'; state: ProjectAgentState }
  | { type: 'error'; message: string };

type BackendSetup = {
  services: string[];
  status: string;
  dataModel?: AppDataModel | null;
  authUrl?: string | null;
  authPublishableKey?: string | null;
  apiBaseUrl?: string | null;
  runtimeError?: string | null;
};

const BACKEND_SERVICE_DETAILS: Record<CloudHikeService, { title: string; description: string; icon: LucideIcon }> = {
  postgres: { title: 'Postgres database', description: 'Store and query app data.', icon: Database },
  auth: { title: 'Authentication', description: 'Manage user accounts and sign-in.', icon: KeyRound },
  storage: { title: 'File storage', description: 'Store user uploads and app assets.', icon: HardDrive },
  redis: { title: 'Redis', description: 'Add fast caching and queues.', icon: Boxes },
  jobs: { title: 'Background jobs', description: 'Run work outside app requests.', icon: Server },
  email: { title: 'Email', description: 'Send transactional messages.', icon: Mail },
};

type InlineEditCategory = 'content' | 'style' | 'layout' | 'advanced';
type InlineEditPosition = { top: number; left: number };
type ElementSave = { screenId: string; elementId: string; overrides: EditableElementOverrides };
type ExpoPreviewStatus = 'idle' | 'unavailable' | 'starting' | 'ready' | 'error';
type ExpoPreview = { status: ExpoPreviewStatus; url: string | null; message: string };
type ImageEditRequest =
  | { action: 'replace'; file: File }
  | { action: 'generate'; prompt: string }
  | { action: 'transform'; prompt: string; operation: 'edit' | 'change-background'; sourceUrl: string };

const INLINE_EDIT_CATEGORIES: { id: InlineEditCategory; label: string; icon: LucideIcon }[] = [
  { id: 'content', label: 'Text', icon: Type },
  { id: 'style', label: 'Style', icon: Palette },
  { id: 'layout', label: 'Layout', icon: Layout },
  { id: 'advanced', label: 'More', icon: SlidersHorizontal },
];

function getElementOverrideStyle(overrides: EditableElementOverrides): CSSProperties {
  const hasFlexLayout = Boolean(overrides.flexDirection || overrides.alignItems);
  return {
    display: hasFlexLayout ? 'flex' : undefined,
    color: overrides.color,
    backgroundColor: overrides.backgroundColor,
    fontSize: overrides.fontSize,
    fontWeight: overrides.fontWeight,
    textAlign: overrides.textAlign,
    padding: overrides.padding,
    margin: overrides.margin,
    width: overrides.width,
    height: overrides.height,
    flexDirection: overrides.flexDirection,
    alignItems: overrides.alignItems,
    borderColor: overrides.borderColor,
    borderWidth: overrides.borderWidth,
    borderStyle: overrides.borderWidth ? 'solid' : undefined,
    borderRadius: overrides.borderRadius,
    opacity: overrides.opacity,
  };
}

function getEditPopoverPosition(target: HTMLElement): InlineEditPosition {
  const rect = target.getBoundingClientRect();
  const width = Math.min(360, window.innerWidth - 24);
  return {
    top: Math.max(12, Math.min(rect.bottom + 9, window.innerHeight - 470)),
    left: Math.max(12, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 12)),
  };
}

function toHexColor(value: string, fallback: string): string {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  const rgb = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?/i);
  if (!rgb) return fallback;
  if (rgb[4] !== undefined && Number(rgb[4]) === 0) return fallback;
  return `#${rgb.slice(1, 4).map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')}`;
}

function getComputedElementDefaults(target: HTMLElement): EditableElementOverrides {
  const styles = window.getComputedStyle(target);
  const fontWeight = styles.fontWeight as EditableElementOverrides['fontWeight'];
  const textAlign = styles.textAlign as EditableElementOverrides['textAlign'];
  const flexDirection = styles.flexDirection as EditableElementOverrides['flexDirection'];
  const alignItems = styles.alignItems as EditableElementOverrides['alignItems'];
  const numberValue = (value: string) => {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  return {
    color: toHexColor(styles.color, '#30362c'),
    backgroundColor: toHexColor(styles.backgroundColor, '#ffffff'),
    fontSize: numberValue(styles.fontSize),
    fontWeight: ['400', '500', '600', '700'].includes(fontWeight ?? '') ? fontWeight : '500',
    textAlign: ['left', 'center', 'right'].includes(textAlign ?? '') ? textAlign : 'left',
    padding: numberValue(styles.padding),
    margin: numberValue(styles.margin),
    width: numberValue(styles.width),
    height: numberValue(styles.height),
    flexDirection: ['row', 'column'].includes(flexDirection ?? '') ? flexDirection : 'column',
    alignItems: ['flex-start', 'center', 'flex-end'].includes(alignItems ?? '') ? alignItems : 'center',
    borderColor: toHexColor(styles.borderColor, '#dce4cd'),
    borderWidth: numberValue(styles.borderWidth),
    borderRadius: numberValue(styles.borderRadius),
    opacity: numberValue(styles.opacity),
  };
}

function isCloudHikeService(value: string): value is CloudHikeService {
  return CLOUDHIKE_SERVICES.some((service) => service === value);
}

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

type ScreenArtworkProps = {
  screen: PlannedScreen;
  projectTitle: string;
  editableElements?: EditableElement[];
  overrides?: Record<string, EditableElementOverrides>;
  editMode?: boolean;
  selectedElementId?: string | null;
  onSelectElement?: (element: EditableElement, target: HTMLElement) => void;
  navigationScreens?: PlannedScreen[];
  activeScreenId?: string;
  onNavigateScreen?: (screenId: string) => void;
};

function ScreenArtwork({
  screen,
  projectTitle,
  editableElements = [],
  overrides = {},
  editMode = false,
  selectedElementId,
  onSelectElement,
  navigationScreens = [],
  activeScreenId,
  onNavigateScreen,
}: ScreenArtworkProps) {
  const usedElementIds = new Set<string>();
  const findElement = (predicate: (element: EditableElement) => boolean) => {
    const element = editableElements.find((item) => !usedElementIds.has(item.id) && predicate(item));
    if (element) usedElementIds.add(element.id);
    return element;
  };
  const titleElement = findElement((element) => element.elementType === 'text' && /title|heading|header|name/i.test(`${element.id} ${element.label}`))
    ?? findElement((element) => element.elementType === 'text');
  const purposeElement = findElement((element) => element.elementType === 'text' && /subtitle|description|body|summary/i.test(`${element.id} ${element.label}`))
    ?? findElement((element) => element.elementType === 'text');
  const brandElement = findElement((element) => /brand|logo/i.test(`${element.id} ${element.label}`));
  const featureElement = findElement((element) => element.elementType === 'card' || element.elementType === 'container');
  const imageElement = findElement((element) => element.elementType === 'image');
  const buttonElement = findElement((element) => element.elementType === 'button');
  const inputElement = findElement((element) => element.elementType === 'input');
  const listElements = screen.keyFeatures.slice(0, 3).map(() => findElement((element) => element.elementType === 'text' || element.elementType === 'button'));

  function renderTarget(
    element: EditableElement | undefined,
    className: string,
    fallback: ReactNode,
    defaultStyle?: CSSProperties,
  ) {
    if (!element) return <div className={className} style={defaultStyle}>{fallback}</div>;
    const elementOverrides = overrides[element.id] ?? {};
    return (
      <div
        aria-label={editMode ? `Select ${element.label}` : undefined}
        aria-pressed={editMode ? selectedElementId === element.id : undefined}
        className={`${className}${editMode ? ' generated-art-editable' : ''}${editMode && selectedElementId === element.id ? ' generated-art-editable--selected' : ''}`}
        data-editable-element={element.id}
        onClick={editMode ? (event) => { event.stopPropagation(); onSelectElement?.(element, event.currentTarget); } : undefined}
        onKeyDown={editMode ? (event: KeyboardEvent<HTMLDivElement>) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelectElement?.(element, event.currentTarget);
          }
        } : undefined}
        role={editMode ? 'button' : undefined}
        style={{ ...defaultStyle, ...getElementOverrideStyle(elementOverrides) }}
        tabIndex={editMode ? 0 : undefined}
      >
        {element.elementType === 'image' && elementOverrides.imageUrl
          ? <img alt={element.label} className="generated-art-image-preview" src={elementOverrides.imageUrl} />
          : elementOverrides.text ?? fallback}
      </div>
    );
  }

  const remainingElements = editableElements.filter((element) => !usedElementIds.has(element.id));
  const featureImage = imageElement
    ? renderTarget(
      imageElement,
      `generated-art-feature-mark${overrides[imageElement.id]?.imageUrl ? ' generated-art-feature-mark--image' : ''}`,
      <Brush size={12} />,
    )
    : <span className="generated-art-feature-mark"><Layers3 size={12} /></span>;
  const renderExtraElement = (element: EditableElement) => {
    const elementOverrides = overrides[element.id] ?? {};
    const previewText = elementOverrides.text ?? element.label;
    const componentClass = `generated-art-extra generated-art-extra--${element.elementType}${element.elementType === 'image' && elementOverrides.imageUrl ? ' generated-art-extra--image-preview' : ''}`;
    return (
      <div
        aria-label={editMode ? `Select ${element.label}` : undefined}
        aria-pressed={editMode ? selectedElementId === element.id : undefined}
        className={`${componentClass}${editMode ? ' generated-art-editable' : ''}${editMode && selectedElementId === element.id ? ' generated-art-editable--selected' : ''}`}
        data-editable-element={element.id}
        key={element.id}
        onClick={editMode ? (event) => { event.stopPropagation(); onSelectElement?.(element, event.currentTarget); } : undefined}
        onKeyDown={editMode ? (event: KeyboardEvent<HTMLDivElement>) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelectElement?.(element, event.currentTarget);
          }
        } : undefined}
        role={editMode ? 'button' : undefined}
        style={getElementOverrideStyle(elementOverrides)}
        tabIndex={editMode ? 0 : undefined}
      >
        {element.elementType === 'image' && elementOverrides.imageUrl
          ? <img alt={element.label} className="generated-art-image-preview" src={elementOverrides.imageUrl} />
          : <>
            {element.elementType === 'input' && <span className="generated-art-input-indicator" />}
            {element.elementType === 'image' && <span className="generated-art-image-indicator"><Brush size={10} /></span>}
            <span>{previewText}</span>
          </>}
      </div>
    );
  };

  return (
    <div className="generated-screen-art">
      <div className="generated-art-status"><span>9:41</span><span>● ● ▰</span></div>
      {renderTarget(brandElement, 'generated-art-brand', <><span className="generated-art-mark"><Sparkles size={9} /></span>{projectTitle}</>)}
      {renderTarget(titleElement, 'generated-art-title', screen.name)}
      {renderTarget(purposeElement, 'generated-art-purpose', screen.purpose)}
      {renderTarget(featureElement, 'generated-art-feature', <>{featureImage}<span /><span /><span /></>)}
      <div className="generated-art-list">
        {screen.keyFeatures.slice(0, 3).map((feature, index) => (
          <div className="generated-art-list-item" key={`${screen.id}-${index}`}>
            <i />
            {renderTarget(listElements[index], 'generated-art-list-copy', feature)}
          </div>
        ))}
        {buttonElement && renderTarget(buttonElement, 'generated-art-action', buttonElement.label)}
        {inputElement && renderTarget(inputElement, 'generated-art-input', inputElement.label)}
        {remainingElements.map(renderExtraElement)}
      </div>
      <div aria-label="App screens" className="generated-art-tabs" role={navigationScreens.length ? 'tablist' : undefined}>
        {navigationScreens.length ? navigationScreens.map((navigationScreen, index) => (
          <button
            aria-label={`Open ${navigationScreen.name}`}
            aria-selected={activeScreenId === navigationScreen.id}
            className={activeScreenId === navigationScreen.id ? 'is-active' : ''}
            key={navigationScreen.id}
            onClick={() => onNavigateScreen?.(navigationScreen.id)}
            role="tab"
            title={navigationScreen.name}
            type="button"
          >{index + 1}</button>
        )) : <><span /><span /><span /><span /></>}
      </div>
    </div>
  );
}

function DevicePreview({
  screen,
  projectTitle,
  editableElements,
  overrides,
  editMode,
  selectedElementId,
  onSelectElement,
  navigationScreens,
  activeScreenId,
  onNavigateScreen,
}: ScreenArtworkProps) {
  return (
    <div className="device-frame">
      <div className="device-island" />
      <ScreenArtwork
        editMode={editMode}
        editableElements={editableElements}
        onSelectElement={onSelectElement}
        overrides={overrides}
        projectTitle={projectTitle}
        screen={screen}
        selectedElementId={selectedElementId}
        navigationScreens={navigationScreens}
        activeScreenId={activeScreenId}
        onNavigateScreen={onNavigateScreen}
      />
    </div>
  );
}

type InlineEditPopoverProps = {
  element: EditableElement;
  defaultText: string;
  defaults: EditableElementOverrides;
  overrides: EditableElementOverrides;
  position: InlineEditPosition;
  advanced: boolean;
  category: InlineEditCategory;
  onAdvancedChange: (advanced: boolean) => void;
  onCategoryChange: (category: InlineEditCategory) => void;
  onChange: (overrides: EditableElementOverrides) => void;
  onClose: () => void;
  onEditWithAI: () => void;
  imageUrl?: string;
  onImageAction: (request: ImageEditRequest) => Promise<string>;
};

function InlineEditPopover({
  element,
  defaultText,
  defaults,
  overrides,
  position,
  advanced,
  category,
  onAdvancedChange,
  onCategoryChange,
  onChange,
  onClose,
  onEditWithAI,
  imageUrl,
  onImageAction,
}: InlineEditPopoverProps) {
  const supportsText = ['text', 'button', 'input'].includes(element.elementType);
  const isImage = element.elementType === 'image';
  const [imageTool, setImageTool] = useState<'replace' | 'generate' | 'transform'>('replace');
  const [imagePrompt, setImagePrompt] = useState('');
  const [imageOperation, setImageOperation] = useState<'edit' | 'change-background'>('edit');
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState('');
  const runImageAction = async (request: ImageEditRequest) => {
    setImageBusy(true);
    setImageError('');
    try {
      const nextImageUrl = await onImageAction(request);
      onChange({ imageUrl: nextImageUrl });
    } catch (error) {
      setImageError(error instanceof Error ? error.message : 'ImageKit could not update this image.');
    } finally {
      setImageBusy(false);
    }
  };
  const updateNumber = (key: keyof EditableElementOverrides, value: string, min: number, max: number) => {
    const numericValue = Number(value);
    if (value === '' || !Number.isFinite(numericValue) || numericValue < min || numericValue > max) return;
    switch (key) {
      case 'fontSize': onChange({ fontSize: numericValue }); break;
      case 'padding': onChange({ padding: numericValue }); break;
      case 'margin': onChange({ margin: numericValue }); break;
      case 'width': onChange({ width: numericValue }); break;
      case 'height': onChange({ height: numericValue }); break;
      case 'borderWidth': onChange({ borderWidth: numericValue }); break;
      case 'borderRadius': onChange({ borderRadius: numericValue }); break;
      case 'opacity': onChange({ opacity: numericValue }); break;
      default: break;
    }
  };
  const textField = (
    <label className="inline-edit-field inline-edit-field--full">
      <span>Text</span>
      <input
        maxLength={500}
        onChange={(event) => onChange({ text: event.target.value })}
        placeholder={defaultText}
        type="text"
        value={overrides.text ?? defaultText}
      />
    </label>
  );
  const colorField = (key: 'color' | 'backgroundColor' | 'borderColor', label: string, fallback: string) => (
    <label className="inline-edit-color-field">
      <span>{label}</span>
      <span className="inline-edit-color-control">
        <input
          aria-label={label}
          onChange={(event) => {
            if (key === 'color') onChange({ color: event.target.value });
            else if (key === 'backgroundColor') onChange({ backgroundColor: event.target.value });
            else onChange({ borderColor: event.target.value });
          }}
          type="color"
          value={overrides[key] ?? defaults[key] ?? fallback}
        />
        <code>{overrides[key] ?? defaults[key] ?? fallback}</code>
      </span>
    </label>
  );
  const numberField = (
    key: keyof EditableElementOverrides,
    label: string,
    value: number | undefined,
    fallback: number,
    min: number,
    max: number,
  ) => (
    <label className="inline-edit-field">
      <span>{label}</span>
      <input
        max={max}
        min={min}
        onChange={(event) => updateNumber(key, event.target.value, min, max)}
        type="number"
        step={key === 'opacity' ? 0.05 : 1}
        value={value ?? fallback}
      />
    </label>
  );

  return (
    <section
      aria-label={`Edit ${element.label}`}
      className={`inline-edit-popover${advanced ? ' inline-edit-popover--advanced' : ''}`}
      onClick={(event) => event.stopPropagation()}
      role="dialog"
      style={{ top: position.top, left: position.left }}
    >
      <header className="inline-edit-header">
        <span className="inline-edit-element-icon"><Square size={14} /></span>
        <div className="inline-edit-title">
          <span className="panel-kicker">{advanced ? 'ADVANCED EDIT' : 'QUICK EDIT'}</span>
          <strong title={element.label}>{element.label}</strong>
        </div>
        <button aria-label="Close component editor" className="inline-edit-close" onClick={onClose} type="button"><X size={15} /></button>
      </header>
      <div className="inline-edit-mode-switch" role="group" aria-label="Editing mode">
        <button aria-pressed={!advanced} className={!advanced ? 'is-active' : ''} onClick={() => onAdvancedChange(false)} type="button"><Pencil size={12} /> Quick edit</button>
        <button aria-pressed={advanced} className={advanced ? 'is-active' : ''} onClick={() => onAdvancedChange(true)} type="button"><SlidersHorizontal size={12} /> Advanced edit</button>
      </div>
      {isImage && (
        <nav aria-label="Image editing actions" className="inline-edit-image-tools">
          {([
            ['replace', 'Replace image', Brush],
            ['generate', 'Generate with AI', Sparkles],
            ['transform', 'Transform image', Layers],
          ] as const).map(([tool, label, Icon]) => (
            <button
              aria-pressed={imageTool === tool}
              className={imageTool === tool ? 'is-active' : ''}
              key={tool}
              onClick={() => { setImageTool(tool); setImageError(''); }}
              type="button"
            ><Icon size={13} /><span>{label}</span></button>
          ))}
        </nav>
      )}
      {advanced && (
        <nav aria-label="Component properties" className="inline-edit-categories">
          {INLINE_EDIT_CATEGORIES.map(({ id, label, icon: Icon }) => (
            <button
              aria-pressed={category === id}
              className={category === id ? 'inline-edit-category is-active' : 'inline-edit-category'}
              key={id}
              onClick={() => onCategoryChange(id)}
              type="button"
            >
              <Icon size={13} /><span>{label}</span>
            </button>
          ))}
        </nav>
      )}
      <div className="inline-edit-properties">
        {isImage && (
          <section aria-label="ImageKit image editor" className="inline-edit-image-panel">
            <div className="inline-edit-image-current">
              <span className="panel-kicker">CURRENT IMAGE</span>
              {imageUrl
                ? <img alt={element.label} src={imageUrl} />
                : <div className="inline-edit-image-empty"><Brush size={15} /><span>No image attached yet</span></div>}
            </div>
            {imageTool === 'replace' ? (
              <label className="inline-edit-image-upload">
                <Brush size={14} />
                <span>Choose an image to upload to ImageKit</span>
                <small>JPEG, PNG, WebP, GIF, or AVIF · up to 8 MB</small>
                <input
                  accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                  disabled={imageBusy}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (file) void runImageAction({ action: 'replace', file });
                  }}
                  type="file"
                />
              </label>
            ) : (
              <div className="inline-edit-image-prompt">
                {imageTool === 'transform' && (
                  <div aria-label="Transformation type" className="inline-edit-image-operation" role="group">
                    <button
                      aria-pressed={imageOperation === 'edit'}
                      className={imageOperation === 'edit' ? 'is-active' : ''}
                      onClick={() => setImageOperation('edit')}
                      type="button"
                    >Edit image</button>
                    <button
                      aria-pressed={imageOperation === 'change-background'}
                      className={imageOperation === 'change-background' ? 'is-active' : ''}
                      onClick={() => setImageOperation('change-background')}
                      type="button"
                    >Change background</button>
                  </div>
                )}
                <label>
                  <span>{imageTool === 'generate' ? 'Describe the image to generate' : 'Describe how to transform this image'}</span>
                  <textarea
                    maxLength={600}
                    onChange={(event) => setImagePrompt(event.target.value)}
                    placeholder={imageTool === 'generate' ? 'A warm, editorial photo of…' : 'Make the lighting softer and…'}
                    value={imagePrompt}
                  />
                </label>
                {imageTool === 'transform' && !imageUrl && (
                  <small className="inline-edit-image-hint">Replace or generate an image before transforming it.</small>
                )}
                <button
                  className="inline-edit-image-submit"
                  disabled={imageBusy || imagePrompt.trim().length < 3 || (imageTool === 'transform' && !imageUrl)}
                  onClick={() => {
                    if (imageTool === 'generate') {
                      void runImageAction({ action: 'generate', prompt: imagePrompt.trim() });
                    } else if (imageUrl) {
                      void runImageAction({
                        action: 'transform',
                        prompt: imagePrompt.trim(),
                        operation: imageOperation,
                        sourceUrl: imageUrl,
                      });
                    }
                  }}
                  type="button"
                >{imageTool === 'generate' ? <><Sparkles size={13} /> Generate AI image</> : <><Layers size={13} /> Apply transformation</>}</button>
              </div>
            )}
            {imageBusy && <div className="inline-edit-image-status" role="status"><span className="agent-spinner" /> ImageKit is updating your image…</div>}
            {imageError && <p className="inline-edit-image-error" role="alert">{imageError}</p>}
          </section>
        )}
        {!advanced ? (
          isImage ? null : <>
            {supportsText && textField}
            <div className="inline-edit-field-row">
              {colorField('color', 'Text color', '#30362c')}
              {colorField('backgroundColor', 'Background', '#ffffff')}
            </div>
            {numberField('fontSize', 'Font size', overrides.fontSize ?? defaults.fontSize, 14, 8, 80)}
          </>
        ) : category === 'content' ? (
          isImage ? null : <>
            {supportsText && textField}
            <div className="inline-edit-property-section">
              <h3><Type size={13} /> Typography</h3>
              <div className="inline-edit-field-row">
                {numberField('fontSize', 'Font size', overrides.fontSize ?? defaults.fontSize, 14, 8, 80)}
                <label className="inline-edit-field">
                  <span>Weight</span>
                  <select onChange={(event) => onChange({ fontWeight: event.target.value as EditableElementOverrides['fontWeight'] })} value={overrides.fontWeight ?? defaults.fontWeight ?? '500'}>
                    <option value="400">Regular</option><option value="500">Medium</option><option value="600">Semibold</option><option value="700">Bold</option>
                  </select>
                </label>
              </div>
              <div aria-label="Text alignment" className="inline-edit-align-options" role="group">
                {([
                  ['left', AlignLeft],
                  ['center', AlignCenter],
                  ['right', AlignRight],
                ] as const).map(([align, Icon]) => (
                  <button
                    aria-label={`Align ${align}`}
                    aria-pressed={(overrides.textAlign ?? defaults.textAlign ?? 'left') === align}
                    className={(overrides.textAlign ?? defaults.textAlign ?? 'left') === align ? 'is-active' : ''}
                    key={align}
                    onClick={() => onChange({ textAlign: align })}
                    type="button"
                  ><Icon size={14} /></button>
                ))}
              </div>
            </div>
          </>
        ) : category === 'style' ? (
          <>
            <div className="inline-edit-property-section">
              <h3><Brush size={13} /> Colors &amp; background</h3>
              <div className="inline-edit-color-list">
                {colorField('color', 'Text color', '#30362c')}
                {colorField('backgroundColor', 'Background', '#ffffff')}
              </div>
            </div>
            {!isImage && <div className="inline-edit-property-section">
              <h3><Type size={13} /> Typography</h3>
              <div className="inline-edit-field-row">
                {numberField('fontSize', 'Font size', overrides.fontSize ?? defaults.fontSize, 14, 8, 80)}
                <label className="inline-edit-field">
                  <span>Weight</span>
                  <select onChange={(event) => onChange({ fontWeight: event.target.value as EditableElementOverrides['fontWeight'] })} value={overrides.fontWeight ?? defaults.fontWeight ?? '500'}>
                    <option value="400">Regular</option><option value="500">Medium</option><option value="600">Semibold</option><option value="700">Bold</option>
                  </select>
                </label>
              </div>
              <div aria-label="Text alignment" className="inline-edit-align-options" role="group">
                {([
                  ['left', AlignLeft],
                  ['center', AlignCenter],
                  ['right', AlignRight],
                ] as const).map(([align, Icon]) => (
                  <button
                    aria-label={`Align ${align}`}
                    aria-pressed={(overrides.textAlign ?? defaults.textAlign ?? 'left') === align}
                    className={(overrides.textAlign ?? defaults.textAlign ?? 'left') === align ? 'is-active' : ''}
                    key={align}
                    onClick={() => onChange({ textAlign: align })}
                    type="button"
                  ><Icon size={14} /></button>
                ))}
              </div>
            </div>}
          </>
        ) : category === 'layout' ? (
          <>
            <div className="inline-edit-property-section">
              <h3><Move size={13} /> Spacing</h3>
              <div className="inline-edit-field-row">
                {numberField('padding', 'Padding', overrides.padding ?? defaults.padding, 8, 0, 100)}
                {numberField('margin', 'Margin', overrides.margin ?? defaults.margin, 0, 0, 100)}
              </div>
            </div>
            <div className="inline-edit-property-section">
              <h3><Expand size={13} /> Size</h3>
              <div className="inline-edit-field-row">
                {numberField('width', 'Width', overrides.width ?? defaults.width, 150, 1, 1000)}
                {numberField('height', 'Height', overrides.height ?? defaults.height, 40, 1, 1000)}
              </div>
            </div>
            <div className="inline-edit-property-section">
              <h3><Columns3 size={13} /> Arrangement</h3>
              <div className="inline-edit-field-row">
                <label className="inline-edit-field">
                  <span>Direction</span>
                  <select onChange={(event) => onChange({ flexDirection: event.target.value as EditableElementOverrides['flexDirection'] })} value={overrides.flexDirection ?? defaults.flexDirection ?? 'column'}>
                    <option value="column">Vertical</option><option value="row">Horizontal</option>
                  </select>
                </label>
                <label className="inline-edit-field">
                  <span>Alignment</span>
                  <select onChange={(event) => onChange({ alignItems: event.target.value as EditableElementOverrides['alignItems'] })} value={overrides.alignItems ?? defaults.alignItems ?? 'center'}>
                    <option value="flex-start">Start</option><option value="center">Center</option><option value="flex-end">End</option>
                  </select>
                </label>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="inline-edit-property-section">
              <h3><Square size={13} /> Borders</h3>
              <div className="inline-edit-color-list">{colorField('borderColor', 'Border color', '#dce4cd')}</div>
              <div className="inline-edit-field-row">
                {numberField('borderWidth', 'Border width', overrides.borderWidth ?? defaults.borderWidth, 0, 0, 20)}
                {numberField('borderRadius', 'Corner radius', overrides.borderRadius ?? defaults.borderRadius, 8, 0, 120)}
              </div>
            </div>
            <div className="inline-edit-property-section">
              <h3><Layers size={13} /> Component settings</h3>
              {numberField('opacity', 'Opacity', overrides.opacity ?? defaults.opacity, 1, 0, 1)}
            </div>
          </>
        )}
      </div>
      <footer className="inline-edit-footer">
        <button className="inline-edit-ai-button" onClick={onEditWithAI} type="button"><Sparkles size={13} /> Edit with AI <CornerDownRight size={12} /></button>
      </footer>
    </section>
  );
}

export default function WorkspaceClient({ projectId, projectTitle, projectPrompt, userName }: WorkspaceClientProps) {
  const [activeTab, setActiveTab] = useState<'preview' | 'code'>('preview');
  const [activeFile, setActiveFile] = useState('App.tsx');
  const [selectedScreen, setSelectedScreen] = useState('');
  const [activeThemeId, setActiveThemeId] = useState(DEFAULT_THEME_PACKAGE.defaultThemeId);
  const [draggedScreen, setDraggedScreen] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [expoPreview, setExpoPreview] = useState<ExpoPreview>({
    status: 'idle',
    url: null,
    message: 'Start an Expo Go preview to test this app on a device.',
  });
  const [showBackendDialog, setShowBackendDialog] = useState(false);
  const [backendConnected, setBackendConnected] = useState(false);
  const [backendSetup, setBackendSetup] = useState<BackendSetup | null>(null);
  const [backendServices, setBackendServices] = useState<CloudHikeService[]>(['postgres', 'auth', 'storage']);
  const [backendWorking, setBackendWorking] = useState(false);
  const [backendError, setBackendError] = useState('');
  const [headerNotice, setHeaderNotice] = useState('');
  const [agentState, setAgentState] = useState<ProjectAgentState | null>(null);
  const [agentLoaded, setAgentLoaded] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [composerText, setComposerText] = useState('');
  const [editMode, setEditMode] = useState(false);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [selectedElementText, setSelectedElementText] = useState('');
  const [selectedElementDefaults, setSelectedElementDefaults] = useState<EditableElementOverrides>({});
  const [editPopoverPosition, setEditPopoverPosition] = useState<InlineEditPosition | null>(null);
  const [advancedEdit, setAdvancedEdit] = useState(false);
  const [activeEditCategory, setActiveEditCategory] = useState<InlineEditCategory>('content');
  const [elementSaving, setElementSaving] = useState(false);
  const [liveAssistantText, setLiveAssistantText] = useState('');
  const [liveCode, setLiveCode] = useState('');
  const [liveCodeScreenId, setLiveCodeScreenId] = useState('');
  const [progressMessage, setProgressMessage] = useState('');
  const [agentError, setAgentError] = useState('');
  const initializedProject = useRef<string | null>(null);
  const automaticScreenIndex = useRef<number | null>(null);
  const exportMenuRef = useRef<HTMLDetailsElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const editTargetRef = useRef<HTMLElement | null>(null);
  const pendingElementSaves = useRef(new Map<string, ElementSave>());
  const elementSaveTimer = useRef<number | null>(null);
  const elementSaveInFlight = useRef(false);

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
  const selectedEditableElement = selectedGeneratedScreen?.editableElements?.find((element) => element.id === selectedElementId) ?? null;
  const selectedElementOverrides = agentState?.elementOverrides?.[activeScreenId]?.[selectedElementId ?? ''] ?? {};
  const generatedBackendConfig: GeneratedAppBackendConfig | undefined = (
    backendSetup?.status === 'ready'
    && backendSetup.dataModel
    && backendSetup.authUrl
    && backendSetup.authPublishableKey
    && backendSetup.apiBaseUrl
  ) ? {
    projectId,
    dataModel: backendSetup.dataModel,
    authUrl: backendSetup.authUrl,
    authPublishableKey: backendSetup.authPublishableKey,
    apiBaseUrl: backendSetup.apiBaseUrl,
  } : undefined;
  const projectFiles = buildWorkspaceProjectFiles(screens, generatedScreens, themePackage, projectTitle, generatedBackendConfig);
  const activeProjectFile = projectFiles.find((file) => file.path === activeFile);
  const activeCodeScreenId = screens.find((screen) => `screens/${screen.id}.tsx` === activeFile)?.id;
  const visibleCode = liveCodeScreenId === activeCodeScreenId && liveCode
    ? liveCode
    : activeProjectFile?.content;
  const initial = userName.trim().charAt(0).toUpperCase() || 'A';
  const backendBadgeText = !backendSetup
    ? 'CloudHike Account Connected'
    : backendSetup.status === 'ready'
      ? 'CloudHike Backend Connected'
      : backendSetup.status === 'failed'
        ? 'CloudHike Setup Needs Attention'
        : 'CloudHike Backend Provisioning';

  useEffect(() => {
    if (!themePackage.themes.some((theme) => theme.id === activeThemeId)) {
      setActiveThemeId(themePackage.defaultThemeId);
    }
  }, [activeThemeId, themePackage]);

  const flushElementSaves = useCallback(async () => {
    if (elementSaveInFlight.current || !pendingElementSaves.current.size) return;
    const batch = [...pendingElementSaves.current.entries()];
    pendingElementSaves.current.clear();
    elementSaveInFlight.current = true;
    setElementSaving(true);
    let failed = false;
    try {
      for (const [, save] of batch) {
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/agent`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'save-element', ...save }),
        });
        const payload = await response.json() as { state?: ProjectAgentState | null; error?: string };
        if (!response.ok || !payload.state) throw new Error(payload.error || 'Could not save the component changes.');
        setAgentState((current) => current
          ? { ...payload.state!, elementOverrides: current.elementOverrides ?? payload.state?.elementOverrides }
          : payload.state ?? null);
      }
    } catch (error) {
      failed = true;
      for (const [key, save] of batch) {
        const newerSave = pendingElementSaves.current.get(key);
        pendingElementSaves.current.set(key, {
          ...save,
          overrides: { ...save.overrides, ...newerSave?.overrides },
        });
      }
      setAgentError(error instanceof Error ? error.message : 'Could not save the component changes.');
    } finally {
      elementSaveInFlight.current = false;
      setElementSaving(false);
      if (!failed && pendingElementSaves.current.size) {
        elementSaveTimer.current = window.setTimeout(() => void flushElementSaves(), 0);
      }
    }
  }, [projectId]);

  const updateElementOverrides = useCallback((screenId: string, elementId: string, changes: EditableElementOverrides) => {
    const normalizedChanges = changes.flexDirection || changes.alignItems
      ? {
        flexDirection: changes.flexDirection ?? selectedElementDefaults.flexDirection ?? 'column',
        alignItems: changes.alignItems ?? selectedElementDefaults.alignItems ?? 'center',
        ...changes,
      }
      : changes;
    setAgentError('');
    setAgentState((current) => current ? {
      ...current,
      elementOverrides: {
        ...current.elementOverrides,
        [screenId]: {
          ...current.elementOverrides?.[screenId],
          [elementId]: {
            ...current.elementOverrides?.[screenId]?.[elementId],
            ...normalizedChanges,
          },
        },
      },
    } : current);
    const key = `${screenId}:${elementId}`;
    const queued = pendingElementSaves.current.get(key);
    pendingElementSaves.current.set(key, {
      screenId,
      elementId,
      overrides: { ...queued?.overrides, ...normalizedChanges },
    });
    if (elementSaveTimer.current !== null) window.clearTimeout(elementSaveTimer.current);
    elementSaveTimer.current = window.setTimeout(() => void flushElementSaves(), 350);
  }, [flushElementSaves, selectedElementDefaults]);

  const performImageAction = useCallback(async (
    screenId: string,
    elementId: string,
    imageAction: ImageEditRequest,
  ) => {
    const formData = new FormData();
    formData.append('action', imageAction.action);
    formData.append('screenId', screenId);
    formData.append('elementId', elementId);
    if (imageAction.action === 'replace') {
      formData.append('file', imageAction.file);
    } else {
      formData.append('prompt', imageAction.prompt);
      if (imageAction.action === 'transform') {
        formData.append('operation', imageAction.operation);
        formData.append('sourceUrl', imageAction.sourceUrl);
      }
    }

    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/images`, {
      method: 'POST',
      credentials: 'same-origin',
      body: formData,
    });
    const payload = await response.json().catch(() => null) as { imageUrl?: string; error?: string } | null;
    if (!response.ok || !payload?.imageUrl) {
      throw new Error(payload?.error || 'ImageKit could not update this image.');
    }
    return payload.imageUrl;
  }, [projectId]);

  const requestExpoPreview = useCallback(async (action?: 'start' | 'sync' | 'stop') => {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/expo-preview`, {
      method: action ? 'POST' : 'GET',
      credentials: 'same-origin',
      ...(action ? {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      } : { cache: 'no-store' as RequestCache }),
    });
    const payload = await response.json() as {
      status?: ExpoPreviewStatus;
      url?: string | null;
      message?: string;
      error?: string;
    };
    if (!payload.status || !payload.message) {
      throw new Error(payload.error || 'Could not load the Expo preview status.');
    }
    const nextPreview: ExpoPreview = {
      status: payload.status,
      url: payload.url ?? null,
      message: payload.message,
    };
    setExpoPreview(nextPreview);
    return nextPreview;
  }, [projectId]);

  useEffect(() => {
    if (!showQr || expoPreview.status !== 'starting') return;
    const poll = () => {
      void requestExpoPreview().catch((error: unknown) => {
        setExpoPreview({
          status: 'error',
          url: null,
          message: error instanceof Error ? error.message : 'Could not load the Expo preview status.',
        });
      });
    };
    const timer = window.setInterval(poll, 2000);
    return () => window.clearInterval(timer);
  }, [expoPreview.status, requestExpoPreview, showQr]);

  useEffect(() => {
    if (
      agentState?.status !== 'completed'
      || elementSaving
      || !['starting', 'ready'].includes(expoPreview.status)
    ) return;
    const timer = window.setTimeout(() => {
      void requestExpoPreview('sync').catch((error: unknown) => {
        setExpoPreview({
          status: 'error',
          url: null,
          message: error instanceof Error ? error.message : 'Could not update the running Expo preview.',
        });
      });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [agentState, elementSaving, expoPreview.status, requestExpoPreview]);

  useEffect(() => () => {
    if (elementSaveTimer.current !== null) window.clearTimeout(elementSaveTimer.current);
  }, []);

  useEffect(() => {
    if (!editPopoverPosition) return;
    const reposition = () => {
      if (editTargetRef.current?.isConnected) {
        setEditPopoverPosition(getEditPopoverPosition(editTargetRef.current));
      } else {
        setEditPopoverPosition(null);
      }
    };
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [editPopoverPosition]);

  const loadBackendStatus = useCallback(async (isCurrent: () => boolean = () => true) => {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/backend`, {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const payload = await response.json() as { connected?: boolean; setup?: BackendSetup | null; error?: string };
    if (!response.ok) throw new Error(payload.error || 'Could not load CloudHike backend status.');
    if (!isCurrent()) return;
    setBackendError(payload.setup?.runtimeError ?? '');
    setBackendConnected(Boolean(payload.connected));
    setBackendSetup(payload.setup ?? null);
    if (payload.setup?.services.length) setBackendServices(payload.setup.services.filter(isCloudHikeService));
  }, [projectId]);

  useEffect(() => {
    let active = true;
    void loadBackendStatus(() => active).catch((error: unknown) => {
      if (active) setBackendError(error instanceof Error ? error.message : 'Could not load CloudHike backend status.');
    });
    return () => { active = false; };
  }, [loadBackendStatus]);

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get('backend');
    if (result === 'connected') setHeaderNotice('CloudHike account connected.');
    if (result === 'error') setHeaderNotice('CloudHike connection was not completed. Please try again.');
  }, []);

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

  function selectEditableElement(element: EditableElement, target: HTMLElement) {
    editTargetRef.current = target;
    setSelectedElementId(element.id);
    setSelectedElementText(target.textContent?.trim() || element.label);
    setSelectedElementDefaults(getComputedElementDefaults(target));
    setEditPopoverPosition(getEditPopoverPosition(target));
    setAdvancedEdit(false);
    setActiveEditCategory('content');
  }

  function closeInlineEditor() {
    editTargetRef.current = null;
    setSelectedElementId(null);
    setSelectedElementText('');
    setSelectedElementDefaults({});
    setEditPopoverPosition(null);
    setAdvancedEdit(false);
  }

  function navigateToScreen(screenId: string) {
    if (!screens.some((screen) => screen.id === screenId)) return;
    if (activeScreenId !== screenId) closeInlineEditor();
    setSelectedScreen(screenId);
    setActiveFile(`screens/${screenId}.tsx`);
  }

  function stepPreviewScreen(offset: number) {
    if (screens.length < 2) return;
    const currentIndex = screens.findIndex((screen) => screen.id === activeScreenId);
    const nextIndex = (currentIndex + offset + screens.length) % screens.length;
    navigateToScreen(screens[nextIndex].id);
  }

  function focusChatForAiEdit() {
    setEditPopoverPosition(null);
    window.requestAnimationFrame(() => composerRef.current?.focus());
  }

  function submitChatMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = composerText.trim();
    const inlineEditElement = editMode && agentState?.status === 'completed' ? selectedEditableElement : null;
    const canEditSelectedScreen = agentState?.status === 'completed' && selectedGeneratedScreen;
    if (!message || isWorking || (!canEditSelectedScreen && agentState?.status !== 'awaiting_confirmation')) return;
    setComposerText('');
    if (canEditSelectedScreen && selectedScreenData) {
      if (inlineEditElement) {
        void runAgentAction({
          action: 'edit-component',
          screenId: selectedScreenData.id,
          elementId: inlineEditElement.id,
          message,
        });
      } else {
        void runAgentAction({ action: 'edit-screen', screenId: selectedScreenData.id, message });
      }
      return;
    }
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

  async function copyWorkspaceLink() {
    try {
      const shareUrl = new URL(window.location.href);
      shareUrl.searchParams.delete('backend');
      await navigator.clipboard.writeText(shareUrl.toString());
      setHeaderNotice('Workspace link copied.');
    } catch {
      setHeaderNotice('Could not copy the workspace link. Check your browser permissions.');
    } finally {
      if (exportMenuRef.current) exportMenuRef.current.open = false;
    }
  }

  function exportProjectFiles() {
    const files = projectFiles
      .filter((file) => file.type !== 'folder')
      .map(({ path, content }) => ({ path, content }));
    const blob = new Blob([JSON.stringify({ project: projectTitle, files }, null, 2)], { type: 'application/json' });
    const objectUrl = URL.createObjectURL(blob);
    const downloadLink = document.createElement('a');
    downloadLink.href = objectUrl;
    downloadLink.download = `${projectTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'appforge-project'}.json`;
    downloadLink.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    setHeaderNotice('Project source exported as JSON.');
    if (exportMenuRef.current) exportMenuRef.current.open = false;
  }

  async function provisionBackend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBackendWorking(true);
    setBackendError('');
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/backend/provision`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ services: backendServices }),
      });
      const payload = await response.json() as { services?: string[]; status?: string; error?: string };
      if (!response.ok) throw new Error(payload.error || 'CloudHike backend setup could not be completed.');
      setBackendSetup({ services: payload.services ?? backendServices, status: payload.status ?? 'provisioning' });
      if (payload.services) setBackendServices(payload.services.filter(isCloudHikeService));
      setHeaderNotice('CloudHike backend setup updated.');
      try {
        await loadBackendStatus();
      } catch (error) {
        setBackendError(error instanceof Error ? error.message : 'CloudHike services were configured, but their status could not be refreshed.');
      }
    } catch (error) {
      setBackendSetup((current) => current ? { ...current, status: 'failed' } : current);
      setBackendError(error instanceof Error ? error.message : 'CloudHike backend setup could not be completed.');
    } finally {
      setBackendWorking(false);
    }
  }

  function toggleBackendService(service: CloudHikeService) {
    setBackendServices((current) => current.includes(service)
      ? current.filter((item) => item !== service)
      : [...current, service]);
  }

  const canRevisePlan = agentState?.status === 'awaiting_confirmation';
  const canScreenChatEdit = agentState?.status === 'completed' && Boolean(selectedGeneratedScreen);
  const canInlineEdit = canScreenChatEdit && editMode && Boolean(selectedEditableElement);
  const composerEnabled = canRevisePlan || canScreenChatEdit;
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
          {backendConnected && <span aria-label={backendBadgeText} className={`backend-connected-badge${backendSetup?.status === 'failed' ? ' backend-connected-badge--error' : ''}`} title={backendBadgeText}>{backendSetup?.status === 'failed' ? <X size={13} /> : <CheckCircle2 size={13} />}<span>{backendBadgeText}</span></span>}
          <span className="workspace-save-status"><span />{elementSaving || pendingElementSaves.current.size ? 'Saving edits…' : 'Saved'}</span>
          {backendConnected ? (
            <button className="workspace-action workspace-action--backend" onClick={() => { closeInlineEditor(); setShowBackendDialog(true); }} type="button"><Cloud size={15} /><span>Backend</span></button>
          ) : (
            <form action="/api/cloudhike/connect" className="workspace-connect-form" method="post">
              <input name="projectId" type="hidden" value={projectId} />
              <button className="workspace-action workspace-action--backend" type="submit"><Cloud size={15} /><span>Connect Backend</span></button>
            </form>
          )}
          <details className="workspace-export-menu" ref={exportMenuRef}>
            <summary className="workspace-action workspace-action--export"><ArrowDownToLine size={15} /><span>Export</span><ChevronDown size={13} /></summary>
            <div className="workspace-export-menu-items" role="menu">
              <button onClick={() => void copyWorkspaceLink()} role="menuitem" type="button"><Share2 size={14} /><span><strong>Share workspace</strong><small>Copy the workspace link</small></span></button>
              <button onClick={exportProjectFiles} role="menuitem" type="button"><ArrowDownToLine size={14} /><span><strong>Export source</strong><small>Download generated files as JSON</small></span></button>
            </div>
          </details>
          <button className="workspace-user-avatar" type="button" aria-label={`Account for ${userName}`}>{initial}</button>
        </div>
      </header>
      {headerNotice && <div aria-live="polite" className="workspace-header-notice" role="status">{headerNotice}<button aria-label="Dismiss message" onClick={() => setHeaderNotice('')} type="button"><X size={12} /></button></div>}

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
          <form className={`chat-composer${!composerEnabled ? ' chat-composer--locked' : ''}`} onSubmit={submitChatMessage}>
            {canScreenChatEdit && selectedScreenData && (
              <div className="inline-edit-chat-context">
                <Sparkles size={12} />
                <span>{canInlineEdit && selectedEditableElement ? <>Editing <strong>{selectedEditableElement.label}</strong> on {selectedScreenData.name}</> : <>Screen target: <strong>{selectedScreenData.name}</strong></>}</span>
                {canInlineEdit && <button aria-label="Clear component selection" onClick={closeInlineEditor} type="button"><X size={12} /></button>}
              </div>
            )}
            <textarea
              aria-label={canInlineEdit ? `Instructions for ${selectedEditableElement?.label}` : canScreenChatEdit ? `Instructions for ${selectedScreenData?.name}` : 'Message the AI assistant'}
              disabled={!composerEnabled || isWorking}
              onChange={(event) => setComposerText(event.target.value)}
              placeholder={canInlineEdit ? `Describe a change to ${selectedEditableElement?.label}…` : canScreenChatEdit ? `Ask for a change to ${selectedScreenData?.name}…` : canRevisePlan ? 'Ask for a change to the plan…' : 'You can request changes after the plan is ready.'}
              ref={composerRef}
              rows={3}
              value={composerText}
            />
            <div className="composer-footer">
              <span className="composer-hint">{canInlineEdit ? 'AI will update this selected component' : canScreenChatEdit ? 'AI will update the selected screen' : canRevisePlan ? 'Your feedback updates the plan' : 'The agent will ask before generating'}</span>
              <button className="send-button" disabled={!composerEnabled || isWorking || !composerText.trim()} type="submit" aria-label="Send message"><ArrowUp size={16} /></button>
            </div>
          </form>
          <div className="chat-footer-note"><span className={`online-dot${isWorking || isPlanning || isGenerating ? ' online-dot--working' : ''}`} />{isGenerating ? 'Generating screens one by one' : isPlanning ? 'Updating your app plan' : canRevisePlan ? 'Review your plan or ask for changes' : agentState?.status === 'completed' ? 'Chat with AI to update the selected screen' : agentState?.status === 'failed' ? 'The last step needs a retry' : 'AppForge is preparing your plan'}</div>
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
                  onClick={() => navigateToScreen(screen.id)}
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
            <div className="preview-topbar-actions">
              <button
                className="preview-scan-button"
                disabled={agentState?.status !== 'completed'}
                onClick={() => {
                  closeInlineEditor();
                  setShowQr(true);
                  setExpoPreview({ status: 'starting', url: null, message: 'Starting your Expo Go preview…' });
                  void requestExpoPreview('start').catch((error: unknown) => {
                    setExpoPreview({
                      status: 'error',
                      url: null,
                      message: error instanceof Error ? error.message : 'Could not start the Expo preview.',
                    });
                  });
                }}
                title={agentState?.status === 'completed' ? 'Open a live Expo Go preview' : 'Generate all screens before testing on a device'}
                type="button"
              ><QrCode size={14} /> Scan QR Code</button>
              <button className="preview-device-select" type="button"><Smartphone size={14} /> iPhone 16 <ChevronDown size={13} /></button>
            </div>
          </div>
          <div className="preview-tabs" role="tablist" aria-label="Preview mode">
            <button aria-selected={activeTab === 'preview'} className={activeTab === 'preview' ? 'preview-tab is-active' : 'preview-tab'} onClick={() => setActiveTab('preview')} role="tab" type="button"><Smartphone size={14} /> App Preview</button>
            <button aria-selected={activeTab === 'code'} className={activeTab === 'code' ? 'preview-tab is-active' : 'preview-tab'} onClick={() => { closeInlineEditor(); setActiveTab('code'); }} role="tab" type="button"><Code2 size={14} /> Code</button>
          </div>

          {activeTab === 'preview' ? (
            <div className="preview-content" role="tabpanel">
              <div className="preview-stage">
                <div className="preview-stage-top">
                  <span className="preview-stage-label"><span /> {selectedGeneratedScreen ? 'Screen generated' : 'Screen concept'}</span>
                  <div className="preview-stage-actions">
                    {selectedGeneratedScreen?.editableElements?.length ? (
                      <button
                        aria-pressed={editMode}
                        className={`preview-edit-toggle${editMode ? ' is-active' : ''}`}
                        disabled={agentState?.status !== 'completed'}
                        onClick={() => {
                          const nextEditMode = !editMode;
                          setEditMode(nextEditMode);
                          if (!nextEditMode) closeInlineEditor();
                        }}
                        title={agentState?.status === 'completed' ? (editMode ? 'Exit edit mode' : 'Edit this screen') : 'Editing will be available when generation is complete'}
                        type="button"
                      ><Pencil size={12} /><span>{editMode ? 'Done' : 'Edit'}</span></button>
                    ) : null}
                    <button className="preview-refresh" type="button" aria-label="Preview options"><MoreHorizontal size={17} /></button>
                  </div>
                </div>
                {selectedScreenData ? <DevicePreview
                  activeScreenId={activeScreenId}
                  editMode={editMode}
                  editableElements={selectedGeneratedScreen?.editableElements}
                  onSelectElement={selectEditableElement}
                  onNavigateScreen={navigateToScreen}
                  navigationScreens={screens}
                  overrides={agentState?.elementOverrides?.[activeScreenId]}
                  projectTitle={projectTitle}
                  screen={selectedScreenData}
                  selectedElementId={selectedElementId}
                /> : (
                  <div className="device-empty"><Smartphone size={25} /><strong>App preview</strong><span>Your planned screens will appear here.</span></div>
                )}
                {selectedScreenData && screens.length > 1 && (
                  <div aria-label="Preview screen navigation" className="preview-screen-switcher">
                    <button aria-label="Previous screen" onClick={() => stepPreviewScreen(-1)} type="button"><ChevronLeft size={15} /></button>
                    <span><strong>{selectedScreenData.name}</strong><small>{screens.findIndex((screen) => screen.id === activeScreenId) + 1} of {screens.length} screens</small></span>
                    <button aria-label="Next screen" onClick={() => stepPreviewScreen(1)} type="button"><ChevronRight size={15} /></button>
                  </div>
                )}
                <div className="preview-caption"><span className="preview-build-dot" />{selectedGeneratedScreen ? 'Generated screen' : selectedScreenData ? 'Plan preview' : 'Waiting for screen plan'}{selectedScreenData && <> <span className="preview-divider">·</span> {selectedScreenData.name}</>}</div>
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
                            if (file.screenId) navigateToScreen(file.screenId);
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
          <div className="preview-bottom-bar">
            <span>
              <span className={`bottom-ready-dot${expoPreview.status === 'ready' ? ' is-ready' : expoPreview.status === 'error' || expoPreview.status === 'unavailable' ? ' has-error' : ''}`} />
              {expoPreview.status === 'ready' ? 'Expo Go preview ready' : expoPreview.status === 'starting' ? 'Starting Expo Go preview' : expoPreview.status === 'error' || expoPreview.status === 'unavailable' ? 'Expo Go preview unavailable' : 'Expo Go preview not started'}
            </span>
            {expoPreview.status === 'ready' && <button onClick={() => setShowQr(true)} type="button">Show QR code <QrCode size={12} /></button>}
          </div>
        </aside>
      </div>

      {editPopoverPosition && selectedEditableElement && typeof document !== 'undefined' && createPortal(
        <InlineEditPopover
          key={`${activeScreenId}:${selectedEditableElement.id}`}
          advanced={advancedEdit}
          category={activeEditCategory}
          defaultText={selectedElementText || selectedEditableElement.label}
          defaults={selectedElementDefaults}
          element={selectedEditableElement}
          onAdvancedChange={setAdvancedEdit}
          onCategoryChange={setActiveEditCategory}
          onChange={(changes) => updateElementOverrides(activeScreenId, selectedEditableElement.id, changes)}
          onClose={closeInlineEditor}
          onEditWithAI={focusChatForAiEdit}
          imageUrl={selectedElementOverrides.imageUrl}
          onImageAction={(imageAction) => performImageAction(activeScreenId, selectedEditableElement.id, imageAction)}
          overrides={selectedElementOverrides}
          position={editPopoverPosition}
        />,
        document.body,
      )}
      {showQr && (
        <div className="qr-overlay" onClick={() => setShowQr(false)}>
          <section aria-labelledby="qr-dialog-title" aria-modal="true" className="qr-dialog" onClick={(event) => event.stopPropagation()} role="dialog">
            <button aria-label="Close QR code dialog" className="qr-close" onClick={() => setShowQr(false)} type="button"><X size={18} /></button>
            <span className="qr-dialog-icon"><QrCode size={21} /></span>
            <span className="panel-kicker">TEST ON YOUR DEVICE</span>
            <h2 id="qr-dialog-title">Open in Expo Go</h2>
            <p>{expoPreview.status === 'ready'
              ? 'Scan this code with Expo Go. Changes made in AppForge sync to the running app automatically.'
              : 'AppForge will show a device-ready QR code once the Expo preview server is running.'}</p>
            {expoPreview.status === 'ready' && expoPreview.url
              ? <QRCodeSVG aria-label="Expo Go preview QR code" className="qr-code" includeMargin level="M" size={184} value={expoPreview.url} />
              : <div className={`qr-preview-state${expoPreview.status === 'error' || expoPreview.status === 'unavailable' ? ' is-error' : ''}`} role="status">
                {expoPreview.status === 'starting' && <span className="agent-spinner" />}
                <span>{expoPreview.message}</span>
              </div>}
            {expoPreview.url && <code className="qr-preview-url">{expoPreview.url}</code>}
            <span className={`qr-note${expoPreview.status === 'error' || expoPreview.status === 'unavailable' ? ' is-error' : ''}`}>
              <span className="expo-status-dot" /> {expoPreview.status === 'ready' ? 'Connected to the Expo tunnel' : expoPreview.status === 'starting' ? 'Starting Metro and its device tunnel' : expoPreview.status === 'idle' ? 'Preview stopped' : 'Setup needs attention'}
            </span>
            <div className="qr-dialog-actions">
              {(expoPreview.status === 'error' || expoPreview.status === 'idle') && (
                <button
                  className="qr-done-button"
                  onClick={() => {
                    setExpoPreview({ status: 'starting', url: null, message: 'Starting your Expo Go preview…' });
                    void requestExpoPreview('start').catch((error: unknown) => {
                      setExpoPreview({
                        status: 'error',
                        url: null,
                        message: error instanceof Error ? error.message : 'Could not start the Expo preview.',
                      });
                    });
                  }}
                  type="button"
                >{expoPreview.status === 'error' ? 'Retry preview' : 'Start preview'}</button>
              )}
              {expoPreview.status === 'ready' && (
                <button
                  className="qr-stop-button"
                  onClick={() => {
                    void requestExpoPreview('stop').catch((error: unknown) => {
                      setExpoPreview({
                        status: 'error',
                        url: null,
                        message: error instanceof Error ? error.message : 'Could not stop the Expo preview.',
                      });
                    });
                  }}
                  type="button"
                >Stop preview</button>
              )}
              <button className="qr-done-button" onClick={() => setShowQr(false)} type="button">Done</button>
            </div>
          </section>
        </div>
      )}
      {showBackendDialog && (
        <div className="backend-overlay" onClick={() => { if (!backendWorking) setShowBackendDialog(false); }}>
          <section
            aria-labelledby="backend-dialog-title"
            aria-modal="true"
            className="backend-dialog"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <button aria-label="Close backend settings" className="qr-close" disabled={backendWorking} onClick={() => setShowBackendDialog(false)} type="button"><X size={18} /></button>
            <span className="backend-dialog-icon"><Cloud size={20} /></span>
            <span className="panel-kicker">CLOUDHIKE.DEV</span>
            <h2 id="backend-dialog-title">Connect your app backend</h2>
            <p className="backend-dialog-intro">Choose the CloudHike services this app needs. Nothing is deployed until you confirm; usage is subject to your CloudHike plan.</p>
            <div className="backend-connection-status"><CheckCircle2 size={15} /><span><strong>CloudHike account connected</strong><small>Service credentials stay encrypted on the server.</small></span></div>
            {backendSetup && (
              <div className={`backend-setup-status backend-setup-status--${backendSetup.status}`}>
                <span className="backend-setup-dot" />
                {backendSetup.status === 'ready' ? 'Selected backend services are ready.' : backendSetup.status === 'failed' ? 'The last setup attempt needs attention.' : 'Backend services are provisioning.'}
              </div>
            )}
            {backendSetup?.status === 'ready' && backendSetup.dataModel?.tables.length ? (
              <div className="backend-schema-preview">
                <strong>App data tables</strong>
                {backendSetup.dataModel.tables.map((table) => (
                  <div className="backend-schema-table" key={table.id}>
                    <span>{table.name}</span>
                    <small>{table.fields.map((field) => field.name).join(' · ')}</small>
                  </div>
                ))}
                <small>Records are stored in separate, user-scoped Postgres tables.</small>
              </div>
            ) : null}
            <form onSubmit={(event) => void provisionBackend(event)}>
              <fieldset className="backend-service-list" disabled={backendWorking}>
                <legend>Services for this app</legend>
                {CLOUDHIKE_SERVICES.map((service) => {
                  const detail = BACKEND_SERVICE_DETAILS[service];
                  const Icon = detail.icon;
                  return (
                    <label className="backend-service-option" key={service}>
                      <input
                        checked={backendServices.includes(service)}
                        disabled={backendWorking || Boolean(backendSetup?.services.includes(service))}
                        onChange={() => toggleBackendService(service)}
                        type="checkbox"
                      />
                      <span className="backend-service-icon"><Icon size={15} /></span>
                      <span className="backend-service-copy"><strong>{detail.title}</strong><small>{detail.description}</small></span>
                    </label>
                  );
                })}
              </fieldset>
              <p className="backend-service-note">Deployed services cannot be removed here. CloudHike usage is subject to your plan and billing limits.</p>
              {backendError && <p className="backend-error" role="alert">{backendError}</p>}
              <div className="backend-dialog-actions">
                <button className="backend-cancel-button" disabled={backendWorking} onClick={() => setShowBackendDialog(false)} type="button">Cancel</button>
                <button className="backend-submit-button" disabled={backendWorking || backendServices.length === 0} type="submit">
                  {backendWorking ? <><span className="agent-spinner" /> Configuring…</> : <><Check size={14} /> {backendSetup ? 'Apply service changes' : 'Deploy selected services'}</>}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}

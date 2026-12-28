export type ProjectAgentStatus =
  | 'planning'
  | 'awaiting_confirmation'
  | 'awaiting_generation'
  | 'generating'
  | 'completed'
  | 'failed';

export type ProjectAgentMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
};

export type PlannedScreen = {
  id: string;
  name: string;
  purpose: string;
  keyFeatures: string[];
  designNotes: string;
};

export type ThemeColors = {
  primary: string;
  onPrimary: string;
  background: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  textMuted: string;
  border: string;
  accent: string;
  success: string;
  warning: string;
  danger: string;
};

export type AppThemeOption = {
  id: string;
  name: string;
  description: string;
  colors: ThemeColors;
};

export type AppThemePackage = {
  name: string;
  defaultThemeId: string;
  themes: AppThemeOption[];
};

export type AppDataFieldType = 'text' | 'integer' | 'decimal' | 'boolean' | 'date' | 'timestamp';

export type AppDataField = {
  name: string;
  type: AppDataFieldType;
  required: boolean;
  uniqueWithinUser: boolean;
  referencesTableId: string | null;
};

export type AppDataTable = {
  id: string;
  name: string;
  description: string;
  fields: AppDataField[];
};

export type AppDataModel = {
  tables: AppDataTable[];
};

export type EditableElement = {
  id: string;
  label: string;
  elementType: 'text' | 'button' | 'input' | 'card' | 'image' | 'container';
};

export type EditableElementOverrides = {
  text?: string;
  color?: string;
  backgroundColor?: string;
  fontSize?: number;
  fontWeight?: '400' | '500' | '600' | '700';
  textAlign?: 'left' | 'center' | 'right';
  padding?: number;
  margin?: number;
  width?: number;
  height?: number;
  flexDirection?: 'row' | 'column';
  alignItems?: 'flex-start' | 'center' | 'flex-end';
  borderColor?: string;
  borderWidth?: number;
  borderRadius?: number;
  opacity?: number;
  imageUrl?: string;
};

export type ScreenElementOverrides = Record<string, Record<string, EditableElementOverrides>>;

export type WorkspaceProjectFile = {
  path: string;
  name: string;
  type: 'folder' | 'tsx' | 'ts' | 'json';
  depth: number;
  screenId?: string;
  content?: string;
};

export const DEFAULT_THEME_PACKAGE: AppThemePackage = {
  name: 'AppForge Studio',
  defaultThemeId: 'sage-light',
  themes: [
    {
      id: 'sage-light',
      name: 'Sage Light',
      description: 'A calm, bright neutral theme.',
      colors: {
        primary: '#52734D',
        onPrimary: '#FFFFFF',
        background: '#F7F8F5',
        surface: '#FFFFFF',
        surfaceAlt: '#EEF2E8',
        text: '#20251F',
        textMuted: '#697168',
        border: '#DDE3D8',
        accent: '#DDE9CF',
        success: '#357A56',
        warning: '#A5680B',
        danger: '#B54747',
      },
    },
    {
      id: 'midnight',
      name: 'Midnight',
      description: 'A low-glare dark theme.',
      colors: {
        primary: '#A7CC83',
        onPrimary: '#172014',
        background: '#151A17',
        surface: '#202722',
        surfaceAlt: '#29332D',
        text: '#F1F4EF',
        textMuted: '#B2BDB3',
        border: '#3B493E',
        accent: '#34452F',
        success: '#8DCCA0',
        warning: '#F2C36D',
        danger: '#FF9C91',
      },
    },
    {
      id: 'ocean',
      name: 'Ocean',
      description: 'A cool blue theme with a soft canvas.',
      colors: {
        primary: '#286C86',
        onPrimary: '#FFFFFF',
        background: '#F2F8FA',
        surface: '#FFFFFF',
        surfaceAlt: '#E3F0F4',
        text: '#18313B',
        textMuted: '#58717A',
        border: '#D0E1E6',
        accent: '#CDE7EE',
        success: '#347B63',
        warning: '#A66B20',
        danger: '#B94E5A',
      },
    },
  ],
};

export type GeneratedScreen = PlannedScreen & {
  componentCode: string;
  navigationTargets?: string[];
  editableElements?: EditableElement[];
  generatedAt: string;
};

export type ProjectAgentState = {
  version: 1 | 2;
  status: ProjectAgentStatus;
  summary: string | null;
  plan: PlannedScreen[] | null;
  dataModel?: AppDataModel | null;
  themePackage?: AppThemePackage | null;
  messages: ProjectAgentMessage[];
  generatedScreens: GeneratedScreen[];
  elementOverrides?: ScreenElementOverrides;
  nextScreenIndex: number;
  error: string | null;
  updatedAt: string;
  jobGenerationId?: string | null;
  jobRunId?: string | null;
  handledJobRunIds?: string[];
  liveScreenId?: string | null;
  liveScreenCode?: string;
  progressMessage?: string | null;
};

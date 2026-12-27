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

export type GeneratedScreen = PlannedScreen & {
  componentCode: string;
  generatedAt: string;
};

export type ProjectAgentState = {
  version: 1;
  status: ProjectAgentStatus;
  summary: string | null;
  plan: PlannedScreen[] | null;
  messages: ProjectAgentMessage[];
  generatedScreens: GeneratedScreen[];
  nextScreenIndex: number;
  error: string | null;
  updatedAt: string;
};

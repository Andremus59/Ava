export type CompanionLanguage = "fr" | "en";

export type CompanionState = "idle" | "listening" | "thinking" | "speaking";

export type CompanionMood =
  | "neutral"
  | "listening"
  | "thinking"
  | "smile"
  | "surprised"
  | "teasing"
  | "joyful"
  | "curious"
  | "relaxed"
  | "enthusiastic";

export type AvatarReactionGesture =
  | "none"
  | "music_groove"
  | "curious_tilt"
  | "relax_ease"
  | "enthusiastic_cheer"
  | "complicit_wink"
  | "action_wide_eyes"
  | "tender_tilt"
  | "sulky_pout"
  | "blow_kiss"
  | "nod"
  | "thumbup"
  | "handup";

export type ActivityReactionMode = "visual" | "speak";

export interface ActivityTriggerRule {
  id: string;
  label: string;
  enabled: boolean;
  keywords: string[];
  excludeKeywords?: string[];
  mood: CompanionMood;
  gesture: AvatarReactionGesture;
  reactionMode: ActivityReactionMode;
  spokenPrompt?: string;
  cooldownSec: number;
}

export type AvatarFraming = "head" | "upper";

export type VoiceName =
  | "fr-fr-assistant-12"
  | "fr-fr-assistant-5"
  | "fr-fr-csagent-3"
  | "fr-fr-concierge-12"
  | "en-gb-commercial-9"
  | "en-au-concierge-6"
  | "en-us-cleo"
  | "en-ca-assistant-3";

export type BackdropMode = "transparent" | "pitch" | "obsidian" | "chroma";

export type AvatarSize = "compact" | "medium" | "large";

export interface PersonalitySpec {
  humor: number; // 0-100
  warmth: number; // 0-100
  directness: number; // 0-100
  customInstructions: string;
}

export interface DisplaySpec {
  avatarSize: AvatarSize;
  avatarFraming: AvatarFraming;
  cameraZoom: number; // -2.0 (closer) to +2.5 (wider), 0 default bust framing
  cameraOffsetY: number; // -0.8 to +0.8 vertical offset
  backdropMode: BackdropMode;
  showSubtitles: boolean;
  pinControls: boolean;
  compactWindowFrame: boolean;
}

export interface AvatarModelConfig {
  id: string;
  label: string;
  source: "default" | "preset" | "url" | "local";
  url: string; // HTTPS URL for remote models, or virtual identifier for IndexedDB blobs
  body?: "M" | "F";
  baseline?: Record<string, number>;
  fileName?: string;
  createdAt: string;
}

export interface CompanionSettings {
  name: string;
  language: CompanionLanguage;
  voice: VoiceName;
  webSearchEnabled: boolean;
  proactiveModeEnabled: boolean;
  personality: PersonalitySpec;
  display: DisplaySpec;
  activeModelId: string;
  customModelUrl: string;
  activityTriggers: ActivityTriggerRule[];
}

export type ProactiveCategory =
  | "app_opened"
  | "web_published"
  | "break_reminder"
  | "milestone"
  | "music_listening"
  | "messaging_opened"
  | "video_watching"
  | "social_post"
  | "none";

export interface ProactiveEvaluationResult {
  shouldSpeak: boolean;
  category: ProactiveCategory;
  screenSummary: string;
  mood: CompanionMood;
  message: string;
}

export interface WebSearchSource {
  title: string;
  uri: string;
  domain?: string;
}

export interface SearchEntryPointChip {
  label: string;
  uri: string;
}

export interface MemoryFact {
  id: string;
  text: string;
  createdAt: string;
}

export interface SessionMemory {
  id: string;
  summary: string;
  createdAt: string;
}

export interface CompanionMemoryData {
  facts: MemoryFact[];
  sessions: SessionMemory[];
}

export interface TranscriptEntry {
  id: string;
  role: "user" | "companion";
  text: string;
  timestamp: number;
}

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export interface ElectronPersistentStore {
  settings?: Partial<CompanionSettings>;
  memory?: CompanionMemoryData;
  transcripts?: TranscriptEntry[];
  lastExtractedMessageId?: string | null;
  activeSessionId?: string | null;
  memoryClearedAt?: string | null;
  windowBounds?: WindowBounds;
  updatedAt?: string;
}

export interface ElectronAPI {
  setIgnoreMouseEvents?: (
    ignore: boolean,
    options?: { forward?: boolean }
  ) => void;
  moveWindow?: (deltaX: number, deltaY: number) => void;
  setWindowPosition?: (x: number, y: number) => void;
  getWindowBoundsSync?: () => WindowBounds | null;
  setWindowBounds?: (bounds: WindowBounds) => void;
  searchWeb?: (
    query: string,
    language?: CompanionLanguage
  ) => Promise<{
    ok?: boolean;
    contextBlock?: string;
    sources?: WebSearchSource[];
    error?: string;
  }>;
  getOpenWindowsSnapshot?: () => Promise<{
    ok?: boolean;
    windows?: Array<{ id: string; name: string }>;
  }>;
  loadPersistentStateSync?: () => ElectronPersistentStore | null;
  savePersistentState?: (patch: ElectronPersistentStore) => void;
  savePersistentStateSync?: (patch: ElectronPersistentStore) => boolean;
  getLocalGeminiApiKeySync?: () => string;
  onPrepareClose?: (callback: () => void) => () => void;
  sendCloseSnapshot?: (snapshot: ElectronPersistentStore) => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

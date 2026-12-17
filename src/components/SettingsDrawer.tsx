import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Globe,
  Languages,
  Link2,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import type {
  ActivityReactionMode,
  ActivityTriggerRule,
  AvatarFraming,
  AvatarModelConfig,
  AvatarReactionGesture,
  AvatarSize,
  BackdropMode,
  CompanionLanguage,
  CompanionMemoryData,
  CompanionMood,
  CompanionSettings,
  TranscriptEntry,
  VoiceName,
} from "../types/companion";
import { getDefaultActivityTriggers } from "../utils/activityTriggers";
import { MOOD_LABELS } from "../utils/i18n";
import type {
  ShapeKeyCategory,
  ShapeKeyInspectionResult,
} from "../utils/shapeKeyMapper";
import {
  DEFAULT_CUSTOM_INSTRUCTIONS_EN,
  DEFAULT_CUSTOM_INSTRUCTIONS_FR,
  getDefaultVoiceForLanguage,
  isEnglishVoice,
  isFrenchVoice,
  markLastExtractedMessageId,
  mergeExtractedMemory,
} from "../utils/storage";
import {
  extractMemoryFromTranscript,
  formatTransportError,
} from "../utils/apiTransport";

type SettingsTab = "identity" | "avatar3d" | "display" | "memory";

interface SettingsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  settings: CompanionSettings;
  onUpdateSettings: (updater: (prev: CompanionSettings) => CompanionSettings) => void;
  memory: CompanionMemoryData;
  onUpdateMemory: (updater: (prev: CompanionMemoryData) => CompanionMemoryData) => void;
  models: AvatarModelConfig[];
  activeModel: AvatarModelConfig;
  onSelectModel: (id: string) => void;
  onApplyCustomModelUrl: (url: string) => void;
  onUploadLocalGlb: (file: File) => Promise<void>;
  onDeleteLocalModel: (id: string) => Promise<void>;
  onResetDefaultModel: () => void;
  manualMood: CompanionMood | null;
  activeMood: CompanionMood;
  onSelectManualMood: (mood: CompanionMood | null) => void;
  shapeKeyInfo: ShapeKeyInspectionResult | null;
  shapeKeyOverrides: Record<string, number>;
  onChangeShapeKeyOverride: (key: string, value: number | null) => void;
  onResetShapeKeyOverrides: () => void;
  systemInstructionPreview: string;
  transcripts: TranscriptEntry[];
  onClearMemory?: () => void;
  onResetAll: () => Promise<void>;
  isLiveConnected: boolean;
  onPreviewVoice: (voice: VoiceName) => void;
  previewingVoice: VoiceName | null;
  onTestActivityReaction?: (
    mood: CompanionMood,
    gesture: AvatarReactionGesture
  ) => void;
  onHoverEnter?: () => void;
  onHoverLeave?: () => void;
}

const VOICE_OPTIONS: Array<{
  id: VoiceName;
  label: string;
  lang: CompanionLanguage;
  badge: string;
  fr: string;
  en: string;
}> = [
  {
    id: "fr-fr-assistant-12",
    label: "Camille",
    lang: "fr",
    badge: "FR",
    fr: "Parisienne vive, jeune et lumineuse",
    en: "Bright, youthful Parisian French",
  },
  {
    id: "fr-fr-assistant-5",
    label: "Léa",
    lang: "fr",
    badge: "FR",
    fr: "Chaleureuse, naturelle et complice",
    en: "Warm, engaging Parisian French",
  },
  {
    id: "fr-fr-csagent-3",
    label: "Élodie",
    lang: "fr",
    badge: "FR",
    fr: "Douce, texturée et apaisante",
    en: "Soft, resonant, soothing French",
  },
  {
    id: "fr-fr-concierge-12",
    label: "Chloé",
    lang: "fr",
    badge: "FR",
    fr: "Dynamique, claire et articulée",
    en: "Crisp, energetic Parisian French",
  },
  {
    id: "en-gb-commercial-9",
    label: "Charlotte",
    lang: "en",
    badge: "UK",
    fr: "Anglais britannique (Winchester), expressif et naturel",
    en: "British English (Winchester), warm & expressive",
  },
  {
    id: "en-au-concierge-6",
    label: "Sienna",
    lang: "en",
    badge: "AU",
    fr: "Anglais australien (Sydney), clair et fluide",
    en: "Australian English (Sydney), crisp & natural",
  },
  {
    id: "en-us-cleo",
    label: "Cleo",
    lang: "en",
    badge: "US",
    fr: "Anglais américain (Côte Est), chaleureux et posé",
    en: "American English (East Coast), warm & engaging",
  },
  {
    id: "en-ca-assistant-3",
    label: "Hannah",
    lang: "en",
    badge: "CA",
    fr: "Anglais canadien (Vancouver), doux et naturel",
    en: "Canadian English (Vancouver), warm & approachable",
  },
];

const MOOD_IDS: CompanionMood[] = [
  "neutral",
  "listening",
  "thinking",
  "smile",
  "joyful",
  "curious",
  "relaxed",
  "enthusiastic",
  "surprised",
  "teasing",
];

const REACTION_GESTURE_OPTIONS: Array<{
  id: AvatarReactionGesture;
  fr: string;
  en: string;
}> = [
  { id: "none", fr: "Aucun geste", en: "No gesture" },
  { id: "tender_tilt", fr: "Penchant tendre du visage", en: "Tender head tilt" },
  { id: "complicit_wink", fr: "Clin d'œil complice", en: "Complicit wink" },
  { id: "action_wide_eyes", fr: "Yeux écarquillés (action)", en: "Wide eyes (action)" },
  { id: "sulky_pout", fr: "Moue boudeuse", en: "Sulky pout" },
  { id: "blow_kiss", fr: "Baiser envoyé", en: "Blow a kiss" },
  { id: "music_groove", fr: "Balancement joyeux", en: "Happy groove" },
  { id: "curious_tilt", fr: "Tête penchée curieuse", en: "Curious tilt" },
  { id: "relax_ease", fr: "Respiration apaisée", en: "Calm ease" },
  { id: "enthusiastic_cheer", fr: "Hochement + pouce levé", en: "Cheer + thumbs up" },
  { id: "nod", fr: "Hochement de tête", en: "Gentle nod" },
  { id: "thumbup", fr: "Pouce levé", en: "Thumbs up" },
  { id: "handup", fr: "Signe de la main", en: "Hand wave" },
];

export function SettingsDrawer({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
  memory,
  onUpdateMemory,
  models,
  activeModel,
  onSelectModel,
  onApplyCustomModelUrl,
  onUploadLocalGlb,
  onDeleteLocalModel,
  onResetDefaultModel,
  manualMood,
  activeMood,
  onSelectManualMood,
  shapeKeyInfo,
  shapeKeyOverrides,
  onChangeShapeKeyOverride,
  onResetShapeKeyOverrides,
  systemInstructionPreview,
  transcripts,
  onClearMemory,
  onResetAll,
  isLiveConnected,
  onPreviewVoice,
  previewingVoice,
  onTestActivityReaction,
  onHoverEnter,
  onHoverLeave,
}: SettingsDrawerProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("identity");
  const [showSystemPrompt, setShowSystemPrompt] = useState(false);

  // 3D GLB model controls
  const [urlInput, setUrlInput] = useState(settings.customModelUrl || "");
  const [glbError, setGlbError] = useState<string | null>(null);
  const [isImportingGlb, setIsImportingGlb] = useState(false);
  const glbInputRef = useRef<HTMLInputElement | null>(null);

  // Advanced framing & shape keys diagnostic controls
  const [showAdvancedCamera, setShowAdvancedCamera] = useState(false);
  const [showShapeKeyDiagnostic, setShowShapeKeyDiagnostic] = useState(true);
  const [shapeKeyQuery, setShapeKeyQuery] = useState("");
  const [shapeKeyCategory, setShapeKeyCategory] = useState<
    ShapeKeyCategory | "all"
  >("all");
  const [showActivityTriggers, setShowActivityTriggers] = useState(false);
  const [expandedTriggerId, setExpandedTriggerId] = useState<string | null>(null);

  // Memory editing & extraction states
  const [newFactText, setNewFactText] = useState("");
  const [editingFactId, setEditingFactId] = useState<string | null>(null);
  const [editingFactValue, setEditingFactValue] = useState("");
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingSessionValue, setEditingSessionValue] = useState("");
  const [isExtractingMemory, setIsExtractingMemory] = useState(false);
  const [memoryFeedback, setMemoryFeedback] = useState<string | null>(null);
  const [confirmResetTarget, setConfirmResetTarget] = useState<
    null | "memory" | "all"
  >(null);

  useEffect(() => {
    setUrlInput(settings.customModelUrl || "");
  }, [settings.customModelUrl]);

  useEffect(() => {
    if (isOpen) {
      onHoverEnter?.();
    } else {
      onHoverLeave?.();
    }
    return () => {
      onHoverLeave?.();
    };
  }, [isOpen, onHoverEnter, onHoverLeave]);

  if (!isOpen) return null;

  const lang = settings.language;
  const isEn = lang === "en";
  const moodDict = MOOD_LABELS[lang];
  const activeOverrideCount = Object.keys(shapeKeyOverrides).length;
  const hasCameraAdjustment =
    settings.display.cameraZoom !== 0 || settings.display.cameraOffsetY !== 0;

  const filteredShapeKeys = (shapeKeyInfo?.shapeKeys ?? []).filter((item) => {
    if (shapeKeyCategory !== "all" && item.category !== shapeKeyCategory) {
      return false;
    }
    const q = shapeKeyQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.mappedTargets.some((t) => t.toLowerCase().includes(q))
    );
  });

  const handleLanguageChange = (nextLang: CompanionLanguage) => {
    if (nextLang === lang) return;
    onUpdateSettings((prev) => {
      const nextInstructions =
        nextLang === "en" &&
        prev.personality.customInstructions === DEFAULT_CUSTOM_INSTRUCTIONS_FR
          ? DEFAULT_CUSTOM_INSTRUCTIONS_EN
          : nextLang === "fr" &&
              prev.personality.customInstructions ===
                DEFAULT_CUSTOM_INSTRUCTIONS_EN
            ? DEFAULT_CUSTOM_INSTRUCTIONS_FR
            : prev.personality.customInstructions;

      const nextVoice =
        (nextLang === "en" && !isEnglishVoice(prev.voice)) ||
        (nextLang === "fr" && !isFrenchVoice(prev.voice))
          ? getDefaultVoiceForLanguage(nextLang)
          : prev.voice;

      return {
        ...prev,
        language: nextLang,
        voice: nextVoice,
        personality: {
          ...prev.personality,
          customInstructions: nextInstructions,
        },
      };
    });
  };

  const handleGlbUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setGlbError(null);
    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith(".glb") && !lowerName.endsWith(".gltf")) {
      setGlbError(
        isEn
          ? "Please import a 3D file in .glb or .gltf format."
          : "Veuillez importer un fichier 3D au format .glb ou .gltf."
      );
      return;
    }

    setIsImportingGlb(true);
    try {
      await onUploadLocalGlb(file);
    } catch {
      setGlbError(
        isEn
          ? "Unable to save this 3D model locally."
          : "Impossible d'enregistrer ce modèle 3D localement."
      );
    } finally {
      setIsImportingGlb(false);
    }
  };

  const handleApplyUrl = () => {
    setGlbError(null);
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setGlbError(
        isEn
          ? "Enter a valid URL to a .glb file."
          : "Saisissez une URL valide vers un fichier .glb."
      );
      return;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        setGlbError(
          isEn
            ? "URL must start with https:// or http://."
            : "L'URL doit commencer par https:// ou http://."
        );
        return;
      }
    } catch {
      setGlbError(isEn ? "Invalid URL format." : "Format d'URL invalide.");
      return;
    }
    onApplyCustomModelUrl(trimmed);
  };

  const handleAddFact = () => {
    const cleaned = newFactText.trim();
    if (!cleaned) return;
    onUpdateMemory((prev) => ({
      ...prev,
      facts: [
        {
          id: `fact-${Date.now()}`,
          text: cleaned,
          createdAt: new Date().toISOString(),
        },
        ...prev.facts,
      ],
    }));
    setNewFactText("");
  };

  const handleExtractMemory = async () => {
    setMemoryFeedback(null);
    if (transcripts.length === 0) {
      setMemoryFeedback(
        isEn
          ? "No active exchange to analyze yet. Talk or write to your companion first."
          : "Aucun échange en cours à analyser. Parlez ou écrivez d'abord avec votre compagnon."
      );
      return;
    }

    setIsExtractingMemory(true);
    try {
      const payloadTranscript = transcripts.map((t) => ({
        role: t.role === "companion" ? "model" : "user",
        text: t.text,
      }));
      const existingFactsList = memory.facts.map((f) => f.text);

      const data = await extractMemoryFromTranscript({
        transcript: payloadTranscript,
        existingFacts: existingFactsList,
        companionName: settings.name,
        language: lang,
      });

      let addedFactsCount = 0;
      let summarySaved = false;

      onUpdateMemory((prev) => {
        const merged = mergeExtractedMemory(
          prev,
          data.newFacts ?? [],
          data.sessionSummary ?? ""
        );
        addedFactsCount = merged.addedFactsCount;
        summarySaved = merged.summarySaved;
        return merged.next;
      });

      const tailMsgId = transcripts[transcripts.length - 1]?.id ?? null;
      if (tailMsgId) {
        markLastExtractedMessageId(tailMsgId);
      }

      setMemoryFeedback(
        addedFactsCount > 0 || summarySaved
          ? isEn
            ? `Saved ${addedFactsCount} new fact(s) and ${summarySaved ? "1 summary" : "0 new summaries"}.`
            : `${addedFactsCount} nouveau(x) fait(s) et ${summarySaved ? "1 résumé" : "0 nouveau résumé"} enregistrés.`
          : isEn
            ? "Everything from this exchange is already saved in memory."
            : "Tout ce qui est important dans cet échange est déjà enregistré en mémoire."
      );
    } catch (err) {
      setMemoryFeedback(formatTransportError(err, lang, "memory"));
    } finally {
      setIsExtractingMemory(false);
    }
  };

  const handleExportMemory = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      companionName: settings.name,
      language: settings.language,
      facts: memory.facts,
      sessions: memory.sessions,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `memory-${settings.name.toLowerCase().replace(/\s+/g, "-")}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      onMouseEnter={onHoverEnter}
      onMouseLeave={onHoverLeave}
      className="app-no-drag pointer-events-auto fixed inset-0 z-50 flex justify-end bg-black/55"
    >
      <div
        className="app-no-drag flex h-full w-full sm:w-[460px] flex-col border-l border-white/10 bg-[#111318] text-zinc-100 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label={isEn ? "Customization & Memory" : "Personnalisation et mémoire"}
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-white/8 px-3.5 py-3 sm:px-5 sm:py-4">
          <div>
            <h2 className="font-[var(--font-display)] text-sm sm:text-base font-semibold tracking-tight text-zinc-100">
              {isEn ? "Customization & Memory" : "Personnalisation & Mémoire"}
            </h2>
            <p className="mt-0.5 text-[11px] sm:text-xs text-zinc-400">
              {settings.name} ·{" "}
              {isEn ? "Real-time 3D avatar" : "Avatar 3D temps réel"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isEn ? "Close settings" : "Fermer les réglages"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2B887]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Segmented Navigation Tabs */}
        <div className="border-b border-white/8 px-3.5 py-2 sm:px-5 sm:py-2.5">
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-black/40 p-1">
            {(
              [
                { id: "identity", label: isEn ? "Identity" : "Identité" },
                { id: "avatar3d", label: isEn ? "3D Avatar" : "Avatar 3D" },
                { id: "display", label: isEn ? "Voice & UI" : "Voix & Écran" },
                { id: "memory", label: isEn ? "Memory" : "Mémoire" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`whitespace-nowrap shrink-0 rounded-lg px-1.5 sm:px-2 py-1.5 text-[11px] sm:text-xs font-medium transition-colors ${
                  activeTab === tab.id
                    ? "bg-white/12 text-zinc-100 shadow-sm"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Tab Content */}
        <div className="companion-scroll min-h-0 flex-1 overflow-y-auto px-3.5 py-3.5 sm:px-5 sm:py-5 space-y-5 sm:space-y-6">
          {/* TAB 1: IDENTITY, LANGUAGE & PERSONALITY */}
          {activeTab === "identity" && (
            <div className="space-y-6">
              {/* Language Switcher */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                    <Languages className="h-3.5 w-3.5 text-[#E2B887]" aria-hidden="true" />
                    <span>{isEn ? "Language" : "Langue de conversation"}</span>
                  </span>
                  {isLiveConnected && (
                    <span className="text-[11px] text-[#E2B887]">
                      {isEn
                        ? "Applies immediately"
                        : "Appliqué automatiquement"}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-black/40 p-1">
                  {(
                    [
                      { id: "fr", label: "Français" },
                      { id: "en", label: "English" },
                    ] as Array<{ id: CompanionLanguage; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleLanguageChange(opt.id)}
                      className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
                        settings.language === opt.id
                          ? "bg-[#E2B887] text-zinc-950 font-semibold shadow-sm"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="border-t border-white/8 pt-5">
                <label
                  htmlFor="companion-name-input"
                  className="block text-xs font-medium text-zinc-300"
                >
                  {isEn ? "Companion name" : "Prénom du compagnon"}
                </label>
                <input
                  id="companion-name-input"
                  type="text"
                  value={settings.name}
                  maxLength={32}
                  onChange={(e) =>
                    onUpdateSettings((prev) => ({
                      ...prev,
                      name: e.target.value,
                    }))
                  }
                  placeholder="Clara"
                  className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:border-[#E2B887]/60 focus:outline-none"
                />
              </div>

              <div className="space-y-4 border-t border-white/8 pt-5">
                <h3 className="text-xs font-semibold text-zinc-300">
                  {isEn ? "Personality traits" : "Traits de caractère"}
                </h3>

                {(
                  [
                    {
                      key: "humor",
                      label: isEn ? "Humor" : "Humour",
                      low: isEn ? "Reserved" : "Sobre",
                      high: isEn ? "Playful" : "Espiègle",
                    },
                    {
                      key: "warmth",
                      label: isEn ? "Warmth" : "Douceur",
                      low: isEn ? "Neutral" : "Neutre",
                      high: isEn ? "Empathetic" : "Empathique",
                    },
                    {
                      key: "directness",
                      label: isEn ? "Directness" : "Franchise",
                      low: isEn ? "Nuanced" : "Nuancée",
                      high: isEn ? "Direct" : "Directe",
                    },
                  ] as const
                ).map((trait) => {
                  const val = settings.personality[trait.key];
                  return (
                    <div key={trait.key} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-zinc-200">
                          {trait.label}
                        </span>
                        <span className="font-[var(--font-mono)] tabular-nums text-zinc-400">
                          {val}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={val}
                        onChange={(e) => {
                          const nextVal = Number(e.target.value);
                          onUpdateSettings((prev) => ({
                            ...prev,
                            personality: {
                              ...prev.personality,
                              [trait.key]: nextVal,
                            },
                          }));
                        }}
                        className="w-full accent-[#E2B887] cursor-pointer"
                      />
                      <div className="flex justify-between text-[11px] text-zinc-500">
                        <span>{trait.low}</span>
                        <span>{trait.high}</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="border-t border-white/8 pt-5">
                <label
                  htmlFor="custom-instructions"
                  className="block text-xs font-medium text-zinc-300"
                >
                  {isEn
                    ? "Custom behavioral instructions"
                    : "Instructions comportementales libres"}
                </label>
                <textarea
                  id="custom-instructions"
                  rows={3}
                  value={settings.personality.customInstructions}
                  onChange={(e) =>
                    onUpdateSettings((prev) => ({
                      ...prev,
                      personality: {
                        ...prev.personality,
                        customInstructions: e.target.value,
                      },
                    }))
                  }
                  className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:border-[#E2B887]/60 focus:outline-none"
                />
              </div>

              <div className="border-t border-white/8 pt-4">
                <button
                  type="button"
                  onClick={() => setShowSystemPrompt((v) => !v)}
                  className="text-xs font-medium text-[#E2B887] hover:underline"
                >
                  {showSystemPrompt
                    ? isEn
                      ? "Hide generated System Instructions"
                      : "Masquer les System Instructions générées"
                    : isEn
                      ? "View dynamic System Instructions"
                      : "Voir les System Instructions dynamiques"}
                </button>
                {showSystemPrompt && (
                  <pre className="mt-2.5 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl border border-white/8 bg-black/50 p-3 font-[var(--font-mono)] text-[11px] leading-relaxed text-zinc-400">
                    {systemInstructionPreview}
                  </pre>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: 3D AVATAR MODEL, FRAMING & EXPRESSIONS */}
          {activeTab === "avatar3d" && (
            <div className="space-y-6">
              {/* Active 3D model info & reset */}
              <div className="rounded-xl border border-white/10 bg-black/35 p-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#E2B887]/15 text-[#E2B887]">
                      <Box className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-zinc-100">
                        {activeModel.label}
                      </div>
                      <div className="mt-0.5 truncate font-[var(--font-mono)] text-[11px] text-zinc-400">
                        {activeModel.source === "local"
                          ? activeModel.fileName ||
                            (isEn ? "Local file (.glb)" : "Fichier local (.glb)")
                          : activeModel.url}
                      </div>
                    </div>
                  </div>
                  {activeModel.source !== "default" && (
                    <button
                      type="button"
                      onClick={onResetDefaultModel}
                      title={
                        isEn
                          ? "Restore default 3D model"
                          : "Revenir au modèle 3D par défaut"
                      }
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-white/10"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>{isEn ? "Default" : "Défaut"}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* 3D Avatar Catalog Selector (Default, Presets, Custom URL & Local IndexedDB) */}
              <div className="space-y-3 border-t border-white/8 pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-zinc-300">
                    {isEn ? "3D Avatar Selector" : "Sélecteur d'avatar 3D"}
                  </h3>
                  <span className="text-[10px] text-zinc-500">
                    {isEn ? "Saved automatically" : "Mémorisé automatiquement"}
                  </span>
                </div>

                {/* Built-in & saved models list */}
                <div className="space-y-1.5">
                  {models.map((item) => {
                    const isActive = item.id === activeModel.id;
                    const subtitle =
                      item.id === "preset-clara-3d"
                        ? isEn
                          ? "Original model & settings preserved"
                          : "Modèle d'origine et réglages conservés"
                        : item.id === "preset-avaturn-3d"
                          ? isEn
                            ? "Avaturn GLB · Tuned gaze & posture"
                            : "Avaturn GLB · Regard et posture ajustés"
                          : item.source === "local"
                            ? item.fileName ||
                              (isEn ? "Local IndexedDB .glb" : "Fichier local IndexedDB")
                            : item.url;

                    const badgeText =
                      item.source === "default"
                        ? isEn
                          ? "Default"
                          : "Défaut"
                        : item.source === "preset"
                          ? isEn
                            ? "Preset"
                            : "Prêt"
                          : item.source === "local"
                            ? "Local"
                            : "URL";

                    return (
                      <div
                        key={item.id}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition-colors ${
                          isActive
                            ? "border-[#E2B887]/70 bg-[#E2B887]/10 text-zinc-100"
                            : "border-white/10 bg-black/25 text-zinc-300 hover:border-white/20"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectModel(item.id)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-md border ${
                              isActive
                                ? "border-[#E2B887] bg-[#E2B887] text-zinc-950"
                                : "border-white/20"
                            }`}
                          >
                            {isActive && (
                              <Check className="h-2.5 w-2.5" aria-hidden="true" />
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-medium">
                                {item.label}
                              </span>
                              <span className="shrink-0 rounded bg-white/8 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-zinc-400">
                                {badgeText}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-[10px] text-zinc-500">
                              {subtitle}
                            </div>
                          </div>
                        </button>

                        {item.source === "local" && (
                          <button
                            type="button"
                            onClick={() => void onDeleteLocalModel(item.id)}
                            aria-label={
                              isEn
                                ? `Delete ${item.label}`
                                : `Supprimer ${item.label}`
                            }
                            className="shrink-0 text-zinc-500 hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Option 4: Import local .glb (IndexedDB) or Custom URL */}
                <div className="space-y-3 rounded-xl border border-white/10 bg-black/25 p-3">
                  <div className="text-[11px] font-semibold text-zinc-300">
                    {isEn
                      ? "Local file / Custom URL"
                      : "Fichier local / URL personnalisée"}
                  </div>

                  <button
                    type="button"
                    onClick={() => glbInputRef.current?.click()}
                    disabled={isImportingGlb}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#E2B887] px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {isImportingGlb ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {isEn
                        ? "Choose a .glb file from computer"
                        : "Choisir un fichier .glb sur l'ordinateur"}
                    </span>
                  </button>

                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Link2
                        className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-zinc-500"
                        aria-hidden="true"
                      />
                      <input
                        id="glb-url-input"
                        type="url"
                        value={urlInput}
                        onChange={(e) => setUrlInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleApplyUrl();
                          }
                        }}
                        placeholder="https://.../avatar.glb"
                        aria-label={
                          isEn
                            ? "Load a .glb model via URL"
                            : "Charger un modèle .glb via URL"
                        }
                        className="w-full rounded-xl border border-white/10 bg-black/40 py-2 pl-8 pr-3 font-[var(--font-mono)] text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#E2B887]/60 focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleApplyUrl}
                      className="shrink-0 rounded-xl bg-white/10 px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-white/15"
                    >
                      {isEn ? "Apply" : "Appliquer"}
                    </button>
                  </div>

                  <p className="text-[11px] leading-relaxed text-zinc-500">
                    {isEn
                      ? "Saved locally in IndexedDB. Compatible with Ready Player Me, Avaturn, or Mixamo avatars with ARKit blendshapes and Oculus visemes."
                      : "Sauvegardé localement dans IndexedDB. Compatible avec les avatars Ready Player Me, Avaturn ou Mixamo dotés de blendshapes ARKit et visèmes Oculus."}
                  </p>

                  <input
                    ref={glbInputRef}
                    type="file"
                    accept=".glb,.gltf,model/gltf-binary"
                    onChange={(e) => void handleGlbUpload(e)}
                    className="hidden"
                  />

                  {glbError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-red-400/25 bg-red-500/10 px-3 py-2 text-xs text-red-200"
                    >
                      {glbError}
                    </div>
                  )}
                </div>
              </div>

              {/* Camera Framing: Head / Upper + Discrete Fine Tuning */}
              <div className="space-y-3 border-t border-white/8 pt-4">
                <h3 className="text-xs font-semibold text-zinc-300">
                  {isEn ? "Camera framing" : "Cadrage du personnage"}
                </h3>
                <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-black/40 p-1">
                  {(
                    [
                      {
                        id: "head",
                        label: isEn ? "Portrait (Head)" : "Portrait (Tête)",
                      },
                      {
                        id: "upper",
                        label: isEn ? "Upper body" : "Buste (Épaules)",
                      },
                    ] as Array<{ id: AvatarFraming; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onUpdateSettings((prev) => ({
                          ...prev,
                          display: { ...prev.display, avatarFraming: opt.id },
                        }))
                      }
                      className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
                        settings.display.avatarFraming === opt.id
                          ? "bg-white/12 text-zinc-100 shadow-sm"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Discrete Advanced Camera Framing Sliders */}
                <div className="rounded-xl border border-white/8 bg-black/25 px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedCamera((v) => !v)}
                      className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300 hover:text-white"
                    >
                      {showAdvancedCamera ? (
                        <ChevronDown className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                      )}
                      <span>
                        {isEn
                          ? "Advanced camera fine-tuning"
                          : "Réglages caméra avancés"}
                      </span>
                    </button>

                    {hasCameraAdjustment && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            display: {
                              ...prev.display,
                              cameraZoom: 0,
                              cameraOffsetY: 0,
                            },
                          }))
                        }
                        className="text-[11px] font-medium text-[#E2B887] hover:underline"
                      >
                        {isEn ? "Reset" : "Réinitialiser"}
                      </button>
                    )}
                  </div>

                  {showAdvancedCamera && (
                    <div className="mt-3 space-y-3 border-t border-white/8 pt-3">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <label
                            htmlFor="camera-zoom-slider"
                            className="text-zinc-300"
                          >
                            {isEn ? "Camera zoom" : "Zoom caméra"}
                          </label>
                          <span className="font-[var(--font-mono)] tabular-nums text-zinc-400">
                            {settings.display.cameraZoom > 0 ? "+" : ""}
                            {settings.display.cameraZoom.toFixed(2)}
                          </span>
                        </div>
                        <input
                          id="camera-zoom-slider"
                          type="range"
                          min={-1.8}
                          max={1.8}
                          step={0.05}
                          value={settings.display.cameraZoom}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            onUpdateSettings((prev) => ({
                              ...prev,
                              display: { ...prev.display, cameraZoom: val },
                            }));
                          }}
                          className="w-full accent-[#E2B887] cursor-pointer"
                        />
                        <div className="flex justify-between text-[10px] text-zinc-500">
                          <span>{isEn ? "Wider" : "Éloigner"}</span>
                          <span>{isEn ? "Closer" : "Rapprocher"}</span>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <label
                            htmlFor="camera-offset-y-slider"
                            className="text-zinc-300"
                          >
                            {isEn
                              ? "Vertical offset (Y)"
                              : "Décalage vertical (Y)"}
                          </label>
                          <span className="font-[var(--font-mono)] tabular-nums text-zinc-400">
                            {settings.display.cameraOffsetY > 0 ? "+" : ""}
                            {settings.display.cameraOffsetY.toFixed(2)}
                          </span>
                        </div>
                        <input
                          id="camera-offset-y-slider"
                          type="range"
                          min={-0.8}
                          max={0.8}
                          step={0.02}
                          value={settings.display.cameraOffsetY}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            onUpdateSettings((prev) => ({
                              ...prev,
                              display: { ...prev.display, cameraOffsetY: val },
                            }));
                          }}
                          className="w-full accent-[#E2B887] cursor-pointer"
                        />
                        <div className="flex justify-between text-[10px] text-zinc-500">
                          <span>{isEn ? "Lower frame" : "Plus bas"}</span>
                          <span>{isEn ? "Higher frame" : "Plus haut"}</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Manual Facial Expression Tester */}
              <div className="space-y-2.5 border-t border-white/8 pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
                    <Smile className="h-3.5 w-3.5 text-[#E2B887]" aria-hidden="true" />
                    <span>
                      {isEn
                        ? "Test facial expressions"
                        : "Tester les expressions faciales"}
                    </span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => onSelectManualMood(null)}
                    aria-pressed={!manualMood}
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      !manualMood
                        ? "border-[#E2B887]/60 bg-[#E2B887]/15 text-[#E2B887]"
                        : "border-white/15 bg-white/5 text-zinc-300 hover:border-[#E2B887]/60 hover:text-[#E2B887]"
                    }`}
                  >
                    {isEn ? "Auto mode" : "Mode automatique"}
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {MOOD_IDS.map((moodId) => {
                    const item = moodDict[moodId];
                    const isSelected = activeMood === moodId;
                    const isPinned = manualMood === moodId;
                    return (
                      <button
                        key={moodId}
                        type="button"
                        onClick={() =>
                          onSelectManualMood(isPinned ? null : moodId)
                        }
                        className={`flex flex-col items-start rounded-xl border px-2.5 py-2 text-left transition-colors ${
                          isSelected
                            ? "border-[#E2B887]/75 bg-[#E2B887]/12 text-zinc-100"
                            : "border-white/10 bg-black/30 text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <span className="text-xs font-semibold">
                          {item.label}
                        </span>
                        <span className="mt-0.5 text-[10px] text-zinc-500">
                          {item.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-zinc-500">
                  {manualMood
                    ? isEn
                      ? "Expression pinned for preview. Click again or select Auto mode to return control to Gemini."
                      : "Expression verrouillée pour aperçu. Cliquez à nouveau ou sur « Mode automatique » pour rendre la main à Gemini."
                    : isEn
                      ? "In Auto mode, expressions follow conversation state and Gemini emotion tags."
                      : "En mode automatique, les expressions suivent la conversation et les balises d'émotion de Gemini."}
                </p>
              </div>

              {/* Dynamic GLB Shape Key Diagnostic & Live Tester */}
              <div className="space-y-2.5 border-t border-white/8 pt-4">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowShapeKeyDiagnostic((v) => !v)}
                    className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300 hover:text-white"
                  >
                    <SlidersHorizontal
                      className="h-3.5 w-3.5 text-[#E2B887]"
                      aria-hidden="true"
                    />
                    <span>
                      {isEn
                        ? "Shape keys diagnostic & live test"
                        : "Diagnostic & test des shape keys"}
                    </span>
                    {showShapeKeyDiagnostic ? (
                      <ChevronDown className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                    )}
                  </button>

                  {activeOverrideCount > 0 && (
                    <button
                      type="button"
                      onClick={onResetShapeKeyOverrides}
                      className="text-[11px] font-medium text-[#E2B887] hover:underline"
                    >
                      {isEn ? "Reset test" : "Réinitialiser"} ({activeOverrideCount})
                    </button>
                  )}
                </div>

                {showShapeKeyDiagnostic && (
                  <div className="space-y-2.5 rounded-xl border border-white/8 bg-black/30 p-3">
                    {!shapeKeyInfo ? (
                      <p className="text-[11px] text-zinc-500">
                        {isEn
                          ? "Inspecting 3D meshes and morph targets…"
                          : "Analyse des maillages 3D et morph targets en cours…"}
                      </p>
                    ) : shapeKeyInfo.shapeKeys.length === 0 ? (
                      <p className="text-[11px] text-zinc-400">
                        {isEn
                          ? "No morph targets (shape keys) detected in this .glb file."
                          : "Aucune shape key (morph target) détectée dans ce fichier .glb."}
                      </p>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-zinc-400">
                          <span>
                            {isEn
                              ? `${shapeKeyInfo.shapeKeys.length} detected · ${shapeKeyInfo.smartMappedCount} auto-mapped · ${shapeKeyInfo.meshCount} mesh(es)`
                              : `${shapeKeyInfo.shapeKeys.length} détectée(s) · ${shapeKeyInfo.smartMappedCount} mappée(s) auto · ${shapeKeyInfo.meshCount} mesh(es)`}
                          </span>
                        </div>

                        {/* Search input */}
                        <div className="relative">
                          <Search
                            className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500"
                            aria-hidden="true"
                          />
                          <input
                            type="text"
                            value={shapeKeyQuery}
                            onChange={(e) => setShapeKeyQuery(e.target.value)}
                            placeholder={
                              isEn
                                ? "Filter shape keys or mapped targets…"
                                : "Filtrer par nom ou cible mappée…"
                            }
                            className="w-full rounded-lg border border-white/10 bg-black/45 py-1.5 pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#E2B887]/60 focus:outline-none"
                          />
                        </div>

                        {/* Category filters */}
                        <div className="flex flex-wrap gap-1">
                          {(
                            [
                              { id: "all", fr: "Tout", en: "All" },
                              { id: "mouth", fr: "Bouche", en: "Mouth" },
                              { id: "eyes", fr: "Yeux", en: "Eyes" },
                              { id: "brows", fr: "Sourcils", en: "Brows" },
                              { id: "visemes", fr: "Visèmes", en: "Visemes" },
                              { id: "cheeks", fr: "Joues", en: "Cheeks" },
                              { id: "other", fr: "Autres", en: "Other" },
                            ] as Array<{
                              id: ShapeKeyCategory | "all";
                              fr: string;
                              en: string;
                            }>
                          ).map((cat) => (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => setShapeKeyCategory(cat.id)}
                              className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors ${
                                shapeKeyCategory === cat.id
                                  ? "bg-[#E2B887] text-zinc-950"
                                  : "bg-white/6 text-zinc-400 hover:text-zinc-200"
                              }`}
                            >
                              {isEn ? cat.en : cat.fr}
                            </button>
                          ))}
                        </div>

                        {/* Scrollable list with live sliders */}
                        <div className="companion-scroll max-h-60 space-y-2 overflow-y-auto pr-1">
                          {filteredShapeKeys.length === 0 ? (
                            <p className="py-2 text-center text-[11px] text-zinc-500">
                              {isEn
                                ? "No matching shape keys."
                                : "Aucune shape key correspondante."}
                            </p>
                          ) : (
                            filteredShapeKeys.map((item) => {
                              const overrideVal = shapeKeyOverrides[item.name];
                              const isPinned = overrideVal !== undefined;
                              const sliderVal = overrideVal ?? 0;

                              return (
                                <div
                                  key={item.name}
                                  className={`rounded-lg border px-2.5 py-2 ${
                                    isPinned
                                      ? "border-[#E2B887]/55 bg-[#E2B887]/8"
                                      : "border-white/8 bg-black/35"
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5">
                                        <span className="truncate font-[var(--font-mono)] text-[11px] font-medium text-zinc-100">
                                          {item.name}
                                        </span>
                                        {item.mappedTargets.length > 0 && (
                                          <span
                                            className={`shrink-0 rounded px-1 py-0.2 text-[9px] font-semibold uppercase ${
                                              item.isNativeMatch
                                                ? "bg-emerald-500/15 text-emerald-300"
                                                : "bg-[#E2B887]/15 text-[#E2B887]"
                                            }`}
                                          >
                                            {item.isNativeMatch
                                              ? "Native"
                                              : "Auto"}
                                          </span>
                                        )}
                                      </div>
                                      {item.mappedTargets.length > 0 && (
                                        <div className="mt-0.5 truncate font-[var(--font-mono)] text-[10px] text-zinc-400">
                                          → {item.mappedTargets.join(", ")}
                                        </div>
                                      )}
                                    </div>

                                    <div className="flex shrink-0 items-center gap-1.5">
                                      <span className="w-8 text-right font-[var(--font-mono)] text-[10px] tabular-nums text-zinc-300">
                                        {sliderVal.toFixed(2)}
                                      </span>
                                      {isPinned && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onChangeShapeKeyOverride(
                                              item.name,
                                              null
                                            )
                                          }
                                          aria-label={
                                            isEn
                                              ? `Release ${item.name}`
                                              : `Libérer ${item.name}`
                                          }
                                          className="text-zinc-400 hover:text-white"
                                        >
                                          <X className="h-3 w-3" aria-hidden="true" />
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  <input
                                    type="range"
                                    min={0}
                                    max={1}
                                    step={0.01}
                                    value={sliderVal}
                                    aria-label={item.name}
                                    onChange={(e) =>
                                      onChangeShapeKeyOverride(
                                        item.name,
                                        Number(e.target.value)
                                      )
                                    }
                                    className="mt-1.5 w-full accent-[#E2B887] cursor-pointer"
                                  />
                                </div>
                              );
                            })
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: VOICE & DISPLAY */}
          {activeTab === "display" && (
            <div className="space-y-6">
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-zinc-300">
                    {isEn ? "Expressive neural voices" : "Voix neurales expressives"}
                  </h3>
                  {isLiveConnected && (
                    <span className="text-[11px] text-[#E2B887]">
                      {isEn
                        ? "Applies immediately"
                        : "Appliquée automatiquement"}
                    </span>
                  )}
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-2">
                  {[...VOICE_OPTIONS]
                    .sort((a, b) =>
                      a.lang === lang && b.lang !== lang
                        ? -1
                        : a.lang !== lang && b.lang === lang
                          ? 1
                          : 0
                    )
                    .map((voice) => {
                      const selected = settings.voice === voice.id;
                      const isPreviewing = previewingVoice === voice.id;
                      return (
                        <div
                          key={voice.id}
                          className={`flex flex-col justify-between rounded-xl border p-2.5 transition-colors ${
                            selected
                              ? "border-[#E2B887]/70 bg-[#E2B887]/10 text-zinc-100"
                              : "border-white/10 bg-black/30 text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateSettings((prev) => {
                                const nextLang = voice.lang;
                                const nextInstructions =
                                  nextLang === "en" &&
                                  prev.personality.customInstructions ===
                                    DEFAULT_CUSTOM_INSTRUCTIONS_FR
                                    ? DEFAULT_CUSTOM_INSTRUCTIONS_EN
                                    : nextLang === "fr" &&
                                        prev.personality.customInstructions ===
                                          DEFAULT_CUSTOM_INSTRUCTIONS_EN
                                      ? DEFAULT_CUSTOM_INSTRUCTIONS_FR
                                      : prev.personality.customInstructions;
                                return {
                                  ...prev,
                                  language: nextLang,
                                  voice: voice.id,
                                  personality: {
                                    ...prev.personality,
                                    customInstructions: nextInstructions,
                                  },
                                };
                              })
                            }
                            className="flex flex-col items-start text-left"
                          >
                            <div className="flex w-full items-center justify-between gap-1.5">
                              <span className="text-xs font-semibold text-zinc-100">
                                {voice.label}
                              </span>
                              <span className="rounded bg-white/8 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-zinc-400">
                                {voice.badge}
                              </span>
                            </div>
                            <span className="mt-1 text-[11px] leading-snug text-zinc-400">
                              {isEn ? voice.en : voice.fr}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onPreviewVoice(voice.id)}
                            disabled={previewingVoice !== null && !isPreviewing}
                            className="mt-2 inline-flex items-center gap-1 self-start rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[10px] font-medium text-zinc-200 transition-colors hover:bg-white/12 disabled:opacity-40"
                          >
                            {isPreviewing ? (
                              <Loader2
                                className="h-3 w-3 animate-spin text-[#E2B887]"
                                aria-hidden="true"
                              />
                            ) : (
                              <Volume2
                                className="h-3 w-3 text-[#E2B887]"
                                aria-hidden="true"
                              />
                            )}
                            <span>{isEn ? "Preview" : "Tester"}</span>
                          </button>
                        </div>
                      );
                    })}
                </div>
              </div>

              <div className="space-y-3 border-t border-white/8 pt-5">
                <h3 className="text-xs font-semibold text-zinc-300">
                  {isEn
                    ? "Size & Window backdrop"
                    : "Format & Fond de fenêtre"}
                </h3>

                <div>
                  <span className="block text-[11px] text-zinc-400">
                    {isEn ? "3D stage size" : "Taille de la scène 3D"}
                  </span>
                  <div className="mt-1.5 grid grid-cols-3 gap-1.5 rounded-xl bg-black/40 p-1">
                    {(
                      [
                        { id: "compact", label: isEn ? "Compact" : "Compact" },
                        { id: "medium", label: isEn ? "Medium" : "Standard" },
                        { id: "large", label: isEn ? "Large" : "Grand" },
                      ] as Array<{ id: AvatarSize; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            display: { ...prev.display, avatarSize: opt.id },
                          }))
                        }
                        className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
                          settings.display.avatarSize === opt.id
                            ? "bg-white/12 text-zinc-100"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-[11px] text-zinc-400">
                    {isEn
                      ? "Window background"
                      : "Arrière-plan de la fenêtre"}
                  </span>
                  <div className="mt-1.5 grid grid-cols-4 gap-1 rounded-xl bg-black/40 p-1">
                    {(
                      [
                        {
                          id: "transparent",
                          label: isEn ? "Transparent" : "Transparent",
                        },
                        {
                          id: "obsidian",
                          label: isEn ? "Obsidian" : "Obsidienne",
                        },
                        {
                          id: "pitch",
                          label: isEn ? "Pitch black" : "Noir pur",
                        },
                        { id: "chroma", label: "Chroma" },
                      ] as Array<{ id: BackdropMode; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            display: { ...prev.display, backdropMode: opt.id },
                          }))
                        }
                        className={`rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
                          settings.display.backdropMode === opt.id
                            ? "bg-white/12 text-zinc-100"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-3 border-t border-white/8 pt-5">
                <h3 className="text-xs font-semibold text-zinc-300">
                  {isEn
                    ? "Web Search (Google Grounding)"
                    : "Recherche Web (Google Search)"}
                </h3>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/30 px-3 py-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <Globe
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        settings.webSearchEnabled
                          ? "text-[#E2B887]"
                          : "text-zinc-500"
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                        <span>
                          {isEn
                            ? `Web Search: ${settings.webSearchEnabled ? "Enabled" : "Disabled"}`
                            : `Recherche Web : ${settings.webSearchEnabled ? "Activée" : "Désactivée"}`}
                        </span>
                        {settings.webSearchEnabled && (
                          <span className="h-1.5 w-1.5 rounded-full bg-[#E2B887]" />
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                        {isEn
                          ? "Allows Gemini to look up recent web information and attach clickable sources under subtitles."
                          : "Permet à Gemini de consulter le web en direct et d'afficher ses sources discrètement sous les sous-titres."}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.webSearchEnabled}
                    aria-label={
                      isEn ? "Toggle Web Search" : "Activer ou désactiver la recherche web"
                    }
                    onClick={() =>
                      onUpdateSettings((prev) => ({
                        ...prev,
                        webSearchEnabled: !prev.webSearchEnabled,
                      }))
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-lg border transition-colors ${
                      settings.webSearchEnabled
                        ? "border-[#E2B887]/70 bg-[#E2B887]/25"
                        : "border-white/15 bg-white/5"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-md transition-transform ${
                        settings.webSearchEnabled
                          ? "translate-x-5.5 bg-[#E2B887]"
                          : "translate-x-1 bg-zinc-400"
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/30 px-3 py-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <Zap
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        settings.proactiveModeEnabled
                          ? "text-[#E2B887]"
                          : "text-zinc-500"
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                        <span>
                          {isEn
                            ? `Autonomous mode: ${settings.proactiveModeEnabled ? "Enabled" : "Disabled"}`
                            : `Interactions autonomes : ${settings.proactiveModeEnabled ? "Activées" : "Désactivées"}`}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                        {isEn
                          ? "Allows spontaneous reactions when launching apps, publishing items on the web, or taking healthy breaks."
                          : "Autorise des réactions spontanées à l'ouverture d'une application, lors d'une publication sur le web ou pour suggérer une pause."}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.proactiveModeEnabled}
                    aria-label={
                      isEn
                        ? "Toggle Autonomous mode"
                        : "Activer ou désactiver les interactions autonomes"
                    }
                    onClick={() =>
                      onUpdateSettings((prev) => ({
                        ...prev,
                        proactiveModeEnabled: !prev.proactiveModeEnabled,
                      }))
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-lg border transition-colors ${
                      settings.proactiveModeEnabled
                        ? "border-[#E2B887]/70 bg-[#E2B887]/25"
                        : "border-white/15 bg-white/5"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-md transition-transform ${
                        settings.proactiveModeEnabled
                          ? "translate-x-5.5 bg-[#E2B887]"
                          : "translate-x-1 bg-zinc-400"
                      }`}
                    />
                  </button>
                </div>

                {/* Collapsible Scripted Software Triggers Editor */}
                <div className="rounded-xl border border-white/10 bg-black/25">
                  <button
                    type="button"
                    onClick={() => setShowActivityTriggers((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium text-zinc-200 hover:text-white"
                  >
                    <span className="flex items-center gap-2">
                      <Sparkles
                        className="h-3.5 w-3.5 text-[#E2B887]"
                        aria-hidden="true"
                      />
                      <span>
                        {isEn
                          ? "Scripted software reactions"
                          : "Déclencheurs logiciels scriptés"}
                      </span>
                      <span className="text-[11px] text-zinc-500">
                        ({settings.activityTriggers.filter((t) => t.enabled).length}/
                        {settings.activityTriggers.length})
                      </span>
                    </span>
                    {showActivityTriggers ? (
                      <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
                    )}
                  </button>

                  {showActivityTriggers && (
                    <div className="space-y-2.5 border-t border-white/8 px-3 py-3">
                      <p className="text-[11px] leading-snug text-zinc-400">
                        {isEn
                          ? "Define automatic expressions and gestures triggered by apps, media players, messaging, video, or social posts (active when Autonomous mode is enabled)."
                          : "Définis les expressions et réactions automatiques selon les logiciels ou activités détectés (actifs quand le mode autonome est activé)."}
                      </p>

                      <div className="space-y-2">
                        {settings.activityTriggers.map((rule) => {
                          const isExpanded = expandedTriggerId === rule.id;
                          const updateRule = (
                            patch: Partial<ActivityTriggerRule>
                          ) => {
                            onUpdateSettings((prev) => ({
                              ...prev,
                              activityTriggers: prev.activityTriggers.map((r) =>
                                r.id === rule.id ? { ...r, ...patch } : r
                              ),
                            }));
                          };

                          return (
                            <div
                              key={rule.id}
                              className="rounded-lg border border-white/10 bg-black/35 p-2.5 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedTriggerId(
                                      isExpanded ? null : rule.id
                                    )
                                  }
                                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="h-3 w-3 shrink-0 text-zinc-400" />
                                  ) : (
                                    <ChevronRight className="h-3 w-3 shrink-0 text-zinc-400" />
                                  )}
                                  <span className="truncate text-xs font-medium text-zinc-100">
                                    {rule.label}
                                  </span>
                                  <span className="shrink-0 text-[10px] text-[#E2B887]">
                                    {moodDict[rule.mood]?.label ?? rule.mood}
                                  </span>
                                </button>

                                <div className="flex shrink-0 items-center gap-1.5">
                                  {onTestActivityReaction && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onTestActivityReaction(
                                          rule.mood,
                                          rule.gesture
                                        )
                                      }
                                      title={
                                        isEn
                                          ? "Preview 3D reaction"
                                          : "Tester la réaction 3D"
                                      }
                                      className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300 hover:border-[#E2B887]/50 hover:text-[#E2B887]"
                                    >
                                      <Play className="h-2.5 w-2.5" />
                                      <span>{isEn ? "Test" : "Test"}</span>
                                    </button>
                                  )}
                                  <input
                                    type="checkbox"
                                    checked={rule.enabled}
                                    onChange={(e) =>
                                      updateRule({ enabled: e.target.checked })
                                    }
                                    aria-label={rule.label}
                                    className="h-3.5 w-3.5 accent-[#E2B887]"
                                  />
                                </div>
                              </div>

                              {isExpanded && (
                                <div className="space-y-2 border-t border-white/8 pt-2 text-[11px]">
                                  <div>
                                    <label className="block text-[10px] text-zinc-400">
                                      {isEn ? "Trigger name" : "Nom du déclencheur"}
                                    </label>
                                    <input
                                      type="text"
                                      value={rule.label}
                                      maxLength={60}
                                      onChange={(e) =>
                                        updateRule({ label: e.target.value })
                                      }
                                      className="mt-1 w-full rounded-md border border-white/10 bg-black/50 px-2 py-1 text-xs text-zinc-100 focus:border-[#E2B887]/60 focus:outline-none"
                                    />
                                  </div>

                                  <div>
                                    <label className="block text-[10px] text-zinc-400">
                                      {isEn
                                        ? "App / window keywords (comma-separated)"
                                        : "Mots-clés logiciels / fenêtres (séparés par virgule)"}
                                    </label>
                                    <input
                                      type="text"
                                      value={rule.keywords.join(", ")}
                                      onChange={(e) =>
                                        updateRule({
                                          keywords: e.target.value
                                            .split(",")
                                            .map((s) => s.trim())
                                            .filter(Boolean),
                                        })
                                      }
                                      className="mt-1 w-full rounded-md border border-white/10 bg-black/50 px-2 py-1 font-[var(--font-mono)] text-[11px] text-zinc-200 focus:border-[#E2B887]/60 focus:outline-none"
                                    />
                                  </div>

                                  <div className="grid grid-cols-2 gap-2">
                                    <div>
                                      <label className="block text-[10px] text-zinc-400">
                                        {isEn ? "Expression" : "Expression"}
                                      </label>
                                      <select
                                        value={rule.mood}
                                        onChange={(e) =>
                                          updateRule({
                                            mood: e.target.value as CompanionMood,
                                          })
                                        }
                                        className="mt-1 w-full rounded-md border border-white/10 bg-[#0d0f14] px-2 py-1 text-xs text-zinc-100 focus:border-[#E2B887]/60 focus:outline-none"
                                      >
                                        {MOOD_IDS.map((m) => (
                                          <option key={m} value={m}>
                                            {moodDict[m].label}
                                          </option>
                                        ))}
                                      </select>
                                    </div>

                                    <div>
                                      <label className="block text-[10px] text-zinc-400">
                                        {isEn ? "3D Gesture" : "Geste 3D"}
                                      </label>
                                      <select
                                        value={rule.gesture}
                                        onChange={(e) =>
                                          updateRule({
                                            gesture: e.target
                                              .value as AvatarReactionGesture,
                                          })
                                        }
                                        className="mt-1 w-full rounded-md border border-white/10 bg-[#0d0f14] px-2 py-1 text-xs text-zinc-100 focus:border-[#E2B887]/60 focus:outline-none"
                                      >
                                        {REACTION_GESTURE_OPTIONS.map((g) => (
                                          <option key={g.id} value={g.id}>
                                            {isEn ? g.en : g.fr}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  </div>

                                  <div className="grid grid-cols-2 gap-2">
                                    <div>
                                      <label className="block text-[10px] text-zinc-400">
                                        {isEn ? "Reaction mode" : "Type de réaction"}
                                      </label>
                                      <select
                                        value={rule.reactionMode}
                                        onChange={(e) =>
                                          updateRule({
                                            reactionMode: e.target
                                              .value as ActivityReactionMode,
                                          })
                                        }
                                        className="mt-1 w-full rounded-md border border-white/10 bg-[#0d0f14] px-2 py-1 text-xs text-zinc-100 focus:border-[#E2B887]/60 focus:outline-none"
                                      >
                                        <option value="visual">
                                          {isEn
                                            ? "Visual only (silent)"
                                            : "Visuelle (silencieuse)"}
                                        </option>
                                        <option value="speak">
                                          {isEn
                                            ? "Visual + Speak"
                                            : "Visuelle + Parole"}
                                        </option>
                                      </select>
                                    </div>

                                    <div>
                                      <label className="block text-[10px] text-zinc-400">
                                        {isEn ? "Cooldown (sec)" : "Délai min (sec)"}
                                      </label>
                                      <input
                                        type="number"
                                        min={10}
                                        max={3600}
                                        value={rule.cooldownSec}
                                        onChange={(e) =>
                                          updateRule({
                                            cooldownSec: Math.max(
                                              10,
                                              Number(e.target.value) || 60
                                            ),
                                          })
                                        }
                                        className="mt-1 w-full rounded-md border border-white/10 bg-black/50 px-2 py-1 text-xs text-zinc-100 focus:border-[#E2B887]/60 focus:outline-none"
                                      />
                                    </div>
                                  </div>

                                  {rule.reactionMode === "speak" && (
                                    <div>
                                      <label className="block text-[10px] text-zinc-400">
                                        {isEn
                                          ? "Spoken cue / instruction"
                                          : "Consigne de réaction orale"}
                                      </label>
                                      <input
                                        type="text"
                                        value={rule.spokenPrompt || ""}
                                        onChange={(e) =>
                                          updateRule({
                                            spokenPrompt: e.target.value,
                                          })
                                        }
                                        placeholder={
                                          isEn
                                            ? "React briefly with enthusiasm..."
                                            : "Réagis brièvement avec chaleur..."
                                        }
                                        className="mt-1 w-full rounded-md border border-white/10 bg-black/50 px-2 py-1 text-xs text-zinc-100 focus:border-[#E2B887]/60 focus:outline-none"
                                      />
                                    </div>
                                  )}

                                  <div className="flex justify-end">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateSettings((prev) => ({
                                          ...prev,
                                          activityTriggers:
                                            prev.activityTriggers.filter(
                                              (r) => r.id !== rule.id
                                            ),
                                        }))
                                      }
                                      className="inline-flex items-center gap-1 text-[10px] text-red-400 hover:text-red-300"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                      <span>
                                        {isEn ? "Remove trigger" : "Supprimer"}
                                      </span>
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            const newId = `trigger-custom-${Date.now()}`;
                            const newRule: ActivityTriggerRule = {
                              id: newId,
                              label: isEn
                                ? "New software trigger"
                                : "Nouveau déclencheur",
                              enabled: true,
                              keywords: ["app"],
                              mood: "curious",
                              gesture: "nod",
                              reactionMode: "visual",
                              cooldownSec: 60,
                            };
                            onUpdateSettings((prev) => ({
                              ...prev,
                              activityTriggers: [
                                ...prev.activityTriggers,
                                newRule,
                              ],
                            }));
                            setExpandedTriggerId(newId);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/10"
                        >
                          <Plus className="h-3 w-3 text-[#E2B887]" />
                          <span>
                            {isEn ? "Add trigger" : "Ajouter un déclencheur"}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onUpdateSettings((prev) => ({
                              ...prev,
                              activityTriggers: getDefaultActivityTriggers(lang),
                            }));
                            setExpandedTriggerId(null);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>{isEn ? "Defaults" : "Par défaut"}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-3 border-t border-white/8 pt-5">
                <h3 className="text-xs font-semibold text-zinc-300">
                  {isEn
                    ? "Desktop display options"
                    : "Options d'affichage bureau"}
                </h3>

                {(
                  [
                    {
                      key: "showSubtitles",
                      label: isEn
                        ? "Show discreet subtitles"
                        : "Afficher les sous-titres discrets",
                      desc: isEn
                        ? "Displays the latest lines at the bottom"
                        : "Affiche les dernières répliques en bas de l'écran",
                    },
                    {
                      key: "pinControls",
                      label: isEn
                        ? "Pin control bar"
                        : "Épingler la barre de contrôles",
                      desc: isEn
                        ? "Otherwise it only appears on mouse hover"
                        : "Sinon, elle n'apparaît qu'au survol de la souris",
                    },
                    {
                      key: "compactWindowFrame",
                      label: isEn
                        ? "Borderless desktop window preview"
                        : "Aperçu fenêtre bureau sans bordure",
                      desc: isEn
                        ? "Simulates compact always-on-top desktop widget frame"
                        : "Simule le gabarit compact toujours au premier plan",
                    },
                  ] as const
                ).map((item) => {
                  const checked = settings.display[item.key];
                  return (
                    <label
                      key={item.key}
                      className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/8 bg-black/25 px-3 py-2.5"
                    >
                      <div>
                        <div className="text-xs font-medium text-zinc-200">
                          {item.label}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          {item.desc}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            display: {
                              ...prev.display,
                              [item.key]: e.target.checked,
                            },
                          }))
                        }
                        className="h-4 w-4 accent-[#E2B887]"
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 4: PERSISTENT MEMORY */}
          {activeTab === "memory" && (
            <div className="space-y-6">
              {/* Extract from current session */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/30 p-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-200">
                    {isEn
                      ? "Remember current session"
                      : "Mémoriser la session actuelle"}
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">
                    {isEn
                      ? `${transcripts.length} message(s) · Auto-saved locally`
                      : `${transcripts.length} échange(s) · Sauvegarde auto locale`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleExtractMemory}
                  disabled={isExtractingMemory || transcripts.length === 0}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#E2B887] px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  {isExtractingMemory ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{isEn ? "Extract" : "Extraire"}</span>
                </button>
              </div>

              {memoryFeedback && (
                <p className="text-xs text-zinc-300">{memoryFeedback}</p>
              )}

              {/* Important User Facts */}
              <div className="space-y-3 border-t border-white/8 pt-4">
                <h3 className="text-xs font-semibold text-zinc-300">
                  {isEn
                    ? `Important facts about you (${memory.facts.length})`
                    : `Faits importants sur vous (${memory.facts.length})`}
                </h3>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newFactText}
                    onChange={(e) => setNewFactText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddFact();
                      }
                    }}
                    placeholder={
                      isEn
                        ? "E.g. I code in TypeScript in the evening…"
                        : "Ex. Je développe en TypeScript le soir…"
                    }
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#E2B887]/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddFact}
                    disabled={!newFactText.trim()}
                    aria-label={isEn ? "Add fact" : "Ajouter un fait"}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/8 text-zinc-200 hover:bg-white/15 disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                {memory.facts.length === 0 ? (
                  <p className="text-xs text-zinc-500">
                    {isEn
                      ? "No saved facts yet. Add one manually or extract them after a conversation."
                      : "Aucun fait enregistré pour le moment. Ajoutez-en un ou extrayez-les après une discussion."}
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {memory.facts.map((fact) => (
                      <li
                        key={fact.id}
                        className="flex items-start justify-between gap-2 rounded-xl border border-white/8 bg-black/25 px-3 py-2 text-xs text-zinc-200"
                      >
                        {editingFactId === fact.id ? (
                          <div className="flex flex-1 gap-1.5">
                            <input
                              type="text"
                              value={editingFactValue}
                              onChange={(e) =>
                                setEditingFactValue(e.target.value)
                              }
                              className="min-w-0 flex-1 rounded bg-black/60 px-2 py-1 text-xs text-zinc-100 focus:outline-none"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const trimmed = editingFactValue.trim();
                                if (trimmed) {
                                  onUpdateMemory((prev) => ({
                                    ...prev,
                                    facts: prev.facts.map((f) =>
                                      f.id === fact.id
                                        ? { ...f, text: trimmed }
                                        : f
                                    ),
                                  }));
                                }
                                setEditingFactId(null);
                              }}
                              className="text-[#E2B887] font-medium"
                            >
                              OK
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingFactId(fact.id);
                                setEditingFactValue(fact.text);
                              }}
                              className="flex-1 text-left leading-relaxed hover:text-white"
                              title={
                                isEn ? "Click to edit" : "Cliquer pour modifier"
                              }
                            >
                              {fact.text}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateMemory((prev) => ({
                                  ...prev,
                                  facts: prev.facts.filter(
                                    (f) => f.id !== fact.id
                                  ),
                                }))
                              }
                              aria-label={
                                isEn ? "Delete fact" : "Supprimer ce fait"
                              }
                              className="shrink-0 text-zinc-500 hover:text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Session Summaries */}
              <div className="space-y-3 border-t border-white/8 pt-4">
                <h3 className="text-xs font-semibold text-zinc-300">
                  {isEn
                    ? `Session memories (${memory.sessions.length})`
                    : `Souvenirs des sessions (${memory.sessions.length})`}
                </h3>

                {memory.sessions.length === 0 ? (
                  <p className="text-xs text-zinc-500">
                    {isEn
                      ? "No session summaries saved yet."
                      : "Aucun résumé de session enregistré."}
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {memory.sessions.map((sess) => (
                      <li
                        key={sess.id}
                        className="rounded-xl border border-white/8 bg-black/25 px-3 py-2 text-xs"
                      >
                        <div className="flex items-center justify-between text-[11px] text-zinc-500">
                          <span className="font-[var(--font-mono)] tabular-nums">
                            {new Date(sess.createdAt).toLocaleDateString(
                              isEn ? "en-US" : "fr-FR",
                              {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              }
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateMemory((prev) => ({
                                ...prev,
                                sessions: prev.sessions.filter(
                                  (s) => s.id !== sess.id
                                ),
                              }))
                            }
                            aria-label={
                              isEn
                                ? "Delete memory"
                                : "Supprimer ce souvenir"
                            }
                            className="text-zinc-500 hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>

                        {editingSessionId === sess.id ? (
                          <div className="mt-1.5 flex flex-col gap-1.5">
                            <textarea
                              rows={2}
                              value={editingSessionValue}
                              onChange={(e) =>
                                setEditingSessionValue(e.target.value)
                              }
                              className="w-full rounded bg-black/60 p-2 text-xs text-zinc-100 focus:outline-none"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingSessionId(null)}
                                className="text-zinc-400"
                              >
                                {isEn ? "Cancel" : "Annuler"}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const trimmed = editingSessionValue.trim();
                                  if (trimmed) {
                                    onUpdateMemory((prev) => ({
                                      ...prev,
                                      sessions: prev.sessions.map((s) =>
                                        s.id === sess.id
                                          ? { ...s, summary: trimmed }
                                          : s
                                      ),
                                    }));
                                  }
                                  setEditingSessionId(null);
                                }}
                                className="font-medium text-[#E2B887]"
                              >
                                {isEn ? "Save" : "Enregistrer"}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSessionId(sess.id);
                              setEditingSessionValue(sess.summary);
                            }}
                            className="mt-1 block w-full text-left leading-relaxed text-zinc-300 hover:text-white"
                            title={
                              isEn ? "Click to edit" : "Cliquer pour modifier"
                            }
                          >
                            {sess.summary}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Export & Reset Controls */}
              <div className="space-y-2.5 border-t border-white/8 pt-4">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleExportMemory}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/10"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isEn ? "Export JSON" : "Exporter JSON"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmResetTarget("memory")}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-300 hover:border-red-400/30 hover:text-red-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isEn ? "Clear memory" : "Vider la mémoire"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmResetTarget("all")}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-300 hover:border-red-400/30 hover:text-red-200"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isEn ? "Reset all" : "Tout réinitialiser"}</span>
                  </button>
                </div>

                {confirmResetTarget && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                    <span>
                      {confirmResetTarget === "memory"
                        ? isEn
                          ? "Delete all facts and memories?"
                          : "Effacer tous les faits et souvenirs ?"
                        : isEn
                          ? "Reset memory, 3D avatar, and settings?"
                          : "Réinitialiser mémoire, avatar 3D et réglages ?"}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmResetTarget(null)}
                        className="text-zinc-300 hover:text-white"
                      >
                        {isEn ? "Cancel" : "Annuler"}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (confirmResetTarget === "memory") {
                            if (onClearMemory) {
                              onClearMemory();
                            } else {
                              onUpdateMemory(() => ({
                                facts: [],
                                sessions: [],
                              }));
                            }
                          } else {
                            await onResetAll();
                          }
                          setConfirmResetTarget(null);
                        }}
                        className="font-semibold text-red-200 underline"
                      >
                        {isEn ? "Confirm" : "Confirmer"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

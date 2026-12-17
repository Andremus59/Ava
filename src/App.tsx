import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AlertCircle, Globe, X, Zap } from "lucide-react";
import {
  TalkingHeadAvatar,
  type TalkingHeadHandle,
} from "./components/TalkingHeadAvatar";
import { ControlDock } from "./components/ControlDock";
import { ScreenWatchIndicator } from "./components/ScreenWatchIndicator";
import { SubtitleBar } from "./components/SubtitleBar";
import { useCompanionLive } from "./hooks/useCompanionLive";

const SettingsDrawer = lazy(() =>
  import("./components/SettingsDrawer").then((m) => ({
    default: m.SettingsDrawer,
  }))
);
import type {
  AvatarModelConfig,
  BackdropMode,
  CompanionMemoryData,
  CompanionMood,
  CompanionSettings,
} from "./types/companion";
import { resolveCompanionMood } from "./utils/emotionParser";
import { UI_COPY } from "./utils/i18n";
import type { ShapeKeyInspectionResult } from "./utils/shapeKeyMapper";
import {
  beaconCompileServerSession,
  extractMemoryFromTranscript,
  fetchServerMemoryState,
  syncServerMemoryState,
} from "./utils/apiTransport";
import {
  compileSessionLocally,
  getUnextractedTranscripts,
} from "./utils/sessionCompiler";
import {
  AVATURN_PRESET_MODEL,
  DEFAULT_CUSTOM_INSTRUCTIONS_EN,
  DEFAULT_CUSTOM_INSTRUCTIONS_FR,
  DEFAULT_MEMORY,
  DEFAULT_MODEL_CONFIG,
  DEFAULT_SETTINGS,
  buildDynamicSystemInstruction,
  clearStoredModelsDB,
  deleteLocalGlbModel,
  flushPersistentStateSync,
  getDefaultVoiceForLanguage,
  getLastExtractedMessageId,
  getMemoryClearedAt,
  getPersistedActiveSessionId,
  isEnglishVoice,
  isFrenchVoice,
  loadLocalGlbModels,
  loadMemory,
  loadSettings,
  markLastExtractedMessageId,
  mergeExtractedMemory,
  mergeMemoryStores,
  saveLocalGlbModel,
  saveMemory,
  saveSettings,
  setMemoryClearedAt,
  setPersistedActiveSessionId,
} from "./utils/storage";

const BACKDROP_STYLES: Record<BackdropMode, string> = {
  transparent: "bg-transparent",
  pitch: "bg-[#000000]",
  obsidian: "bg-[#08090B]",
  chroma: "bg-[#00FF00]",
};

export default function App() {
  const [settings, setSettings] = useState<CompanionSettings>(() =>
    loadSettings()
  );
  const [memory, setMemory] = useState<CompanionMemoryData>(() => loadMemory());
  const [localModels, setLocalModels] = useState<AvatarModelConfig[]>([]);
  const [localModelsLoaded, setLocalModelsLoaded] = useState(false);
  const [manualMood, setManualMood] = useState<CompanionMood | null>(null);
  const [shapeKeyInfo, setShapeKeyInfo] =
    useState<ShapeKeyInspectionResult | null>(null);
  const [shapeKeyOverrides, setShapeKeyOverrides] = useState<
    Record<string, number>
  >({});

  // UI visibility states (drawer closed by default; controls appear on hover)
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isStageHovered, setIsStageHovered] = useState(false);
  const [textInputOpen, setTextInputOpen] = useState(false);

  const talkingHeadRef = useRef<TalkingHeadHandle | null>(null);

  // Hydrate saved local .glb models from IndexedDB on startup
  useEffect(() => {
    let active = true;
    void loadLocalGlbModels()
      .then((loaded) => {
        if (active) {
          setLocalModels(loaded);
          setLocalModelsLoaded(true);
        } else {
          loaded.forEach((m) => URL.revokeObjectURL(m.url));
        }
      })
      .catch(() => {
        if (active) setLocalModelsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Revoke object URLs on unmount
  const localModelsRef = useRef(localModels);
  useEffect(() => {
    localModelsRef.current = localModels;
  }, [localModels]);

  useEffect(() => {
    return () => {
      localModelsRef.current.forEach((m) => {
        if (m.url.startsWith("blob:")) {
          URL.revokeObjectURL(m.url);
        }
      });
    };
  }, []);

  // Persist settings and memory automatically
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveMemory(memory);
  }, [memory]);

  const models = useMemo<AvatarModelConfig[]>(() => {
    const isEn = settings.language === "en";
    const defaultLabel = isEn
      ? "Current avatar (Default)"
      : DEFAULT_MODEL_CONFIG.label;
    const avaturnLabel = isEn
      ? "Realistic (Avaturn)"
      : AVATURN_PRESET_MODEL.label;
    const customLabel = isEn
      ? "Custom model (URL)"
      : "Modèle personnalisé (URL)";

    const list: AvatarModelConfig[] = [
      { ...DEFAULT_MODEL_CONFIG, label: defaultLabel },
      { ...AVATURN_PRESET_MODEL, label: avaturnLabel },
    ];
    if (settings.customModelUrl.trim()) {
      list.push({
        id: "custom-url-model",
        label: customLabel,
        source: "url",
        url: settings.customModelUrl.trim(),
        body: "F",
        baseline: { headRotateX: -0.04 },
        createdAt: new Date(0).toISOString(),
      });
    }
    return [...list, ...localModels];
  }, [localModels, settings.customModelUrl, settings.language]);

  const activeModel = useMemo(() => {
    return (
      models.find((m) => m.id === settings.activeModelId) ?? models[0]
    );
  }, [models, settings.activeModelId]);

  const deferModelLoad =
    settings.activeModelId.startsWith("local-glb-") && !localModelsLoaded;

  const systemInstruction = useMemo(
    () => buildDynamicSystemInstruction(settings, memory),
    [settings, memory]
  );

  const handleInitialMemoryLoaded = useCallback(
    (loadedMemory: CompanionMemoryData) => {
      if (
        loadedMemory.facts.length === 0 &&
        loadedMemory.sessions.length === 0
      ) {
        return;
      }
      setMemory((prev) => {
        const merged = mergeMemoryStores(loadedMemory, prev);
        if (
          merged.facts.length === prev.facts.length &&
          merged.sessions.length === prev.sessions.length
        ) {
          return prev;
        }
        return merged;
      });
    },
    []
  );

  const {
    isLiveConnected,
    isConnecting,
    isMicMuted,
    companionState,
    audioLevel,
    aiMood,
    isWatchingScreen,
    screenPreviewUrl,
    liveSubtitle,
    liveSources,
    liveSearchEntryPoint,
    responseTurnId,
    webSearchNotice,
    clearWebSearchNotice,
    clearWebSources,
    transcripts,
    errorMessage,
    clearError,
    startLiveSession,
    stopLiveSession,
    toggleMicMute,
    sendTextMessage,
    previewVoice,
    previewingVoice,
    startScreenShare,
    toggleScreenShare,
    stopScreenShare,
    clearTranscripts,
    flushPendingTranscriptsSync,
    mergeLoadedTranscripts,
    speakTextReplies,
    toggleSpeakTextReplies,
    handleHeadSpeechStateChange,
    handleHeadAudioLevelChange,
    triggerActivityReactionPreview,
  } = useCompanionLive({
    systemInstruction,
    voice: settings.voice,
    language: settings.language,
    companionName: settings.name,
    webSearchEnabled: settings.webSearchEnabled,
    proactiveModeEnabled: settings.proactiveModeEnabled,
    activityTriggers: settings.activityTriggers,
    memoryFacts: memory.facts,
    talkingHeadRef,
    onInitialMemoryLoaded: handleInitialMemoryLoaded,
  });

  // Automatically start screen observation when Autonomous Mode is turned on (or persisted on in Electron)
  const isWatchingScreenRef = useRef(isWatchingScreen);
  useEffect(() => {
    isWatchingScreenRef.current = isWatchingScreen;
  }, [isWatchingScreen]);

  const prevProactiveForScreenRef = useRef<boolean | null>(null);
  useEffect(() => {
    const prev = prevProactiveForScreenRef.current;
    prevProactiveForScreenRef.current = settings.proactiveModeEnabled;

    const isElectron =
      typeof window !== "undefined" && Boolean(window.electronAPI);
    const justEnabled = prev === false && settings.proactiveModeEnabled;
    const enabledOnElectronMount =
      prev === null && isElectron && settings.proactiveModeEnabled;

    if ((justEnabled || enabledOnElectronMount) && !isWatchingScreenRef.current) {
      void startScreenShare();
    }
  }, [settings.proactiveModeEnabled, startScreenShare]);

  // Keep latest refs so window close synchronously compiles & flushes to Electron/Server/localStorage
  const latestSettingsRef = useRef(settings);
  const latestMemoryRef = useRef(memory);
  const latestTranscriptsRef = useRef(transcripts);
  const activeAutoSessionIdRef = useRef<string | null>(
    getPersistedActiveSessionId()
  );
  const serverHydratedRef = useRef(false);
  const serverSyncTimerRef = useRef<number | null>(null);
  const startupCheckedRef = useRef(false);

  useEffect(() => {
    latestSettingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    latestMemoryRef.current = memory;
  }, [memory]);

  useEffect(() => {
    latestTranscriptsRef.current = transcripts;
  }, [transcripts]);

  // Compile any unextracted session exchanges synchronously + flush state on close/background
  const compileAndFlushSessionSnapshot = useCallback(
    (options?: { compileLocally?: boolean }) => {
      const currentTranscripts = flushPendingTranscriptsSync();
      latestTranscriptsRef.current = currentTranscripts;

      const lastId = getLastExtractedMessageId();
      let nextMemory = latestMemoryRef.current;
      let nextLastId = lastId;
      let nextSessionId = activeAutoSessionIdRef.current;

      if (options?.compileLocally !== false) {
        const compiled = compileSessionLocally({
          transcripts: currentTranscripts,
          memory: latestMemoryRef.current,
          lastExtractedMessageId: lastId,
          companionName: latestSettingsRef.current.name,
          language: latestSettingsRef.current.language,
          activeSessionId: activeAutoSessionIdRef.current,
        });
        if (compiled.compiledCount > 0) {
          nextMemory = compiled.memory;
          nextLastId = compiled.lastExtractedMessageId;
          nextSessionId = compiled.activeSessionId;
          latestMemoryRef.current = nextMemory;
          activeAutoSessionIdRef.current = nextSessionId;
          setMemory(nextMemory);
          setMemoryClearedAt(null);
          markLastExtractedMessageId(nextLastId);
          setPersistedActiveSessionId(nextSessionId);
        }
      }

      const clearedAt = getMemoryClearedAt();
      flushPersistentStateSync({
        settings: latestSettingsRef.current,
        memory: nextMemory,
        transcripts: currentTranscripts,
        lastExtractedMessageId: nextLastId,
        activeSessionId: nextSessionId,
        memoryClearedAt: clearedAt,
      });

      return {
        settings: latestSettingsRef.current,
        memory: nextMemory,
        transcripts: currentTranscripts,
        lastExtractedMessageId: nextLastId,
        activeSessionId: nextSessionId,
        memoryClearedAt: clearedAt,
      };
    },
    [flushPendingTranscriptsSync]
  );

  // Startup reload & recovery: compile leftover unextracted turns and hydrate from Express disk store
  useEffect(() => {
    if (startupCheckedRef.current) return;
    startupCheckedRef.current = true;

    const leftover = getUnextractedTranscripts(
      latestTranscriptsRef.current,
      getLastExtractedMessageId()
    );
    if (leftover.length > 0) {
      compileAndFlushSessionSnapshot({ compileLocally: true });
    }

    let active = true;
    void fetchServerMemoryState()
      .then((serverState) => {
        if (!active || !serverState) return;
        const localClearedAt = getMemoryClearedAt();
        const localClearedTs = localClearedAt ? Date.parse(localClearedAt) : 0;
        const serverClearedTs = serverState.memoryClearedAt
          ? Date.parse(serverState.memoryClearedAt)
          : 0;
        const serverUpdatedTs = serverState.updatedAt
          ? Date.parse(serverState.updatedAt)
          : 0;

        if (localClearedTs > 0 && localClearedTs >= serverUpdatedTs) {
          return;
        }
        if (serverClearedTs > 0 && serverClearedTs >= serverUpdatedTs) {
          return;
        }

        const serverFacts = Array.isArray(serverState.memory?.facts)
          ? serverState.memory.facts
          : [];
        const serverSessions = Array.isArray(serverState.memory?.sessions)
          ? serverState.memory.sessions
          : [];
        const serverTranscripts = Array.isArray(serverState.transcripts)
          ? serverState.transcripts
          : [];

        console.log("[Ava Mémoire] État serveur rechargé au démarrage :", {
          faitsCount: serverFacts.length,
          faits: serverFacts.map((f) => ({
            id: f.id,
            text: f.text,
            createdAt: f.createdAt,
          })),
          resumesCount: serverSessions.length,
          resumes: serverSessions.map((s) => ({
            id: s.id,
            summary: s.summary,
            createdAt: s.createdAt,
          })),
          transcriptionsCount: serverTranscripts.length,
          transcriptions: serverTranscripts.map((t) => ({
            id: t.id,
            role: t.role,
            text: t.text,
            timestamp: t.timestamp,
          })),
          lastExtractedMessageId: serverState.lastExtractedMessageId ?? null,
          activeSessionId: serverState.activeSessionId ?? null,
        });

        if (serverFacts.length > 0 || serverSessions.length > 0) {
          setMemory((prev) =>
            mergeMemoryStores(
              { facts: serverFacts, sessions: serverSessions },
              prev
            )
          );
        }
        if (serverTranscripts.length > 0) {
          mergeLoadedTranscripts(serverTranscripts);
        }
        if (serverState.lastExtractedMessageId && !getLastExtractedMessageId()) {
          markLastExtractedMessageId(serverState.lastExtractedMessageId);
        }
        if (serverState.activeSessionId && !activeAutoSessionIdRef.current) {
          activeAutoSessionIdRef.current = serverState.activeSessionId;
          setPersistedActiveSessionId(serverState.activeSessionId);
        }
      })
      .finally(() => {
        serverHydratedRef.current = true;
      });

    return () => {
      active = false;
    };
  }, [compileAndFlushSessionSnapshot, mergeLoadedTranscripts]);

  // Keep server-side persistent memory store in sync during active sessions
  useEffect(() => {
    if (!serverHydratedRef.current) return;
    if (serverSyncTimerRef.current !== null) {
      window.clearTimeout(serverSyncTimerRef.current);
    }
    serverSyncTimerRef.current = window.setTimeout(() => {
      serverSyncTimerRef.current = null;
      void syncServerMemoryState({
        memory,
        transcripts,
        lastExtractedMessageId: getLastExtractedMessageId(),
        activeSessionId: activeAutoSessionIdRef.current,
        memoryClearedAt: getMemoryClearedAt(),
      });
    }, 650);
    return () => {
      if (serverSyncTimerRef.current !== null) {
        window.clearTimeout(serverSyncTimerRef.current);
        serverSyncTimerRef.current = null;
      }
    };
  }, [memory, transcripts]);

  // End-of-session hooks: Electron main close preparation + browser unload/pagehide/hidden beacon
  useEffect(() => {
    const handleBrowserUnload = () => {
      const memoryBeforeLocal = latestMemoryRef.current;
      const lastIdBeforeLocal = getLastExtractedMessageId();
      const sessionIdBeforeLocal = activeAutoSessionIdRef.current;
      const snapshot = compileAndFlushSessionSnapshot({ compileLocally: true });
      if (!window.electronAPI) {
        beaconCompileServerSession({
          transcripts: snapshot.transcripts,
          memory: memoryBeforeLocal,
          lastExtractedMessageId: lastIdBeforeLocal,
          activeSessionId: sessionIdBeforeLocal,
          companionName: latestSettingsRef.current.name,
          language: latestSettingsRef.current.language,
        });
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        const snapshot = compileAndFlushSessionSnapshot({
          compileLocally: false,
        });
        if (!window.electronAPI) {
          beaconCompileServerSession({
            transcripts: snapshot.transcripts,
            memory: snapshot.memory,
            lastExtractedMessageId: snapshot.lastExtractedMessageId ?? null,
            activeSessionId: snapshot.activeSessionId ?? null,
            companionName: latestSettingsRef.current.name,
            language: latestSettingsRef.current.language,
          });
        }
      }
    };

    window.addEventListener("beforeunload", handleBrowserUnload);
    window.addEventListener("pagehide", handleBrowserUnload);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const unsubscribePrepareClose = window.electronAPI?.onPrepareClose?.(() => {
      const rawTranscripts = flushPendingTranscriptsSync();
      latestTranscriptsRef.current = rawTranscripts;
      const lastIdBeforeLocal = getLastExtractedMessageId();

      // Synchronously flush raw transcripts + memory first, then hand off snapshot to Electron main
      // so main process compiles with Gemini (or local fallback) and writes atomically before quit
      flushPersistentStateSync({
        settings: latestSettingsRef.current,
        memory: latestMemoryRef.current,
        transcripts: rawTranscripts,
        lastExtractedMessageId: lastIdBeforeLocal,
        activeSessionId: activeAutoSessionIdRef.current,
        memoryClearedAt: getMemoryClearedAt(),
      });

      window.electronAPI?.sendCloseSnapshot?.({
        settings: latestSettingsRef.current,
        memory: latestMemoryRef.current,
        transcripts: rawTranscripts,
        lastExtractedMessageId: lastIdBeforeLocal,
        activeSessionId: activeAutoSessionIdRef.current,
        memoryClearedAt: getMemoryClearedAt(),
      });
    });

    return () => {
      window.removeEventListener("beforeunload", handleBrowserUnload);
      window.removeEventListener("pagehide", handleBrowserUnload);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      unsubscribePrepareClose?.();
    };
  }, [compileAndFlushSessionSnapshot, flushPendingTranscriptsSync]);

  // Automatic background memory extraction (after live calls end, after 4 new turns, or 6s idle)
  const isAutoExtractingRef = useRef(false);
  const wasLiveConnectedRef = useRef(false);
  const autoExtractTimerRef = useRef<number | null>(null);

  const runBackgroundMemoryExtraction = useCallback(async () => {
    if (isAutoExtractingRef.current) return;
    const currentTranscripts = latestTranscriptsRef.current;
    if (currentTranscripts.length < 2) return;

    const lastExtractedId = getLastExtractedMessageId();
    const unextractedTurns = getUnextractedTranscripts(
      currentTranscripts,
      lastExtractedId
    );
    if (unextractedTurns.length < 2) return;

    const tailMsgId = currentTranscripts[currentTranscripts.length - 1]?.id ?? null;
    isAutoExtractingRef.current = true;
    try {
      const result = await extractMemoryFromTranscript({
        transcript: currentTranscripts.slice(-24).map((t) => ({
          role: t.role === "companion" ? "model" : "user",
          text: t.text,
        })),
        existingFacts: latestMemoryRef.current.facts.map((f) => f.text),
        companionName: latestSettingsRef.current.name,
        language: latestSettingsRef.current.language,
      });

      if (result.newFacts.length > 0 || result.sessionSummary.trim()) {
        const merged = mergeExtractedMemory(
          latestMemoryRef.current,
          result.newFacts,
          result.sessionSummary,
          { updateSessionId: activeAutoSessionIdRef.current }
        );
        latestMemoryRef.current = merged.next;
        setMemory(merged.next);
        setMemoryClearedAt(null);
        if (merged.sessionId) {
          activeAutoSessionIdRef.current = merged.sessionId;
          setPersistedActiveSessionId(merged.sessionId);
        }
      }
      if (tailMsgId) {
        markLastExtractedMessageId(tailMsgId);
      }
    } catch {
      // Deterministic local fallback if AI endpoint/key is unreachable or rate-limited
      const localCompiled = compileSessionLocally({
        transcripts: currentTranscripts,
        memory: latestMemoryRef.current,
        lastExtractedMessageId: lastExtractedId,
        companionName: latestSettingsRef.current.name,
        language: latestSettingsRef.current.language,
        activeSessionId: activeAutoSessionIdRef.current,
      });
      if (localCompiled.compiledCount > 0) {
        latestMemoryRef.current = localCompiled.memory;
        setMemory(localCompiled.memory);
        setMemoryClearedAt(null);
        if (localCompiled.activeSessionId) {
          activeAutoSessionIdRef.current = localCompiled.activeSessionId;
          setPersistedActiveSessionId(localCompiled.activeSessionId);
        }
        if (localCompiled.lastExtractedMessageId) {
          markLastExtractedMessageId(localCompiled.lastExtractedMessageId);
        }
      }
    } finally {
      isAutoExtractingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (autoExtractTimerRef.current !== null) {
      window.clearTimeout(autoExtractTimerRef.current);
      autoExtractTimerRef.current = null;
    }

    const wasLive = wasLiveConnectedRef.current;
    wasLiveConnectedRef.current = isLiveConnected;

    const unextractedCount = getUnextractedTranscripts(
      transcripts,
      getLastExtractedMessageId()
    ).length;

    if (unextractedCount < 2) return;

    if ((wasLive && !isLiveConnected) || unextractedCount >= 4) {
      void runBackgroundMemoryExtraction();
      return;
    }

    autoExtractTimerRef.current = window.setTimeout(() => {
      autoExtractTimerRef.current = null;
      void runBackgroundMemoryExtraction();
    }, 6000);

    return () => {
      if (autoExtractTimerRef.current !== null) {
        window.clearTimeout(autoExtractTimerRef.current);
        autoExtractTimerRef.current = null;
      }
    };
  }, [isLiveConnected, runBackgroundMemoryExtraction, transcripts]);

  const activeMood = useMemo(
    () =>
      resolveCompanionMood({
        manualMood,
        state: companionState,
        aiMood,
      }),
    [aiMood, companionState, manualMood]
  );

  const handleToggleLanguage = useCallback(() => {
    setSettings((prev) => {
      const nextLang = prev.language === "fr" ? "en" : "fr";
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
  }, []);

  const handleChangeShapeKeyOverride = useCallback(
    (key: string, value: number | null) => {
      setShapeKeyOverrides((prev) => {
        const next = { ...prev };
        if (value === null) {
          delete next[key];
        } else {
          next[key] = value;
        }
        return next;
      });
      talkingHeadRef.current?.setShapeKeyOverride(key, value);
    },
    []
  );

  const handleResetShapeKeyOverrides = useCallback(() => {
    setShapeKeyOverrides({});
    talkingHeadRef.current?.clearShapeKeyOverrides();
  }, []);

  const handleSelectModel = useCallback((id: string) => {
    setShapeKeyOverrides({});
    talkingHeadRef.current?.clearShapeKeyOverrides();
    setSettings((prev) => ({
      ...prev,
      activeModelId: id,
    }));
  }, []);

  const handleApplyCustomModelUrl = useCallback((url: string) => {
    setShapeKeyOverrides({});
    talkingHeadRef.current?.clearShapeKeyOverrides();
    setSettings((prev) => ({
      ...prev,
      customModelUrl: url,
      activeModelId: "custom-url-model",
    }));
  }, []);

  const handleUploadLocalGlb = useCallback(async (file: File) => {
    const buffer = await file.arrayBuffer();
    const id = `local-glb-${Date.now()}`;
    const label = file.name.replace(/\.(glb|gltf)$/i, "");
    const saved = await saveLocalGlbModel({
      id,
      label,
      fileName: file.name,
      buffer,
    });
    setShapeKeyOverrides({});
    talkingHeadRef.current?.clearShapeKeyOverrides();
    setLocalModels((prev) => [saved, ...prev]);
    setSettings((prev) => ({
      ...prev,
      activeModelId: saved.id,
    }));
  }, []);

  const handleDeleteLocalModel = useCallback(async (id: string) => {
    await deleteLocalGlbModel(id);
    setLocalModels((prev) => {
      const target = prev.find((m) => m.id === id);
      if (target?.url.startsWith("blob:")) {
        URL.revokeObjectURL(target.url);
      }
      return prev.filter((m) => m.id !== id);
    });
    setSettings((prev) => ({
      ...prev,
      activeModelId:
        prev.activeModelId === id
          ? DEFAULT_MODEL_CONFIG.id
          : prev.activeModelId,
    }));
  }, []);

  const handleResetDefaultModel = useCallback(() => {
    setShapeKeyOverrides({});
    talkingHeadRef.current?.clearShapeKeyOverrides();
    setSettings((prev) => ({
      ...prev,
      activeModelId: DEFAULT_MODEL_CONFIG.id,
    }));
  }, []);

  const handleClearMemory = useCallback(() => {
    const clearedIso = new Date().toISOString();
    const tailId =
      latestTranscriptsRef.current[latestTranscriptsRef.current.length - 1]?.id ??
      null;
    activeAutoSessionIdRef.current = null;
    setPersistedActiveSessionId(null);
    markLastExtractedMessageId(tailId);
    setMemoryClearedAt(clearedIso);
    setMemory(DEFAULT_MEMORY);
    flushPersistentStateSync({
      settings: latestSettingsRef.current,
      memory: DEFAULT_MEMORY,
      transcripts: latestTranscriptsRef.current,
      lastExtractedMessageId: tailId,
      activeSessionId: null,
      memoryClearedAt: clearedIso,
    });
    void syncServerMemoryState({
      memory: DEFAULT_MEMORY,
      transcripts: latestTranscriptsRef.current,
      lastExtractedMessageId: tailId,
      activeSessionId: null,
      memoryClearedAt: clearedIso,
      replace: true,
    });
  }, []);

  const handleResetAll = useCallback(async () => {
    const clearedIso = new Date().toISOString();
    stopLiveSession();
    stopScreenShare();
    clearTranscripts();
    activeAutoSessionIdRef.current = null;
    setPersistedActiveSessionId(null);
    markLastExtractedMessageId(null);
    setMemoryClearedAt(clearedIso);
    await clearStoredModelsDB();
    localModelsRef.current.forEach((m) => {
      if (m.url.startsWith("blob:")) URL.revokeObjectURL(m.url);
    });
    setLocalModels([]);
    setManualMood(null);
    setShapeKeyOverrides({});
    talkingHeadRef.current?.clearShapeKeyOverrides();
    setSettings(DEFAULT_SETTINGS);
    setMemory(DEFAULT_MEMORY);
    flushPersistentStateSync({
      settings: DEFAULT_SETTINGS,
      memory: DEFAULT_MEMORY,
      transcripts: [],
      lastExtractedMessageId: null,
      activeSessionId: null,
      memoryClearedAt: clearedIso,
    });
    void syncServerMemoryState({
      memory: DEFAULT_MEMORY,
      transcripts: [],
      lastExtractedMessageId: null,
      activeSessionId: null,
      memoryClearedAt: clearedIso,
      replace: true,
    });
  }, [clearTranscripts, stopLiveSession, stopScreenShare]);

  // Escape key closes open panels cleanly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (settingsOpen) setSettingsOpen(false);
        else if (textInputOpen) setTextInputOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settingsOpen, textInputOpen]);

  const hoveredRegionsRef = useRef<Set<string>>(new Set());
  const hideControlsTimerRef = useRef<number | null>(null);
  const lastIgnoreMouseRef = useRef<boolean | null>(null);
  const settingsOpenRef = useRef(settingsOpen);
  const textInputOpenRef = useRef(textInputOpen);

  const syncElectronClickThrough = useCallback(() => {
    // Settings drawer or open text input always takes click-capture priority
    if (settingsOpenRef.current || textInputOpenRef.current) {
      if (lastIgnoreMouseRef.current !== false) {
        lastIgnoreMouseRef.current = false;
        window.electronAPI?.setIgnoreMouseEvents?.(false);
      }
      return;
    }

    const hasHoveredRegion = hoveredRegionsRef.current.size > 0;
    const shouldIgnore = !hasHoveredRegion;
    if (lastIgnoreMouseRef.current === shouldIgnore) return;
    lastIgnoreMouseRef.current = shouldIgnore;
    if (shouldIgnore) {
      window.electronAPI?.setIgnoreMouseEvents?.(true, { forward: true });
    } else {
      window.electronAPI?.setIgnoreMouseEvents?.(false);
    }
  }, []);

  const enterInteractiveRegion = useCallback(
    (region: string) => {
      if (hideControlsTimerRef.current !== null) {
        window.clearTimeout(hideControlsTimerRef.current);
        hideControlsTimerRef.current = null;
      }
      hoveredRegionsRef.current.add(region);
      setIsStageHovered(true);
      syncElectronClickThrough();
    },
    [syncElectronClickThrough]
  );

  const leaveInteractiveRegion = useCallback(
    (region: string) => {
      hoveredRegionsRef.current.delete(region);
      syncElectronClickThrough();
      if (hoveredRegionsRef.current.size === 0 && !settingsOpenRef.current) {
        if (hideControlsTimerRef.current !== null) {
          window.clearTimeout(hideControlsTimerRef.current);
        }
        hideControlsTimerRef.current = window.setTimeout(() => {
          hideControlsTimerRef.current = null;
          if (hoveredRegionsRef.current.size === 0 && !settingsOpenRef.current) {
            setIsStageHovered(false);
          }
        }, 240);
      }
    },
    [syncElectronClickThrough]
  );

  const onBustEnter = useCallback(
    () => enterInteractiveRegion("bust"),
    [enterInteractiveRegion]
  );
  const onBustLeave = useCallback(
    () => leaveInteractiveRegion("bust"),
    [leaveInteractiveRegion]
  );
  const onSubtitlesEnter = useCallback(
    () => enterInteractiveRegion("subtitles"),
    [enterInteractiveRegion]
  );
  const onSubtitlesLeave = useCallback(
    () => leaveInteractiveRegion("subtitles"),
    [leaveInteractiveRegion]
  );
  const onControlsEnter = useCallback(
    () => enterInteractiveRegion("controls"),
    [enterInteractiveRegion]
  );
  const onControlsLeave = useCallback(
    () => leaveInteractiveRegion("controls"),
    [leaveInteractiveRegion]
  );
  const onTopBarEnter = useCallback(
    () => enterInteractiveRegion("top-bar"),
    [enterInteractiveRegion]
  );
  const onTopBarLeave = useCallback(
    () => leaveInteractiveRegion("top-bar"),
    [leaveInteractiveRegion]
  );
  const onSettingsEnter = useCallback(
    () => enterInteractiveRegion("settings"),
    [enterInteractiveRegion]
  );
  const onSettingsLeave = useCallback(
    () => leaveInteractiveRegion("settings"),
    [leaveInteractiveRegion]
  );

  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const onResizeEdgeEnter = useCallback(
    () => enterInteractiveRegion("resize-edge"),
    [enterInteractiveRegion]
  );
  const onResizeEdgeLeave = useCallback(
    () => leaveInteractiveRegion("resize-edge"),
    [leaveInteractiveRegion]
  );

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  const hasElectronResize =
    typeof window !== "undefined" &&
    Boolean(
      window.electronAPI?.getWindowBoundsSync &&
        window.electronAPI?.setWindowBounds
    );

  const startWindowResize = useCallback(
    (
      edge:
        | "n"
        | "s"
        | "e"
        | "w"
        | "ne"
        | "nw"
        | "se"
        | "sw",
      e: React.MouseEvent<HTMLDivElement>
    ) => {
      if (e.button !== 0) return;
      const api = window.electronAPI;
      if (!api?.getWindowBoundsSync || !api?.setWindowBounds) return;
      const initialBounds = api.getWindowBoundsSync();
      if (!initialBounds) return;

      e.preventDefault();
      e.stopPropagation();
      api.setIgnoreMouseEvents?.(false);
      resizeCleanupRef.current?.();

      const startScreenX = e.screenX;
      const startScreenY = e.screenY;
      const startX = initialBounds.x ?? window.screenX;
      const startY = initialBounds.y ?? window.screenY;
      const startW = initialBounds.width;
      const startH = initialBounds.height;
      const MIN_W = 300;
      const MIN_H = 380;

      let latestScreenX = startScreenX;
      let latestScreenY = startScreenY;
      let rafId = 0;

      const applyResize = () => {
        rafId = 0;
        const dx = latestScreenX - startScreenX;
        const dy = latestScreenY - startScreenY;

        let nextX = startX;
        let nextY = startY;
        let nextW = startW;
        let nextH = startH;

        if (edge.includes("e")) {
          nextW = Math.max(MIN_W, startW + dx);
        }
        if (edge.includes("s")) {
          nextH = Math.max(MIN_H, startH + dy);
        }
        if (edge.includes("w")) {
          const proposedW = startW - dx;
          nextW = Math.max(MIN_W, proposedW);
          nextX = startX + (startW - nextW);
        }
        if (edge.includes("n")) {
          const proposedH = startH - dy;
          nextH = Math.max(MIN_H, proposedH);
          nextY = startY + (startH - nextH);
        }

        api.setWindowBounds?.({
          x: Math.round(nextX),
          y: Math.round(nextY),
          width: Math.round(nextW),
          height: Math.round(nextH),
        });
      };

      const onMouseMove = (moveEvent: MouseEvent) => {
        latestScreenX = moveEvent.screenX;
        latestScreenY = moveEvent.screenY;
        if (!rafId) {
          rafId = window.requestAnimationFrame(applyResize);
        }
      };

      const cleanup = () => {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          applyResize();
        }
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", cleanup);
        window.removeEventListener("blur", cleanup);
        resizeCleanupRef.current = null;
        leaveInteractiveRegion("resize-edge");
      };

      resizeCleanupRef.current = cleanup;
      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", cleanup);
      window.addEventListener("blur", cleanup);
    },
    [leaveInteractiveRegion]
  );

  const handleClearError = useCallback(() => {
    hoveredRegionsRef.current.delete("top-bar");
    clearError();
    syncElectronClickThrough();
  }, [clearError, syncElectronClickThrough]);

  const hasTopBarItems =
    isWatchingScreen ||
    settings.webSearchEnabled ||
    settings.proactiveModeEnabled ||
    Boolean(errorMessage);

  // Clean "top-bar" systematically when errorMessage becomes null (even when unmounted mid-hover)
  useEffect(() => {
    if (!errorMessage) {
      leaveInteractiveRegion("top-bar");
    }
  }, [errorMessage, leaveInteractiveRegion]);

  useEffect(() => {
    if (!hasTopBarItems) {
      leaveInteractiveRegion("top-bar");
    }
  }, [hasTopBarItems, leaveInteractiveRegion]);

  // Prioritize click capture whenever SettingsDrawer or text input opens or closes
  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
    if (!settingsOpen) {
      hoveredRegionsRef.current.delete("settings");
    }
    syncElectronClickThrough();
  }, [settingsOpen, syncElectronClickThrough]);

  useEffect(() => {
    textInputOpenRef.current = textInputOpen;
    syncElectronClickThrough();
  }, [textInputOpen, syncElectronClickThrough]);

  useEffect(() => {
    syncElectronClickThrough();
    return () => {
      if (hideControlsTimerRef.current !== null) {
        window.clearTimeout(hideControlsTimerRef.current);
      }
    };
  }, [syncElectronClickThrough]);

  const isOverlayMode =
    typeof window !== "undefined" &&
    (window.location.search.includes("overlay=1") ||
      Boolean(window.electronAPI) ||
      window.location.protocol === "file:");
  const isTransparentOverlay =
    settings.display.backdropMode === "transparent" &&
    !settings.display.compactWindowFrame;
  const backdropClass = BACKDROP_STYLES[settings.display.backdropMode];
  const outerBackdropClass =
    isOverlayMode && settings.display.backdropMode === "transparent"
      ? "bg-transparent"
      : settings.display.backdropMode === "chroma"
        ? "bg-[#00FF00]"
        : settings.display.backdropMode === "pitch"
          ? "bg-[#000000]"
          : "bg-[radial-gradient(circle_at_50%_40%,#151822_0%,#06070A_78%)]";

  const controlsVisible =
    isStageHovered || settings.display.pinControls || textInputOpen;
  const copy = UI_COPY[settings.language];

  const stageContent = (
    <div
      onMouseEnter={!isTransparentOverlay ? () => setIsStageHovered(true) : undefined}
      onMouseLeave={!isTransparentOverlay ? () => setIsStageHovered(false) : undefined}
      onTouchStart={() => setIsStageHovered(true)}
      className={`relative flex h-full w-full flex-col items-center justify-between overflow-hidden px-2 py-1 sm:px-3 sm:py-2 transition-colors duration-300 ${
        isTransparentOverlay ? "pointer-events-none" : "pointer-events-auto"
      } ${backdropClass}`}
    >
      {/* Top Bar Area: Screen Watch Indicator, Web Search Indicator & Error Alert */}
      <div
        className={`pointer-events-none z-30 flex w-full flex-col items-center gap-1.5 ${
          hasTopBarItems ? "min-h-[30px]" : "min-h-0"
        }`}
      >
        <div
          onMouseEnter={hasTopBarItems ? onTopBarEnter : undefined}
          onMouseLeave={hasTopBarItems ? onTopBarLeave : undefined}
          className={`flex flex-wrap items-center justify-center gap-2 ${
            isWatchingScreen ||
            settings.webSearchEnabled ||
            settings.proactiveModeEnabled
              ? "pointer-events-auto"
              : "pointer-events-none"
          }`}
        >
          <ScreenWatchIndicator
            isWatching={isWatchingScreen}
            previewUrl={screenPreviewUrl}
            companionName={settings.name}
            language={settings.language}
            onStop={stopScreenShare}
          />

          {settings.webSearchEnabled && (
            <div className="app-no-drag flex items-center gap-2 rounded-xl border border-[#E2B887]/35 bg-zinc-950/88 px-2.5 py-1.5 text-xs text-zinc-200 shadow-lg backdrop-blur-md">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#E2B887] opacity-70" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#E2B887]" />
              </span>
              <Globe className="h-3.5 w-3.5 text-[#E2B887]" aria-hidden="true" />
              <span className="font-medium tracking-wide text-zinc-200">
                {copy.webSearchBadge}
              </span>
              <button
                type="button"
                onClick={() => {
                  clearWebSearchNotice();
                  setSettings((prev) => ({
                    ...prev,
                    webSearchEnabled: false,
                  }));
                }}
                title={copy.webSearchOnTitle}
                aria-label={copy.webSearchOnTitle}
                className="ml-0.5 rounded-lg border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                {copy.stop}
              </button>
            </div>
          )}

          {settings.proactiveModeEnabled && (
            <div className="app-no-drag flex items-center gap-2 rounded-xl border border-[#E2B887]/35 bg-zinc-950/88 px-2.5 py-1.5 text-xs text-zinc-200 shadow-lg backdrop-blur-md">
              <Zap className="h-3.5 w-3.5 text-[#E2B887]" aria-hidden="true" />
              <span className="whitespace-nowrap font-medium tracking-wide text-zinc-200">
                {copy.proactiveBadge}
              </span>
              <button
                type="button"
                onClick={() =>
                  setSettings((prev) => ({
                    ...prev,
                    proactiveModeEnabled: false,
                  }))
                }
                title={copy.proactiveOnTitle}
                aria-label={copy.proactiveOnTitle}
                className="ml-0.5 rounded-lg border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                {copy.stop}
              </button>
            </div>
          )}
        </div>

        {errorMessage && (
          <div
            role="alert"
            onMouseEnter={onTopBarEnter}
            onMouseLeave={onTopBarLeave}
            className="app-no-drag pointer-events-auto flex max-w-[calc(100vw-20px)] sm:max-w-md items-center gap-2 rounded-xl border border-red-400/30 bg-zinc-950/95 px-3 py-1.5 text-[11px] sm:text-xs text-red-200 shadow-xl"
          >
            <AlertCircle
              className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-red-400"
              aria-hidden="true"
            />
            <span className="flex-1 leading-snug">{errorMessage}</span>
            <button
              type="button"
              onClick={handleClearError}
              aria-label={copy.closeAlert}
              className="shrink-0 text-zinc-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* Center Focal Anchor: Real-Time 3D TalkingHead Avatar */}
      <main className="pointer-events-none flex min-h-0 flex-1 items-end justify-center pb-0">
        <div
          onMouseEnter={onBustEnter}
          onMouseLeave={onBustLeave}
          onTouchStart={() => setIsStageHovered(true)}
          className="pointer-events-auto relative flex flex-col items-center justify-end"
        >
          <TalkingHeadAvatar
            ref={talkingHeadRef}
            name={settings.name}
            language={settings.language}
            modelId={activeModel.id}
            modelUrl={activeModel.url}
            modelBody={activeModel.body}
            modelBaseline={activeModel.baseline}
            deferLoad={deferModelLoad}
            framing={settings.display.avatarFraming}
            cameraZoom={settings.display.cameraZoom}
            cameraOffsetY={settings.display.cameraOffsetY}
            size={settings.display.avatarSize}
            state={companionState}
            mood={activeMood}
            audioLevel={audioLevel}
            isLiveConnected={isLiveConnected}
            isConnecting={isConnecting}
            onSpeechStateChange={handleHeadSpeechStateChange}
            onAudioLevelChange={handleHeadAudioLevelChange}
            onShapeKeysDetected={setShapeKeyInfo}
            onResetDefaultModel={handleResetDefaultModel}
          />
        </div>
      </main>

      {/* Bottom Area: Discreet Subtitles & Hover-Only Minimalist Control Dock */}
      <div className="pointer-events-none z-30 flex w-full shrink-0 flex-col items-center gap-1 pb-1.5">
        <SubtitleBar
          visible={settings.display.showSubtitles}
          subtitle={liveSubtitle}
          companionName={settings.name}
          language={settings.language}
          sources={liveSources}
          searchEntryPoint={liveSearchEntryPoint}
          responseTurnId={responseTurnId}
          webSearchNotice={webSearchNotice}
          onClearSources={clearWebSources}
          onHoverEnter={onSubtitlesEnter}
          onHoverLeave={onSubtitlesLeave}
        />

        <ControlDock
          visible={controlsVisible}
          language={settings.language}
          onToggleLanguage={handleToggleLanguage}
          isLiveConnected={isLiveConnected}
          isConnecting={isConnecting}
          isMicMuted={isMicMuted}
          isWatchingScreen={isWatchingScreen}
          webSearchEnabled={settings.webSearchEnabled}
          proactiveModeEnabled={settings.proactiveModeEnabled}
          showSubtitles={settings.display.showSubtitles}
          textInputOpen={textInputOpen}
          onToggleTextInput={() => setTextInputOpen((v) => !v)}
          onStartLive={() => void startLiveSession()}
          onStopLive={stopLiveSession}
          onToggleMute={toggleMicMute}
          onToggleScreenShare={toggleScreenShare}
          onToggleWebSearch={() => {
            clearWebSearchNotice();
            setSettings((prev) => ({
              ...prev,
              webSearchEnabled: !prev.webSearchEnabled,
            }));
          }}
          onToggleProactiveMode={() =>
            setSettings((prev) => ({
              ...prev,
              proactiveModeEnabled: !prev.proactiveModeEnabled,
            }))
          }
          onToggleSubtitles={() =>
            setSettings((prev) => ({
              ...prev,
              display: {
                ...prev.display,
                showSubtitles: !prev.display.showSubtitles,
              },
            }))
          }
          onOpenSettings={() => setSettingsOpen(true)}
          onSendText={(txt) => void sendTextMessage(txt)}
          speakTextReplies={speakTextReplies}
          onToggleSpeakTextReplies={toggleSpeakTextReplies}
          onHoverEnter={onControlsEnter}
          onHoverLeave={onControlsLeave}
        />
      </div>
    </div>
  );

  return (
    <div
      className={`relative flex h-screen w-screen items-center justify-center overflow-hidden ${
        isTransparentOverlay ? "pointer-events-none" : "pointer-events-auto"
      } ${outerBackdropClass}`}
    >
      {settings.display.compactWindowFrame ? (
        <div
          className={`pointer-events-auto relative overflow-hidden rounded-[28px] border border-white/12 shadow-[0_32px_90px_rgba(0,0,0,0.9)] ${
            hasElectronResize
              ? "h-[calc(100vh-14px)] w-[calc(100vw-14px)]"
              : "h-[min(640px,94vh)] w-[min(460px,94vw)]"
          }`}
        >
          {stageContent}
        </div>
      ) : (
        stageContent
      )}

      {/* Invisible Electron frameless window resize borders & corners */}
      {hasElectronResize && (
        <>
          <div
            onMouseEnter={onResizeEdgeEnter}
            onMouseLeave={onResizeEdgeLeave}
            onMouseDown={(e) => startWindowResize("n", e)}
            className="app-no-drag pointer-events-auto fixed inset-x-3 top-0 z-40 h-1.5 cursor-ns-resize"
          />
          <div
            onMouseEnter={onResizeEdgeEnter}
            onMouseLeave={onResizeEdgeLeave}
            onMouseDown={(e) => startWindowResize("s", e)}
            className="app-no-drag pointer-events-auto fixed inset-x-3 bottom-0 z-40 h-1.5 cursor-ns-resize"
          />
          <div
            onMouseEnter={onResizeEdgeEnter}
            onMouseLeave={onResizeEdgeLeave}
            onMouseDown={(e) => startWindowResize("w", e)}
            className="app-no-drag pointer-events-auto fixed inset-y-3 left-0 z-40 w-1.5 cursor-ew-resize"
          />
          <div
            onMouseEnter={onResizeEdgeEnter}
            onMouseLeave={onResizeEdgeLeave}
            onMouseDown={(e) => startWindowResize("e", e)}
            className="app-no-drag pointer-events-auto fixed inset-y-3 right-0 z-40 w-1.5 cursor-ew-resize"
          />
          <div
            onMouseEnter={onResizeEdgeEnter}
            onMouseLeave={onResizeEdgeLeave}
            onMouseDown={(e) => startWindowResize("nw", e)}
            className="app-no-drag pointer-events-auto fixed left-0 top-0 z-50 h-3.5 w-3.5 cursor-nwse-resize"
          />
          <div
            onMouseEnter={onResizeEdgeEnter}
            onMouseLeave={onResizeEdgeLeave}
            onMouseDown={(e) => startWindowResize("ne", e)}
            className="app-no-drag pointer-events-auto fixed right-0 top-0 z-50 h-3.5 w-3.5 cursor-nesw-resize"
          />
          <div
            onMouseEnter={onResizeEdgeEnter}
            onMouseLeave={onResizeEdgeLeave}
            onMouseDown={(e) => startWindowResize("sw", e)}
            className="app-no-drag pointer-events-auto fixed bottom-0 left-0 z-50 h-3.5 w-3.5 cursor-nesw-resize"
          />
          <div
            onMouseEnter={onResizeEdgeEnter}
            onMouseLeave={onResizeEdgeLeave}
            onMouseDown={(e) => startWindowResize("se", e)}
            className="app-no-drag group pointer-events-auto fixed bottom-0 right-0 z-50 flex h-4 w-4 cursor-nwse-resize items-end justify-end p-1"
          >
            <span
              className={`h-2 w-2 rounded-br border-b-2 border-r-2 transition-opacity ${
                controlsVisible
                  ? "border-white/35 opacity-100"
                  : "border-white/25 opacity-0 group-hover:opacity-100"
              }`}
            />
          </div>
        </>
      )}

      {/* Customization & Memory Slide-Over Drawer (lazy-loaded on demand) */}
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDrawer
            isOpen={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            settings={settings}
            onUpdateSettings={setSettings}
            memory={memory}
            onUpdateMemory={setMemory}
            models={models}
            activeModel={activeModel}
            onSelectModel={handleSelectModel}
            onApplyCustomModelUrl={handleApplyCustomModelUrl}
            onUploadLocalGlb={handleUploadLocalGlb}
            onDeleteLocalModel={handleDeleteLocalModel}
            onResetDefaultModel={handleResetDefaultModel}
            manualMood={manualMood}
            activeMood={activeMood}
            onSelectManualMood={setManualMood}
            shapeKeyInfo={shapeKeyInfo}
            shapeKeyOverrides={shapeKeyOverrides}
            onChangeShapeKeyOverride={handleChangeShapeKeyOverride}
            onResetShapeKeyOverrides={handleResetShapeKeyOverrides}
            systemInstructionPreview={systemInstruction}
            transcripts={transcripts}
            onClearMemory={handleClearMemory}
            onResetAll={handleResetAll}
            isLiveConnected={isLiveConnected}
            onPreviewVoice={(v) => void previewVoice(v)}
            previewingVoice={previewingVoice}
            onTestActivityReaction={(mood, gesture) => {
              setManualMood(null);
              triggerActivityReactionPreview(mood, gesture);
            }}
            onHoverEnter={onSettingsEnter}
            onHoverLeave={onSettingsLeave}
          />
        </Suspense>
      )}
    </div>
  );
}

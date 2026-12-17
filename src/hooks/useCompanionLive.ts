import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type {
  FunctionDeclaration,
  GoogleGenAI,
  LiveServerMessage,
} from "@google/genai";
import type { TalkingHeadHandle } from "../components/TalkingHeadAvatar";
import type {
  ActivityTriggerRule,
  AvatarReactionGesture,
  CompanionLanguage,
  CompanionMemoryData,
  CompanionMood,
  CompanionState,
  MemoryFact,
  ProactiveCategory,
  ProactiveEvaluationResult,
  SearchEntryPointChip,
  TranscriptEntry,
  VoiceName,
  WebSearchSource,
} from "../types/companion";
import {
  LiveAudioPlayer,
  computeRms,
  float32ToPcm16Base64,
} from "../utils/audioUtils";
import { parseAndStripEmotionTags } from "../utils/emotionParser";
import {
  buildApiUrl,
  buildLiveWsUrl,
  createDirectAiClient,
  directChatLiveTurn,
  directEvaluateProactiveScreen,
  directPreviewVoice,
  directSpeakProactiveText,
  directStreamChat,
  formatTransportError,
  formatWebSocketCloseDetail,
  getVoiceDictionDirective,
  loadGenAiSdk,
  runClientWebSearchForDirectMode,
  shouldUseDirectGeminiClient,
} from "../utils/apiTransport";
import { shouldTriggerWebSearch } from "../utils/clientWebSearch";
import {
  buildLexicalVarietyInstruction,
  deduplicateRepeatedSentences,
} from "../utils/lexicalVariety";
import {
  buildGetCurrentTimeTool,
  buildLiveTimeContextBlock,
  extractUserLocationFromFacts,
  getSafeDeviceTimeZone,
  resolveTimeForLocationAsync,
} from "../utils/timeContext";
import {
  USER_FIRST_NAME_INTERVAL_MS,
  buildUserFirstNameCadenceInstruction,
  containsUserFirstName,
  extractAddressedCompanionNamesFromTranscripts,
  extractUserFirstNameFromFacts,
} from "../utils/userNameCadence";
import {
  canTriggerProactiveEpisode,
  getEpisodeInfoForProactiveCategory,
  getEpisodeInfoForRuleId,
  getHoldDurationMsForMood,
  getReactionForProactiveCategory,
  hasMatchingWindowForRule,
  isActionSceneCue,
  matchActivityTriggerRule,
  matchConversationalPostureTrigger,
} from "../utils/activityTriggers";
import {
  loadTranscripts,
  markLastExtractedMessageId,
  mergeTranscriptLists,
  readPersistentMemorySnapshot,
  saveTranscripts,
} from "../utils/storage";

function buildClientSearchWebTool(TypeEnum: typeof import("@google/genai").Type): FunctionDeclaration {
  return {
    name: "search_web",
    description:
      "Search the live web ONLY when the user explicitly requests a web lookup or asks for weather, recent news, live sports scores, current prices/rates, or verifiable real-time facts. NEVER call this for normal conversation, personal/memory chat, creative writing, coding help, or screen questions.",
    parameters: {
      type: TypeEnum.OBJECT,
      properties: {
        query: {
          type: TypeEnum.STRING,
          description:
            "Specific search keywords including subject, city, team, or topic",
        },
      },
      required: ["query"],
    },
  };
}

interface UseCompanionLiveOptions {
  systemInstruction: string;
  voice: VoiceName;
  language: CompanionLanguage;
  companionName: string;
  webSearchEnabled: boolean;
  proactiveModeEnabled: boolean;
  activityTriggers: ActivityTriggerRule[];
  memoryFacts?: MemoryFact[];
  talkingHeadRef: RefObject<TalkingHeadHandle | null>;
  onInitialMemoryLoaded?: (memory: CompanionMemoryData) => void;
}

export interface LiveSubtitleState {
  speaker: "user" | "companion";
  text: string;
  updatedAt: number;
}

function downsampleBuffer(
  buffer: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (fromRate === toRate) return buffer;
  const ratio = fromRate / toRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (
      let i = offsetBuffer;
      i < nextOffsetBuffer && i < buffer.length;
      i++
    ) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

const LIVE_CLOCK_BLOCK_RE =
  /\[(?:LIVE CLOCK & TIMEZONE REFERENCE|HORLOGE EN DIRECT ET FUSEAU HORAIRE)\][\s\S]*?(?=\n\n|$)/g;

function injectFreshLiveClock(
  baseInstruction: string,
  language: CompanionLanguage,
  facts: MemoryFact[]
): string {
  const freshClock = buildLiveTimeContextBlock(language, facts);
  if (LIVE_CLOCK_BLOCK_RE.test(baseInstruction)) {
    LIVE_CLOCK_BLOCK_RE.lastIndex = 0;
    return baseInstruction.replace(LIVE_CLOCK_BLOCK_RE, freshClock);
  }
  return `${freshClock}\n\n${baseInstruction}`;
}

function normalizeEchoComparison(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isLikelyEchoTranscript(
  inputCandidate: string,
  companionText: string
): boolean {
  const normIn = normalizeEchoComparison(inputCandidate);
  const normComp = normalizeEchoComparison(companionText);
  if (!normIn || !normComp) return false;
  if (normIn.length >= 6 && normComp.includes(normIn)) {
    return true;
  }
  const inWords = normIn.split(" ").filter((w) => w.length >= 2);
  if (inWords.length >= 3) {
    const compWords = new Set(normComp.split(" "));
    let matches = 0;
    for (const w of inWords) {
      if (compWords.has(w)) matches++;
    }
    if (matches / inWords.length >= 0.7) {
      return true;
    }
  }
  return false;
}

function buildLiveInstructionWithRecentHistory(
  baseInstruction: string,
  transcripts: TranscriptEntry[],
  companionName: string,
  language: CompanionLanguage,
  firstNameCadenceCue = ""
): string {
  const varietyCue = buildLexicalVarietyInstruction(transcripts, language);
  const dynamicCues = [varietyCue, firstNameCadenceCue]
    .filter(Boolean)
    .join("\n\n");
  const recent = transcripts.slice(-10).filter((t) => t.text.trim());
  if (recent.length === 0) {
    return dynamicCues ? `${baseInstruction}\n\n${dynamicCues}` : baseInstruction;
  }
  const isEn = language === "en";
  const lines = recent.map(
    (t) =>
      `- ${t.role === "user" ? (isEn ? "User" : "Utilisateur") : companionName}: ${t.text.trim().slice(0, 260)}`
  );
  const header = isEn
    ? "Recent ongoing conversation context (continue naturally from this):"
    : "Contexte récent de la conversation en cours (poursuis naturellement à partir de ces échanges) :";
  return `${baseInstruction}\n\n${dynamicCues}\n\n${header}\n${lines.join("\n")}`;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

function computeFrameSignature(base64: string): string {
  const len = base64.length;
  if (len <= 64) return `${len}:${base64}`;
  const samples: string[] = [String(len)];
  const step = Math.max(1, Math.floor((len - 8) / 8));
  for (let i = 0; i < 8; i++) {
    const pos = Math.min(len - 4, i * step);
    samples.push(base64.slice(pos, pos + 4));
  }
  return samples.join(":");
}

async function waitForDecodedVideoFrame(
  videoEl: HTMLVideoElement,
  timeoutMs = 1500
): Promise<void> {
  const hasDimensions = () =>
    videoEl.readyState >= 2 &&
    videoEl.videoWidth > 0 &&
    videoEl.videoHeight > 0;

  if (hasDimensions()) {
    await new Promise<void>((resolve) => {
      const rvfc = (
        videoEl as HTMLVideoElement & {
          requestVideoFrameCallback?: (cb: () => void) => number;
        }
      ).requestVideoFrameCallback;
      if (typeof rvfc === "function") {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        const timer = window.setTimeout(finish, 350);
        rvfc.call(videoEl, () => {
          window.clearTimeout(timer);
          finish();
        });
      } else {
        window.requestAnimationFrame(() => resolve());
      }
    });
    return;
  }

  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      videoEl.removeEventListener("loadeddata", onReady);
      videoEl.removeEventListener("playing", onReady);
      videoEl.removeEventListener("canplay", onReady);
      window.clearTimeout(timer);
      resolve();
    };
    const onReady = () => {
      if (hasDimensions()) {
        window.requestAnimationFrame(finish);
      }
    };
    const timer = window.setTimeout(finish, timeoutMs);
    videoEl.addEventListener("loadeddata", onReady);
    videoEl.addEventListener("playing", onReady);
    videoEl.addEventListener("canplay", onReady);
  });
}

const DIFF_W = 32;
const DIFF_H = 18;
const DIFF_BLOCKS_X = 8;
const DIFF_BLOCKS_Y = 6;
const PROACTIVE_EVAL_COOLDOWN_MS = 10_000;
const PROACTIVE_SPEAK_COOLDOWN_MS = 35_000;
const PROACTIVE_USER_QUIET_MS = 4_500;
const PROACTIVE_FIRST_BREAK_MS = 90 * 60 * 1000;
const PROACTIVE_REPEAT_BREAK_MS = 120 * 60 * 1000;

function computeScreenVisualDelta(
  prevRgba: Uint8ClampedArray,
  currRgba: Uint8ClampedArray
): { globalMad: number; changedBlocks: number } {
  const pixelCount = DIFF_W * DIFF_H;
  if (prevRgba.length !== currRgba.length || prevRgba.length < pixelCount * 4) {
    return { globalMad: 0, changedBlocks: 0 };
  }

  let totalDiff = 0;
  const blockW = DIFF_W / DIFF_BLOCKS_X;
  const blockH = DIFF_H / DIFF_BLOCKS_Y;
  const blockSums = new Float64Array(DIFF_BLOCKS_X * DIFF_BLOCKS_Y);
  const blockCounts = new Uint16Array(DIFF_BLOCKS_X * DIFF_BLOCKS_Y);

  for (let y = 0; y < DIFF_H; y++) {
    const by = Math.min(DIFF_BLOCKS_Y - 1, Math.floor(y / blockH));
    for (let x = 0; x < DIFF_W; x++) {
      const bx = Math.min(DIFF_BLOCKS_X - 1, Math.floor(x / blockW));
      const idx = (y * DIFF_W + x) * 4;
      const d =
        (Math.abs(currRgba[idx] - prevRgba[idx]) +
          Math.abs(currRgba[idx + 1] - prevRgba[idx + 1]) +
          Math.abs(currRgba[idx + 2] - prevRgba[idx + 2])) /
        (3 * 255);
      totalDiff += d;
      const bIdx = by * DIFF_BLOCKS_X + bx;
      blockSums[bIdx] += d;
      blockCounts[bIdx]++;
    }
  }

  let changedBlocks = 0;
  for (let i = 0; i < blockSums.length; i++) {
    if (blockCounts[i] > 0 && blockSums[i] / blockCounts[i] >= 0.085) {
      changedBlocks++;
    }
  }

  return {
    globalMad: totalDiff / pixelCount,
    changedBlocks,
  };
}

export function useCompanionLive({
  systemInstruction,
  voice,
  language,
  companionName,
  webSearchEnabled,
  proactiveModeEnabled,
  activityTriggers,
  memoryFacts = [],
  talkingHeadRef,
  onInitialMemoryLoaded,
}: UseCompanionLiveOptions) {
  const [isLiveConnected, setIsLiveConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [companionState, setCompanionState] = useState<CompanionState>("idle");
  const [audioLevel, setAudioLevel] = useState(0);
  const [aiMood, setAiMood] = useState<CompanionMood | null>(null);
  const [isWatchingScreen, setIsWatchingScreen] = useState(false);
  const [screenPreviewUrl, setScreenPreviewUrl] = useState<string | null>(null);
  const [liveSubtitle, setLiveSubtitle] = useState<LiveSubtitleState | null>(
    null
  );
  const [liveSources, setLiveSources] = useState<WebSearchSource[]>([]);
  const [liveSearchEntryPoint, setLiveSearchEntryPoint] = useState<
    SearchEntryPointChip[]
  >([]);
  const [responseTurnId, setResponseTurnId] = useState(0);
  const [webSearchNotice, setWebSearchNotice] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>(() =>
    loadTranscripts()
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [speakTextReplies, setSpeakTextReplies] = useState(true);
  const [previewingVoice, setPreviewingVoice] = useState<VoiceName | null>(null);

  // Refs to prevent stale closures inside audio/timer/ws callbacks
  const wsRef = useRef<WebSocket | null>(null);
  const directLiveSessionRef = useRef<Awaited<
    ReturnType<GoogleGenAI["live"]["connect"]>
  > | null>(null);
  const manualLiveStopRef = useRef(false);
  const serverLiveErrorRef = useRef(false);
  const playerRef = useRef<LiveAudioPlayer | null>(null);
  const liveAudioChainRef = useRef<Promise<void>>(Promise.resolve());
  const liveTurnEpochRef = useRef(0);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const isMicMutedRef = useRef(false);
  const isLiveConnectedRef = useRef(false);
  const systemInstructionRef = useRef(systemInstruction);
  const voiceRef = useRef(voice);
  const prevVoiceRef = useRef(voice);
  const languageRef = useRef(language);
  const prevLanguageRef = useRef(language);
  const companionNameRef = useRef(companionName);
  const webSearchEnabledRef = useRef(webSearchEnabled);
  const proactiveModeEnabledRef = useRef(proactiveModeEnabled);
  const prevProactiveModeRef = useRef(proactiveModeEnabled);
  const activityTriggersRef = useRef<ActivityTriggerRule[]>(activityTriggers);
  const memoryFactsRef = useRef<MemoryFact[]>(memoryFacts);
  const transcriptsRef = useRef<TranscriptEntry[]>(transcripts);

  // TalkingHead audio playback sync & Windows acoustic echo guard refs
  const headSpeakingRef = useRef(false);
  const headAudioLevelRef = useRef(0);
  const micEchoGuardUntilRef = useRef(0);
  const silentPcmCacheRef = useRef<Map<number, string>>(new Map());
  const lastCompanionSpokenTextRef = useRef("");
  const lastCompanionSpokenAtRef = useRef(0);

  // Screen capture refs
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenTimerRef = useRef<number | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestScreenFrameRef = useRef<string | null>(null);
  const isWatchingScreenRef = useRef(false);
  const isCapturingFrameRef = useRef(false);
  const lastSentFrameSigRef = useRef<{ sig: string; sentAt: number } | null>(
    null
  );
  const lastPreviewSigRef = useRef<string | null>(null);
  const screenPreviewObjectUrlRef = useRef<string | null>(null);
  const previewRevokeTimersRef = useRef<Set<number>>(new Set());

  // Autonomous proactive triggers refs
  const lastDiffPixelsRef = useRef<Uint8ClampedArray | null>(null);
  const lastEvaluatedPixelsRef = useRef<Uint8ClampedArray | null>(null);
  const pendingTransitionStartAtRef = useRef<number | null>(null);
  const visualTransitionReadyRef = useRef(false);
  const lastProactiveEvalAtRef = useRef(0);
  const lastProactiveSpokenAtRef = useRef(0);
  const lastUserActivityAtRef = useRef(Date.now());
  const proactiveWorkStartAtRef = useRef(0);
  const lastBreakReminderAtRef = useRef<number | null>(null);
  const previousScreenSummaryRef = useRef("");
  const recentProactiveMessagesRef = useRef<string[]>([]);
  const proactiveInFlightRef = useRef(false);
  const proactiveAbortRef = useRef<AbortController | null>(null);
  const knownWindowNamesRef = useRef<Set<string> | null>(null);
  const pendingWindowContextRef = useRef<string | null>(null);
  const lastWindowPollAtRef = useRef(0);
  const ruleLastTriggeredAtRef = useRef<Map<string, number>>(new Map());
  const moodHoldTimerRef = useRef<number | null>(null);
  const pendingIgnoredReminderAtRef = useRef<number | null>(null);
  const sulkyPoutFiredForReminderRef = useRef(false);
  const lastBreakReminderPoutArmedAtRef = useRef(0);
  const activeTriggerEpisodesRef = useRef<Set<string>>(new Set());
  const spokenTriggerEpisodesRef = useRef<Set<string>>(new Set());
  const ruleAbsentSinceRef = useRef<Map<string, number>>(new Map());
  const visualCategorySeenAtRef = useRef<Map<string, number>>(new Map());
  const pendingDeferredSpeakRuleIdRef = useRef<string | null>(null);
  const openMatchingRuleIdsRef = useRef<Set<string>>(new Set());
  const lastActionSceneGestureAtRef = useRef(0);

  // Transcript streaming accumulators & active request abort controllers
  const pendingInputTextRef = useRef("");
  const pendingOutputRawRef = useRef("");
  const micLevelRef = useRef(0);
  const isThinkingRef = useRef(false);
  const speakTextRepliesRef = useRef(true);
  const chatAbortRef = useRef<AbortController | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const liveTextWatchdogTimerRef = useRef<number | null>(null);

  const clearLiveTextWatchdog = useCallback(() => {
    if (liveTextWatchdogTimerRef.current !== null) {
      window.clearTimeout(liveTextWatchdogTimerRef.current);
      liveTextWatchdogTimerRef.current = null;
    }
  }, []);

  // User first-name session-opening & 15-minute cadence refs
  const sessionStartedAtRef = useRef<number>(Date.now());
  const userFirstNameRef = useRef<string | null>(
    extractUserFirstNameFromFacts(
      memoryFacts,
      companionName,
      extractAddressedCompanionNamesFromTranscripts(transcripts)
    )
  );
  const lastUserFirstNameUsedAtRef = useRef<number | null>(null);
  const firstNameRefreshTimerRef = useRef<number | null>(null);
  const autoReconnectLiveRef = useRef(false);

  useEffect(() => {
    speakTextRepliesRef.current = speakTextReplies;
  }, [speakTextReplies]);

  useEffect(() => {
    systemInstructionRef.current = systemInstruction;
  }, [systemInstruction]);

  useEffect(() => {
    voiceRef.current = voice;
  }, [voice]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    companionNameRef.current = companionName;
  }, [companionName]);

  useEffect(() => {
    memoryFactsRef.current = memoryFacts;
  }, [memoryFacts]);

  const getSilentPcm16Base64 = useCallback((sampleCount: number): string => {
    const safeCount = Math.max(1, sampleCount);
    const cached = silentPcmCacheRef.current.get(safeCount);
    if (cached) return cached;
    const encoded = uint8ArrayToBase64(new Uint8Array(safeCount * 2));
    silentPcmCacheRef.current.set(safeCount, encoded);
    return encoded;
  }, []);

  const buildFirstNameCue = useCallback(() => {
    return buildUserFirstNameCadenceInstruction({
      firstName: userFirstNameRef.current,
      language: languageRef.current,
      lastUsedAt: lastUserFirstNameUsedAtRef.current,
    });
  }, []);

  const clearFirstNameRefreshTimer = useCallback(() => {
    if (firstNameRefreshTimerRef.current !== null) {
      window.clearTimeout(firstNameRefreshTimerRef.current);
      firstNameRefreshTimerRef.current = null;
    }
  }, []);

  const pushUpdatedLiveInstruction = useCallback(() => {
    if (!isLiveConnectedRef.current) return;
    // Update live clock, location, lexical variety, and first-name cadence without re-echoing prior replies
    const freshBase = injectFreshLiveClock(
      systemInstructionRef.current,
      languageRef.current,
      memoryFactsRef.current
    );
    const refreshedInstruction = [
      freshBase,
      buildLexicalVarietyInstruction(transcriptsRef.current, languageRef.current),
      buildFirstNameCue(),
    ]
      .filter(Boolean)
      .join("\n\n");
    if (directLiveSessionRef.current) {
      try {
        directLiveSessionRef.current.sendContextUpdate({
          systemInstruction:
            refreshedInstruction +
            getVoiceDictionDirective(voiceRef.current, languageRef.current),
        });
      } catch {
        // Ignore if session is closing or context update unsupported
      }
    } else if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(
          JSON.stringify({
            type: "updateInstruction",
            systemInstruction: refreshedInstruction,
          })
        );
      } catch {
        // Ignore
      }
    }
  }, [buildFirstNameCue]);

  const scheduleFirstNameRefreshTimer = useCallback(
    (usedAt: number) => {
      clearFirstNameRefreshTimer();
      const delayMs = Math.max(
        50,
        usedAt + USER_FIRST_NAME_INTERVAL_MS - Date.now() + 25
      );
      firstNameRefreshTimerRef.current = window.setTimeout(() => {
        firstNameRefreshTimerRef.current = null;
        pushUpdatedLiveInstruction();
      }, delayMs);
    },
    [clearFirstNameRefreshTimer, pushUpdatedLiveInstruction]
  );

  const recordCompanionSpeechForFirstName = useCallback(
    (text: string) => {
      const firstName = userFirstNameRef.current;
      if (!firstName) return;
      if (!containsUserFirstName(text, firstName)) return;
      const now = Date.now();
      lastUserFirstNameUsedAtRef.current = now;
      scheduleFirstNameRefreshTimer(now);
    },
    [scheduleFirstNameRefreshTimer]
  );

  useEffect(() => {
    const addressedNames = extractAddressedCompanionNamesFromTranscripts(
      transcripts
    );
    const nextFirstName = extractUserFirstNameFromFacts(
      memoryFacts,
      companionName,
      addressedNames
    );
    const prevFirstName = userFirstNameRef.current;
    userFirstNameRef.current = nextFirstName;

    if (!prevFirstName && nextFirstName) {
      const currentSessionMatch = [...transcriptsRef.current]
        .reverse()
        .find(
          (t) =>
            t.role === "companion" &&
            t.timestamp >= sessionStartedAtRef.current &&
            containsUserFirstName(t.text, nextFirstName)
        );
      if (currentSessionMatch) {
        lastUserFirstNameUsedAtRef.current = currentSessionMatch.timestamp;
        scheduleFirstNameRefreshTimer(currentSessionMatch.timestamp);
      } else {
        lastUserFirstNameUsedAtRef.current = null;
        clearFirstNameRefreshTimer();
      }
      pushUpdatedLiveInstruction();
    } else if (prevFirstName && !nextFirstName) {
      lastUserFirstNameUsedAtRef.current = null;
      clearFirstNameRefreshTimer();
      pushUpdatedLiveInstruction();
    } else if (prevFirstName !== nextFirstName) {
      lastUserFirstNameUsedAtRef.current = null;
      clearFirstNameRefreshTimer();
      pushUpdatedLiveInstruction();
    }
  }, [
    clearFirstNameRefreshTimer,
    companionName,
    memoryFacts,
    pushUpdatedLiveInstruction,
    scheduleFirstNameRefreshTimer,
    transcripts,
  ]);

  const prevLocationKeyRef = useRef<string | null>(
    extractUserLocationFromFacts(memoryFacts, language)?.timeZone ?? null
  );

  useEffect(() => {
    const loc = extractUserLocationFromFacts(memoryFacts, language);
    const nextKey = loc ? `${loc.label}|${loc.timeZone}` : null;
    if (prevLocationKeyRef.current === nextKey) return;
    prevLocationKeyRef.current = nextKey;

    if (
      isLiveConnectedRef.current &&
      wsRef.current &&
      wsRef.current.readyState === WebSocket.OPEN
    ) {
      wsRef.current.send(
        JSON.stringify({
          type: "setUserContext",
          userLocation: loc,
          clientTimeZone: getSafeDeviceTimeZone(),
        })
      );
    }
    pushUpdatedLiveInstruction();
  }, [language, memoryFacts, pushUpdatedLiveInstruction]);

  useEffect(() => {
    webSearchEnabledRef.current = webSearchEnabled;
    if (!webSearchEnabled) {
      setWebSearchNotice(null);
      setLiveSources([]);
      setLiveSearchEntryPoint([]);
    }
    if (
      isLiveConnectedRef.current &&
      wsRef.current &&
      wsRef.current.readyState === WebSocket.OPEN
    ) {
      wsRef.current.send(
        JSON.stringify({ type: "setWebSearch", enabled: webSearchEnabled })
      );
    }
    if (isLiveConnectedRef.current && directLiveSessionRef.current) {
      const activeSession = directLiveSessionRef.current;
      void loadGenAiSdk()
        .then(({ Type }) => {
          if (directLiveSessionRef.current !== activeSession) return;
          const decls = webSearchEnabled
            ? [buildGetCurrentTimeTool(Type), buildClientSearchWebTool(Type)]
            : [buildGetCurrentTimeTool(Type)];
          activeSession.sendContextUpdate({
            tools: {
              tools: [{ functionDeclarations: decls }],
            },
          });
        })
        .catch(() => undefined);
    }
  }, [webSearchEnabled]);

  useEffect(() => {
    activityTriggersRef.current = activityTriggers;
  }, [activityTriggers]);

  useEffect(() => {
    proactiveModeEnabledRef.current = proactiveModeEnabled;
    if (proactiveModeEnabled) {
      if (proactiveWorkStartAtRef.current === 0) {
        proactiveWorkStartAtRef.current = Date.now();
      }
      lastEvaluatedPixelsRef.current = lastDiffPixelsRef.current
        ? new Uint8ClampedArray(lastDiffPixelsRef.current)
        : null;
      pendingTransitionStartAtRef.current = null;
      visualTransitionReadyRef.current = false;
    } else {
      proactiveAbortRef.current?.abort();
      proactiveAbortRef.current = null;
      if (moodHoldTimerRef.current) {
        window.clearTimeout(moodHoldTimerRef.current);
        moodHoldTimerRef.current = null;
      }
      proactiveWorkStartAtRef.current = 0;
      lastBreakReminderAtRef.current = null;
      pendingIgnoredReminderAtRef.current = null;
      sulkyPoutFiredForReminderRef.current = false;
      lastBreakReminderPoutArmedAtRef.current = 0;
      activeTriggerEpisodesRef.current.clear();
      spokenTriggerEpisodesRef.current.clear();
      ruleAbsentSinceRef.current.clear();
      visualCategorySeenAtRef.current.clear();
      pendingDeferredSpeakRuleIdRef.current = null;
      openMatchingRuleIdsRef.current.clear();
      lastActionSceneGestureAtRef.current = 0;
      pendingTransitionStartAtRef.current = null;
      visualTransitionReadyRef.current = false;
      knownWindowNamesRef.current = null;
      pendingWindowContextRef.current = null;
    }
  }, [proactiveModeEnabled]);

  useEffect(() => {
    isMicMutedRef.current = isMicMuted;
  }, [isMicMuted]);

  const initialMemoryReadRef = useRef(false);
  const onInitialMemoryLoadedRef = useRef(onInitialMemoryLoaded);

  useEffect(() => {
    onInitialMemoryLoadedRef.current = onInitialMemoryLoaded;
  }, [onInitialMemoryLoaded]);

  // Explicit persistent memory & transcript read at initial UI mount (protected against double render/StrictMode)
  useEffect(() => {
    if (initialMemoryReadRef.current) return;
    initialMemoryReadRef.current = true;

    const snapshot = readPersistentMemorySnapshot({
      log: true,
      once: true,
      sourceLabel: "useCompanionLive:mount",
    });

    if (snapshot.transcripts.length > 0) {
      setTranscripts((prev) => {
        const merged = mergeTranscriptLists(prev, snapshot.transcripts);
        const unchanged =
          merged.length === prev.length &&
          merged.every((item, idx) => item.id === prev[idx]?.id);
        if (unchanged) return prev;
        transcriptsRef.current = merged;
        return merged;
      });
    }

    onInitialMemoryLoadedRef.current?.(snapshot.memory);
  }, []);

  useEffect(() => {
    transcriptsRef.current = transcripts;
    saveTranscripts(transcripts);
  }, [transcripts]);

  // Gently relax AI-driven mood back to null after being idle
  useEffect(() => {
    if (companionState !== "idle" || aiMood === null) return;
    const timer = window.setTimeout(() => {
      setAiMood(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [companionState, aiMood]);

  const handleHeadSpeechStateChange = useCallback((speaking: boolean) => {
    const wasSpeaking = headSpeakingRef.current;
    headSpeakingRef.current = speaking;
    if (speaking) {
      micEchoGuardUntilRef.current = Math.max(
        micEchoGuardUntilRef.current,
        Date.now() + 800
      );
    } else {
      headAudioLevelRef.current = 0;
      if (wasSpeaking) {
        micEchoGuardUntilRef.current = Date.now() + 650;
      }
    }
  }, []);

  const handleHeadAudioLevelChange = useCallback((level: number) => {
    headAudioLevelRef.current = level;
  }, []);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const clearWebSearchNotice = useCallback(() => {
    setWebSearchNotice(null);
  }, []);

  const clearWebSources = useCallback(() => {
    setLiveSources([]);
    setLiveSearchEntryPoint([]);
    setWebSearchNotice(null);
  }, []);

  const appendTranscript = useCallback(
    (role: "user" | "companion", text: string) => {
      const cleaned =
        role === "companion"
          ? deduplicateRepeatedSentences(parseAndStripEmotionTags(text).cleanText)
          : text.trim();
      if (!cleaned) return;
      if (role === "companion") {
        lastCompanionSpokenTextRef.current = cleaned;
        lastCompanionSpokenAtRef.current = Date.now();
        recordCompanionSpeechForFirstName(cleaned);
      }
      const entry: TranscriptEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role,
        text: cleaned,
        timestamp: Date.now(),
      };
      const nextImmediate = [...transcriptsRef.current, entry].slice(-40);
      transcriptsRef.current = nextImmediate;
      setTranscripts((prev) => {
        const next = [...prev, entry].slice(-40);
        transcriptsRef.current = next;
        return next;
      });
    },
    [recordCompanionSpeechForFirstName]
  );

  const applyExpressiveReaction = useCallback(
    (
      mood: CompanionMood,
      gesture: AvatarReactionGesture = "none",
      holdMs?: number
    ) => {
      setAiMood(mood);
      if (gesture && gesture !== "none") {
        talkingHeadRef.current?.playReactionGesture(gesture);
      }
      if (moodHoldTimerRef.current) {
        window.clearTimeout(moodHoldTimerRef.current);
        moodHoldTimerRef.current = null;
      }
      const duration = holdMs ?? getHoldDurationMsForMood(mood);
      if (mood !== "neutral" && duration > 0) {
        moodHoldTimerRef.current = window.setTimeout(() => {
          moodHoldTimerRef.current = null;
          if (!isThinkingRef.current && !headSpeakingRef.current) {
            setAiMood("neutral");
          }
        }, duration);
      }
    },
    [talkingHeadRef]
  );

  const triggerConversationalPostureFromText = useCallback(
    (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;
      const now = Date.now();
      const match = matchConversationalPostureTrigger(
        text,
        ruleLastTriggeredAtRef.current,
        now
      );
      if (!match) return;
      ruleLastTriggeredAtRef.current.set("posture:blow_kiss", now);
      if (isThinkingRef.current || headSpeakingRef.current) {
        talkingHeadRef.current?.playReactionGesture(match.gesture);
      } else {
        applyExpressiveReaction(match.mood, match.gesture, 8_000);
      }
    },
    [applyExpressiveReaction, talkingHeadRef]
  );

  // Flush any buffered live speech fragments into transcript history
  const flushPendingTranscripts = useCallback(() => {
    if (pendingInputTextRef.current.trim()) {
      const finalizedIn = pendingInputTextRef.current.trim();
      appendTranscript("user", finalizedIn);
      pendingInputTextRef.current = "";
      triggerConversationalPostureFromText(finalizedIn);
    }
    if (pendingOutputRawRef.current.trim()) {
      const finalizedOut = parseAndStripEmotionTags(
        pendingOutputRawRef.current
      ).cleanText;
      appendTranscript("companion", pendingOutputRawRef.current);
      pendingOutputRawRef.current = "";
      if (finalizedOut) {
        triggerConversationalPostureFromText(finalizedOut);
      }
    }
  }, [appendTranscript, triggerConversationalPostureFromText]);

  // Synchronous flush returning the up-to-date transcript snapshot for session-end compilation
  const flushPendingTranscriptsSync = useCallback((): TranscriptEntry[] => {
    const additions: TranscriptEntry[] = [];
    const now = Date.now();
    const rawIn = pendingInputTextRef.current.trim();
    if (rawIn) {
      pendingInputTextRef.current = "";
      additions.push({
        id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
        role: "user",
        text: rawIn,
        timestamp: now,
      });
    }
    const rawOut = pendingOutputRawRef.current.trim();
    if (rawOut) {
      pendingOutputRawRef.current = "";
      const cleanedOut = deduplicateRepeatedSentences(
        parseAndStripEmotionTags(rawOut).cleanText
      );
      if (cleanedOut) {
        lastCompanionSpokenTextRef.current = cleanedOut;
        lastCompanionSpokenAtRef.current = now;
        recordCompanionSpeechForFirstName(cleanedOut);
        additions.push({
          id: `${now + 1}-${Math.random().toString(36).slice(2, 7)}`,
          role: "companion",
          text: cleanedOut,
          timestamp: now + 1,
        });
      }
    }
    if (additions.length === 0) {
      return transcriptsRef.current;
    }
    const updated = [...transcriptsRef.current, ...additions].slice(-40);
    transcriptsRef.current = updated;
    setTranscripts(updated);
    saveTranscripts(updated);
    return updated;
  }, [recordCompanionSpeechForFirstName]);

  const mergeLoadedTranscripts = useCallback((loaded: TranscriptEntry[]) => {
    if (!Array.isArray(loaded) || loaded.length === 0) return;
    setTranscripts((prev) => {
      const merged = mergeTranscriptLists(prev, loaded);
      transcriptsRef.current = merged;
      return merged;
    });
  }, []);

  // Throttled loop syncing state & audio level across TalkingHead, fallback player, and mic
  useEffect(() => {
    let rafId = 0;
    let lastState: CompanionState | null = null;
    let lastLevel = -1;
    let lastLevelSentAt = 0;

    const tick = (nowMs: number) => {
      const player = playerRef.current;
      let nextState: CompanionState;
      let nextLevel: number;

      if (headSpeakingRef.current) {
        nextState = "speaking";
        nextLevel = headAudioLevelRef.current;
      } else if (player && player.isPlaying()) {
        nextState = "speaking";
        nextLevel = player.getOutputLevel();
      } else if (isThinkingRef.current) {
        nextState = "thinking";
        nextLevel = 0.15;
      } else if (isLiveConnectedRef.current && !isMicMutedRef.current) {
        nextState = "listening";
        nextLevel = micLevelRef.current;
      } else {
        nextState = "idle";
        nextLevel = 0;
      }

      if (nextState !== lastState) {
        lastState = nextState;
        setCompanionState(nextState);
      }
      const isZeroReset = nextLevel === 0 && lastLevel !== 0;
      if (
        isZeroReset ||
        (nowMs - lastLevelSentAt >= 48 && Math.abs(nextLevel - lastLevel) > 0.03)
      ) {
        lastLevel = nextLevel;
        lastLevelSentAt = nowMs;
        setAudioLevel(nextLevel);
      }

      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const cleanupAudioInput = useCallback(() => {
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }
    if (inputCtxRef.current && inputCtxRef.current.state !== "closed") {
      void inputCtxRef.current.close();
      inputCtxRef.current = null;
    }
    micLevelRef.current = 0;
  }, []);

  // Screen sharing & non-blocking periodic JPEG frame capture (<= 1 FPS)
  const captureScreenFrameAsync = useCallback(
    async (options?: { force?: boolean }): Promise<string | null> => {
      const vid = screenVideoRef.current;
      const cvs = screenCanvasRef.current;
      if (!vid || !cvs) return null;

      if (vid.paused) {
        void vid.play().catch(() => undefined);
      }

      if (vid.readyState < 2 || vid.videoWidth === 0 || vid.videoHeight === 0) {
        return options?.force ? latestScreenFrameRef.current : null;
      }

      if (isCapturingFrameRef.current) {
        return options?.force ? latestScreenFrameRef.current : null;
      }

      isCapturingFrameRef.current = true;
      try {
        const maxDim = 896;
        const largestSide = Math.max(vid.videoWidth, vid.videoHeight);
        const scale = Math.min(1, maxDim / largestSide);
        // Keep even pixel dimensions to prevent 4:2:0 JPEG edge artifacts on Windows
        const targetW = Math.max(2, Math.round(vid.videoWidth * scale) & ~1);
        const targetH = Math.max(2, Math.round(vid.videoHeight * scale) & ~1);

        if (cvs.width !== targetW || cvs.height !== targetH) {
          cvs.width = targetW;
          cvs.height = targetH;
        }

        const ctx = cvs.getContext("2d", { alpha: false });
        if (!ctx) return null;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(vid, 0, 0, targetW, targetH);

        const blob = await new Promise<Blob | null>((resolve) => {
          cvs.toBlob((result) => resolve(result), "image/jpeg", 0.68);
        });
        if (!blob || screenVideoRef.current !== vid) {
          return null;
        }

        const buffer = await blob.arrayBuffer();
        if (screenVideoRef.current !== vid) {
          return null;
        }

        const base64 = uint8ArrayToBase64(new Uint8Array(buffer));
        if (!base64) return null;

        latestScreenFrameRef.current = base64;

        // Track 32x18 visual delta for autonomous proactive triggers
        if (proactiveModeEnabledRef.current) {
          let diffCvs = diffCanvasRef.current;
          if (!diffCvs) {
            diffCvs = document.createElement("canvas");
            diffCvs.width = DIFF_W;
            diffCvs.height = DIFF_H;
            diffCanvasRef.current = diffCvs;
          }
          const dCtx = diffCvs.getContext("2d", { willReadFrequently: true });
          if (dCtx) {
            dCtx.drawImage(cvs, 0, 0, DIFF_W, DIFF_H);
            const currPixels = new Uint8ClampedArray(
              dCtx.getImageData(0, 0, DIFF_W, DIFF_H).data
            );
            const nowMs = Date.now();
            const baselinePixels = lastEvaluatedPixelsRef.current;
            const prevFramePixels = lastDiffPixelsRef.current;

            if (!baselinePixels) {
              lastEvaluatedPixelsRef.current = new Uint8ClampedArray(currPixels);
              pendingTransitionStartAtRef.current = null;
              visualTransitionReadyRef.current = false;
            } else {
              const netDelta = computeScreenVisualDelta(
                baselinePixels,
                currPixels
              );
              if (netDelta.globalMad >= 0.048 || netDelta.changedBlocks >= 2) {
                if (pendingTransitionStartAtRef.current === null) {
                  pendingTransitionStartAtRef.current = nowMs;
                  visualTransitionReadyRef.current = false;
                } else {
                  const elapsed = nowMs - pendingTransitionStartAtRef.current;
                  const frameDelta = prevFramePixels
                    ? computeScreenVisualDelta(prevFramePixels, currPixels)
                    : { globalMad: 0, changedBlocks: 0 };
                  if (
                    elapsed >= 850 &&
                    (frameDelta.globalMad < 0.045 || elapsed >= 1800)
                  ) {
                    visualTransitionReadyRef.current = true;
                  }
                }
              } else {
                pendingTransitionStartAtRef.current = null;
                visualTransitionReadyRef.current = false;
              }
            }
            lastDiffPixelsRef.current = currPixels;
          }
        }

        const sig = computeFrameSignature(base64);
        if (
          sig !== lastPreviewSigRef.current ||
          !screenPreviewObjectUrlRef.current
        ) {
          lastPreviewSigRef.current = sig;
          const nextPreviewUrl = URL.createObjectURL(blob);
          const prevPreviewUrl = screenPreviewObjectUrlRef.current;
          screenPreviewObjectUrlRef.current = nextPreviewUrl;
          setScreenPreviewUrl(nextPreviewUrl);
          if (prevPreviewUrl) {
            const timerId = window.setTimeout(() => {
              previewRevokeTimersRef.current.delete(timerId);
              try {
                URL.revokeObjectURL(prevPreviewUrl);
              } catch {
                // Ignore
              }
            }, 900);
            previewRevokeTimersRef.current.add(timerId);
          }
        }

        return base64;
      } finally {
        isCapturingFrameRef.current = false;
      }
    },
    []
  );

  const sendVideoFrameIfConnected = useCallback(
    (base64: string, force = false) => {
      if (!base64) return;
      const now = Date.now();
      const sig = computeFrameSignature(base64);
      const prev = lastSentFrameSigRef.current;
      if (!force && prev && prev.sig === sig && now - prev.sentAt < 4000) {
        return;
      }

      let sent = false;
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({ type: "video", data: base64, force })
        );
        sent = true;
      }
      if (isLiveConnectedRef.current && directLiveSessionRef.current) {
        try {
          directLiveSessionRef.current.sendRealtimeInput({
            video: { data: base64, mimeType: "image/jpeg" },
          });
          sent = true;
        } catch {
          // Ignore transient send error when session is closing
        }
      }

      if (sent) {
        lastSentFrameSigRef.current = { sig, sentAt: now };
      }
    },
    []
  );

  const streamPcmChunkToAvatar = useCallback(
    async (pcmBase64: string) => {
      const head = talkingHeadRef.current;
      if (head) {
        try {
          await head.streamPcmBase64(pcmBase64);
          return;
        } catch {
          // Fallback to WebAudio PCM player
        }
      }
      if (!playerRef.current) {
        playerRef.current = new LiveAudioPlayer();
      }
      playerRef.current.enqueuePcmBase64(pcmBase64);
    },
    [talkingHeadRef]
  );

  const notifyAvatarStreamEnd = useCallback(() => {
    talkingHeadRef.current?.notifyStreamEnd();
    playerRef.current?.notifyStreamEnd();
  }, [talkingHeadRef]);

  const stopLiveSession = useCallback(() => {
    manualLiveStopRef.current = true;
    clearLiveTextWatchdog();
    clearFirstNameRefreshTimer();
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    proactiveAbortRef.current?.abort();
    proactiveAbortRef.current = null;
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setPreviewingVoice(null);

    flushPendingTranscripts();
    isLiveConnectedRef.current = false;
    isThinkingRef.current = false;
    setIsLiveConnected(false);
    setIsConnecting(false);

    if (wsRef.current) {
      const activeWs = wsRef.current;
      wsRef.current = null;
      try {
        if (activeWs.readyState === WebSocket.OPEN) {
          activeWs.send(JSON.stringify({ type: "close" }));
        }
        activeWs.close(1000, "client_stop");
      } catch {
        // Ignore
      }
    }

    if (directLiveSessionRef.current) {
      const activeDirect = directLiveSessionRef.current;
      directLiveSessionRef.current = null;
      try {
        activeDirect.close();
      } catch {
        // Ignore
      }
    }

    liveTurnEpochRef.current += 1;
    cleanupAudioInput();
    talkingHeadRef.current?.stopSpeaking();
    playerRef.current?.clear();
    headSpeakingRef.current = false;
    headAudioLevelRef.current = 0;
    micEchoGuardUntilRef.current = 0;
    setCompanionState("idle");
  }, [cleanupAudioInput, clearFirstNameRefreshTimer, clearLiveTextWatchdog, flushPendingTranscripts, talkingHeadRef]);

  const startLiveSession = useCallback(async () => {
    if (isLiveConnectedRef.current || isConnecting) return;

    const isAutoReconnect = autoReconnectLiveRef.current;
    autoReconnectLiveRef.current = false;
    if (!isAutoReconnect) {
      sessionStartedAtRef.current = Date.now();
      lastUserFirstNameUsedAtRef.current = null;
      clearFirstNameRefreshTimer();
    }

    manualLiveStopRef.current = false;
    serverLiveErrorRef.current = false;
    setErrorMessage(null);
    setIsConnecting(true);
    void talkingHeadRef.current?.warmUpAudio().catch(() => undefined);

    const isEn = languageRef.current === "en";

    // 1. Validate microphone availability & permissions cleanly (Electron / browser)
    if (!navigator.mediaDevices?.getUserMedia) {
      setIsConnecting(false);
      setErrorMessage(
        isEn
          ? "Microphone API unavailable in this environment. Check Electron media permissions or use text mode."
          : "API microphone indisponible dans cet environnement. Vérifiez les permissions média d'Electron ou passez en mode texte."
      );
      return;
    }

    let micStream: MediaStream;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      setIsConnecting(false);
      const name = err instanceof DOMException ? err.name : "";
      if (
        name === "NotAllowedError" ||
        name === "PermissionDeniedError" ||
        name === "SecurityError"
      ) {
        setErrorMessage(
          isEn
            ? "Microphone permission denied. Allow microphone access in Windows/Electron settings or use text mode."
            : "Permission microphone refusée. Autorisez l'accès au micro dans Windows/Electron ou utilisez le mode texte."
        );
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setErrorMessage(
          isEn
            ? "No microphone detected on this system. Connect a mic or switch to text mode."
            : "Aucun microphone détecté sur ce système. Branchez un micro ou utilisez le mode texte."
        );
      } else if (name === "NotReadableError" || name === "TrackStartError") {
        setErrorMessage(
          isEn
            ? "Microphone is currently busy in another app. Free the audio device and retry."
            : "Le microphone est déjà utilisé par une autre application ou bloqué par Windows."
        );
      } else {
        setErrorMessage(
          isEn
            ? "Unable to access microphone. Check your audio input or switch to text mode."
            : "Impossible d'accéder au microphone. Vérifiez qu'un micro est connecté ou passez en mode texte."
        );
      }
      return;
    }

    micStreamRef.current = micStream;

    if (!playerRef.current) {
      playerRef.current = new LiveAudioPlayer();
    }

    const startMicAudioCapture = async (
      onPcmChunk: (base64Pcm16: string) => void
    ) => {
      try {
        const audioCtx = new AudioContext({ sampleRate: 16000 });
        if (audioCtx.state === "suspended") {
          await audioCtx.resume().catch(() => undefined);
        }
        inputCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(micStream);
        const processor = audioCtx.createScriptProcessor(2048, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (e) => {
          if (isMicMutedRef.current || !isLiveConnectedRef.current) {
            micLevelRef.current = 0;
            return;
          }
          const rawInput = e.inputBuffer.getChannelData(0);
          const resampled =
            audioCtx.sampleRate !== 16000
              ? downsampleBuffer(rawInput, audioCtx.sampleRate, 16000)
              : rawInput;

          // Gate microphone audio while Ava speaks (+650ms tail) so Windows speaker echo never loops back into Live VAD
          const isEchoGuarded =
            headSpeakingRef.current ||
            Boolean(playerRef.current?.isPlaying()) ||
            Date.now() < micEchoGuardUntilRef.current;
          if (isEchoGuarded) {
            micLevelRef.current = 0;
            onPcmChunk(getSilentPcm16Base64(resampled.length));
            return;
          }

          const rms = computeRms(resampled);
          micLevelRef.current = Math.min(1, rms * 5.5);
          onPcmChunk(float32ToPcm16Base64(resampled));
        };

        source.connect(processor);
        const silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;
        processor.connect(silentGain);
        silentGain.connect(audioCtx.destination);
      } catch {
        setErrorMessage(
          isEn
            ? "Browser audio initialization error while starting microphone capture."
            : "Erreur d'initialisation audio lors de la capture micro."
        );
        stopLiveSession();
      }
    };

    const handleLiveAudioOut = (pcmBase64: string) => {
      clearLiveTextWatchdog();
      isThinkingRef.current = false;
      micEchoGuardUntilRef.current = Math.max(
        micEchoGuardUntilRef.current,
        Date.now() + 900
      );
      const epoch = liveTurnEpochRef.current;
      liveAudioChainRef.current = liveAudioChainRef.current
        .then(async () => {
          if (epoch !== liveTurnEpochRef.current) return;
          await streamPcmChunkToAvatar(pcmBase64);
        })
        .catch(() => undefined);
    };

    const handleInputTranscript = (txt: string) => {
      const combinedCandidate = `${pendingInputTextRef.current}${txt}`.trim();
      const recentCompanion =
        pendingOutputRawRef.current ||
        (Date.now() - lastCompanionSpokenAtRef.current < 12_000
          ? lastCompanionSpokenTextRef.current
          : "");
      const inEchoWindow =
        headSpeakingRef.current ||
        Boolean(playerRef.current?.isPlaying()) ||
        Date.now() < micEchoGuardUntilRef.current;
      if (
        inEchoWindow &&
        (!combinedCandidate ||
          !pendingInputTextRef.current.trim() ||
          isLikelyEchoTranscript(combinedCandidate, recentCompanion))
      ) {
        return;
      }
      if (
        recentCompanion &&
        Date.now() - lastCompanionSpokenAtRef.current < 6_000 &&
        isLikelyEchoTranscript(combinedCandidate, recentCompanion)
      ) {
        return;
      }

      lastUserActivityAtRef.current = Date.now();
      pendingIgnoredReminderAtRef.current = null;
      sulkyPoutFiredForReminderRef.current = false;
      proactiveAbortRef.current?.abort();
      if (!pendingInputTextRef.current.trim()) {
        setResponseTurnId((id) => id + 1);
        setLiveSources([]);
        setLiveSearchEntryPoint([]);
        setWebSearchNotice(null);
      }
      if (pendingOutputRawRef.current.trim()) {
        appendTranscript("companion", pendingOutputRawRef.current);
        pendingOutputRawRef.current = "";
      }
      pendingInputTextRef.current += txt;
      if (/[\s.,!?;:…)"'»]$/.test(txt)) {
        triggerConversationalPostureFromText(pendingInputTextRef.current);
      }
      setLiveSubtitle({
        speaker: "user",
        text: pendingInputTextRef.current.trim(),
        updatedAt: Date.now(),
      });
    };

    const handleOutputTranscript = (txt: string) => {
      clearLiveTextWatchdog();
      isThinkingRef.current = false;
      if (!pendingOutputRawRef.current.trim()) {
        setResponseTurnId((id) => id + 1);
      }
      if (pendingInputTextRef.current.trim()) {
        appendTranscript("user", pendingInputTextRef.current);
        pendingInputTextRef.current = "";
      }
      pendingOutputRawRef.current += txt;
      const { cleanText: rawClean, mood } = parseAndStripEmotionTags(
        pendingOutputRawRef.current
      );
      const cleanText = deduplicateRepeatedSentences(rawClean);
      if (mood) setAiMood(mood);
      if (cleanText) {
        lastCompanionSpokenTextRef.current = cleanText;
        lastCompanionSpokenAtRef.current = Date.now();
        if (/[\s.,!?;:…)"'»]$/.test(cleanText)) {
          triggerConversationalPostureFromText(cleanText);
        }
        setLiveSubtitle({
          speaker: "companion",
          text: cleanText,
          updatedAt: Date.now(),
        });
      }
    };

    const handleInterrupted = () => {
      clearLiveTextWatchdog();
      liveTurnEpochRef.current += 1;
      talkingHeadRef.current?.stopSpeaking();
      playerRef.current?.clear();
      headSpeakingRef.current = false;
      headAudioLevelRef.current = 0;
      micEchoGuardUntilRef.current = 0;
      isThinkingRef.current = false;
      flushPendingTranscripts();
    };

    const handleTurnComplete = () => {
      clearLiveTextWatchdog();
      const epoch = liveTurnEpochRef.current;
      liveAudioChainRef.current = liveAudioChainRef.current
        .then(() => {
          if (epoch !== liveTurnEpochRef.current) return;
          notifyAvatarStreamEnd();
        })
        .catch(() => undefined);
      isThinkingRef.current = false;
      flushPendingTranscripts();
    };

    // 2A. Standalone Electron file:// mode (no backend URL): direct @google/genai Live session
    if (shouldUseDirectGeminiClient()) {
      try {
        const [{ Modality, Type }, liveAi] = await Promise.all([
          loadGenAiSdk(),
          createDirectAiClient(true),
        ]);
        const clientSearchWebTool = buildClientSearchWebTool(Type);
        const clientTimeTool = buildGetCurrentTimeTool(Type);
        let ready = false;
        let useSearchTool = webSearchEnabledRef.current;

        const connectDirect = async (withSearchTool: boolean) => {
          const toolDeclarations = withSearchTool
            ? [clientTimeTool, clientSearchWebTool]
            : [clientTimeTool];
          const freshInstruction = injectFreshLiveClock(
            systemInstructionRef.current,
            languageRef.current,
            memoryFactsRef.current
          );
          const session = await liveAi.live.connect({
            model: "gemini-4-live",
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: voiceRef.current },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              tools: [{ functionDeclarations: toolDeclarations }],
              systemInstruction:
                buildLiveInstructionWithRecentHistory(
                  freshInstruction,
                  transcriptsRef.current,
                  companionNameRef.current,
                  languageRef.current,
                  buildFirstNameCue()
                ) +
                getVoiceDictionDirective(voiceRef.current, languageRef.current),
            },
            callbacks: {
              onmessage: (message: LiveServerMessage) => {
                const toolCalls = message.toolCall?.functionCalls;
                if (toolCalls && toolCalls.length > 0 && session) {
                  clearLiveTextWatchdog();
                  void (async () => {
                    const responses = await Promise.all(
                      toolCalls.map(async (call) => {
                        if (call.name === "get_current_time") {
                          const locArg = String(
                            (call.args as { location?: unknown })?.location ?? ""
                          ).trim();
                          const resolved = await resolveTimeForLocationAsync(
                            locArg,
                            {
                              language: languageRef.current,
                              facts: memoryFactsRef.current,
                              fallbackTimeZone: getSafeDeviceTimeZone(),
                            }
                          );
                          return {
                            id: call.id,
                            name: call.name,
                            response: {
                              ok: resolved.ok,
                              location: resolved.locationLabel,
                              timeZone: resolved.timeZone,
                              date: resolved.dateIso,
                              time24: resolved.time24,
                              utcOffset: resolved.utcOffset,
                              formatted:
                                languageRef.current === "en"
                                  ? resolved.formattedEn
                                  : resolved.formattedFr,
                              isMultiZoneCountryDefault: Boolean(
                                resolved.isMultiZoneCountryDefault
                              ),
                              ...(resolved.error ? { error: resolved.error } : {}),
                            },
                          };
                        }
                        if (call.name === "search_web") {
                          const query = String(
                            (call.args as { query?: unknown })?.query ?? ""
                          ).trim();
                          const effectiveQuery =
                            query || pendingInputTextRef.current.trim();
                          if (
                            !shouldTriggerWebSearch(effectiveQuery, {
                              hasScreenContext: Boolean(
                                latestScreenFrameRef.current
                              ),
                            })
                          ) {
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: false,
                                skipped: true,
                                results:
                                  languageRef.current === "en"
                                    ? "Web search is not needed for casual, personal, creative, or screen questions. Answer directly."
                                    : "Recherche web inutile pour une discussion générale, personnelle, créative ou sur l'écran. Réponds directement.",
                              },
                            };
                          }
                          const searchRes =
                            await runClientWebSearchForDirectMode(
                              effectiveQuery,
                              languageRef.current
                            );
                          if (searchRes.sources.length > 0) {
                            setLiveSources(searchRes.sources);
                          }
                          if (searchRes.searchEntryPoint.length > 0) {
                            setLiveSearchEntryPoint(searchRes.searchEntryPoint);
                          }
                          if (!searchRes.hasResults && searchRes.notice) {
                            setWebSearchNotice(searchRes.notice);
                          }
                          return {
                            id: call.id,
                            name: call.name,
                            response: {
                              ok: searchRes.hasResults,
                              results: searchRes.hasResults
                                ? searchRes.contextBlock
                                : searchRes.notice || "No web results found.",
                            },
                          };
                        }
                        return {
                          id: call.id,
                          name: call.name,
                          response: { error: "Unsupported tool" },
                        };
                      })
                    );
                    try {
                      session.sendToolResponse({ functionResponses: responses });
                    } catch {
                      // Ignore
                    }
                  })();
                }

                const content = message.serverContent;
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    handleLiveAudioOut(part.inlineData.data);
                  }
                }
                if (content?.inputTranscription?.text) {
                  handleInputTranscript(content.inputTranscription.text);
                }
                if (content?.outputTranscription?.text) {
                  handleOutputTranscript(content.outputTranscription.text);
                }
                if (content?.interrupted) handleInterrupted();
                if (content?.turnComplete) handleTurnComplete();
              },
              onerror: (err) => {
                if (!ready || manualLiveStopRef.current) return;
                setErrorMessage(
                  formatTransportError(err, languageRef.current, "live")
                );
                stopLiveSession();
              },
              onclose: (ev) => {
                if (manualLiveStopRef.current || !ready) return;
                const detail = formatWebSocketCloseDetail(
                  ev?.code,
                  ev?.reason,
                  languageRef.current
                );
                setErrorMessage(
                  languageRef.current === "en"
                    ? `Live WebSocket closed ${detail}`
                    : `Connexion WebSocket Live fermée ${detail}`
                );
                stopLiveSession();
              },
            },
          });
          return session;
        };

        let session;
        try {
          session = await connectDirect(useSearchTool);
        } catch (firstErr) {
          if (useSearchTool) {
            useSearchTool = false;
            session = await connectDirect(false);
            const reasonDetail = formatTransportError(
              firstErr,
              languageRef.current,
              "live"
            );
            setWebSearchNotice(
              isEn
                ? `Live web search tool disabled for voice stability (${reasonDetail}).`
                : `Outil de recherche web désactivé pour stabiliser l'appel vocal (${reasonDetail}).`
            );
          } else {
            throw firstErr;
          }
        }

        if (manualLiveStopRef.current) {
          try {
            session.close();
          } catch {
            // Ignore
          }
          return;
        }

        ready = true;
        directLiveSessionRef.current = session;
        isLiveConnectedRef.current = true;
        setIsLiveConnected(true);
        setIsConnecting(false);

        void (async () => {
          const immediateFrame =
            (screenVideoRef.current
              ? await captureScreenFrameAsync({ force: true })
              : null) || latestScreenFrameRef.current;
          if (
            immediateFrame &&
            directLiveSessionRef.current === session &&
            !manualLiveStopRef.current
          ) {
            sendVideoFrameIfConnected(immediateFrame, true);
          }
        })();

        await startMicAudioCapture((base64Pcm) => {
          directLiveSessionRef.current?.sendRealtimeInput({
            audio: { data: base64Pcm, mimeType: "audio/pcm;rate=16000" },
          });
        });
      } catch (err) {
        setErrorMessage(
          formatTransportError(err, languageRef.current, "live")
        );
        stopLiveSession();
      }
      return;
    }

    // 2B. Standard Express WebSocket bridge (/ws/live)
    const liveWsUrl = buildLiveWsUrl();
    const ws = new WebSocket(liveWsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      const freshInstruction = injectFreshLiveClock(
        systemInstructionRef.current,
        languageRef.current,
        memoryFactsRef.current
      );
      const userLocation = extractUserLocationFromFacts(
        memoryFactsRef.current,
        languageRef.current
      );
      ws.send(
        JSON.stringify({
          type: "init",
          systemInstruction: buildLiveInstructionWithRecentHistory(
            freshInstruction,
            transcriptsRef.current,
            companionNameRef.current,
            languageRef.current,
            buildFirstNameCue()
          ),
          voiceName: voiceRef.current,
          language: languageRef.current,
          webSearchEnabled: webSearchEnabledRef.current,
          proactiveModeEnabled: proactiveModeEnabledRef.current,
          clientTimeZone: getSafeDeviceTimeZone(),
          userLocation,
        })
      );
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as {
          type?: string;
          data?: string;
          text?: string;
          message?: string;
          reason?: string;
          code?: number | string;
          closeCode?: number;
          sources?: WebSearchSource[];
          searchEntryPoint?: SearchEntryPointChip[];
        };

        if (msg.type === "ready") {
          isLiveConnectedRef.current = true;
          setIsLiveConnected(true);
          setIsConnecting(false);

          void (async () => {
            const immediateFrame =
              (screenVideoRef.current
                ? await captureScreenFrameAsync({ force: true })
                : null) || latestScreenFrameRef.current;
            if (
              immediateFrame &&
              wsRef.current === ws &&
              ws.readyState === WebSocket.OPEN
            ) {
              sendVideoFrameIfConnected(immediateFrame, true);
            }
          })();

          void startMicAudioCapture((base64) => {
            if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(
                JSON.stringify({ type: "audio", data: base64 })
              );
            }
          });
        } else if (msg.type === "audio" && msg.data) {
          handleLiveAudioOut(msg.data);
        } else if (msg.type === "toolActivity") {
          clearLiveTextWatchdog();
        } else if (msg.type === "modelText" && msg.text) {
          handleOutputTranscript(msg.text);
        } else if (msg.type === "inputTranscript" && msg.text) {
          handleInputTranscript(msg.text);
        } else if (msg.type === "outputTranscript" && msg.text) {
          handleOutputTranscript(msg.text);
        } else if (msg.type === "sources" && Array.isArray(msg.sources)) {
          setLiveSources(msg.sources);
          if (Array.isArray(msg.searchEntryPoint)) {
            setLiveSearchEntryPoint(msg.searchEntryPoint);
          }
        } else if (msg.type === "webSearchWarning" && msg.message) {
          setWebSearchNotice(msg.message);
        } else if (msg.type === "interrupted") {
          handleInterrupted();
        } else if (msg.type === "turnComplete") {
          handleTurnComplete();
        } else if (msg.type === "error") {
          serverLiveErrorRef.current = true;
          isThinkingRef.current = false;
          const baseMsg =
            msg.message ||
            (languageRef.current === "en"
              ? "Gemini Live connection error."
              : "Erreur de connexion avec Gemini Live.");
          const withCode =
            typeof msg.closeCode === "number"
              ? `${baseMsg} (code ${msg.closeCode})`
              : baseMsg;
          setErrorMessage(withCode);
          stopLiveSession();
        } else if (msg.type === "closed") {
          const closeCodeNum =
            typeof msg.code === "number" ? msg.code : undefined;
          if (
            !manualLiveStopRef.current &&
            !serverLiveErrorRef.current &&
            (!isLiveConnectedRef.current ||
              (closeCodeNum && closeCodeNum !== 1000 && closeCodeNum !== 1005))
          ) {
            serverLiveErrorRef.current = true;
            const detail = formatWebSocketCloseDetail(
              closeCodeNum,
              msg.reason,
              languageRef.current
            );
            setErrorMessage(
              languageRef.current === "en"
                ? `Live WebSocket closed unexpectedly ${detail}`
                : `Connexion WebSocket interrompue avec le serveur Live ${detail}`
            );
          }
          stopLiveSession();
        }
      } catch {
        // Ignore malformed WS message
      }
    };

    ws.onerror = () => {
      // Let onclose surface the exact WebSocket CloseEvent code & reason when possible;
      // if socket never closes normally, ensure clean fallback in onclose.
    };

    ws.onclose = (event) => {
      const wasConnected = isLiveConnectedRef.current;
      const shouldReportUnexpected =
        !manualLiveStopRef.current &&
        !serverLiveErrorRef.current &&
        (!wasConnected || (event.code !== 1000 && event.code !== 1005));

      if (shouldReportUnexpected) {
        const detail = formatWebSocketCloseDetail(
          event.code,
          event.reason,
          languageRef.current
        );
        setErrorMessage(
          languageRef.current === "en"
            ? `Live WebSocket connection interrupted ${detail}`
            : `Connexion WebSocket interrompue avec le serveur Live ${detail}`
        );
      }

      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      stopLiveSession();
    };
  }, [
    appendTranscript,
    buildFirstNameCue,
    captureScreenFrameAsync,
    clearFirstNameRefreshTimer,
    clearLiveTextWatchdog,
    flushPendingTranscripts,
    isConnecting,
    notifyAvatarStreamEnd,
    sendVideoFrameIfConnected,
    stopLiveSession,
    streamPcmChunkToAvatar,
    pushUpdatedLiveInstruction,
    talkingHeadRef,
    triggerConversationalPostureFromText,
  ]);

  const toggleMicMute = useCallback(() => {
    setIsMicMuted((prev) => !prev);
  }, []);

  const stopScreenShare = useCallback(() => {
    if (screenTimerRef.current !== null) {
      window.clearInterval(screenTimerRef.current);
      screenTimerRef.current = null;
    }
    if (screenStreamRef.current) {
      for (const track of screenStreamRef.current.getTracks()) {
        track.stop();
      }
      screenStreamRef.current = null;
    }
    if (screenVideoRef.current) {
      const vid = screenVideoRef.current;
      screenVideoRef.current = null;
      try {
        vid.pause();
      } catch {
        // Ignore
      }
      vid.srcObject = null;
      if (vid.parentNode) {
        vid.parentNode.removeChild(vid);
      }
    }
    screenCanvasRef.current = null;
    diffCanvasRef.current = null;
    lastDiffPixelsRef.current = null;
    lastEvaluatedPixelsRef.current = null;
    pendingTransitionStartAtRef.current = null;
    visualTransitionReadyRef.current = false;
    previousScreenSummaryRef.current = "";
    isCapturingFrameRef.current = false;
    latestScreenFrameRef.current = null;
    lastSentFrameSigRef.current = null;
    lastPreviewSigRef.current = null;
    isWatchingScreenRef.current = false;

    for (const timerId of previewRevokeTimersRef.current) {
      window.clearTimeout(timerId);
    }
    previewRevokeTimersRef.current.clear();
    if (screenPreviewObjectUrlRef.current) {
      try {
        URL.revokeObjectURL(screenPreviewObjectUrlRef.current);
      } catch {
        // Ignore
      }
      screenPreviewObjectUrlRef.current = null;
    }

    setScreenPreviewUrl(null);
    setIsWatchingScreen(false);
  }, []);

  const startScreenShare = useCallback(async () => {
    if (screenStreamRef.current) return;
    setErrorMessage(null);
    const isEn = languageRef.current === "en";

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setErrorMessage(
        isEn
          ? "Screen sharing is not supported in this browser."
          : "Le partage d'écran n'est pas pris en charge par ce navigateur."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { max: 1920 },
          height: { max: 1080 },
          frameRate: { ideal: 2, max: 5 },
        },
        audio: false,
      });

      screenStreamRef.current = stream;
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        if ("contentHint" in videoTrack) {
          try {
            videoTrack.contentHint = "detail";
          } catch {
            // Ignore unsupported hint
          }
        }
        videoTrack.onended = () => {
          stopScreenShare();
        };
      }

      // Keep <video> inside viewport bounds (1x1px, 0.001 opacity) so Windows Chromium/D3D11 never throttles decoding when unfocused
      const videoEl = document.createElement("video");
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.autoplay = true;
      videoEl.tabIndex = -1;
      videoEl.setAttribute("aria-hidden", "true");
      videoEl.style.position = "fixed";
      videoEl.style.left = "0px";
      videoEl.style.top = "0px";
      videoEl.style.width = "1px";
      videoEl.style.height = "1px";
      videoEl.style.opacity = "0.001";
      videoEl.style.zIndex = "-1";
      videoEl.style.pointerEvents = "none";
      document.body.appendChild(videoEl);
      videoEl.srcObject = stream;
      screenVideoRef.current = videoEl;

      const canvas = document.createElement("canvas");
      screenCanvasRef.current = canvas;

      await videoEl.play();
      await waitForDecodedVideoFrame(videoEl, 1500);

      if (screenVideoRef.current !== videoEl || !screenStreamRef.current) {
        return;
      }

      const initialBase64 = await captureScreenFrameAsync({ force: true });
      if (initialBase64) {
        sendVideoFrameIfConnected(initialBase64, true);
      }

      screenTimerRef.current = window.setInterval(() => {
        void captureScreenFrameAsync().then((base64) => {
          if (base64) {
            sendVideoFrameIfConnected(base64, false);
          }
        });
      }, 1050);
      isWatchingScreenRef.current = true;
      setIsWatchingScreen(true);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError") {
        setErrorMessage(
          isEn
            ? "Screen sharing permission denied. You can re-enable it anytime."
            : "Partage d'écran refusé. Vous pouvez le réactiver à tout moment."
        );
      } else if (name !== "AbortError") {
        setErrorMessage(
          isEn
            ? "Unable to start screen sharing in this browser."
            : "Impossible de démarrer le partage d'écran dans ce navigateur."
        );
      }
      stopScreenShare();
    }
  }, [captureScreenFrameAsync, sendVideoFrameIfConnected, stopScreenShare]);

  const toggleScreenShare = useCallback(() => {
    if (isWatchingScreen) {
      stopScreenShare();
    } else {
      void startScreenShare();
    }
  }, [isWatchingScreen, startScreenShare, stopScreenShare]);

  const executeNonLiveTextTurn = useCallback(
    async ({
      text,
      historySnapshot,
      freshFrame,
      preferTextOnly = false,
    }: {
      text: string;
      historySnapshot: Array<{ role: "user" | "model"; text: string }>;
      freshFrame: string | null;
      preferTextOnly?: boolean;
    }) => {
      // Abort any prior in-flight chat/TTS/preview requests & stop active speech
      chatAbortRef.current?.abort();
      ttsAbortRef.current?.abort();
      previewAbortRef.current?.abort();
      setPreviewingVoice(null);
      const chatAbort = new AbortController();
      chatAbortRef.current = chatAbort;

      const shouldSpeakReply = speakTextRepliesRef.current && !preferTextOnly;

      talkingHeadRef.current?.stopSpeaking();
      playerRef.current?.clear();
      if (shouldSpeakReply) {
        void talkingHeadRef.current?.warmUpAudio().catch(() => undefined);
      }
      isThinkingRef.current = true;
      setCompanionState("thinking");

      try {
        const firstNameCue = buildFirstNameCue();
        const freshBaseInstruction = injectFreshLiveClock(
          systemInstructionRef.current,
          languageRef.current,
          memoryFactsRef.current
        );
        const turnSystemInstruction = [
          freshBaseInstruction,
          buildLexicalVarietyInstruction(
            transcriptsRef.current,
            languageRef.current
          ),
          firstNameCue,
        ]
          .filter(Boolean)
          .join("\n\n");

        const commitCompanionReply = (rawReplyText: string) => {
          const { cleanText: rawReply, mood } =
            parseAndStripEmotionTags(rawReplyText);
          const reply = deduplicateRepeatedSentences(rawReply);
          if (mood) setAiMood(mood);
          if (reply && !chatAbort.signal.aborted) {
            appendTranscript("companion", reply);
            triggerConversationalPostureFromText(reply);
            setLiveSubtitle({
              speaker: "companion",
              text: reply,
              updatedAt: Date.now(),
            });
          }
          return reply;
        };

        const runTextFallback = async () => {
          if (shouldUseDirectGeminiClient()) {
            let rawReply = "";
            const directRes = await directStreamChat({
              message: text,
              history: historySnapshot,
              systemInstruction: turnSystemInstruction,
              screenImageBase64: freshFrame || undefined,
              language: languageRef.current,
              webSearchEnabled: webSearchEnabledRef.current,
              signal: chatAbort.signal,
              onChunk: (piece) => {
                if (!rawReply) setResponseTurnId((id) => id + 1);
                isThinkingRef.current = false;
                rawReply += piece;
                const { cleanText, mood } = parseAndStripEmotionTags(rawReply);
                if (mood) setAiMood(mood);
                if (cleanText) {
                  setLiveSubtitle({
                    speaker: "companion",
                    text: cleanText,
                    updatedAt: Date.now(),
                  });
                }
              },
              onSources: (sources, sep) => {
                if (sources.length > 0) setLiveSources(sources);
                if (sep.length > 0) setLiveSearchEntryPoint(sep);
              },
            });
            if (directRes.webSearchNotice && !chatAbort.signal.aborted) {
              setWebSearchNotice(directRes.webSearchNotice);
            }
            commitCompanionReply(directRes.text || rawReply);
            return;
          }

          const res = await fetch(buildApiUrl("/api/chat"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: chatAbort.signal,
            body: JSON.stringify({
              message: text,
              history: historySnapshot,
              systemInstruction: turnSystemInstruction,
              screenImageBase64: freshFrame || undefined,
              language: languageRef.current,
              webSearchEnabled: webSearchEnabledRef.current,
              stream: true,
            }),
          });

          if (!res.ok) {
            const errData = (await res.json().catch(() => ({}))) as {
              error?: string;
            };
            throw new Error(
              errData.error ||
                (languageRef.current === "en"
                  ? `Error while getting response from ${companionName}.`
                  : `Erreur lors de la réponse de ${companionName}.`)
            );
          }

          let rawReply = "";
          const contentType = res.headers.get("content-type") || "";
          if (contentType.includes("text/event-stream") && res.body) {
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";

            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split("\n");
              buffer = lines.pop() ?? "";

              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith("data:")) continue;
                const jsonPart = trimmed.slice(5).trim();
                if (!jsonPart) continue;
                const payload = JSON.parse(jsonPart) as {
                  chunk?: string;
                  done?: boolean;
                  text?: string;
                  sources?: WebSearchSource[];
                  searchEntryPoint?: SearchEntryPointChip[];
                  webSearchNotice?: string;
                  error?: string;
                };
                if (payload.error) {
                  throw new Error(payload.error);
                }
                if (payload.webSearchNotice && !chatAbort.signal.aborted) {
                  setWebSearchNotice(payload.webSearchNotice);
                }
                if (
                  Array.isArray(payload.sources) &&
                  payload.sources.length > 0 &&
                  !chatAbort.signal.aborted
                ) {
                  setLiveSources(payload.sources);
                }
                if (
                  Array.isArray(payload.searchEntryPoint) &&
                  payload.searchEntryPoint.length > 0 &&
                  !chatAbort.signal.aborted
                ) {
                  setLiveSearchEntryPoint(payload.searchEntryPoint);
                }
                if (payload.chunk) {
                  if (!rawReply) {
                    setResponseTurnId((id) => id + 1);
                  }
                  isThinkingRef.current = false;
                  rawReply += payload.chunk;
                  const { cleanText, mood } =
                    parseAndStripEmotionTags(rawReply);
                  if (mood) {
                    setAiMood(mood);
                  }
                  if (cleanText) {
                    setLiveSubtitle({
                      speaker: "companion",
                      text: cleanText,
                      updatedAt: Date.now(),
                    });
                  }
                }
                if (
                  payload.done &&
                  typeof payload.text === "string" &&
                  payload.text
                ) {
                  rawReply = payload.text;
                }
              }
            }
          } else {
            const data = (await res.json()) as {
              text?: string;
              sources?: WebSearchSource[];
              searchEntryPoint?: SearchEntryPointChip[];
              webSearchNotice?: string;
            };
            rawReply = data.text?.trim() || "";
            if (data.webSearchNotice && !chatAbort.signal.aborted) {
              setWebSearchNotice(data.webSearchNotice);
            }
            if (
              Array.isArray(data.sources) &&
              data.sources.length > 0 &&
              !chatAbort.signal.aborted
            ) {
              setLiveSources(data.sources);
            }
            if (
              Array.isArray(data.searchEntryPoint) &&
              data.searchEntryPoint.length > 0 &&
              !chatAbort.signal.aborted
            ) {
              setLiveSearchEntryPoint(data.searchEntryPoint);
            }
          }

          commitCompanionReply(rawReply);
        };

        if (!shouldSpeakReply) {
          await runTextFallback();
          return;
        }

        // Try expressive Live voice turn first; fall back seamlessly to text chat if Live fails or produces nothing
        if (shouldUseDirectGeminiClient()) {
          let rawReply = "";
          let audioChunks = 0;
          try {
            const directRes = await directChatLiveTurn({
              message: text,
              history: historySnapshot,
              systemInstruction: turnSystemInstruction,
              screenImageBase64: freshFrame || undefined,
              voiceName: voiceRef.current,
              language: languageRef.current,
              webSearchEnabled: webSearchEnabledRef.current,
              signal: chatAbort.signal,
              onPcmBase64: async (pcm) => {
                audioChunks++;
                isThinkingRef.current = false;
                await streamPcmChunkToAvatar(pcm);
              },
              onTranscriptDelta: (delta) => {
                if (!rawReply) setResponseTurnId((id) => id + 1);
                isThinkingRef.current = false;
                rawReply += delta;
                const { cleanText, mood } = parseAndStripEmotionTags(rawReply);
                if (mood) setAiMood(mood);
                if (cleanText) {
                  setLiveSubtitle({
                    speaker: "companion",
                    text: cleanText,
                    updatedAt: Date.now(),
                  });
                }
              },
              onSources: (sources, sep) => {
                if (sources.length > 0) setLiveSources(sources);
                if (sep.length > 0) setLiveSearchEntryPoint(sep);
              },
            });
            if (audioChunks > 0 && !chatAbort.signal.aborted) {
              notifyAvatarStreamEnd();
            }
            if (directRes.webSearchNotice && !chatAbort.signal.aborted) {
              setWebSearchNotice(directRes.webSearchNotice);
            }
            const committed = commitCompanionReply(directRes.text || rawReply);
            if (!committed && audioChunks === 0 && !chatAbort.signal.aborted) {
              await runTextFallback();
            }
          } catch (liveErr) {
            const isAborted =
              liveErr instanceof DOMException && liveErr.name === "AbortError";
            if (isAborted || chatAbort.signal.aborted) throw liveErr;
            console.warn(
              "[Ava Chat] Échec directChatLiveTurn, repli sur réponse texte :",
              liveErr
            );
            talkingHeadRef.current?.stopSpeaking();
            playerRef.current?.clear();
            await runTextFallback();
          }
          return;
        }

        let serverAudioChunks = 0;
        let serverRawReply = "";
        try {
          const res = await fetch(buildApiUrl("/api/chat-live"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: chatAbort.signal,
            body: JSON.stringify({
              message: text,
              history: historySnapshot,
              systemInstruction: turnSystemInstruction,
              screenImageBase64: freshFrame || undefined,
              voiceName: voiceRef.current,
              language: languageRef.current,
              webSearchEnabled: webSearchEnabledRef.current,
            }),
          });

          if (!res.ok || !res.body) {
            const errData = (await res.json().catch(() => ({}))) as {
              error?: string;
            };
            throw new Error(
              errData.error ||
                (languageRef.current === "en"
                  ? `Error while getting voice response from ${companionName}.`
                  : `Erreur lors de la réponse vocale de ${companionName}.`)
            );
          }

          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith("data:")) continue;
              const jsonPart = trimmed.slice(5).trim();
              if (!jsonPart) continue;
              const payload = JSON.parse(jsonPart) as {
                pcmBase64?: string;
                transcriptDelta?: string;
                sources?: WebSearchSource[];
                searchEntryPoint?: SearchEntryPointChip[];
                webSearchNotice?: string;
                done?: boolean;
                text?: string;
                error?: string;
              };
              if (payload.error) {
                throw new Error(payload.error);
              }
              if (payload.webSearchNotice && !chatAbort.signal.aborted) {
                setWebSearchNotice(payload.webSearchNotice);
              }
              if (
                Array.isArray(payload.sources) &&
                payload.sources.length > 0 &&
                !chatAbort.signal.aborted
              ) {
                setLiveSources(payload.sources);
              }
              if (
                Array.isArray(payload.searchEntryPoint) &&
                payload.searchEntryPoint.length > 0 &&
                !chatAbort.signal.aborted
              ) {
                setLiveSearchEntryPoint(payload.searchEntryPoint);
              }
              if (payload.pcmBase64 && !chatAbort.signal.aborted) {
                serverAudioChunks++;
                isThinkingRef.current = false;
                await streamPcmChunkToAvatar(payload.pcmBase64);
              }
              if (payload.transcriptDelta) {
                if (!serverRawReply) {
                  setResponseTurnId((id) => id + 1);
                }
                isThinkingRef.current = false;
                serverRawReply += payload.transcriptDelta;
                const { cleanText, mood } =
                  parseAndStripEmotionTags(serverRawReply);
                if (mood) {
                  setAiMood(mood);
                }
                if (cleanText) {
                  setLiveSubtitle({
                    speaker: "companion",
                    text: cleanText,
                    updatedAt: Date.now(),
                  });
                }
              }
              if (
                payload.done &&
                typeof payload.text === "string" &&
                payload.text
              ) {
                serverRawReply = payload.text;
              }
            }
          }

          if (serverAudioChunks > 0 && !chatAbort.signal.aborted) {
            notifyAvatarStreamEnd();
          }

          const committed = commitCompanionReply(serverRawReply);
          if (!committed && serverAudioChunks === 0 && !chatAbort.signal.aborted) {
            await runTextFallback();
          }
        } catch (liveErr) {
          const isAborted =
            liveErr instanceof DOMException && liveErr.name === "AbortError";
          if (isAborted || chatAbort.signal.aborted) throw liveErr;
          console.warn(
            "[Ava Chat] Échec /api/chat-live, repli sur /api/chat :",
            liveErr
          );
          talkingHeadRef.current?.stopSpeaking();
          playerRef.current?.clear();
          await runTextFallback();
        }
      } catch (err) {
        const isAborted =
          err instanceof DOMException && err.name === "AbortError";
        if (!isAborted) {
          setErrorMessage(
            formatTransportError(err, languageRef.current, "chat")
          );
        }
      } finally {
        if (chatAbortRef.current === chatAbort) {
          chatAbortRef.current = null;
        }
        isThinkingRef.current = false;
        if (!headSpeakingRef.current && !playerRef.current?.isPlaying()) {
          setCompanionState("idle");
        }
      }
    },
    [
      appendTranscript,
      buildFirstNameCue,
      companionName,
      notifyAvatarStreamEnd,
      streamPcmChunkToAvatar,
      talkingHeadRef,
      triggerConversationalPostureFromText,
    ]
  );

  // Text input: routes through active Gemini Live session if connected,
  // with automatic fallback to streaming /api/chat-live -> /api/chat
  const sendTextMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;

      clearLiveTextWatchdog();
      lastUserActivityAtRef.current = Date.now();
      pendingIgnoredReminderAtRef.current = null;
      sulkyPoutFiredForReminderRef.current = false;
      proactiveAbortRef.current?.abort();
      proactiveAbortRef.current = null;

      // Capture history BEFORE appending the current user message to avoid duplicate trailing turns
      const historySnapshot: Array<{ role: "user" | "model"; text: string }> =
        transcriptsRef.current.slice(-14).map((t) => ({
          role: t.role === "companion" ? "model" : "user",
          text: t.text,
        }));

      setErrorMessage(null);
      setWebSearchNotice(null);
      setLiveSources([]);
      setLiveSearchEntryPoint([]);
      setResponseTurnId((id) => id + 1);
      appendTranscript("user", text);
      triggerConversationalPostureFromText(text);
      setLiveSubtitle({
        speaker: "user",
        text,
        updatedAt: Date.now(),
      });

      // Capture the freshest screen frame at the exact moment of sending
      const freshFrame =
        (screenVideoRef.current
          ? await captureScreenFrameAsync({ force: true })
          : null) || latestScreenFrameRef.current;

      const armLiveTextWatchdog = () => {
        clearLiveTextWatchdog();
        liveTextWatchdogTimerRef.current = window.setTimeout(() => {
          liveTextWatchdogTimerRef.current = null;
          if (!isThinkingRef.current) return;
          isThinkingRef.current = false;
          void executeNonLiveTextTurn({
            text,
            historySnapshot,
            freshFrame,
            preferTextOnly: true,
          });
        }, 9000);
      };

      if (
        isLiveConnectedRef.current &&
        wsRef.current &&
        wsRef.current.readyState === WebSocket.OPEN
      ) {
        try {
          isThinkingRef.current = true;
          setCompanionState("thinking");
          if (freshFrame) {
            sendVideoFrameIfConnected(freshFrame, true);
          }
          wsRef.current.send(JSON.stringify({ type: "text", text }));
          armLiveTextWatchdog();
          return;
        } catch (err) {
          console.warn(
            "[Ava Live] Échec envoi texte WebSocket, repli sur chat :",
            err
          );
          clearLiveTextWatchdog();
          isThinkingRef.current = false;
          stopLiveSession();
        }
      }

      if (isLiveConnectedRef.current && directLiveSessionRef.current) {
        try {
          isThinkingRef.current = true;
          setCompanionState("thinking");
          if (freshFrame) {
            sendVideoFrameIfConnected(freshFrame, true);
          }
          let messageForLive = text;
          if (
            webSearchEnabledRef.current &&
            shouldTriggerWebSearch(text, {
              hasScreenContext: Boolean(freshFrame),
            })
          ) {
            try {
              const searchRes = await runClientWebSearchForDirectMode(
                text,
                languageRef.current
              );
              if (searchRes.sources.length > 0) {
                setLiveSources(searchRes.sources);
              }
              if (searchRes.searchEntryPoint.length > 0) {
                setLiveSearchEntryPoint(searchRes.searchEntryPoint);
              }
              if (searchRes.hasResults && searchRes.contextBlock) {
                messageForLive = `${searchRes.contextBlock}\n\n${text}`;
              } else if (searchRes.notice) {
                setWebSearchNotice(searchRes.notice);
              }
            } catch {
              // Fall through and let live session respond normally
            }
          }
          if (freshFrame) {
            await new Promise((r) => window.setTimeout(r, 180));
          }
          if (!isLiveConnectedRef.current || !directLiveSessionRef.current) {
            throw new Error("Live session closed before text send");
          }
          directLiveSessionRef.current.sendClientContent({
            turns: [{ role: "user", parts: [{ text: messageForLive }] }],
            turnComplete: true,
          });
          armLiveTextWatchdog();
          return;
        } catch (err) {
          console.warn(
            "[Ava Live] Échec envoi texte direct, repli sur chat :",
            err
          );
          clearLiveTextWatchdog();
          isThinkingRef.current = false;
          stopLiveSession();
        }
      }

      await executeNonLiveTextTurn({
        text,
        historySnapshot,
        freshFrame,
      });
    },
    [
      appendTranscript,
      captureScreenFrameAsync,
      clearLiveTextWatchdog,
      executeNonLiveTextTurn,
      sendVideoFrameIfConnected,
      stopLiveSession,
      triggerConversationalPostureFromText,
    ]
  );

  const previewVoice = useCallback(
    async (targetVoice: VoiceName) => {
      previewAbortRef.current?.abort();
      const abort = new AbortController();
      previewAbortRef.current = abort;
      setPreviewingVoice(targetVoice);
      setErrorMessage(null);

      talkingHeadRef.current?.stopSpeaking();
      playerRef.current?.clear();
      void talkingHeadRef.current?.warmUpAudio().catch(() => undefined);

      try {
        const previewLanguage = targetVoice.startsWith("fr-")
          ? "fr"
          : targetVoice.startsWith("en-")
            ? "en"
            : languageRef.current;

        if (shouldUseDirectGeminiClient()) {
          let directChunks = 0;
          await directPreviewVoice({
            voiceName: targetVoice,
            companionName,
            language: previewLanguage,
            signal: abort.signal,
            onPcmBase64: async (pcm) => {
              directChunks++;
              await streamPcmChunkToAvatar(pcm);
            },
          });
          if (directChunks > 0 && !abort.signal.aborted) {
            notifyAvatarStreamEnd();
          }
          return;
        }

        const res = await fetch(buildApiUrl("/api/voice/preview"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: abort.signal,
          body: JSON.stringify({
            voiceName: targetVoice,
            companionName,
            language: previewLanguage,
          }),
        });

        if (!res.ok || !res.body) {
          const errData = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(errData.error || "Impossible de tester cette voix.");
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let chunks = 0;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const jsonPart = trimmed.slice(5).trim();
            if (!jsonPart) continue;
            const payload = JSON.parse(jsonPart) as {
              pcmBase64?: string;
              error?: string;
            };
            if (payload.error) {
              throw new Error(payload.error);
            }
            if (payload.pcmBase64 && !abort.signal.aborted) {
              chunks++;
              await streamPcmChunkToAvatar(payload.pcmBase64);
            }
          }
        }

        if (chunks > 0 && !abort.signal.aborted) {
          notifyAvatarStreamEnd();
        }
      } catch (err) {
        const isAborted =
          err instanceof DOMException && err.name === "AbortError";
        if (!isAborted) {
          setErrorMessage(
            formatTransportError(err, languageRef.current, "voice")
          );
        }
      } finally {
        if (previewAbortRef.current === abort) {
          previewAbortRef.current = null;
          setPreviewingVoice(null);
        }
      }
    },
    [
      companionName,
      notifyAvatarStreamEnd,
      streamPcmChunkToAvatar,
      talkingHeadRef,
    ]
  );

  const toggleSpeakTextReplies = useCallback(() => {
    setSpeakTextReplies((prev) => {
      if (prev) {
        ttsAbortRef.current?.abort();
        ttsAbortRef.current = null;
        previewAbortRef.current?.abort();
        previewAbortRef.current = null;
        setPreviewingVoice(null);
        talkingHeadRef.current?.stopSpeaking();
        playerRef.current?.clear();
      }
      return !prev;
    });
  }, [talkingHeadRef]);

  const clearTranscripts = useCallback(() => {
    setTranscripts([]);
    saveTranscripts([]);
    markLastExtractedMessageId(null);
    setLiveSubtitle(null);
    setLiveSources([]);
    setLiveSearchEntryPoint([]);
    setWebSearchNotice(null);
    sessionStartedAtRef.current = Date.now();
    lastUserFirstNameUsedAtRef.current = null;
    clearFirstNameRefreshTimer();
    pushUpdatedLiveInstruction();
  }, [clearFirstNameRefreshTimer, pushUpdatedLiveInstruction]);

  const deliverProactiveUtterance = useCallback(
    async (rawMessage: string, moodHint?: CompanionMood, frame?: string | null) => {
      const { cleanText, mood } = parseAndStripEmotionTags(rawMessage);
      const finalText = cleanText.trim();
      if (!finalText) return;
      if (!proactiveModeEnabledRef.current) return;

      lastProactiveSpokenAtRef.current = Date.now();
      recentProactiveMessagesRef.current = [
        ...recentProactiveMessagesRef.current.slice(-5),
        finalText,
      ];

      // 1. If a Gemini Live voice call is active, let the live model deliver the reaction naturally
      if (
        isLiveConnectedRef.current &&
        wsRef.current &&
        wsRef.current.readyState === WebSocket.OPEN
      ) {
        if (frame) {
          sendVideoFrameIfConnected(frame, true);
        }
        const cue =
          languageRef.current === "en"
            ? `[Autonomous proactive trigger — user has not spoken. Naturally say something like this in 1-2 warm sentences]: ${finalText}`
            : `[Déclencheur autonome — l'utilisateur n'a pas parlé. Exprime naturellement cette remarque en 1 à 2 phrases chaleureuses] : ${finalText}`;
        wsRef.current.send(JSON.stringify({ type: "text", text: cue }));
        return;
      }

      if (isLiveConnectedRef.current && directLiveSessionRef.current) {
        if (frame) {
          sendVideoFrameIfConnected(frame, true);
        }
        const cue =
          languageRef.current === "en"
            ? `[Autonomous proactive trigger — user has not spoken. Naturally say something like this in 1-2 warm sentences]: ${finalText}`
            : `[Déclencheur autonome — l'utilisateur n'a pas parlé. Exprime naturellement cette remarque en 1 à 2 phrases chaleureuses] : ${finalText}`;
        directLiveSessionRef.current.sendRealtimeInput({ text: cue });
        return;
      }

      // 2. Outside an active voice call, display subtitle + transcript & speak via neural voice if unmuted
      proactiveAbortRef.current?.abort();
      const abort = new AbortController();
      proactiveAbortRef.current = abort;

      if (moodHint || mood) {
        setAiMood(mood || moodHint || "smile");
      }
      setResponseTurnId((id) => id + 1);
      appendTranscript("companion", finalText);
      triggerConversationalPostureFromText(finalText);
      setLiveSubtitle({
        speaker: "companion",
        text: finalText,
        updatedAt: Date.now(),
      });

      if (!speakTextRepliesRef.current) return;
      void talkingHeadRef.current?.warmUpAudio().catch(() => undefined);

      try {
        let chunks = 0;
        if (shouldUseDirectGeminiClient()) {
          await directSpeakProactiveText({
            message: finalText,
            voiceName: voiceRef.current,
            language: languageRef.current,
            systemInstruction: systemInstructionRef.current,
            signal: abort.signal,
            onPcmBase64: async (pcm) => {
              chunks++;
              await streamPcmChunkToAvatar(pcm);
            },
          });
        } else {
          const res = await fetch(buildApiUrl("/api/proactive/speak"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: abort.signal,
            body: JSON.stringify({
              message: finalText,
              voiceName: voiceRef.current,
              language: languageRef.current,
              systemInstruction: systemInstructionRef.current,
            }),
          });
          if (res.ok && res.body) {
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split("\n");
              buffer = lines.pop() ?? "";
              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith("data:")) continue;
                const jsonPart = trimmed.slice(5).trim();
                if (!jsonPart) continue;
                const payload = JSON.parse(jsonPart) as { pcmBase64?: string };
                if (payload.pcmBase64 && !abort.signal.aborted) {
                  chunks++;
                  await streamPcmChunkToAvatar(payload.pcmBase64);
                }
              }
            }
          }
        }
        if (chunks > 0 && !abort.signal.aborted) {
          notifyAvatarStreamEnd();
        }
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          console.warn("[Ava Proactif] Échec audio autonome :", err);
        }
      } finally {
        if (proactiveAbortRef.current === abort) {
          proactiveAbortRef.current = null;
        }
      }
    },
    [
      appendTranscript,
      notifyAvatarStreamEnd,
      sendVideoFrameIfConnected,
      streamPcmChunkToAvatar,
      triggerConversationalPostureFromText,
    ]
  );

  const speakAutonomousPrompt = useCallback(
    async (
      prompt: string,
      frame: string | null,
      moodHint?: CompanionMood,
      gestureHint?: AvatarReactionGesture
    ) => {
      if (!proactiveModeEnabledRef.current) return;

      lastProactiveSpokenAtRef.current = Date.now();
      if (moodHint) {
        applyExpressiveReaction(moodHint, gestureHint ?? "none");
      }

      if (
        isLiveConnectedRef.current &&
        wsRef.current &&
        wsRef.current.readyState === WebSocket.OPEN
      ) {
        if (frame) sendVideoFrameIfConnected(frame, true);
        wsRef.current.send(JSON.stringify({ type: "text", text: prompt }));
        return;
      }

      if (isLiveConnectedRef.current && directLiveSessionRef.current) {
        if (frame) sendVideoFrameIfConnected(frame, true);
        directLiveSessionRef.current.sendRealtimeInput({ text: prompt });
        return;
      }

      proactiveAbortRef.current?.abort();
      const abort = new AbortController();
      proactiveAbortRef.current = abort;
      if (speakTextRepliesRef.current) {
        void talkingHeadRef.current?.warmUpAudio().catch(() => undefined);
      }

      try {
        const history: Array<{ role: "user" | "model"; text: string }> =
          transcriptsRef.current.slice(-8).map((t) => ({
            role: t.role === "companion" ? "model" : "user",
            text: t.text,
          }));
        const firstNameCue = buildFirstNameCue();
        const freshProactiveBase = injectFreshLiveClock(
          systemInstructionRef.current,
          languageRef.current,
          memoryFactsRef.current
        );
        const proactiveSystemInstruction = [
          freshProactiveBase,
          buildLexicalVarietyInstruction(
            transcriptsRef.current,
            languageRef.current
          ),
          firstNameCue,
        ]
          .filter(Boolean)
          .join("\n\n");
        let rawReply = "";
        let audioChunks = 0;

        if (shouldUseDirectGeminiClient()) {
          if (speakTextRepliesRef.current) {
            const directRes = await directChatLiveTurn({
              message: prompt,
              history,
              systemInstruction: proactiveSystemInstruction,
              screenImageBase64: frame || undefined,
              voiceName: voiceRef.current,
              language: languageRef.current,
              webSearchEnabled: false,
              isProactive: true,
              signal: abort.signal,
              onPcmBase64: async (pcm) => {
                audioChunks++;
                await streamPcmChunkToAvatar(pcm);
              },
              onTranscriptDelta: (delta) => {
                if (!rawReply) setResponseTurnId((id) => id + 1);
                rawReply += delta;
                const { cleanText, mood } = parseAndStripEmotionTags(rawReply);
                if (mood) setAiMood(mood);
                if (cleanText) {
                  setLiveSubtitle({
                    speaker: "companion",
                    text: cleanText,
                    updatedAt: Date.now(),
                  });
                }
              },
            });
            if (audioChunks > 0 && !abort.signal.aborted) {
              notifyAvatarStreamEnd();
            }
            rawReply = directRes.text || rawReply;
          } else {
            const directRes = await directStreamChat({
              message: prompt,
              history,
              systemInstruction: proactiveSystemInstruction,
              screenImageBase64: frame || undefined,
              language: languageRef.current,
              webSearchEnabled: false,
              isProactive: true,
              signal: abort.signal,
              onChunk: (piece) => {
                if (!rawReply) setResponseTurnId((id) => id + 1);
                rawReply += piece;
                const { cleanText, mood } = parseAndStripEmotionTags(rawReply);
                if (mood) setAiMood(mood);
                if (cleanText) {
                  setLiveSubtitle({
                    speaker: "companion",
                    text: cleanText,
                    updatedAt: Date.now(),
                  });
                }
              },
            });
            rawReply = directRes.text || rawReply;
          }
        } else if (speakTextRepliesRef.current) {
          const res = await fetch(buildApiUrl("/api/chat-live"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: abort.signal,
            body: JSON.stringify({
              message: prompt,
              history,
              systemInstruction: proactiveSystemInstruction,
              screenImageBase64: frame || undefined,
              voiceName: voiceRef.current,
              language: languageRef.current,
              webSearchEnabled: false,
              isProactive: true,
            }),
          });
          if (res.ok && res.body) {
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split("\n");
              buffer = lines.pop() ?? "";
              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith("data:")) continue;
                const jsonPart = trimmed.slice(5).trim();
                if (!jsonPart) continue;
                const payload = JSON.parse(jsonPart) as {
                  pcmBase64?: string;
                  transcriptDelta?: string;
                  done?: boolean;
                  text?: string;
                };
                if (payload.pcmBase64 && !abort.signal.aborted) {
                  audioChunks++;
                  await streamPcmChunkToAvatar(payload.pcmBase64);
                }
                if (payload.transcriptDelta && !abort.signal.aborted) {
                  if (!rawReply) setResponseTurnId((id) => id + 1);
                  rawReply += payload.transcriptDelta;
                  const { cleanText, mood } = parseAndStripEmotionTags(rawReply);
                  if (mood) setAiMood(mood);
                  if (cleanText) {
                    setLiveSubtitle({
                      speaker: "companion",
                      text: cleanText,
                      updatedAt: Date.now(),
                    });
                  }
                }
                if (payload.done && typeof payload.text === "string" && payload.text) {
                  rawReply = payload.text;
                }
              }
            }
            if (audioChunks > 0 && !abort.signal.aborted) {
              notifyAvatarStreamEnd();
            }
          }
        } else {
          const res = await fetch(buildApiUrl("/api/chat"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: abort.signal,
            body: JSON.stringify({
              message: prompt,
              history,
              systemInstruction: proactiveSystemInstruction,
              screenImageBase64: frame || undefined,
              language: languageRef.current,
              webSearchEnabled: false,
              isProactive: true,
              stream: false,
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as { text?: string };
            rawReply = data.text || "";
          }
        }

        const { cleanText: rawReplyClean, mood } = parseAndStripEmotionTags(rawReply);
        const reply = deduplicateRepeatedSentences(rawReplyClean);
        if (mood) setAiMood(mood);
        if (reply && !abort.signal.aborted) {
          recentProactiveMessagesRef.current = [
            ...recentProactiveMessagesRef.current.slice(-5),
            reply,
          ];
          appendTranscript("companion", reply);
          triggerConversationalPostureFromText(reply);
          setLiveSubtitle({
            speaker: "companion",
            text: reply,
            updatedAt: Date.now(),
          });
        }
      } catch {
        // Silent background safeguard
      } finally {
        if (proactiveAbortRef.current === abort) {
          proactiveAbortRef.current = null;
        }
      }
    },
    [
      appendTranscript,
      applyExpressiveReaction,
      buildFirstNameCue,
      notifyAvatarStreamEnd,
      sendVideoFrameIfConnected,
      streamPcmChunkToAvatar,
      triggerConversationalPostureFromText,
    ]
  );

  const triggerAutonomousBreakReminder = useCallback(
    async (elapsedMinutes: number, frame: string | null) => {
      const isEn = languageRef.current === "en";
      const prompt = isEn
        ? `[AUTONOMOUS BREAK SUGGESTION] The user has been working continuously for about ${elapsedMinutes} minutes. Warmly and naturally suggest taking a short break (stretch, drink water, rest eyes) in 1-2 short sentences.`
        : `[SUGGESTION DE PAUSE AUTONOME] L'utilisateur travaille en continu depuis environ ${elapsedMinutes} minutes. Suggère-lui chaleureusement et naturellement de faire une courte pause (s'étirer, boire un verre d'eau, reposer ses yeux) en 1 à 2 phrases courtes.`;
      pendingIgnoredReminderAtRef.current = Date.now();
      sulkyPoutFiredForReminderRef.current = false;
      lastBreakReminderPoutArmedAtRef.current = Date.now();
      await speakAutonomousPrompt(prompt, frame, "smile", "nod");
    },
    [speakAutonomousPrompt]
  );

  const triggerScriptedSpokenReaction = useCallback(
    async (
      rule: ActivityTriggerRule,
      matchedText: string,
      frame: string | null
    ) => {
      const isEn = languageRef.current === "en";
      const customDirective =
        rule.spokenPrompt?.trim() ||
        (isEn
          ? `React warmly and naturally in 1 short sentence to: ${rule.label}.`
          : `Réagis chaleureusement et naturellement en 1 phrase courte à : ${rule.label}.`);
      const prompt = isEn
        ? `[SCRIPTED SOFTWARE TRIGGER: "${rule.label}" — Detected window/context: "${matchedText}"] ${customDirective}`
        : `[DÉCLENCHEUR LOGICIEL : « ${rule.label} » — Fenêtre/contexte détecté : « ${matchedText} »] ${customDirective}`;
      await speakAutonomousPrompt(prompt, frame, rule.mood, rule.gesture);
    },
    [speakAutonomousPrompt]
  );

  // Autonomous proactive trigger loop (break reminders + scripted software triggers + visual screen detection)
  useEffect(() => {
    if (!proactiveModeEnabled) return;

    const timerId = window.setInterval(() => {
      if (!proactiveModeEnabledRef.current) return;
      if (proactiveInFlightRef.current) return;
      if (
        isConnecting ||
        isThinkingRef.current ||
        headSpeakingRef.current ||
        playerRef.current?.isPlaying() ||
        chatAbortRef.current ||
        previewAbortRef.current ||
        proactiveAbortRef.current ||
        pendingInputTextRef.current.trim().length > 0
      ) {
        return;
      }

      const now = Date.now();

      // Poll open desktop windows in Electron (catches app launches, media/music/video titles, messaging, social posts)
      const getWinSnapshot = window.electronAPI?.getOpenWindowsSnapshot;
      if (getWinSnapshot && now - lastWindowPollAtRef.current >= 2800) {
        lastWindowPollAtRef.current = now;
        void getWinSnapshot()
          .then((snap) => {
            if (!proactiveModeEnabledRef.current || !snap?.ok || !Array.isArray(snap.windows)) {
              return;
            }
            const currNames = snap.windows.map((w) => w.name).filter(Boolean);
            const currSet = new Set(currNames);

            // Track which scripted rules still have at least one matching open window
            const pollNow = Date.now();
            const nextOpenRuleIds = new Set<string>();
            for (const rule of activityTriggersRef.current) {
              if (hasMatchingWindowForRule(rule, currNames)) {
                nextOpenRuleIds.add(rule.id);
                ruleAbsentSinceRef.current.delete(rule.id);
              }
            }
            openMatchingRuleIdsRef.current = nextOpenRuleIds;

            // Clear finished activity episodes only after sustained absence (>= 30s) so tab switches/popups don't re-trigger
            for (const ep of [...activeTriggerEpisodesRef.current]) {
              if (!ep.startsWith("rule:")) continue;
              const ruleId = ep.slice(5);
              if (!nextOpenRuleIds.has(ruleId)) {
                const absentSince = ruleAbsentSinceRef.current.get(ruleId);
                if (absentSince === undefined) {
                  ruleAbsentSinceRef.current.set(ruleId, pollNow);
                  continue;
                }
                if (pollNow - absentSince < 30_000) {
                  continue;
                }
                ruleAbsentSinceRef.current.delete(ruleId);
                activeTriggerEpisodesRef.current.delete(ep);
                spokenTriggerEpisodesRef.current.delete(ep);
                const mappedCat = getEpisodeInfoForRuleId(ruleId);
                if (mappedCat) {
                  activeTriggerEpisodesRef.current.delete(mappedCat);
                  spokenTriggerEpisodesRef.current.delete(mappedCat);
                  visualCategorySeenAtRef.current.delete(mappedCat);
                }
                if (ruleId === "trigger-video") {
                  activeTriggerEpisodesRef.current.delete("cat:action_scene");
                }
              }
            }

            if (!knownWindowNamesRef.current) {
              knownWindowNamesRef.current = currSet;
              const initialVisualMatch = matchActivityTriggerRule(
                activityTriggersRef.current.filter(
                  (r) => r.reactionMode === "visual"
                ),
                currNames.slice(0, 4),
                ruleLastTriggeredAtRef.current,
                Date.now()
              );
              if (initialVisualMatch) {
                const initNow = Date.now();
                const ruleEp = `rule:${initialVisualMatch.rule.id}`;
                const catEp = getEpisodeInfoForRuleId(initialVisualMatch.rule.id);
                const canTrigger = canTriggerProactiveEpisode({
                  catEp: catEp ?? ruleEp,
                  ruleId: initialVisualMatch.rule.id,
                  rules: activityTriggersRef.current,
                  activeEpisodes: activeTriggerEpisodesRef.current,
                  lastTriggeredAtMap: ruleLastTriggeredAtRef.current,
                  now: initNow,
                });
                ruleLastTriggeredAtRef.current.set(
                  initialVisualMatch.rule.id,
                  initNow
                );
                activeTriggerEpisodesRef.current.add(ruleEp);
                if (catEp) {
                  activeTriggerEpisodesRef.current.add(catEp);
                  ruleLastTriggeredAtRef.current.set(catEp, initNow);
                  visualCategorySeenAtRef.current.set(catEp, initNow);
                }
                if (canTrigger) {
                  applyExpressiveReaction(
                    initialVisualMatch.rule.mood,
                    initialVisualMatch.rule.gesture
                  );
                }
              }
              return;
            }
            const added = currNames.filter((n) => !knownWindowNamesRef.current!.has(n));
            knownWindowNamesRef.current = currSet;
            if (added.length > 0) {
              const evalNow = Date.now();
              const scriptedMatch = matchActivityTriggerRule(
                activityTriggersRef.current,
                added,
                ruleLastTriggeredAtRef.current,
                evalNow
              );
              if (scriptedMatch) {
                const ruleEp = `rule:${scriptedMatch.rule.id}`;
                const catEp = getEpisodeInfoForRuleId(scriptedMatch.rule.id);
                const hasActionTitle =
                  scriptedMatch.rule.id === "trigger-video" &&
                  isActionSceneCue(scriptedMatch.matchedText);
                const episodeAlreadyActive = hasActionTitle
                  ? activeTriggerEpisodesRef.current.has("cat:action_scene")
                  : !canTriggerProactiveEpisode({
                      catEp: catEp ?? ruleEp,
                      ruleId: scriptedMatch.rule.id,
                      rules: activityTriggersRef.current,
                      activeEpisodes: activeTriggerEpisodesRef.current,
                      lastTriggeredAtMap: ruleLastTriggeredAtRef.current,
                      now: evalNow,
                    });

                ruleLastTriggeredAtRef.current.set(
                  scriptedMatch.rule.id,
                  evalNow
                );
                activeTriggerEpisodesRef.current.add(ruleEp);
                if (catEp) {
                  activeTriggerEpisodesRef.current.add(catEp);
                  ruleLastTriggeredAtRef.current.set(catEp, evalNow);
                  visualCategorySeenAtRef.current.set(catEp, evalNow);
                }
                if (hasActionTitle) {
                  activeTriggerEpisodesRef.current.add("cat:action_scene");
                  activeTriggerEpisodesRef.current.add("cat:video_watching");
                  lastActionSceneGestureAtRef.current = evalNow;
                }

                if (!episodeAlreadyActive) {
                  const resolvedMood: CompanionMood = hasActionTitle
                    ? "enthusiastic"
                    : scriptedMatch.rule.mood;
                  const resolvedGesture: AvatarReactionGesture = hasActionTitle
                    ? "action_wide_eyes"
                    : scriptedMatch.rule.gesture;
                  applyExpressiveReaction(resolvedMood, resolvedGesture);
                }

                const alreadySpokeThisEpisode =
                  spokenTriggerEpisodesRef.current.has(ruleEp) ||
                  Boolean(catEp && spokenTriggerEpisodesRef.current.has(catEp));

                if (
                  !episodeAlreadyActive &&
                  !alreadySpokeThisEpisode &&
                  scriptedMatch.rule.reactionMode === "speak" &&
                  evalNow - lastUserActivityAtRef.current >= PROACTIVE_USER_QUIET_MS &&
                  evalNow - lastProactiveSpokenAtRef.current >= PROACTIVE_SPEAK_COOLDOWN_MS &&
                  !proactiveInFlightRef.current
                ) {
                  spokenTriggerEpisodesRef.current.add(ruleEp);
                  if (catEp) spokenTriggerEpisodesRef.current.add(catEp);
                  proactiveInFlightRef.current = true;
                  void (async () => {
                    try {
                      const frame =
                        (screenVideoRef.current
                          ? await captureScreenFrameAsync({ force: true })
                          : null) || latestScreenFrameRef.current;
                      await triggerScriptedSpokenReaction(
                        scriptedMatch.rule,
                        scriptedMatch.matchedText,
                        frame
                      );
                    } finally {
                      proactiveInFlightRef.current = false;
                    }
                  })();
                } else if (
                  !episodeAlreadyActive &&
                  !alreadySpokeThisEpisode &&
                  scriptedMatch.rule.reactionMode === "speak"
                ) {
                  pendingDeferredSpeakRuleIdRef.current = scriptedMatch.rule.id;
                  pendingWindowContextRef.current = `Scripted trigger (${scriptedMatch.rule.label}): ${scriptedMatch.matchedText}`;
                }
                return;
              }

              // Avoid re-triggering proactive LLM vision simply because an already-open music/video tab changed song/chapter title
              const addedHandledByActiveRule = added.some((name) =>
                activityTriggersRef.current.some(
                  (rule) =>
                    activeTriggerEpisodesRef.current.has(`rule:${rule.id}`) &&
                    hasMatchingWindowForRule(rule, [name])
                )
              );
              if (!addedHandledByActiveRule) {
                pendingWindowContextRef.current = `New/changed windows: ${added.slice(0, 4).join(" | ")} (all open: ${currNames.slice(0, 6).join(", ")})`;
              }
            }
          })
          .catch(() => undefined);
      }

      // Sulky pout posture when the user ignores a break/proactive reminder (strictly once per reminder)
      if (
        pendingIgnoredReminderAtRef.current !== null &&
        !sulkyPoutFiredForReminderRef.current
      ) {
        if (lastUserActivityAtRef.current > pendingIgnoredReminderAtRef.current) {
          pendingIgnoredReminderAtRef.current = null;
        } else if (now - pendingIgnoredReminderAtRef.current >= 22_000) {
          sulkyPoutFiredForReminderRef.current = true;
          pendingIgnoredReminderAtRef.current = null;
          applyExpressiveReaction("teasing", "sulky_pout", 14_000);
          return;
        }
      }

      if (now - lastUserActivityAtRef.current < PROACTIVE_USER_QUIET_MS) {
        return;
      }
      if (now - lastProactiveSpokenAtRef.current < PROACTIVE_SPEAK_COOLDOWN_MS) {
        return;
      }

      const breakOrigin =
        lastBreakReminderAtRef.current ?? proactiveWorkStartAtRef.current;
      const breakThreshold = lastBreakReminderAtRef.current
        ? PROACTIVE_REPEAT_BREAK_MS
        : PROACTIVE_FIRST_BREAK_MS;

      if (breakOrigin > 0 && now - breakOrigin >= breakThreshold) {
        proactiveInFlightRef.current = true;
        lastBreakReminderAtRef.current = now;
        const elapsedMinutes = Math.max(
          25,
          Math.round((now - proactiveWorkStartAtRef.current) / 60000)
        );
        void (async () => {
          try {
            const frame =
              (screenVideoRef.current
                ? await captureScreenFrameAsync({ force: true })
                : null) || latestScreenFrameRef.current;
            await triggerAutonomousBreakReminder(elapsedMinutes, frame);
          } finally {
            proactiveInFlightRef.current = false;
          }
        })();
        return;
      }

      const hasVisualChange =
        isWatchingScreenRef.current && visualTransitionReadyRef.current;
      const hasWindowChange = Boolean(pendingWindowContextRef.current);

      if (
        (hasVisualChange || hasWindowChange) &&
        now - lastProactiveEvalAtRef.current >= PROACTIVE_EVAL_COOLDOWN_MS
      ) {
        proactiveInFlightRef.current = true;
        visualTransitionReadyRef.current = false;
        pendingTransitionStartAtRef.current = null;
        lastProactiveEvalAtRef.current = now;

        const windowContextSnapshot = pendingWindowContextRef.current || "";
        pendingWindowContextRef.current = null;
        const candidateDiffPixels = lastDiffPixelsRef.current
          ? new Uint8ClampedArray(lastDiffPixelsRef.current)
          : null;

        void (async () => {
          try {
            const frame =
              (screenVideoRef.current
                ? await captureScreenFrameAsync({ force: true })
                : null) || latestScreenFrameRef.current;
            if ((!frame && !windowContextSnapshot) || !proactiveModeEnabledRef.current) {
              return;
            }

            const evalSystemInstruction = [
              systemInstructionRef.current,
              buildFirstNameCue(),
            ]
              .filter(Boolean)
              .join("\n\n");
            let evaluation: ProactiveEvaluationResult;
            if (shouldUseDirectGeminiClient()) {
              evaluation = await directEvaluateProactiveScreen({
                screenImageBase64: frame || undefined,
                windowContext: windowContextSnapshot || undefined,
                previousScreenSummary: previousScreenSummaryRef.current,
                recentProactiveMessages: recentProactiveMessagesRef.current,
                companionName: companionNameRef.current,
                language: languageRef.current,
                systemInstruction: evalSystemInstruction,
              });
            } else {
              const res = await fetch(buildApiUrl("/api/proactive/evaluate"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  screenImageBase64: frame || undefined,
                  windowContext: windowContextSnapshot || undefined,
                  previousScreenSummary: previousScreenSummaryRef.current,
                  recentProactiveMessages: recentProactiveMessagesRef.current,
                  companionName: companionNameRef.current,
                  language: languageRef.current,
                  systemInstruction: evalSystemInstruction,
                }),
              });
              if (!res.ok) {
                console.warn("[Ava Proactif] Réponse serveur non-OK:", res.status);
                return;
              }
              evaluation = (await res.json()) as ProactiveEvaluationResult;
            }

            if (candidateDiffPixels) {
              lastEvaluatedPixelsRef.current = candidateDiffPixels;
            }
            if (evaluation.screenSummary) {
              previousScreenSummaryRef.current = evaluation.screenSummary;
            }

            // Check if a scripted user rule matches the visual summary / window context
            const evalNow = Date.now();
            const deferredSpeakRuleId = windowContextSnapshot.startsWith("Scripted trigger")
              ? pendingDeferredSpeakRuleIdRef.current
              : null;
            if (windowContextSnapshot.startsWith("Scripted trigger")) {
              pendingDeferredSpeakRuleIdRef.current = null;
            }

            const evalEpInfo = getEpisodeInfoForProactiveCategory(evaluation.category);
            if (evalEpInfo) {
              visualCategorySeenAtRef.current.set(evalEpInfo.catEp, evalNow);
            }

            // Keep active episodes locked while scrolling/reading ("none") until user genuinely switches away or departs >= 45s
            const trackedVisualEpisodes: Array<{ catEp: string; ruleId?: string }> = [
              { catEp: "cat:video_watching", ruleId: "trigger-video" },
              { catEp: "cat:music_listening", ruleId: "trigger-music" },
              { catEp: "cat:messaging_opened", ruleId: "trigger-messaging" },
              { catEp: "cat:social_post", ruleId: "trigger-social-post" },
              { catEp: "cat:app_opened" },
            ];
            for (const tracked of trackedVisualEpisodes) {
              if (!activeTriggerEpisodesRef.current.has(tracked.catEp)) continue;
              if (evalEpInfo?.catEp === tracked.catEp) continue;
              if (tracked.ruleId && openMatchingRuleIdsRef.current.has(tracked.ruleId)) {
                continue;
              }
              const lastSeenAt =
                visualCategorySeenAtRef.current.get(tracked.catEp) ?? 0;
              const switchedToDifferentActiveCategory =
                evaluation.category !== "none" &&
                evalEpInfo?.catEp !== tracked.catEp;
              if (
                !switchedToDifferentActiveCategory &&
                evalNow - lastSeenAt < 45_000
              ) {
                continue;
              }
              activeTriggerEpisodesRef.current.delete(tracked.catEp);
              spokenTriggerEpisodesRef.current.delete(tracked.catEp);
              visualCategorySeenAtRef.current.delete(tracked.catEp);
              if (tracked.ruleId) {
                const rEp = `rule:${tracked.ruleId}`;
                activeTriggerEpisodesRef.current.delete(rEp);
                spokenTriggerEpisodesRef.current.delete(rEp);
              }
              if (tracked.catEp === "cat:video_watching") {
                activeTriggerEpisodesRef.current.delete("cat:action_scene");
              }
            }

            const scriptedVisualMatch = evaluation.screenSummary
              ? matchActivityTriggerRule(
                  activityTriggersRef.current,
                  [evaluation.screenSummary, windowContextSnapshot].filter(Boolean),
                  ruleLastTriggeredAtRef.current,
                  evalNow
                )
              : null;

            const catReaction = getReactionForProactiveCategory(evaluation.category);
            const actionSceneDetected =
              evaluation.category === "video_watching" &&
              (evaluation.mood === "enthusiastic" ||
                evaluation.mood === "surprised" ||
                isActionSceneCue(evaluation.screenSummary) ||
                isActionSceneCue(windowContextSnapshot));

            const targetMood: CompanionMood | undefined = actionSceneDetected
              ? "enthusiastic"
              : scriptedVisualMatch
                ? scriptedVisualMatch.rule.mood
                : evaluation.mood && evaluation.mood !== "neutral"
                  ? evaluation.mood
                  : catReaction?.mood;
            const rawTargetGesture: AvatarReactionGesture = actionSceneDetected
              ? "action_wide_eyes"
              : scriptedVisualMatch
                ? scriptedVisualMatch.rule.gesture
                : catReaction?.gesture ?? "none";

            const matchedRuleEpisode = scriptedVisualMatch
              ? {
                  catEp:
                    getEpisodeInfoForRuleId(scriptedVisualMatch.rule.id) ??
                    `rule:${scriptedVisualMatch.rule.id}`,
                  ruleId: scriptedVisualMatch.rule.id,
                }
              : evalEpInfo;

            const episodeInfo = actionSceneDetected
              ? { catEp: "cat:action_scene", ruleId: "trigger-video" }
              : matchedRuleEpisode;

            let shouldTriggerEpisode = true;
            if (actionSceneDetected) {
              const alreadyInAction =
                activeTriggerEpisodesRef.current.has("cat:action_scene");
              const cooldownOk =
                evalNow - lastActionSceneGestureAtRef.current >= 90_000;
              shouldTriggerEpisode = !alreadyInAction && cooldownOk;
              if (shouldTriggerEpisode) {
                activeTriggerEpisodesRef.current.add("cat:action_scene");
                activeTriggerEpisodesRef.current.add("cat:video_watching");
                activeTriggerEpisodesRef.current.add("rule:trigger-video");
                lastActionSceneGestureAtRef.current = evalNow;
              }
            } else if (episodeInfo) {
              shouldTriggerEpisode = canTriggerProactiveEpisode({
                catEp: episodeInfo.catEp,
                ruleId: episodeInfo.ruleId,
                rules: activityTriggersRef.current,
                activeEpisodes: activeTriggerEpisodesRef.current,
                lastTriggeredAtMap: ruleLastTriggeredAtRef.current,
                now: evalNow,
                minCategoryCooldownMs: 90_000,
              });
              if (shouldTriggerEpisode) {
                activeTriggerEpisodesRef.current.add(episodeInfo.catEp);
                ruleLastTriggeredAtRef.current.set(episodeInfo.catEp, evalNow);
                visualCategorySeenAtRef.current.set(episodeInfo.catEp, evalNow);
                if (episodeInfo.ruleId) {
                  activeTriggerEpisodesRef.current.add(`rule:${episodeInfo.ruleId}`);
                  ruleLastTriggeredAtRef.current.set(episodeInfo.ruleId, evalNow);
                }
              }
            }

            const shouldTriggerPosture =
              rawTargetGesture !== "none" && shouldTriggerEpisode;
            const targetGesture: AvatarReactionGesture = shouldTriggerPosture
              ? rawTargetGesture
              : "none";

            if (
              evaluation.category === "break_reminder" &&
              evaluation.shouldSpeak &&
              evalNow - lastBreakReminderPoutArmedAtRef.current >= 5 * 60 * 1000
            ) {
              pendingIgnoredReminderAtRef.current = evalNow;
              sulkyPoutFiredForReminderRef.current = false;
              lastBreakReminderPoutArmedAtRef.current = evalNow;
            }

            const mappedRule = episodeInfo?.ruleId
              ? activityTriggersRef.current.find((r) => r.id === episodeInfo.ruleId)
              : undefined;
            const effectiveRule = scriptedVisualMatch?.rule ?? mappedRule;

            const suppressVoiceForVisualRule =
              effectiveRule?.reactionMode === "visual" && !actionSceneDetected;
            const isDeferredInitialSpeak = Boolean(
              deferredSpeakRuleId &&
                episodeInfo?.ruleId === deferredSpeakRuleId &&
                !spokenTriggerEpisodesRef.current.has(episodeInfo.catEp) &&
                effectiveRule?.reactionMode === "speak"
            );
            const allowEpisodicSpeak = !episodeInfo
              ? true
              : (shouldTriggerEpisode || isDeferredInitialSpeak) &&
                !spokenTriggerEpisodesRef.current.has(episodeInfo.catEp);

            if (
              allowEpisodicSpeak &&
              !suppressVoiceForVisualRule &&
              evaluation.shouldSpeak &&
              evaluation.message &&
              proactiveModeEnabledRef.current &&
              !isThinkingRef.current &&
              !headSpeakingRef.current &&
              !playerRef.current?.isPlaying() &&
              !chatAbortRef.current &&
              Date.now() - lastUserActivityAtRef.current >=
                PROACTIVE_USER_QUIET_MS
            ) {
              if (episodeInfo) {
                spokenTriggerEpisodesRef.current.add(episodeInfo.catEp);
                if (episodeInfo.ruleId) {
                  spokenTriggerEpisodesRef.current.add(`rule:${episodeInfo.ruleId}`);
                }
              }
              if (targetGesture !== "none") {
                talkingHeadRef.current?.playReactionGesture(targetGesture);
              }
              await deliverProactiveUtterance(
                evaluation.message,
                targetMood || evaluation.mood,
                frame
              );
            } else if (
              shouldTriggerEpisode &&
              targetMood &&
              targetMood !== "neutral" &&
              proactiveModeEnabledRef.current &&
              !isThinkingRef.current &&
              !headSpeakingRef.current
            ) {
              applyExpressiveReaction(targetMood, targetGesture);
            }
          } catch (err) {
            console.warn("[Ava Proactif] Échec analyse proactive :", err);
            // Restore pending window context on transient failure so it can retry after cooldown
            if (windowContextSnapshot && !pendingWindowContextRef.current) {
              pendingWindowContextRef.current = windowContextSnapshot;
            }
          } finally {
            proactiveInFlightRef.current = false;
          }
        })();
      }
    }, 2000);

    return () => window.clearInterval(timerId);
  }, [
    applyExpressiveReaction,
    buildFirstNameCue,
    captureScreenFrameAsync,
    deliverProactiveUtterance,
    isConnecting,
    proactiveModeEnabled,
    talkingHeadRef,
    triggerAutonomousBreakReminder,
    triggerScriptedSpokenReaction,
  ]);

  // Automatically reconnect active Gemini Live session if language, voice, or autonomous mode switches mid-call
  useEffect(() => {
    const langChanged = prevLanguageRef.current !== language;
    const voiceChanged = prevVoiceRef.current !== voice;
    const proactiveChanged = prevProactiveModeRef.current !== proactiveModeEnabled;
    prevLanguageRef.current = language;
    prevVoiceRef.current = voice;
    prevProactiveModeRef.current = proactiveModeEnabled;

    if (
      (!langChanged && !voiceChanged && !proactiveChanged) ||
      !isLiveConnectedRef.current
    ) {
      return;
    }

    autoReconnectLiveRef.current = true;
    stopLiveSession();
    const timer = window.setTimeout(() => {
      void startLiveSession();
    }, 180);
    return () => {
      autoReconnectLiveRef.current = false;
      window.clearTimeout(timer);
    };
  }, [language, voice, proactiveModeEnabled, startLiveSession, stopLiveSession]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      clearFirstNameRefreshTimer();
      if (moodHoldTimerRef.current) {
        window.clearTimeout(moodHoldTimerRef.current);
        moodHoldTimerRef.current = null;
      }
      stopLiveSession();
      stopScreenShare();
      playerRef.current?.dispose();
    };
  }, [clearFirstNameRefreshTimer, stopLiveSession, stopScreenShare]);

  const triggerActivityReactionPreview = useCallback(
    (mood: CompanionMood, gesture: AvatarReactionGesture) => {
      applyExpressiveReaction(mood, gesture, 8000);
    },
    [applyExpressiveReaction]
  );

  return {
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
  };
}

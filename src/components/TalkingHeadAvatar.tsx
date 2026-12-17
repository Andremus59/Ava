import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import {
  TalkingHead,
  type TalkingHeadAvatarConfig,
  type TalkingHeadMoodConfig,
  type TalkingHeadMorphTarget,
} from "@met4citizen/talkinghead";
import { LipsyncFr } from "@met4citizen/talkinghead/modules/lipsync-fr.mjs";
import { LipsyncEn } from "@met4citizen/talkinghead/modules/lipsync-en.mjs";
import playbackWorkletUrl from "../worklets/smooth-playback-worklet.js?url";
import { AlertTriangle, Loader2, RotateCcw } from "lucide-react";
import type {
  AvatarFraming,
  AvatarReactionGesture,
  AvatarSize,
  CompanionLanguage,
  CompanionMood,
  CompanionState,
} from "../types/companion";
import {
  createPlaybackAudioContext,
  PcmStreamNormalizer,
} from "../utils/audioUtils";
import { DEFAULT_GLB_MODEL_URL, FALLBACK_PORTRAIT_URL } from "../utils/storage";
import { MOOD_LABELS, STATE_LABELS, UI_COPY } from "../utils/i18n";
import {
  applyCompatibilityAliasesToTalkingHead,
  ensureTalkingHeadBoneCompatibility,
  inspectAndMapGltfShapeKeys,
  type ShapeKeyInspectionResult,
} from "../utils/shapeKeyMapper";
import {
  applyPortraitStudioRig,
  calibrateAvatarMaterials,
  createPortraitStudioEnvironment,
  type PortraitLightingRigState,
  type StudioEnvironmentHandle,
} from "../utils/avatarVisualTuning";

export interface TalkingHeadHandle {
  warmUpAudio: () => Promise<void>;
  streamPcmBase64: (base64: string) => Promise<void>;
  notifyStreamEnd: () => void;
  speakWavBase64: (wavBase64: string) => Promise<void>;
  stopSpeaking: () => void;
  setMood: (mood: CompanionMood) => void;
  playReactionGesture: (gesture: AvatarReactionGesture) => void;
  setView: (framing: AvatarFraming) => void;
  setShapeKeyOverride: (key: string, value: number | null) => void;
  clearShapeKeyOverrides: () => void;
}

export interface TalkingHeadAvatarProps {
  name: string;
  language: CompanionLanguage;
  modelId?: string;
  modelUrl: string;
  modelBody?: "M" | "F";
  modelBaseline?: Record<string, number>;
  deferLoad?: boolean;
  framing: AvatarFraming;
  cameraZoom: number;
  cameraOffsetY: number;
  size: AvatarSize;
  state: CompanionState;
  mood: CompanionMood;
  audioLevel: number;
  isLiveConnected?: boolean;
  isConnecting?: boolean;
  onSpeechStateChange?: (isSpeaking: boolean) => void;
  onAudioLevelChange?: (level: number) => void;
  onShapeKeysDetected?: (info: ShapeKeyInspectionResult | null) => void;
  onResetDefaultModel?: () => void;
}

const SIZE_CLASSES: Record<AvatarSize, string> = {
  compact:
    "h-[clamp(240px,64vh,640px)] w-[clamp(220px,74vw,560px)]",
  medium:
    "h-[clamp(280px,74vh,820px)] w-[clamp(260px,86vw,720px)]",
  large:
    "h-[clamp(320px,82vh,980px)] w-[clamp(300px,94vw,900px)]",
};

const MOUTH_MORPH_KEYS = [
  "jawOpen",
  "mouthOpen",
  "mouthFunnel",
  "mouthPucker",
  "mouthStretchLeft",
  "mouthStretchRight",
  "mouthUpperUpLeft",
  "mouthUpperUpRight",
  "viseme_aa",
  "viseme_E",
  "viseme_O",
] as const;

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function detectWebGLSupport(): { supported: boolean; isSoftware: boolean } {
  try {
    const canvas = document.createElement("canvas");
    const gl =
      (canvas.getContext("webgl2") as WebGLRenderingContext | null) ||
      (canvas.getContext("webgl") as WebGLRenderingContext | null);
    if (!gl) return { supported: false, isSoftware: false };
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    const rendererStr = debugInfo
      ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || "")
      : "";
    const isSoftware = /swiftshader|llvmpipe|software/i.test(rendererStr);
    return { supported: true, isSoftware };
  } catch {
    return { supported: false, isSoftware: false };
  }
}

function configureAudioAnalyzer(head: TalkingHead | null): void {
  const analyzer = head?.audioAnalyzerNode;
  if (!analyzer) return;
  if (analyzer.fftSize !== 512) {
    analyzer.fftSize = 512;
  }
  analyzer.smoothingTimeConstant = 0.15;
}

function bandEnergy(
  freqData: Uint8Array<ArrayBuffer>,
  sampleRate: number,
  fftSize: number,
  minHz: number,
  maxHz: number
): number {
  const binHz = sampleRate / fftSize;
  const start = Math.max(1, Math.floor(minHz / binHz));
  const end = Math.min(freqData.length - 1, Math.ceil(maxHz / binHz));
  if (end < start) return 0;
  let sum = 0;
  for (let i = start; i <= end; i++) {
    sum += freqData[i];
  }
  return Math.min(1, sum / ((end - start + 1) * 165));
}

function setMorphRealtime(
  head: TalkingHead,
  key: string,
  value: number
): void {
  const mt = head.mtAvatar?.[key];
  if (mt && mt.fixed === null) {
    mt.realtime = value;
    mt.needsUpdate = true;
  }
}

function shareUnderlyingMorphIndex(
  a: TalkingHeadMorphTarget | undefined,
  b: TalkingHeadMorphTarget | undefined
): boolean {
  if (!a || !b) return false;
  const ma = (a as unknown as { ms?: number[][]; is?: number[] });
  const mb = (b as unknown as { ms?: number[][]; is?: number[] });
  if (!ma.ms || !mb.ms || !ma.is || !mb.is) return false;
  for (let i = 0; i < ma.ms.length; i++) {
    for (let j = 0; j < mb.ms.length; j++) {
      if (ma.ms[i] === mb.ms[j] && ma.is[i] === mb.is[j]) {
        return true;
      }
    }
  }
  return false;
}

function applyCameraBustFraming(
  head: TalkingHead,
  framing: AvatarFraming,
  cameraZoom: number,
  cameraOffsetY: number,
  instant: boolean
): void {
  const cameraDistance = -cameraZoom;
  const cameraY = -cameraOffsetY;
  head.opt.cameraDistance = cameraDistance;
  head.opt.cameraY = cameraY;
  head.setView(framing, { cameraDistance, cameraY });
  if (instant && head.controls && head.camera && head.cameraEnd && head.controlsEnd) {
    head.controls.target.copy(head.controlsEnd);
    head.camera.position.copy(head.cameraEnd);
    head.cameraClock = null;
    head.controls.update();
  }
}

function registerCompanionMoods(head: TalkingHead): void {
  const neutralBase = head.animMoods["neutral"];
  if (!neutralBase) return;
  const cloneAnims = () =>
    JSON.parse(JSON.stringify(neutralBase.anims)) as Array<
      Record<string, unknown>
    >;

  const listeningMood: TalkingHeadMoodConfig = {
    baseline: {
      eyesLookDown: 0.04,
      browInnerUp: 0.14,
      browOuterUpLeft: 0.1,
      browOuterUpRight: 0.1,
      mouthSmile: 0.14,
      headRotateZ: 0.045,
      headRotateX: -0.025,
    },
    speech: { deltaRate: 0, deltaPitch: 0, deltaVolume: 0 },
    anims: cloneAnims(),
  };

  const thinkingMood: TalkingHeadMoodConfig = {
    baseline: {
      eyesLookUp: 0.24,
      eyeLookOutLeft: 0.2,
      eyeLookInRight: 0.2,
      browInnerUp: 0.28,
      browDownLeft: 0.16,
      mouthPressLeft: 0.18,
      mouthPressRight: 0.18,
      mouthPucker: 0.12,
      headRotateZ: -0.075,
      headRotateY: 0.08,
      headRotateX: -0.06,
    },
    speech: { deltaRate: -0.05, deltaPitch: -0.05, deltaVolume: 0 },
    anims: cloneAnims(),
  };

  const smileMood: TalkingHeadMoodConfig = {
    baseline: {
      eyesLookDown: 0.05,
      mouthSmile: 0.56,
      cheekSquintLeft: 0.34,
      cheekSquintRight: 0.34,
      eyeSquintLeft: 0.26,
      eyeSquintRight: 0.26,
      browOuterUpLeft: 0.14,
      browOuterUpRight: 0.14,
    },
    speech: { deltaRate: 0, deltaPitch: 0.08, deltaVolume: 0 },
    anims: cloneAnims(),
  };

  const surprisedMood: TalkingHeadMoodConfig = {
    baseline: {
      eyesLookDown: 0.0,
      browInnerUp: 0.65,
      browOuterUpLeft: 0.65,
      browOuterUpRight: 0.65,
      eyeWideLeft: 0.68,
      eyeWideRight: 0.68,
      jawOpen: 0.16,
      mouthFunnel: 0.14,
      headRotateX: -0.05,
    },
    speech: { deltaRate: 0.05, deltaPitch: 0.15, deltaVolume: 0 },
    anims: cloneAnims(),
  };

  const teasingMood: TalkingHeadMoodConfig = {
    baseline: {
      eyesLookDown: 0.04,
      mouthSmileLeft: 0.54,
      mouthSmileRight: 0.18,
      cheekSquintLeft: 0.36,
      eyeSquintLeft: 0.38,
      browOuterUpRight: 0.36,
      browDownLeft: 0.14,
      headRotateZ: 0.08,
      headRotateY: -0.06,
    },
    speech: { deltaRate: 0.03, deltaPitch: 0.06, deltaVolume: 0 },
    anims: cloneAnims(),
  };

  const joyfulAnims = cloneAnims();
  const joyfulHead = joyfulAnims.find((a) => a.name === "head");
  if (joyfulHead) {
    joyfulHead.idle = {
      dt: [[480, 1250]],
      vs: {
        bodyRotateX: [[-0.06, 0.08]],
        bodyRotateY: [[-0.18, 0.18]],
        bodyRotateZ: [[-0.11, 0.11]],
      },
    };
  }
  const joyfulMood: TalkingHeadMoodConfig = {
    baseline: {
      eyesLookDown: 0.03,
      mouthSmile: 0.72,
      cheekSquintLeft: 0.48,
      cheekSquintRight: 0.48,
      eyeSquintLeft: 0.34,
      eyeSquintRight: 0.34,
      browOuterUpLeft: 0.22,
      browOuterUpRight: 0.22,
      headRotateZ: 0.035,
    },
    speech: { deltaRate: 0.04, deltaPitch: 0.12, deltaVolume: 0 },
    anims: joyfulAnims,
  };

  const curiousAnims = cloneAnims();
  const curiousHead = curiousAnims.find((a) => a.name === "head");
  if (curiousHead) {
    curiousHead.idle = {
      delay: [200, 1000],
      dt: [[900, 2600]],
      vs: {
        bodyRotateX: [[-0.05, 0.05]],
        bodyRotateY: [[-0.16, 0.12]],
        bodyRotateZ: [[0.02, 0.14]],
      },
    };
  }
  const curiousMood: TalkingHeadMoodConfig = {
    baseline: {
      eyesLookDown: 0.01,
      browInnerUp: 0.34,
      browOuterUpRight: 0.42,
      browOuterUpLeft: 0.16,
      eyeWideLeft: 0.26,
      eyeWideRight: 0.26,
      mouthSmile: 0.14,
      mouthPucker: 0.06,
      headRotateZ: 0.105,
      headRotateY: -0.07,
      headRotateX: -0.035,
    },
    speech: { deltaRate: 0.02, deltaPitch: 0.07, deltaVolume: 0 },
    anims: curiousAnims,
  };

  const relaxedAnims = cloneAnims();
  const relaxedBreath = relaxedAnims.find((a) => a.name === "breathing");
  if (relaxedBreath) {
    relaxedBreath.delay = 2000;
    relaxedBreath.dt = [1900, 700, 1800];
    relaxedBreath.vs = { chestInhale: [0.42, 0.42, 0] };
  }
  const relaxedHead = relaxedAnims.find((a) => a.name === "head");
  if (relaxedHead) {
    relaxedHead.idle = {
      delay: [600, 1800],
      dt: [[2200, 5600]],
      vs: {
        bodyRotateX: [[-0.02, 0.06]],
        bodyRotateY: [[-0.12, 0.12]],
        bodyRotateZ: [[-0.04, 0.04]],
      },
    };
  }
  const relaxedMood: TalkingHeadMoodConfig = {
    baseline: {
      eyesLookDown: 0.08,
      mouthSmile: 0.24,
      eyeSquintLeft: 0.24,
      eyeSquintRight: 0.24,
      cheekSquintLeft: 0.14,
      cheekSquintRight: 0.14,
      browInnerUp: 0.04,
      headRotateX: 0.02,
    },
    speech: { deltaRate: -0.06, deltaPitch: -0.04, deltaVolume: 0 },
    anims: relaxedAnims,
  };

  const enthusiasticAnims = cloneAnims();
  const enthusiasticHead = enthusiasticAnims.find((a) => a.name === "head");
  if (enthusiasticHead) {
    enthusiasticHead.idle = {
      dt: [[360, 920]],
      vs: {
        bodyRotateX: [[-0.08, 0.08]],
        bodyRotateY: [[-0.22, 0.22]],
        bodyRotateZ: [[-0.1, 0.1]],
      },
    };
  }
  const enthusiasticMood: TalkingHeadMoodConfig = {
    baseline: {
      eyesLookDown: 0.0,
      mouthSmile: 0.84,
      mouthOpen: 0.1,
      cheekSquintLeft: 0.56,
      cheekSquintRight: 0.56,
      eyeWideLeft: 0.34,
      eyeWideRight: 0.34,
      browInnerUp: 0.4,
      browOuterUpLeft: 0.48,
      browOuterUpRight: 0.48,
      headRotateX: -0.03,
    },
    speech: { deltaRate: 0.07, deltaPitch: 0.15, deltaVolume: 0 },
    anims: enthusiasticAnims,
  };

  head.animMoods["neutral"] = {
    ...neutralBase,
    baseline: { eyesLookDown: 0.06, mouthSmile: 0.06 },
  };
  head.animMoods["listening"] = listeningMood;
  head.animMoods["thinking"] = thinkingMood;
  head.animMoods["smile"] = smileMood;
  head.animMoods["surprised"] = surprisedMood;
  head.animMoods["teasing"] = teasingMood;
  head.animMoods["joyful"] = joyfulMood;
  head.animMoods["curious"] = curiousMood;
  head.animMoods["relaxed"] = relaxedMood;
  head.animMoods["enthusiastic"] = enthusiasticMood;

  head.animEmojis["reaction_music_groove"] = {
    dt: [360, 420, 420, 420, 420, 400],
    rescale: [0, 0, 0, 0, 0, 1],
    vs: {
      mouthSmile: [0.68, 0.78, 0.78, 0.78, 0.72, 0.6],
      cheekSquintLeft: [0.46],
      cheekSquintRight: [0.46],
      bodyRotateZ: [0, 0.09, -0.09, 0.08, -0.06, 0],
      bodyRotateX: [0, -0.04, 0.03, -0.04, 0.02, 0],
    },
  };
  head.animEmojis["reaction_curious_tilt"] = {
    dt: [420, 1800, 520],
    rescale: [0, 1, 0],
    vs: {
      browInnerUp: [0.38],
      browOuterUpRight: [0.48],
      eyeWideLeft: [0.32],
      eyeWideRight: [0.32],
      mouthSmile: [0.16],
      bodyRotateZ: [0, 0.13, 0.04],
      bodyRotateY: [0, -0.08, 0],
      bodyRotateX: [0, -0.04, 0],
    },
  };
  head.animEmojis["reaction_relax_ease"] = {
    dt: [850, 1400, 850],
    rescale: [0, 1, 0],
    vs: {
      chestInhale: [0, 0.65, 0],
      eyeSquintLeft: [0.28],
      eyeSquintRight: [0.28],
      mouthSmile: [0.3],
      bodyRotateX: [0, 0.04, 0],
      bodyRotateZ: [0, -0.03, 0],
    },
  };
  head.animEmojis["reaction_enthusiastic_cheer"] = {
    dt: [300, 320, 320, 1200, 450],
    rescale: [0, 0, 0, 1, 0],
    vs: {
      mouthSmile: [0.85],
      browInnerUp: [0.45],
      browOuterUpLeft: [0.5],
      browOuterUpRight: [0.5],
      eyeWideLeft: [0.35],
      eyeWideRight: [0.35],
      bodyRotateX: [0, -0.08, 0.04, -0.06, 0],
      gesture: [["thumbup", 2.2], null],
    },
  };
  head.animEmojis["reaction_nod"] = {
    dt: [260, 320, 320],
    rescale: [0, 1, 0],
    vs: {
      mouthSmile: [0.45],
      bodyRotateX: [0, 0.08, 0],
    },
  };
  head.animEmojis["reaction_complicit_wink"] = {
    dt: [220, 260, 420, 460],
    rescale: [0, 0, 0, 1],
    vs: {
      mouthSmile: [0.58],
      mouthSmileLeft: [0.25, 0.72, 0.65, 0.3],
      eyeBlinkLeft: [0, 0.92, 0.92, 0],
      eyeBlinkRight: [0, 0, 0, 0],
      eyeSquintLeft: [0.2, 0.9, 0.85, 0.2],
      cheekSquintLeft: [0.2, 0.72, 0.68, 0.2],
      browDownLeft: [0, 0.45, 0.4, 0],
      browOuterUpRight: [0, 0.28, 0.25, 0],
      headRotateZ: [0, -0.09, -0.09, 0],
      headRotateY: [0, 0.06, 0.05, 0],
      bodyRotateX: [0, 0.04, 0.04, 0],
      bodyRotateZ: [0, -0.05, -0.05, 0],
    },
  };
  head.animEmojis["reaction_action_wide_eyes"] = {
    dt: [200, 1500, 500],
    rescale: [0, 1, 0],
    vs: {
      eyeWideLeft: [0, 0.88, 0.25],
      eyeWideRight: [0, 0.88, 0.25],
      browInnerUp: [0, 0.68, 0.2],
      browOuterUpLeft: [0, 0.64, 0.2],
      browOuterUpRight: [0, 0.64, 0.2],
      mouthSmile: [0.45, 0.76, 0.4],
      jawOpen: [0, 0.22, 0],
      mouthOpen: [0, 0.28, 0],
      headRotateX: [0, -0.09, 0],
      bodyRotateX: [0, -0.06, 0],
    },
  };
  head.animEmojis["reaction_tender_tilt"] = {
    dt: [650, 1900, 700],
    rescale: [0, 1, 0],
    vs: {
      mouthSmile: [0.35, 0.62, 0.35],
      cheekSquintLeft: [0.2, 0.44, 0.2],
      cheekSquintRight: [0.2, 0.44, 0.2],
      eyeSquintLeft: [0.2, 0.46, 0.2],
      eyeSquintRight: [0.2, 0.46, 0.2],
      browInnerUp: [0.15, 0.32, 0.12],
      headRotateZ: [0, 0.14, 0.04],
      headRotateX: [0, 0.04, 0],
      bodyRotateZ: [0, 0.06, 0],
      bodyRotateY: [0, -0.05, 0],
    },
  };
  head.animEmojis["reaction_sulky_pout"] = {
    dt: [480, 2100, 620],
    rescale: [0, 1, 0],
    vs: {
      browDownLeft: [0, 0.48, 0],
      browDownRight: [0, 0.48, 0],
      browInnerUp: [0, 0.42, 0],
      eyeSquintLeft: [0, 0.58, 0],
      eyeSquintRight: [0, 0.45, 0],
      eyesRotateY: [0, 0.36, 0],
      mouthFrownLeft: [0, 0.78, 0],
      mouthFrownRight: [0, 0.78, 0],
      mouthPucker: [0, 0.62, 0],
      mouthRollLower: [0, 0.48, 0],
      mouthPressLeft: [0, 0.35, 0],
      mouthPressRight: [0, 0.35, 0],
      headRotateY: [0, -0.14, 0],
      headRotateZ: [0, -0.08, 0],
      headRotateX: [0, 0.06, 0],
      bodyRotateY: [0, -0.07, 0],
    },
  };
  head.animEmojis["reaction_blow_kiss"] = {
    dt: [260, 460, 460, 520],
    rescale: [0, 0, 1, 0],
    vs: {
      eyeContact: [1],
      eyesRotateY: [0],
      bodyRotateY: [0],
      browInnerUp: [0.3, 0.55, 0.45, 0.2],
      eyeBlinkLeft: [0, 0.92, 0.92, 0],
      eyeBlinkRight: [0],
      eyeSquintLeft: [0.25, 0.85, 0.8, 0.35],
      eyeSquintRight: [0.25, 0.42, 0.42, 0.35],
      cheekSquintLeft: [0.3, 0.65, 0.6, 0.38],
      cheekSquintRight: [0.3, 0.45, 0.45, 0.38],
      noseSneerLeft: [0, 0.35, 0.3, 0],
      noseSneerRight: [0, 0.35, 0.3, 0],
      mouthSmile: [0.48, 0.08, 0.15, 0.72],
      mouthPucker: [0, 0.92, 0.78, 0],
      mouthFunnel: [0, 0.16, 0.12, 0],
      viseme_U: [0, 0.85, 0.7, 0],
      headRotateZ: [0, 0.06, 0.05, 0],
      headRotateX: [0, -0.04, -0.03, 0],
      bodyRotateX: [0, 0.05, 0.05, 0],
      bodyRotateZ: [0, -0.05, -0.04, 0],
    },
  };
}

export const TalkingHeadAvatar = forwardRef<
  TalkingHeadHandle,
  TalkingHeadAvatarProps
>(function TalkingHeadAvatar(
  {
    name,
    language,
    modelId,
    modelUrl,
    modelBody,
    modelBaseline,
    deferLoad = false,
    framing,
    cameraZoom,
    cameraOffsetY,
    size,
    state,
    mood,
    audioLevel,
    isLiveConnected = false,
    isConnecting = false,
    onSpeechStateChange,
    onAudioLevelChange,
    onShapeKeysDetected,
    onResetDefaultModel,
  },
  ref
) {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<TalkingHead | null>(null);
  const studioRigRef = useRef<PortraitLightingRigState | null>(null);
  const studioEnvRef = useRef<StudioEnvironmentHandle | null>(null);
  const allowShadowsRef = useRef(false);
  const isAvatarReadyRef = useRef(false);
  const loadTokenRef = useRef(0);

  const framingRef = useRef(framing);
  const cameraZoomRef = useRef(cameraZoom);
  const cameraOffsetYRef = useRef(cameraOffsetY);
  const moodRef = useRef(mood);
  const languageRef = useRef(language);
  const onSpeechStateChangeRef = useRef(onSpeechStateChange);
  const onAudioLevelChangeRef = useRef(onAudioLevelChange);
  const onShapeKeysDetectedRef = useRef(onShapeKeysDetected);

  // Shape key inspection & diagnostic manual overrides
  const latestInspectionRef = useRef<ShapeKeyInspectionResult | null>(null);
  const manualShapeKeysRef = useRef<Record<string, number>>({});
  const driveVisemeAaRef = useRef(false);
  const driveVisemeERef = useRef(false);
  const driveVisemeORef = useRef(false);

  // Zero-latency WebAudio time-domain & spectral analyzer refs
  const timeDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const envelopeRef = useRef(0);
  const lowBandSmoothRef = useRef(0);
  const midBandSmoothRef = useRef(0);
  const highBandSmoothRef = useRef(0);
  const lastReportedSpeakingRef = useRef(false);
  const lastReportedLevelRef = useRef(0);
  const streamInitPromiseRef = useRef<Promise<boolean> | null>(null);
  const streamOpChainRef = useRef<Promise<void>>(Promise.resolve());
  const streamEpochRef = useRef(0);
  const pcmNormalizerRef = useRef<PcmStreamNormalizer>(
    new PcmStreamNormalizer(24000)
  );
  const realtimeMouthActiveRef = useRef(false);

  const [isLoading, setIsLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState<number | null>(null);
  const [loadErrorCode, setLoadErrorCode] = useState<
    | null
    | "webglUnavailable"
    | "webglInitError"
    | "glbLoadError"
    | "glbNoBlendshapes"
    | "glbNoArmature"
  >(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    framingRef.current = framing;
  }, [framing]);

  useEffect(() => {
    cameraZoomRef.current = cameraZoom;
  }, [cameraZoom]);

  useEffect(() => {
    cameraOffsetYRef.current = cameraOffsetY;
  }, [cameraOffsetY]);

  useEffect(() => {
    moodRef.current = mood;
  }, [mood]);

  useEffect(() => {
    languageRef.current = language;
    const head = headRef.current;
    if (head) {
      head.opt.lipsyncLang = language;
    }
  }, [language]);

  useEffect(() => {
    onSpeechStateChangeRef.current = onSpeechStateChange;
  }, [onSpeechStateChange]);

  useEffect(() => {
    onAudioLevelChangeRef.current = onAudioLevelChange;
  }, [onAudioLevelChange]);

  useEffect(() => {
    onShapeKeysDetectedRef.current = onShapeKeysDetected;
  }, [onShapeKeysDetected]);

  const applyVisualRealismTuning = useCallback((head: TalkingHead) => {
    applyPortraitStudioRig(head, studioRigRef, allowShadowsRef.current);
    calibrateAvatarMaterials(
      head.armature,
      head.renderer,
      allowShadowsRef.current
    );
  }, []);

  const clearRealtimeMouth = useCallback((head: TalkingHead | null) => {
    envelopeRef.current = 0;
    lowBandSmoothRef.current = 0;
    midBandSmoothRef.current = 0;
    highBandSmoothRef.current = 0;
    if (!head || !realtimeMouthActiveRef.current) return;
    for (const k of MOUTH_MORPH_KEYS) {
      const mt = head.mtAvatar?.[k];
      if (mt && mt.realtime !== null) {
        mt.realtime = null;
        mt.needsUpdate = true;
      }
    }
    realtimeMouthActiveRef.current = false;
  }, []);

  const ensurePlaybackWorklet = useCallback(async (head: TalkingHead) => {
    if (head.workletLoaded) return;
    await head.audioCtx.audioWorklet.addModule(playbackWorkletUrl);
    head.workletLoaded = true;
  }, []);

  const ensureStreamingReady = useCallback(async (): Promise<boolean> => {
    const head = headRef.current;
    if (!head || !isAvatarReadyRef.current) return false;
    if (head.isStreaming) {
      if (head.audioCtx.state === "suspended") {
        await head.audioCtx.resume().catch(() => undefined);
      }
      configureAudioAnalyzer(head);
      return true;
    }
    if (streamInitPromiseRef.current) {
      return streamInitPromiseRef.current;
    }

    const promise = (async () => {
      try {
        if (head.audioCtx.state === "suspended") {
          await head.audioCtx.resume().catch(() => undefined);
        }
        await ensurePlaybackWorklet(head);
        await head.streamStart(
          {
            sampleRate: head.audioCtx.sampleRate || 24000,
            lipsyncLang: languageRef.current,
            lipsyncType: "visemes",
            waitForAudioChunks: true,
            gain: 1,
          },
          () => {
            configureAudioAnalyzer(head);
            onSpeechStateChangeRef.current?.(true);
          },
          () => {
            clearRealtimeMouth(head);
            onSpeechStateChangeRef.current?.(false);
            onAudioLevelChangeRef.current?.(0);
          }
        );
        configureAudioAnalyzer(head);
        return true;
      } catch (err) {
        console.error("TalkingHead streamStart failed:", err);
        return false;
      } finally {
        streamInitPromiseRef.current = null;
      }
    })();

    streamInitPromiseRef.current = promise;
    return promise;
  }, [clearRealtimeMouth, ensurePlaybackWorklet]);

  const syncDiagnosticOverrides = useCallback((head: TalkingHead) => {
    const inspection = latestInspectionRef.current;
    const overrides = manualShapeKeysRef.current;

    // Reset all previously fixed canonical keys first unless still overridden
    if (inspection) {
      for (const [canonical, boundRawKeys] of Object.entries(
        inspection.canonicalBindings
      )) {
        let highestVal: number | null = null;
        for (const rawName of boundRawKeys) {
          if (Object.prototype.hasOwnProperty.call(overrides, rawName)) {
            highestVal =
              highestVal === null
                ? overrides[rawName]
                : Math.max(highestVal, overrides[rawName]);
          }
        }
        if (head.mtAvatar[canonical]) {
          head.setFixedValue(canonical, highestVal);
        }
      }
    }
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      warmUpAudio: async () => {
        const head = headRef.current;
        if (!head) return;
        try {
          if (head.audioCtx.state === "suspended") {
            await head.audioCtx.resume().catch(() => undefined);
          }
          await ensurePlaybackWorklet(head).catch(() => undefined);
          configureAudioAnalyzer(head);
          if (isAvatarReadyRef.current && !head.isStreaming && !head.isSpeaking) {
            await ensureStreamingReady();
          }
        } catch {
          // Non-fatal pre-warm failure; normal streaming initialization will retry
        }
      },

      streamPcmBase64: (base64: string) => {
        const epoch = streamEpochRef.current;
        const nextOp = streamOpChainRef.current.then(async () => {
          if (epoch !== streamEpochRef.current) return;
          const ready = await ensureStreamingReady();
          if (epoch !== streamEpochRef.current) return;
          const head = headRef.current;
          if (!ready || !head || !head.isStreaming) {
            throw new Error("3D avatar streaming unavailable");
          }

          const targetRate = head.audioCtx.sampleRate || 24000;
          const buf = pcmNormalizerRef.current.pushBase64(base64, targetRate);
          if (buf.byteLength === 0) return;
          head.streamAudio({ audio: buf });
        });
        streamOpChainRef.current = nextOp.catch(() => undefined);
        return nextOp;
      },

      notifyStreamEnd: () => {
        const epoch = streamEpochRef.current;
        streamOpChainRef.current = streamOpChainRef.current
          .then(async () => {
            if (epoch !== streamEpochRef.current) return;
            const head = headRef.current;
            if (head && head.isStreaming) {
              const targetRate = head.audioCtx.sampleRate || 24000;
              const tailBuf = pcmNormalizerRef.current.flush(targetRate);
              if (tailBuf.byteLength > 0) {
                head.streamAudio({ audio: tailBuf });
              }
              pcmNormalizerRef.current.reset();
              head.streamNotifyEnd();
            } else {
              pcmNormalizerRef.current.reset();
            }
          })
          .catch(() => undefined);
      },

      speakWavBase64: async (wavBase64: string) => {
        streamEpochRef.current += 1;
        pcmNormalizerRef.current.reset();

        const head = headRef.current;
        if (!head || !isAvatarReadyRef.current) {
          throw new Error("3D avatar not ready");
        }
        if (head.isStreaming) {
          head.streamStop();
        }
        head.stopSpeaking();

        if (head.audioCtx.state === "suspended") {
          await head.audioCtx.resume().catch(() => undefined);
        }
        configureAudioAnalyzer(head);

        const wavBuffer = base64ToArrayBuffer(wavBase64);
        const audioBuffer = await head.audioCtx.decodeAudioData(
          wavBuffer.slice(0)
        );

        onSpeechStateChangeRef.current?.(true);
        head.speakAudio(
          { audio: audioBuffer },
          { lipsyncLang: languageRef.current }
        );
      },

      stopSpeaking: () => {
        streamEpochRef.current += 1;
        pcmNormalizerRef.current.reset();

        const head = headRef.current;
        if (!head) return;

        clearRealtimeMouth(head);
        if (head.isStreaming) {
          head.streamInterrupt();
        }
        head.stopSpeaking();
        if (lastReportedSpeakingRef.current) {
          lastReportedSpeakingRef.current = false;
          onSpeechStateChangeRef.current?.(false);
        }
        if (lastReportedLevelRef.current > 0) {
          lastReportedLevelRef.current = 0;
          onAudioLevelChangeRef.current?.(0);
        }
      },

      setMood: (nextMood: CompanionMood) => {
        const head = headRef.current;
        if (head && isAvatarReadyRef.current && head.animMoods[nextMood]) {
          try {
            head.setMood(nextMood);
          } catch {
            // Ignore unknown mood before full mount
          }
        }
      },

      playReactionGesture: (gesture: AvatarReactionGesture) => {
        const head = headRef.current;
        if (!head || !isAvatarReadyRef.current || gesture === "none") return;
        try {
          switch (gesture) {
            case "music_groove":
              head.playGesture("reaction_music_groove", 2.8, false, 450);
              break;
            case "curious_tilt":
              head.playGesture("reaction_curious_tilt", 2.8, false, 500);
              break;
            case "relax_ease":
              head.playGesture("reaction_relax_ease", 3.2, false, 650);
              break;
            case "enthusiastic_cheer":
              head.playGesture("reaction_enthusiastic_cheer", 2.8, false, 450);
              break;
            case "complicit_wink":
              head.playGesture("reaction_complicit_wink", 1.8, false, 320);
              break;
            case "action_wide_eyes":
              head.playGesture("reaction_action_wide_eyes", 2.4, false, 300);
              break;
            case "tender_tilt":
              head.playGesture("reaction_tender_tilt", 3.2, false, 580);
              break;
            case "sulky_pout":
              head.playGesture("reaction_sulky_pout", 3.4, false, 520);
              break;
            case "blow_kiss":
              head.playGesture("reaction_blow_kiss", 1.9, false, 300);
              break;
            case "nod":
              head.playGesture("reaction_nod", 1.2, false, 300);
              break;
            case "thumbup":
              head.playGesture("thumbup", 2.4, false, 500);
              break;
            case "handup":
              head.playGesture("handup", 2.4, false, 500);
              break;
            default:
              break;
          }
        } catch {
          // Ignore if gesture isn't supported by active .glb skeleton
        }
      },

      setView: (nextFraming: AvatarFraming) => {
        const head = headRef.current;
        if (head && isAvatarReadyRef.current) {
          applyCameraBustFraming(
            head,
            nextFraming,
            cameraZoomRef.current,
            cameraOffsetYRef.current,
            false
          );
        }
      },

      setShapeKeyOverride: (key: string, value: number | null) => {
        const head = headRef.current;
        if (value === null) {
          delete manualShapeKeysRef.current[key];
        } else {
          manualShapeKeysRef.current[key] = value;
        }
        if (!head || !isAvatarReadyRef.current) return;
        head.setFixedValue(key, value);
        syncDiagnosticOverrides(head);
      },

      clearShapeKeyOverrides: () => {
        const keys = Object.keys(manualShapeKeysRef.current);
        manualShapeKeysRef.current = {};
        const head = headRef.current;
        if (!head || !isAvatarReadyRef.current) return;
        for (const k of keys) {
          head.setFixedValue(k, null);
        }
        syncDiagnosticOverrides(head);
      },
    }),
    [
      clearRealtimeMouth,
      ensurePlaybackWorklet,
      ensureStreamingReady,
      syncDiagnosticOverrides,
    ]
  );

  // Initialize TalkingHead engine once inside an isolated DOM container
  useEffect(() => {
    const container = stageContainerRef.current;
    if (!container) return;

    const webglCheck = detectWebGLSupport();
    if (!webglCheck.supported) {
      setWebglUnavailable(true);
      setIsLoading(false);
      setLoadErrorCode("webglUnavailable");
      return;
    }

    const createdAudioCtx = createPlaybackAudioContext(24000);

    const dpr = window.devicePixelRatio || 1;
    const targetRatio = webglCheck.isSoftware ? 1 : Math.min(1.5, dpr);
    const modelPixelRatio = targetRatio / dpr;
    allowShadowsRef.current = !webglCheck.isSoftware;

    let head: TalkingHead;
    try {
      head = new TalkingHead(container, {
        lipsyncLang: languageRef.current,
        lipsyncModules: [],
        dracoEnabled: false,
        pcmSampleRate: 24000,
        audioCtx: createdAudioCtx,
        modelPixelRatio,
        modelFPS: 30,
        modelMovementFactor: 0.85,
        cameraView: framingRef.current,
        cameraDistance: -cameraZoomRef.current,
        cameraY: -cameraOffsetYRef.current,
        cameraRotateEnable: true,
        cameraPanEnable: false,
        cameraZoomEnable: false,
        // Calibrated Portrait Studio Lighting (Low Ambient + Warm Key + Hair Rim)
        lightAmbientColor: 0xfff4ea,
        lightAmbientIntensity: 0.22,
        lightDirectColor: 0xffe7d1,
        lightDirectIntensity: 2.65,
        lightDirectPhi: 0.92,
        lightDirectTheta: 0.62,
        lightSpotColor: 0xcbe0ff,
        lightSpotIntensity: 13.5,
        lightSpotPhi: 1.05,
        lightSpotTheta: 3.55,
        lightSpotDispersion: 0.72,
        avatarMood: "neutral",
        avatarIdleEyeContact: 0.45,
        avatarIdleHeadMove: 0.45,
        avatarSpeakingEyeContact: 0.8,
        avatarSpeakingHeadMove: 0.55,
        update: (dt: number) => {
          const activeHead = headRef.current;
          if (!activeHead) return;

          const speakingNow = Boolean(activeHead.isSpeaking);
          if (speakingNow !== lastReportedSpeakingRef.current) {
            lastReportedSpeakingRef.current = speakingNow;
            onSpeechStateChangeRef.current?.(speakingNow);
          }

          const safeDt = Math.max(1, Math.min(80, dt || 16));
          let normalizedLevel = 0;

          if (speakingNow && activeHead.audioAnalyzerNode) {
            const analyzer = activeHead.audioAnalyzerNode;
            configureAudioAnalyzer(activeHead);

            const fftSize = analyzer.fftSize;
            const binCount = analyzer.frequencyBinCount;

            if (!timeDataRef.current || timeDataRef.current.length !== fftSize) {
              timeDataRef.current = new Uint8Array(new ArrayBuffer(fftSize));
            }
            if (!freqDataRef.current || freqDataRef.current.length !== binCount) {
              freqDataRef.current = new Uint8Array(new ArrayBuffer(binCount));
            }

            // 1. Instantaneous time-domain RMS amplitude
            analyzer.getByteTimeDomainData(timeDataRef.current);
            let sumSq = 0;
            for (let i = 0; i < fftSize; i++) {
              const s = (timeDataRef.current[i] - 128) / 128;
              sumSq += s * s;
            }
            const rms = Math.sqrt(sumSq / fftSize);
            const gatedRms = rms > 0.012 ? rms : 0;

            const attack = 1 - Math.exp(-safeDt / 14);
            const release = 1 - Math.exp(-safeDt / 45);
            const prevEnv = envelopeRef.current;
            const nextEnv =
              gatedRms > prevEnv
                ? prevEnv + (gatedRms - prevEnv) * attack
                : prevEnv + (gatedRms - prevEnv) * release;
            envelopeRef.current = nextEnv;

            normalizedLevel = Math.min(1, nextEnv * 4.5);

            // 2. Spectral formant shaping (low/mid/high energy)
            analyzer.getByteFrequencyData(freqDataRef.current);
            const sr = activeHead.audioCtx?.sampleRate || 24000;
            const rawLow = bandEnergy(freqDataRef.current, sr, fftSize, 120, 900);
            const rawMid = bandEnergy(freqDataRef.current, sr, fftSize, 900, 2400);
            const rawHigh = bandEnergy(freqDataRef.current, sr, fftSize, 2400, 6000);

            const bandAlpha = 1 - Math.exp(-safeDt / 24);
            lowBandSmoothRef.current +=
              (rawLow - lowBandSmoothRef.current) * bandAlpha;
            midBandSmoothRef.current +=
              (rawMid - midBandSmoothRef.current) * bandAlpha;
            highBandSmoothRef.current +=
              (rawHigh - highBandSmoothRef.current) * bandAlpha;

            const amp = Math.min(1, normalizedLevel * 1.15);

            if (amp > 0.018) {
              const low = lowBandSmoothRef.current;
              const mid = midBandSmoothRef.current;
              const high = highBandSmoothRef.current;

              const jawAmt = Math.min(0.72, amp * (0.48 + low * 0.34));
              const mouthOpenAmt = Math.min(0.55, amp * (0.34 + low * 0.25));
              const roundingBias = Math.max(0, mid - high * 0.55);
              const funnelAmt = Math.min(0.32, amp * (0.14 + roundingBias * 0.36));
              const puckerAmt = Math.min(0.22, amp * roundingBias * 0.28);
              const stretchAmt = Math.min(0.24, amp * (high * 0.36));
              const upperLipAmt = Math.min(0.12, amp * (high * 0.18));

              setMorphRealtime(activeHead, "jawOpen", jawAmt);
              setMorphRealtime(activeHead, "mouthOpen", mouthOpenAmt);
              setMorphRealtime(activeHead, "mouthFunnel", funnelAmt);
              setMorphRealtime(activeHead, "mouthPucker", puckerAmt);
              setMorphRealtime(activeHead, "mouthStretchLeft", stretchAmt);
              setMorphRealtime(activeHead, "mouthStretchRight", stretchAmt);
              setMorphRealtime(activeHead, "mouthUpperUpLeft", upperLipAmt);
              setMorphRealtime(activeHead, "mouthUpperUpRight", upperLipAmt);

              if (driveVisemeAaRef.current) {
                setMorphRealtime(activeHead, "viseme_aa", Math.min(0.75, amp * (0.35 + low * 0.5)));
              }
              if (driveVisemeERef.current) {
                setMorphRealtime(activeHead, "viseme_E", Math.min(0.6, amp * high * 0.65));
              }
              if (driveVisemeORef.current) {
                setMorphRealtime(activeHead, "viseme_O", Math.min(0.65, amp * roundingBias * 0.7));
              }

              realtimeMouthActiveRef.current = true;
            } else if (realtimeMouthActiveRef.current) {
              clearRealtimeMouth(activeHead);
            }
          } else if (realtimeMouthActiveRef.current || envelopeRef.current > 0) {
            clearRealtimeMouth(activeHead);
          }

          if (
            Math.abs(normalizedLevel - lastReportedLevelRef.current) > 0.02 ||
            (normalizedLevel === 0 && lastReportedLevelRef.current !== 0)
          ) {
            lastReportedLevelRef.current = normalizedLevel;
            onAudioLevelChangeRef.current?.(normalizedLevel);
          }
        },
      });
    } catch {
      setWebglUnavailable(true);
      setIsLoading(false);
      setLoadErrorCode("webglInitError");
      if (createdAudioCtx.state !== "closed") {
        void createdAudioCtx.close();
      }
      return;
    }

    head.lipsync["fr"] = new LipsyncFr();
    head.lipsync["en"] = new LipsyncEn();
    registerCompanionMoods(head);
    configureAudioAnalyzer(head);
    void ensurePlaybackWorklet(head).catch(() => undefined);

    const installStudioEnvironment = () => {
      if (!head.renderer || !head.scene) return;
      const prevSceneEnv = head.scene.environment;
      studioEnvRef.current?.dispose();
      const nextEnv = createPortraitStudioEnvironment(head.renderer);
      if (prevSceneEnv && prevSceneEnv !== nextEnv.envMap) {
        prevSceneEnv.dispose();
      }
      head.scene.environment = nextEnv.envMap;
      studioEnvRef.current = nextEnv;
      applyPortraitStudioRig(head, studioRigRef, allowShadowsRef.current);
    };

    installStudioEnvironment();

    const canvas = head.renderer?.domElement;
    if (canvas) {
      canvas.style.background = "transparent";
      canvas.style.outline = "none";
    }

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
      installStudioEnvironment();
      if (head.armature && head.renderer) {
        calibrateAvatarMaterials(
          head.armature,
          head.renderer,
          allowShadowsRef.current
        );
      }
      head.start();
    };

    canvas?.addEventListener("webglcontextlost", handleContextLost);
    canvas?.addEventListener("webglcontextrestored", handleContextRestored);

    headRef.current = head;

    return () => {
      streamEpochRef.current += 1;
      pcmNormalizerRef.current.reset();
      loadTokenRef.current += 1;
      isAvatarReadyRef.current = false;
      studioRigRef.current = null;
      canvas?.removeEventListener("webglcontextlost", handleContextLost);
      canvas?.removeEventListener(
        "webglcontextrestored",
        handleContextRestored
      );
      try {
        head.streamStop();
        head.stopSpeaking();
        head.stop();
        head.controls?.dispose?.();
        studioEnvRef.current?.dispose();
        studioEnvRef.current = null;
        if (head.scene) {
          if (head.scene.environment) {
            head.scene.environment.dispose();
            head.scene.environment = null;
          }
          head.clearThree(head.scene);
        }
        head.renderer?.dispose();
        if (canvas && canvas.parentNode === container) {
          container.removeChild(canvas);
        }
      } catch {
        // Ignore teardown errors
      }
      if (createdAudioCtx && createdAudioCtx.state !== "closed") {
        void createdAudioCtx.close().catch(() => undefined);
      }
      headRef.current = null;
    };
  }, [clearRealtimeMouth]);

  const modelBaselineKey = modelBaseline ? JSON.stringify(modelBaseline) : "";

  // Load or hot-swap the .glb 3D model whenever the selected avatar changes
  useEffect(() => {
    const head = headRef.current;
    if (!head || webglUnavailable || deferLoad) return;

    const token = ++loadTokenRef.current;
    isAvatarReadyRef.current = false;
    manualShapeKeysRef.current = {};
    latestInspectionRef.current = null;
    studioRigRef.current = null;
    setIsLoading(true);
    setLoadProgress(0);
    setLoadErrorCode(null);

    const targetUrl = modelUrl?.trim() || DEFAULT_GLB_MODEL_URL;

    // Release any fixed overrides without emptying mtAvatar while the previous avatar animates during download
    for (const key of Object.keys(head.mtAvatar || {})) {
      head.setFixedValue(key, null);
    }

    const avatarConfig: TalkingHeadAvatarConfig = {
      url: targetUrl,
      body: modelBody ?? "F",
      lipsyncLang: languageRef.current,
      avatarMood: moodRef.current,
      avatarIdleEyeContact: 0.48,
      avatarIdleHeadMove: 0.45,
      avatarSpeakingEyeContact: 0.82,
      avatarSpeakingHeadMove: 0.55,
      ...(modelBaseline ? { baseline: { ...modelBaseline } } : {}),
    };

    void (async () => {
      try {
        await head.showAvatar(
          avatarConfig,
          (event) => {
            if (loadTokenRef.current !== token) return;
            if (event && event.lengthComputable && event.total > 0) {
              const pct = Math.min(
                99,
                Math.round((event.loaded / event.total) * 100)
              );
              setLoadProgress(pct);
            } else {
              setLoadProgress(null);
            }
          },
          (gltfUnknown) => {
            if (loadTokenRef.current !== token) return;
            // Reset previous model's morph values in-place before TalkingHead copies them into mtTemp
            for (const mt of Object.values(head.mtAvatar || {})) {
              if (!mt) continue;
              mt.fixed = null;
              mt.system = null;
              mt.systemd = null;
              mt.realtime = null;
              mt.base = null;
              mt.v = 0;
              mt.value = mt.baseline ?? 0;
              mt.applied = mt.baseline ?? 0;
              mt.needsUpdate = true;
            }
            const gltf = gltfUnknown as { scene?: THREE.Object3D };
            if (gltf?.scene) {
              // Ensure half-body / bust-only GLBs load cleanly & capture raw shape keys
              ensureTalkingHeadBoneCompatibility(gltf.scene);
              latestInspectionRef.current = inspectAndMapGltfShapeKeys(gltf.scene);
            }
          }
        );

        await ensurePlaybackWorklet(head).catch(() => undefined);
        if (loadTokenRef.current !== token) return;
        isAvatarReadyRef.current = true;

        if (latestInspectionRef.current) {
          applyCompatibilityAliasesToTalkingHead(
            head,
            latestInspectionRef.current
          );
          onShapeKeysDetectedRef.current?.(latestInspectionRef.current);
        } else {
          onShapeKeysDetectedRef.current?.(null);
        }

        // Prevent double-driving if visemes share the exact same morph index as jawOpen/mouthOpen
        const jawMt = head.mtAvatar["jawOpen"];
        const mouthMt = head.mtAvatar["mouthOpen"];
        const aaMt = head.mtAvatar["viseme_aa"];
        const eMt = head.mtAvatar["viseme_E"];
        const oMt = head.mtAvatar["viseme_O"];

        driveVisemeAaRef.current = Boolean(
          aaMt &&
            !shareUnderlyingMorphIndex(aaMt, jawMt) &&
            !shareUnderlyingMorphIndex(aaMt, mouthMt)
        );
        driveVisemeERef.current = Boolean(
          eMt &&
            !shareUnderlyingMorphIndex(eMt, jawMt) &&
            !shareUnderlyingMorphIndex(eMt, mouthMt)
        );
        driveVisemeORef.current = Boolean(
          oMt &&
            !shareUnderlyingMorphIndex(oMt, jawMt) &&
            !shareUnderlyingMorphIndex(oMt, mouthMt) &&
            !shareUnderlyingMorphIndex(oMt, head.mtAvatar["mouthFunnel"])
        );

        applyVisualRealismTuning(head);
        configureAudioAnalyzer(head);
        applyCameraBustFraming(
          head,
          framingRef.current,
          cameraZoomRef.current,
          cameraOffsetYRef.current,
          true
        );

        if (head.animMoods[moodRef.current]) {
          head.setMood(moodRef.current);
        }
        setLoadProgress(100);
        setIsLoading(false);
      } catch (err) {
        if (loadTokenRef.current !== token) return;
        onShapeKeysDetectedRef.current?.(null);
        const rawMsg = err instanceof Error ? err.message : "";
        if (rawMsg.includes("Blend shapes not found")) {
          setLoadErrorCode("glbNoBlendshapes");
        } else if (rawMsg.includes("Avatar object")) {
          setLoadErrorCode("glbNoArmature");
        } else {
          setLoadErrorCode("glbLoadError");
        }
        setIsLoading(false);
      }
    })();
  }, [
    applyVisualRealismTuning,
    deferLoad,
    modelBaseline,
    modelBaselineKey,
    modelBody,
    modelId,
    modelUrl,
    webglUnavailable,
  ]);

  // Smooth framing preset transitions ("head" / "upper")
  useEffect(() => {
    const head = headRef.current;
    if (head && isAvatarReadyRef.current) {
      applyCameraBustFraming(
        head,
        framing,
        cameraZoomRef.current,
        cameraOffsetYRef.current,
        false
      );
    }
  }, [framing]);

  // Live zero-lag zoom and vertical offset updates from sliders
  useEffect(() => {
    const head = headRef.current;
    if (head && isAvatarReadyRef.current) {
      applyCameraBustFraming(
        head,
        framingRef.current,
        cameraZoom,
        cameraOffsetY,
        true
      );
    }
  }, [cameraZoom, cameraOffsetY]);

  // Apply mood updates live
  useEffect(() => {
    const head = headRef.current;
    if (head && isAvatarReadyRef.current && head.animMoods[mood]) {
      try {
        head.setMood(mood);
      } catch {
        // Ignore if mood transition coincides with reload
      }
    }
  }, [mood]);

  const copy = UI_COPY[language];
  const activeMoodLabel =
    MOOD_LABELS[language][mood]?.label ?? MOOD_LABELS[language].neutral.label;

  const displayLabel = isConnecting
    ? copy.connecting
    : state === "idle" && !isLiveConnected
      ? `${name} · ${copy.ready} (${activeMoodLabel})`
      : `${name} · ${STATE_LABELS[language][state]}`;

  const loadErrorMessage = loadErrorCode ? copy[loadErrorCode] : null;
  const showFallbackPortrait = webglUnavailable || Boolean(loadErrorMessage);
  const isCustomModelFailed =
    Boolean(loadErrorMessage) && modelUrl !== DEFAULT_GLB_MODEL_URL;

  const fallbackPulseScale =
    state === "speaking"
      ? 1 + Math.min(0.035, audioLevel * 0.05)
      : state === "listening"
        ? 1 + Math.min(0.015, audioLevel * 0.02)
        : 1;

  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const hasElectronIpcDrag =
    typeof window !== "undefined" &&
    Boolean(window.electronAPI?.moveWindow || window.electronAPI?.setWindowPosition);

  const handleCaptionMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const api = window.electronAPI;
      if (!api?.moveWindow && !api?.setWindowPosition) return;

      e.preventDefault();
      e.stopPropagation();
      api.setIgnoreMouseEvents?.(false);

      dragCleanupRef.current?.();

      const startScreenX = e.screenX;
      const startScreenY = e.screenY;
      const winStartX = window.screenX;
      const winStartY = window.screenY;
      let lastScreenX = startScreenX;
      let lastScreenY = startScreenY;
      let pendingDx = 0;
      let pendingDy = 0;
      let rafId = 0;

      const flushMove = () => {
        rafId = 0;
        if (pendingDx === 0 && pendingDy === 0) return;
        const dx = pendingDx;
        const dy = pendingDy;
        pendingDx = 0;
        pendingDy = 0;
        if (api.moveWindow) {
          api.moveWindow(dx, dy);
        } else if (api.setWindowPosition) {
          api.setWindowPosition(
            Math.round(winStartX + (lastScreenX - startScreenX)),
            Math.round(winStartY + (lastScreenY - startScreenY))
          );
        }
      };

      const onMouseMove = (moveEvent: MouseEvent) => {
        const dx = moveEvent.screenX - lastScreenX;
        const dy = moveEvent.screenY - lastScreenY;
        if (dx === 0 && dy === 0) return;
        lastScreenX = moveEvent.screenX;
        lastScreenY = moveEvent.screenY;
        pendingDx += dx;
        pendingDy += dy;
        if (!rafId) {
          rafId = window.requestAnimationFrame(flushMove);
        }
      };

      const cleanup = () => {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          flushMove();
        }
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", cleanup);
        window.removeEventListener("blur", cleanup);
        dragCleanupRef.current = null;
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", cleanup);
      window.addEventListener("blur", cleanup);
    },
    []
  );

  return (
    <div className="relative flex flex-col items-center justify-center select-none">
      {/* Subtle studio ambient glow (no backdrop blur over WebGL canvas) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-6 rounded-full transition-opacity duration-500"
        style={{
          opacity:
            state === "speaking"
              ? 0.34 + audioLevel * 0.32
              : state === "listening"
                ? 0.24 + audioLevel * 0.22
                : state === "thinking"
                  ? 0.22
                  : 0.1,
          background:
            state === "listening"
              ? "radial-gradient(circle, rgba(125,179,255,0.22) 0%, transparent 68%)"
              : "radial-gradient(circle, rgba(226,184,135,0.22) 0%, transparent 68%)",
        }}
      />

      {/* 3D WebGL Stage Container */}
      <div
        className={`app-no-drag relative ${SIZE_CLASSES[size]} flex items-center justify-center`}
      >
        <div
          ref={stageContainerRef}
          aria-label={`${name} 3D`}
          className={`app-no-drag h-full w-full cursor-grab active:cursor-grabbing transition-opacity duration-300 ${
            showFallbackPortrait ? "opacity-0 pointer-events-none" : "opacity-100"
          }`}
        />

        {/* Loading Progress Overlay while downloading/parsing .glb */}
        {isLoading && !showFallbackPortrait && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-zinc-950/75 text-[#E2B887] shadow-lg">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-zinc-200">
                {copy.loading3d}
              </p>
              <div className="mx-auto h-1 w-36 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-[#E2B887] transition-all duration-200"
                  style={{
                    width:
                      loadProgress !== null ? `${Math.max(8, loadProgress)}%` : "45%",
                  }}
                />
              </div>
              {loadProgress !== null && (
                <p className="font-[var(--font-mono)] text-[11px] tabular-nums text-zinc-400">
                  {loadProgress}%
                </p>
              )}
            </div>
          </div>
        )}

        {/* WebGL Context Lost Overlay */}
        {contextLost && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center">
            <AlertTriangle
              className="h-6 w-6 text-amber-300"
              aria-hidden="true"
            />
            <p className="max-w-[220px] text-xs text-zinc-300">
              {copy.webglLost}
            </p>
          </div>
        )}

        {/* Graceful 2D Studio Portrait Fallback on WebGL/GLB failure */}
        {showFallbackPortrait && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
            <div
              className="relative h-52 w-44 sm:h-64 sm:w-52 overflow-hidden rounded-[26px] border border-white/10 bg-black shadow-2xl transition-transform duration-100"
              style={{ transform: `scale(${fallbackPulseScale.toFixed(4)})` }}
            >
              <img
                src={FALLBACK_PORTRAIT_URL}
                alt={name}
                className="h-full w-full object-cover object-top"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/80 via-black/30 to-transparent"
              />
            </div>

            {loadErrorMessage && (
              <div className="app-no-drag flex max-w-xs flex-col items-center gap-2 rounded-xl border border-amber-400/25 bg-zinc-950/90 px-3.5 py-2.5 text-center text-xs text-amber-100 shadow-xl">
                <span>{loadErrorMessage}</span>
                {isCustomModelFailed && onResetDefaultModel && (
                  <button
                    type="button"
                    onClick={onResetDefaultModel}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#E2B887] px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:opacity-90"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>{copy.resetDefaultModel}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Quiet unboxed status caption (serves as reliable JS IPC window drag handle) */}
      <div
        onMouseDown={handleCaptionMouseDown}
        title={copy.dragWindowTitle}
        className={`${
          hasElectronIpcDrag ? "app-no-drag" : "app-drag-region"
        } -mt-1 flex cursor-grab items-center gap-2 rounded-lg px-3 py-0.5 text-[11px] sm:text-xs tracking-wide text-zinc-400 transition-colors hover:text-zinc-200 active:cursor-grabbing`}
      >
        <span>{displayLabel}</span>
      </div>
    </div>
  );
});

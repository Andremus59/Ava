declare module "@met4citizen/talkinghead" {
  import type * as THREE from "three";

  export interface TalkingHeadMorphTarget {
    fixed: number | null;
    realtime: number | null;
    system: number | null;
    systemd: number | null;
    newvalue: number | null;
    ref: unknown;
    min: number;
    max: number;
    base: number | null;
    v: number;
    needsUpdate: boolean;
    baseline: number | null;
    value: number;
    applied: number;
  }

  export interface TalkingHeadMoodConfig {
    baseline: Record<string, number>;
    speech: {
      deltaRate: number;
      deltaPitch: number;
      deltaVolume: number;
    };
    anims: Array<Record<string, unknown>>;
  }

  export interface TalkingHeadAvatarConfig {
    url: string;
    body?: "M" | "F";
    lipsyncLang?: string;
    avatarMood?: string;
    avatarMute?: boolean;
    avatarIdleEyeContact?: number;
    avatarIdleHeadMove?: number;
    avatarSpeakingEyeContact?: number;
    avatarSpeakingHeadMove?: number;
    avatarIgnoreCamera?: boolean;
    baseline?: Record<string, number>;
    retarget?: Record<string, unknown>;
    modelDynamicBones?: Array<Record<string, unknown>>;
  }

  export interface TalkingHeadOptions {
    lipsyncLang?: string;
    lipsyncModules?: string[];
    pcmSampleRate?: number;
    audioCtx?: AudioContext | null;
    mixerGainSpeech?: number | null;
    mixerGainBackground?: number | null;
    modelRoot?: string;
    modelPixelRatio?: number;
    modelFPS?: number;
    modelMovementFactor?: number;
    cameraView?: "full" | "mid" | "upper" | "head";
    dracoEnabled?: boolean;
    dracoDecoderPath?: string;
    cameraDistance?: number;
    cameraX?: number;
    cameraY?: number;
    cameraRotateX?: number;
    cameraRotateY?: number;
    cameraRotateEnable?: boolean;
    cameraPanEnable?: boolean;
    cameraZoomEnable?: boolean;
    lightAmbientColor?: number | string;
    lightAmbientIntensity?: number;
    lightDirectColor?: number | string;
    lightDirectIntensity?: number;
    lightDirectPhi?: number;
    lightDirectTheta?: number;
    lightSpotColor?: number | string;
    lightSpotIntensity?: number;
    lightSpotPhi?: number;
    lightSpotTheta?: number;
    lightSpotDispersion?: number;
    avatarMood?: string;
    avatarMute?: boolean;
    avatarIdleEyeContact?: number;
    avatarIdleHeadMove?: number;
    avatarSpeakingEyeContact?: number;
    avatarSpeakingHeadMove?: number;
    avatarIgnoreCamera?: boolean;
    update?: ((dt: number) => void) | null;
  }

  export interface TalkingHeadStreamOptions {
    gain?: number;
    sampleRate?: number;
    lipsyncLang?: string;
    lipsyncType?: "visemes" | "blendshapes" | "words";
    waitForAudioChunks?: boolean;
    mood?: string;
    metrics?: { enabled: boolean; intervalHz?: number };
  }

  export interface TalkingHeadStreamPayload {
    audio?: ArrayBuffer | Int16Array | Uint8Array | Float32Array;
    visemes?: string[];
    vtimes?: number[];
    vdurations?: number[];
    words?: string[];
    wtimes?: number[];
    wdurations?: number[];
    anims?: Array<Record<string, unknown>>;
  }

  export interface TalkingHeadSpeakAudioPayload {
    audio?: AudioBuffer | ArrayBuffer[];
    words?: string[];
    wtimes?: number[];
    wdurations?: number[];
    visemes?: string[];
    vtimes?: number[];
    vdurations?: number[];
    markers?: Array<() => void>;
    mtimes?: number[];
    anim?: Record<string, unknown>;
  }

  export class TalkingHead {
    nodeAvatar: HTMLElement;
    opt: TalkingHeadOptions;
    renderer: THREE.WebGLRenderer;
    camera: THREE.PerspectiveCamera;
    scene: THREE.Scene;
    audioCtx: AudioContext;
    audioAnalyzerNode: AnalyserNode;
    audioStreamGainNode: GainNode;
    audioSpeechGainNode: GainNode;
    workletLoaded: boolean;
    isRunning: boolean;
    isSpeaking: boolean;
    isStreaming: boolean;
    isAudioPlaying: boolean;
    animClock: number;
    armature?: THREE.Object3D;
    cameraClock?: number | null;
    cameraEnd?: THREE.Vector3;
    controlsEnd?: THREE.Vector3;
    morphs?: THREE.Mesh[];
    controls?: {
      enableZoom: boolean;
      enableRotate: boolean;
      enablePan: boolean;
      target: THREE.Vector3;
      dispose?: () => void;
      update: () => void;
    };
    animMoods: Record<string, TalkingHeadMoodConfig>;
    animEmojis: Record<string, Record<string, unknown>>;
    mtAvatar: Record<string, TalkingHeadMorphTarget>;
    lipsync: Record<
      string,
      {
        preProcessText: (s: string) => string;
        wordsToVisemes: (w: string) => {
          visemes: string[];
          times: number[];
          durations: number[];
        };
      }
    >;

    constructor(node: HTMLElement, opt?: TalkingHeadOptions | null);
    showAvatar(
      avatar: TalkingHeadAvatarConfig,
      onprogress?: ((event: ProgressEvent<EventTarget>) => void) | null,
      onpreprocess?: ((gltf: unknown) => void) | null
    ): Promise<void>;
    setView(
      view: "full" | "mid" | "upper" | "head" | null,
      opt?: {
        cameraDistance?: number;
        cameraX?: number;
        cameraY?: number;
        cameraRotateX?: number;
        cameraRotateY?: number;
      } | null
    ): void;
    getView(): string;
    setLighting(opt: Partial<TalkingHeadOptions>): void;
    setMood(mood: string): void;
    getMoodNames(): string[];
    setValue(mt: string, val: number, ms?: number | null): void;
    setFixedValue(mt: string, val: number | null, ms?: number | null): void;
    speakAudio(
      r: TalkingHeadSpeakAudioPayload,
      opt?: { lipsyncLang?: string; isRaw?: boolean } | null,
      onsubtitles?: ((text: string) => void) | null
    ): void;
    stopSpeaking(): void;
    pauseSpeaking(): void;
    streamStart(
      opt?: TalkingHeadStreamOptions,
      onAudioStart?: (() => void) | null,
      onAudioEnd?: (() => void) | null,
      onSubtitles?: ((text: string) => void) | null,
      onMetrics?: ((data: unknown) => void) | null
    ): Promise<void>;
    streamAudio(r: TalkingHeadStreamPayload): void;
    streamNotifyEnd(): void;
    streamInterrupt(): void;
    streamStop(): void;
    lipsyncPreProcessText(s: string, lang: string): string;
    lipsyncWordsToVisemes(
      word: string,
      lang: string
    ): { visemes: string[]; times: number[]; durations: number[] };
    lookAtCamera(t: number): void;
    makeEyeContact(t: number): void;
    lookAhead(t: number): void;
    playGesture(name: string, dur?: number, mirror?: boolean, ms?: number): void;
    stopGesture(ms?: number): void;
    start(): void;
    stop(): void;
    clearThree(obj: THREE.Object3D): void;
    dispose?: () => void;
  }
}

declare module "@met4citizen/talkinghead/modules/lipsync-fr.mjs" {
  export class LipsyncFr {
    preProcessText(s: string): string;
    wordsToVisemes(w: string): {
      visemes: string[];
      times: number[];
      durations: number[];
    };
  }
}

declare module "@met4citizen/talkinghead/modules/lipsync-en.mjs" {
  export class LipsyncEn {
    preProcessText(s: string): string;
    wordsToVisemes(w: string): {
      visemes: string[];
      times: number[];
      durations: number[];
    };
  }
}

declare module "@met4citizen/talkinghead/modules/playback-worklet.js?url" {
  const url: string;
  export default url;
}

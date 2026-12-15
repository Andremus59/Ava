/**
 * Utilities for 16kHz PCM microphone capture, phase-continuous PCM stream alignment,
 * and jitter-buffered 24kHz PCM playback required by Gemini Live API.
 */

export function createPlaybackAudioContext(
  preferredRate = 24000
): AudioContext {
  try {
    return new AudioContext({
      sampleRate: preferredRate,
      latencyHint: "playback",
    });
  } catch {
    try {
      return new AudioContext({ latencyHint: "playback" });
    } catch {
      return new AudioContext();
    }
  }
}

export function float32ToPcm16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(
      i * 2,
      clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
      true
    );
  }
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const byteLength = binary.length;
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function pcm16Base64ToFloat32(base64: string): Float32Array {
  const bytes = base64ToUint8Array(base64);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    float32[i] = int16 / 32768;
  }
  return float32;
}

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sum += s * s;
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * Stateful PCM16 LE stream normalizer.
 * - Carries over trailing odd bytes across consecutive streamed chunks so Int16
 *   framing never misaligns or drops a byte.
 * - Preserves exact fractional phase and boundary sample continuity when
 *   resampling (e.g., 24kHz -> 44.1kHz or 48kHz on Windows audio devices).
 */
export class PcmStreamNormalizer {
  private readonly sourceSampleRate: number;
  private pendingByte: number | null = null;
  private prevSample: number | null = null;
  private pos = 0;

  constructor(sourceSampleRate = 24000) {
    this.sourceSampleRate = sourceSampleRate;
  }

  public reset(): void {
    this.pendingByte = null;
    this.prevSample = null;
    this.pos = 0;
  }

  public pushBase64(base64: string, targetSampleRate: number): ArrayBuffer {
    const int16 = this.decodeAndResampleInt16(
      base64ToUint8Array(base64),
      targetSampleRate
    );
    if (int16.length === 0) return new ArrayBuffer(0);
    if (
      int16.byteOffset === 0 &&
      int16.byteLength === int16.buffer.byteLength
    ) {
      return int16.buffer as ArrayBuffer;
    }
    return int16.buffer.slice(
      int16.byteOffset,
      int16.byteOffset + int16.byteLength
    ) as ArrayBuffer;
  }

  public pushBytes(
    bytes: Uint8Array,
    targetSampleRate: number
  ): Int16Array {
    return this.decodeAndResampleInt16(bytes, targetSampleRate);
  }

  public pushBase64ToFloat32(
    base64: string,
    targetSampleRate: number
  ): Float32Array {
    const int16 = this.decodeAndResampleInt16(
      base64ToUint8Array(base64),
      targetSampleRate
    );
    const out = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      out[i] = int16[i] / 32768;
    }
    return out;
  }

  private decodeAndResampleInt16(
    incoming: Uint8Array,
    targetSampleRate: number
  ): Int16Array {
    if (incoming.length === 0) return new Int16Array(0);

    let alignedBytes: Uint8Array;
    if (this.pendingByte !== null) {
      alignedBytes = new Uint8Array(incoming.length + 1);
      alignedBytes[0] = this.pendingByte;
      alignedBytes.set(incoming, 1);
      this.pendingByte = null;
    } else {
      alignedBytes = incoming;
    }

    if ((alignedBytes.length & 1) === 1) {
      this.pendingByte = alignedBytes[alignedBytes.length - 1];
      alignedBytes = alignedBytes.subarray(0, alignedBytes.length - 1);
    }

    const sampleCount = alignedBytes.length >> 1;
    if (sampleCount === 0) return new Int16Array(0);

    const view = new DataView(
      alignedBytes.buffer,
      alignedBytes.byteOffset,
      alignedBytes.byteLength
    );
    const input = new Int16Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      input[i] = view.getInt16(i * 2, true);
    }

    const fromRate = this.sourceSampleRate;
    const toRate = targetSampleRate > 0 ? targetSampleRate : fromRate;
    if (fromRate === toRate) {
      this.prevSample = null;
      this.pos = 0;
      return input;
    }

    const step = fromRate / toRate;
    const maxEstimated =
      Math.ceil((sampleCount + 1) / step) + 2;
    const out = new Int16Array(maxEstimated);
    let outIdx = 0;

    let pos = this.pos;
    const hasPrev = this.prevSample !== null;
    const prev = this.prevSample ?? input[0];

    if (!hasPrev) {
      pos = 0;
    }

    // Virtual buffer v[-1] = prev, v[0..sampleCount-1] = input[0..sampleCount-1].
    // We stop once pos >= sampleCount - 1 so v[idx + 1] always waits for the next chunk.
    const limit = sampleCount - 1;
    while (pos < limit) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = idx < 0 ? prev : input[idx];
      const s1 = idx + 1 < 0 ? prev : input[idx + 1];
      const interpolated = Math.round(s0 + (s1 - s0) * frac);
      out[outIdx++] =
        interpolated < -32768
          ? -32768
          : interpolated > 32767
            ? 32767
            : interpolated;
      pos += step;
    }

    this.prevSample = input[sampleCount - 1];
    this.pos = pos - sampleCount;

    return out.subarray(0, outIdx);
  }
}

/**
 * Fallback WebAudio 24kHz PCM playback queue with jitter pre-buffering,
 * frame coalescing, real-time AnalyserNode level metering, and instant
 * interruption clearing.
 */
export class LiveAudioPlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private frequencyData: Uint8Array<ArrayBuffer> | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private onPlaybackStateChange?: (isPlaying: boolean) => void;

  private normalizer = new PcmStreamNormalizer(24000);
  private pendingChunks: Float32Array[] = [];
  private pendingSamples = 0;
  private flushTimer: number | null = null;

  constructor(onPlaybackStateChange?: (isPlaying: boolean) => void) {
    this.onPlaybackStateChange = onPlaybackStateChange;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === "closed") {
      this.ctx = createPlaybackAudioContext(24000);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.65;
      this.frequencyData = new Uint8Array(
        new ArrayBuffer(this.analyser.frequencyBinCount)
      );
      this.analyser.connect(this.ctx.destination);
      this.nextStartTime = this.ctx.currentTime;
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private clearFlushTimer(): void {
    if (this.flushTimer !== null) {
      window.clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }

  private isScheduleActive(ctx: AudioContext): boolean {
    return (
      this.activeSources.size > 0 &&
      this.nextStartTime > ctx.currentTime + 0.005
    );
  }

  private flushPendingBuffer(applyFadeIn: boolean): void {
    this.clearFlushTimer();
    if (this.pendingSamples === 0 || this.pendingChunks.length === 0) return;

    const ctx = this.ensureContext();
    const sampleRate = ctx.sampleRate || 24000;
    const total = this.pendingSamples;
    const merged = new Float32Array(total);
    let offset = 0;
    for (let i = 0; i < this.pendingChunks.length; i++) {
      const chunk = this.pendingChunks[i];
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    this.pendingChunks = [];
    this.pendingSamples = 0;

    if (applyFadeIn) {
      const fadeSamples = Math.min(total, Math.round(sampleRate * 0.003));
      for (let i = 0; i < fadeSamples; i++) {
        const gain = 0.5 - 0.5 * Math.cos((Math.PI * (i + 1)) / fadeSamples);
        merged[i] *= gain;
      }
    }

    const buffer = ctx.createBuffer(1, total, sampleRate);
    buffer.getChannelData(0).set(merged);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    if (this.analyser) {
      source.connect(this.analyser);
    } else {
      source.connect(ctx.destination);
    }

    const now = ctx.currentTime;
    if (this.nextStartTime < now + 0.035) {
      this.nextStartTime = now + 0.045;
    }

    const startAt = this.nextStartTime;
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.add(source);
    if (this.activeSources.size === 1) {
      this.onPlaybackStateChange?.(true);
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && this.pendingSamples === 0) {
        this.onPlaybackStateChange?.(false);
      }
    };

    source.start(startAt);
  }

  public enqueuePcmBase64(base64: string): void {
    const ctx = this.ensureContext();
    const sampleRate = ctx.sampleRate || 24000;
    const samples = this.normalizer.pushBase64ToFloat32(base64, sampleRate);
    if (samples.length === 0) return;

    this.pendingChunks.push(samples);
    this.pendingSamples += samples.length;

    const prebufferSamples = Math.round(sampleRate * 0.14); // 140ms initial jitter cushion
    const coalesceSamples = Math.round(sampleRate * 0.06); // 60ms continuous batch size
    const active = this.isScheduleActive(ctx);
    const remainingHeadroom = this.nextStartTime - ctx.currentTime;

    if (!active) {
      if (this.pendingSamples >= prebufferSamples) {
        this.flushPendingBuffer(true);
      } else if (this.flushTimer === null) {
        this.flushTimer = window.setTimeout(() => {
          this.flushTimer = null;
          this.flushPendingBuffer(!this.isScheduleActive(ctx));
        }, 220);
      }
    } else if (
      this.pendingSamples >= coalesceSamples ||
      remainingHeadroom < 0.075
    ) {
      this.flushPendingBuffer(false);
    } else if (this.flushTimer === null) {
      this.flushTimer = window.setTimeout(() => {
        this.flushTimer = null;
        this.flushPendingBuffer(!this.isScheduleActive(ctx));
      }, 110);
    }
  }

  public notifyStreamEnd(): void {
    this.clearFlushTimer();
    this.normalizer.reset();
    if (this.pendingSamples > 0) {
      const ctx = this.ensureContext();
      this.flushPendingBuffer(!this.isScheduleActive(ctx));
    }
  }

  /**
   * Decodes and plays a complete WAV clip (e.g. from /api/tts) through the same
   * AnalyserNode so avatar speech animations work identically to Live PCM audio.
   */
  public async enqueueWavBase64(base64: string): Promise<void> {
    const ctx = this.ensureContext();
    const bytes = base64ToUint8Array(base64);
    const audioBuffer = await ctx.decodeAudioData(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    );
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    if (this.analyser) {
      source.connect(this.analyser);
    } else {
      source.connect(ctx.destination);
    }

    const now = ctx.currentTime;
    if (this.nextStartTime < now + 0.035) {
      this.nextStartTime = now + 0.045;
    }

    const startAt = this.nextStartTime;
    this.nextStartTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    if (this.activeSources.size === 1) {
      this.onPlaybackStateChange?.(true);
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && this.pendingSamples === 0) {
        this.onPlaybackStateChange?.(false);
      }
    };

    source.start(startAt);
  }

  /**
   * Immediately halts all scheduled and playing audio (used on Gemini Live interruption).
   */
  public clear(): void {
    this.clearFlushTimer();
    this.pendingChunks = [];
    this.pendingSamples = 0;
    this.normalizer.reset();

    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped source
      }
    }
    this.activeSources.clear();
    if (this.ctx) {
      this.nextStartTime = this.ctx.currentTime;
    }
    this.onPlaybackStateChange?.(false);
  }

  public getOutputLevel(): number {
    if (!this.analyser || !this.frequencyData || this.activeSources.size === 0) {
      return 0;
    }
    this.analyser.getByteFrequencyData(this.frequencyData);
    let sum = 0;
    // Focus on speech-band bins
    const bins = Math.min(48, this.frequencyData.length);
    for (let i = 0; i < bins; i++) {
      sum += this.frequencyData[i];
    }
    return Math.min(1, sum / (bins * 180));
  }

  public isPlaying(): boolean {
    return this.activeSources.size > 0 || this.pendingSamples > 0;
  }

  public dispose(): void {
    this.clear();
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close();
    }
    this.ctx = null;
    this.analyser = null;
    this.frequencyData = null;
  }
}

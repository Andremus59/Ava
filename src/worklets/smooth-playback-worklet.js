/**
 * Smooth jitter-buffered AudioWorkletProcessor compatible with @met4citizen/talkinghead.
 * Registered under "playback-worklet" so TalkingHead uses it seamlessly without
 * modifying node_modules.
 *
 * Key improvements over the upstream worklet:
 *  - Pre-allocated circular Float32Array ring buffer (zero GC allocations in process())
 *  - Overflow queue safety net if a response streams more than 30s ahead of real-time
 *  - Adaptive jitter pre-buffer (150ms initial, adaptive 100-260ms rebuffer on underrun)
 *  - Max pre-buffer wait safety cap (240ms) + immediate flush on "no-more-data"
 *  - Smooth 3ms cosine micro-ramps on underrun exit/re-entry to prevent clicks/pops
 *  - Extended 2.5s silence timeout fallback so brief network pauses don't split utterances
 */
class SmoothPlaybackWorklet extends AudioWorkletProcessor {
  static FSM = {
    IDLE: 0,
    PREBUFFERING: 1,
    PLAYING: 2,
  };

  constructor(options) {
    super();
    this.port.onmessage = this.handleMessage.bind(this);

    this._sampleRate = options?.processorOptions?.sampleRate || sampleRate;
    this._scale = 1 / 32768;

    // 30-second pre-allocated ring buffer (zero allocations on audio thread)
    this._ringCapacity = Math.max(24000 * 30, Math.round(this._sampleRate * 30));
    this._ring = new Float32Array(this._ringCapacity);

    // Jitter & safety parameters scaled to actual AudioContext sampleRate
    this._basePrebufferSamples = Math.max(256, Math.round(this._sampleRate * 0.22)); // 220ms
    this._firstPrebufferSamples = Math.max(256, Math.round(this._sampleRate * 0.26)); // 260ms cold-start settle
    this._baseRebufferSamples = Math.max(256, Math.round(this._sampleRate * 0.18)); // 180ms
    this._maxRebufferSamples = Math.max(512, Math.round(this._sampleRate * 0.38)); // 380ms
    this._rebufferStepSamples = Math.max(128, Math.round(this._sampleRate * 0.06)); // +60ms per underrun
    this._maxPrebufferWaitBlocks = Math.max(
      8,
      Math.ceil((this._sampleRate * 0.34) / 128) // 340ms max wait before forcing play
    );
    this._maxFirstPrebufferWaitBlocks = Math.max(
      10,
      Math.ceil((this._sampleRate * 0.38) / 128) // 380ms cold-start max wait
    );
    this._silenceThresholdBlocks = Math.max(
      16,
      Math.ceil((this._sampleRate * 2.5) / 128) // 2.5s safety net
    );
    this._rampSamples = Math.max(8, Math.round(this._sampleRate * 0.0015)); // 1.5ms mid-stream de-click
    this._firstRampSamples = Math.max(16, Math.round(this._sampleRate * 0.004)); // 4ms cold-start ramp
    this._isFirstUtterance = true;

    // Metrics configuration via TalkingHead options
    const metricsCfg = options?.processorOptions?.metrics || {};
    this._metricsEnabled = metricsCfg.enabled !== false;
    const intervalHz =
      typeof metricsCfg.intervalHz === "number" && metricsCfg.intervalHz > 0
        ? metricsCfg.intervalHz
        : 2;

    this._framesProcessed = 0;
    this._underrunBlocks = 0;
    this._maxQueueSamples = 0;
    this._lastMetricsSentAtFrame = 0;
    this._metricsIntervalFrames = Math.max(
      128,
      Math.round(this._sampleRate / intervalHz)
    );

    this.reset();
  }

  reset() {
    this._readIdx = 0;
    this._writeIdx = 0;
    this._ringCount = 0;
    this._overflowChunks = [];
    this._overflowChunkOffset = 0;
    this._overflowCount = 0;

    this._state = SmoothPlaybackWorklet.FSM.IDLE;
    this._noMoreDataReceived = false;
    this._hasSentStarted = false;
    this._hasSentEnded = false;

    this._prebufferTargetSamples = this._isFirstUtterance
      ? this._firstPrebufferSamples
      : this._basePrebufferSamples;
    this._rebufferTargetSamples = this._baseRebufferSamples;
    this._prebufferWaitBlocks = 0;
    this._silenceFramesCount = 0;

    this._fadeInRemaining = 0;
    this._activeRampTotal = this._rampSamples;
    this._lastOutputSample = 0;
    this._maxQueueSamples = 0;
  }

  _totalQueuedSamples() {
    return this._ringCount + this._overflowCount;
  }

  _pushInt16Array(int16) {
    const len = int16.length;
    if (len === 0) return;

    const scale = this._scale;
    const cap = this._ringCapacity;
    let i = 0;

    // Drain into ring buffer directly if overflow is empty
    if (this._overflowChunks.length === 0) {
      const space = cap - this._ringCount;
      const toRing = Math.min(len, space);
      let w = this._writeIdx;
      const ring = this._ring;
      for (; i < toRing; i++) {
        ring[w] = int16[i] * scale;
        w++;
        if (w === cap) w = 0;
      }
      this._writeIdx = w;
      this._ringCount += toRing;
    }

    // Store any excess in overflow queue so audio is never dropped
    if (i < len) {
      const rem = len - i;
      const f32 = new Float32Array(rem);
      for (let j = 0; j < rem; j++) {
        f32[j] = int16[i + j] * scale;
      }
      this._overflowChunks.push(f32);
      this._overflowCount += rem;
    }
  }

  _drainOverflowIntoRing() {
    if (this._overflowChunks.length === 0) return;
    const cap = this._ringCapacity;
    const ring = this._ring;

    while (this._overflowChunks.length > 0 && this._ringCount < cap) {
      const headChunk = this._overflowChunks[0];
      const availInChunk = headChunk.length - this._overflowChunkOffset;
      const space = cap - this._ringCount;
      const toCopy = Math.min(availInChunk, space);

      let w = this._writeIdx;
      let off = this._overflowChunkOffset;
      for (let i = 0; i < toCopy; i++) {
        ring[w] = headChunk[off + i];
        w++;
        if (w === cap) w = 0;
      }
      this._writeIdx = w;
      this._ringCount += toCopy;
      this._overflowChunkOffset += toCopy;
      this._overflowCount -= toCopy;

      if (this._overflowChunkOffset >= headChunk.length) {
        this._overflowChunks.shift();
        this._overflowChunkOffset = 0;
      }
    }
  }

  _beginPlaying() {
    this._state = SmoothPlaybackWorklet.FSM.PLAYING;
    this._prebufferWaitBlocks = 0;
    this._silenceFramesCount = 0;
    const ramp = this._isFirstUtterance
      ? this._firstRampSamples
      : this._rampSamples;
    this._activeRampTotal = ramp;
    this._fadeInRemaining = ramp;
    this._isFirstUtterance = false;
    if (!this._hasSentStarted) {
      this._hasSentStarted = true;
      this.port.postMessage({ type: "playback-started" });
    }
  }

  _finishPlayback() {
    if (!this._hasSentEnded) {
      this.port.postMessage({ type: "playback-ended" });
      this._hasSentEnded = true;
    }
    this._postMetrics(SmoothPlaybackWorklet.FSM.IDLE, 0);
    this.reset();
  }

  _postMetrics(stateOverride, queuedOverride) {
    if (!this._metricsEnabled) return;
    const queuedSamples =
      typeof queuedOverride === "number"
        ? queuedOverride
        : this._totalQueuedSamples();
    const mappedState =
      typeof stateOverride === "number"
        ? stateOverride
        : this._state === SmoothPlaybackWorklet.FSM.IDLE
          ? 0
          : 1;
    try {
      this.port.postMessage({
        type: "metrics",
        data: {
          state: mappedState,
          queuedSamples,
          queuedMs: Math.round((queuedSamples / this._sampleRate) * 1000),
          maxQueuedMs: Math.round(
            (this._maxQueueSamples / this._sampleRate) * 1000
          ),
          underrunBlocks: this._underrunBlocks,
          framesProcessed: this._framesProcessed,
        },
      });
    } catch (_) {
      // Ignore disconnected port
    }
  }

  handleMessage(event) {
    const { type, data } = event.data || {};

    if (type === "stop") {
      this.reset();
      this._postMetrics(0, 0);
      return;
    }

    if (type === "no-more-data") {
      this._noMoreDataReceived = true;
      if (
        this._state === SmoothPlaybackWorklet.FSM.PREBUFFERING &&
        this._totalQueuedSamples() > 0
      ) {
        this._beginPlaying();
      }
      return;
    }

    if (type === "config-metrics" && data && typeof data === "object") {
      if ("enabled" in data) this._metricsEnabled = !!data.enabled;
      if (typeof data.intervalHz === "number" && data.intervalHz > 0) {
        this._metricsIntervalFrames = Math.max(
          128,
          Math.round(this._sampleRate / data.intervalHz)
        );
      }
      this._lastMetricsSentAtFrame = this._framesProcessed;
      return;
    }

    if (type === "audioData" && data instanceof ArrayBuffer) {
      const evenSampleCount = Math.floor(data.byteLength / 2);
      if (evenSampleCount <= 0) return;

      this._noMoreDataReceived = false;
      this._silenceFramesCount = 0;

      const pcmView = new Int16Array(data, 0, evenSampleCount);
      this._pushInt16Array(pcmView);

      if (this._state === SmoothPlaybackWorklet.FSM.IDLE) {
        this._state = SmoothPlaybackWorklet.FSM.PREBUFFERING;
        this._prebufferTargetSamples = this._isFirstUtterance
          ? this._firstPrebufferSamples
          : this._basePrebufferSamples;
        this._prebufferWaitBlocks = 0;
        this._hasSentStarted = false;
        this._hasSentEnded = false;
      }

      if (
        this._state === SmoothPlaybackWorklet.FSM.PREBUFFERING &&
        this._totalQueuedSamples() >= this._prebufferTargetSamples
      ) {
        this._beginPlaying();
      }
    }
  }

  process(_inputs, outputs) {
    const outputChannel = outputs[0]?.[0];
    if (!outputChannel) {
      return true;
    }

    const blockSize = outputChannel.length;
    this._drainOverflowIntoRing();

    if (this._state === SmoothPlaybackWorklet.FSM.IDLE) {
      outputChannel.fill(0);
      this._lastOutputSample = 0;
      return true;
    }

    if (this._state === SmoothPlaybackWorklet.FSM.PREBUFFERING) {
      this._prebufferWaitBlocks++;
      const totalQueued = this._totalQueuedSamples();

      const waitCap = this._isFirstUtterance
        ? this._maxFirstPrebufferWaitBlocks
        : this._maxPrebufferWaitBlocks;

      if (
        totalQueued >= this._prebufferTargetSamples ||
        (this._noMoreDataReceived && totalQueued > 0) ||
        (this._prebufferWaitBlocks >= waitCap &&
          totalQueued > 0)
      ) {
        this._beginPlaying();
      } else if (
        this._noMoreDataReceived ||
        this._prebufferWaitBlocks > this._silenceThresholdBlocks
      ) {
        if (this._hasSentStarted) {
          this._finishPlayback();
        } else {
          this.reset();
        }
        outputChannel.fill(0);
        return true;
      } else {
        // Decay smoothly toward zero while prebuffering so rebuffer transitions never click
        let last = this._lastOutputSample;
        if (Math.abs(last) > 1e-5) {
          for (let i = 0; i < blockSize; i++) {
            last *= 0.9;
            outputChannel[i] = last;
          }
          this._lastOutputSample = Math.abs(last) > 1e-5 ? last : 0;
        } else {
          outputChannel.fill(0);
          this._lastOutputSample = 0;
        }
        return true;
      }
    }

    // PLAYING state
    let copied = 0;
    const cap = this._ringCapacity;
    const ring = this._ring;
    const rampTotal = this._activeRampTotal || this._rampSamples;

    while (copied < blockSize) {
      if (this._ringCount === 0) {
        this._drainOverflowIntoRing();
      }
      if (this._ringCount === 0) {
        break;
      }

      const toCopy = Math.min(blockSize - copied, this._ringCount);
      let r = this._readIdx;
      for (let i = 0; i < toCopy; i++) {
        let s = ring[r];
        r++;
        if (r === cap) r = 0;

        if (this._fadeInRemaining > 0) {
          const progress =
            (rampTotal - this._fadeInRemaining + 1) / rampTotal;
          // Smooth raised-cosine gain ramp 0 -> 1 over ~3ms
          const gain = 0.5 - 0.5 * Math.cos(Math.PI * progress);
          s *= gain;
          this._fadeInRemaining--;
        }

        outputChannel[copied + i] = s;
        this._lastOutputSample = s;
      }
      this._readIdx = r;
      this._ringCount -= toCopy;
      copied += toCopy;
    }

    if (copied < blockSize) {
      // Smooth fade-out tail on remaining samples of this block instead of a hard step to 0
      const tailLen = blockSize - copied;
      let tailSample = this._lastOutputSample;
      const decay = tailLen > 1 ? 0.88 : 0;
      for (let i = copied; i < blockSize; i++) {
        tailSample *= decay;
        outputChannel[i] = Math.abs(tailSample) > 1e-6 ? tailSample : 0;
      }
      this._lastOutputSample =
        Math.abs(tailSample) > 1e-5 ? tailSample : 0;

      if (this._noMoreDataReceived) {
        this._finishPlayback();
      } else {
        this._silenceFramesCount++;
        if (this._metricsEnabled) this._underrunBlocks++;

        if (this._silenceFramesCount > this._silenceThresholdBlocks) {
          this._finishPlayback();
        } else {
          // Adaptive rebuffer so subsequent bursts glide over network jitter
          this._state = SmoothPlaybackWorklet.FSM.PREBUFFERING;
          this._prebufferTargetSamples = this._rebufferTargetSamples;
          this._rebufferTargetSamples = Math.min(
            this._maxRebufferSamples,
            this._rebufferTargetSamples + this._rebufferStepSamples
          );
          this._prebufferWaitBlocks = 0;
        }
      }
    }

    if (this._metricsEnabled && this._state !== SmoothPlaybackWorklet.FSM.IDLE) {
      this._framesProcessed += blockSize;
      const queuedSamples = this._totalQueuedSamples();
      if (queuedSamples > this._maxQueueSamples) {
        this._maxQueueSamples = queuedSamples;
      }
      if (
        this._framesProcessed - this._lastMetricsSentAtFrame >=
        this._metricsIntervalFrames
      ) {
        this._lastMetricsSentAtFrame = this._framesProcessed;
        this._postMetrics(1, queuedSamples);
      }
    }

    return true;
  }
}

registerProcessor("playback-worklet", SmoothPlaybackWorklet);

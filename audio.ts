const PENTATONIC = [
  587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.5, 1567.98, 1760, 2093, 2349.3,
] as const;

const NITRO_NOTES = [523.25, 659.25, 783.99, 1046.5] as const;
const UNLOCK_CHORD = [440, 554.37, 659.25, 880, 1108.73] as const;

const CONTINUOUS_INTERVAL_S = 1 / 30;
const COIN_VOICE_COUNT = 4;
const NOISE_VOICE_COUNT = 3;
const PING_VOICE_COUNT = 2;

interface ToneVoice {
  osc: OscillatorNode;
  gain: GainNode;
}

interface NoiseVoice {
  filter: BiquadFilterNode;
  gain: GainNode;
}

function disconnectOnEnd(src: AudioScheduledSourceNode, nodes: AudioNode[]): void {
  src.onended = () => {
    src.onended = null;
    for (let i = 0; i < nodes.length; i++) {
      try {
        nodes[i].disconnect();
      } catch {
        // Already disconnected
      }
    }
  };
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private oscPrimary: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private oscHarm: OscillatorNode | null = null;

  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;

  private nitroGain: GainNode | null = null;
  private nitroFilter: BiquadFilterNode | null = null;
  private nitroWhineOsc: OscillatorNode | null = null;
  private nitroWhineGain: GainNode | null = null;

  private screechGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Persistent pooled SFX voices (zero AudioNode allocations during active racing)
  private coinVoices: ToneVoice[] = [];
  private coinCursor = 0;
  private noiseVoices: NoiseVoice[] = [];
  private noiseCursor = 0;
  private pingVoices: ToneVoice[] = [];
  private pingCursor = 0;

  private muted = false;
  private isMobile = false;
  private unlocked = false;
  private paused = false;
  private muteSuspendTimer: number | null = null;

  private lastGear = 1;
  private lastCoinTime = 0;
  private coinStreak = 0;
  private lastScrapeTime = 0;
  private lastWhooshTime = 0;

  // Cached audio-param targets to avoid redundant Web Audio IPC scheduling
  private lastUpdateTime = -1;
  private silentActive = false;
  private lastBaseFreq = -1;
  private lastFilterCutoff = -1;
  private lastEngineVol = -1;
  private lastWindVol = -1;
  private lastWindFreq = -1;
  private lastNitroVol = -1;
  private lastNitroFreq = -1;
  private lastWhineVol = -1;
  private lastWhineFreq = -1;
  private lastScreechVol = -1;

  constructor(initialMuted = false, isMobile = false) {
    this.muted = initialMuted;
    this.isMobile = isMobile;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private clearMuteTimer(): void {
    if (this.muteSuspendTimer !== null) {
      clearTimeout(this.muteSuspendTimer);
      this.muteSuspendTimer = null;
    }
  }

  private resetParamCache(): void {
    this.lastUpdateTime = -1;
    this.silentActive = false;
    this.lastBaseFreq = -1;
    this.lastFilterCutoff = -1;
    this.lastEngineVol = -1;
    this.lastWindVol = -1;
    this.lastWindFreq = -1;
    this.lastNitroVol = -1;
    this.lastNitroFreq = -1;
    this.lastWhineVol = -1;
    this.lastWhineFreq = -1;
    this.lastScreechVol = -1;
  }

  public resetRunState(initialGear = 2): void {
    this.lastGear = initialGear;
    this.coinStreak = 0;
    this.lastCoinTime = 0;
    this.lastScrapeTime = 0;
    this.lastWhooshTime = 0;
  }

  public setMuted(m: boolean): void {
    if (this.muted === m) return;
    this.muted = m;
    this.clearMuteTimer();

    if (m) {
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.025);
        // Suspend context after short fade so muted Android devices burn 0% audio CPU
        this.muteSuspendTimer = window.setTimeout(() => {
          this.muteSuspendTimer = null;
          if (this.muted && this.ctx && this.ctx.state === 'running') {
            void this.ctx.suspend().catch(() => {});
          }
        }, 120);
      }
      return;
    }

    // Unmuting: create AudioContext lazily if previously deferred while muted
    this.resetParamCache();
    if (!this.unlocked) {
      this.unlock();
    } else if (this.ctx) {
      if (!this.paused && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      this.masterGain?.gain.setTargetAtTime(0.72, this.ctx.currentTime, 0.03);
    }
  }

  public suspend(): void {
    this.paused = true;
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  public resume(): void {
    this.paused = false;
    if (this.muted) return;
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  public unlock(): void {
    // Defer creating AudioContext entirely while muted (saves RAM & startup cost on mobile)
    if (this.muted) return;
    if (this.unlocked) {
      if (!this.paused && this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      // 'balanced' on mobile prevents tiny Android AAudio buffer underruns/crackling under load
      const ctx = new AudioCtx({
        latencyHint: this.isMobile ? 'balanced' : 'interactive',
      });
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0.72;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Soft-clipping curve for warm exhaust grit (skip 2x FIR oversampling on mobile)
      const shaper = ctx.createWaveShaper();
      const curve = new Float32Array(256);
      for (let i = 0; i < curve.length; i++) {
        const x = (i * 2) / curve.length - 1;
        curve[i] = Math.tanh(x * 2.1);
      }
      shaper.curve = curve;
      shaper.oversample = this.isMobile ? 'none' : '2x';

      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 320;
      engineFilter.Q.value = 3.2;
      this.engineFilter = engineFilter;

      const engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      this.engineGain = engineGain;

      engineFilter.connect(shaper);
      shaper.connect(engineGain);
      engineGain.connect(master);

      // 3-oscillator V8/V10-inspired engine voice
      const oscPrimary = ctx.createOscillator();
      oscPrimary.type = 'sawtooth';
      oscPrimary.frequency.value = 65;

      const oscSub = ctx.createOscillator();
      oscSub.type = 'triangle';
      oscSub.frequency.value = 32.5;
      const subGain = ctx.createGain();
      subGain.gain.value = 0.75;

      const oscHarm = ctx.createOscillator();
      oscHarm.type = 'sawtooth';
      oscHarm.frequency.value = 97.5;
      oscHarm.detune.value = 9;
      const harmGain = ctx.createGain();
      harmGain.gain.value = 0.36;

      oscPrimary.connect(engineFilter);
      oscSub.connect(subGain);
      subGain.connect(engineFilter);
      oscHarm.connect(harmGain);
      harmGain.connect(engineFilter);

      oscPrimary.start();
      oscSub.start();
      oscHarm.start();

      this.oscPrimary = oscPrimary;
      this.oscSub = oscSub;
      this.oscHarm = oscHarm;

      // Fast xorshift32 1.0-second seamless cross-faded pink-ish noise buffer
      const bufLen = Math.max(4096, Math.floor(ctx.sampleRate));
      const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
      const out = noiseBuf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let rng = 2463534242;
      const invHalf = 1 / 2147483648;
      for (let i = 0; i < bufLen; i++) {
        rng ^= rng << 13;
        rng ^= rng >>> 17;
        rng ^= rng << 5;
        const white = (rng >>> 0) * invHalf - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        const s = (b0 + b1 + b2 + white * 0.18) * 1.9;
        out[i] = s > 1 ? 1 : s < -1 ? -1 : s;
      }
      // Cross-fade last 256 samples into start to avoid any loop seam click
      const fadeLen = 256;
      for (let i = 0; i < fadeLen; i++) {
        const w = i / fadeLen;
        out[bufLen - fadeLen + i] = out[bufLen - fadeLen + i] * (1 - w) + out[i] * w;
      }
      this.noiseBuffer = noiseBuf;

      // Wind / tire rush bed
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 420;
      windFilter.Q.value = 0.65;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSrc.start();
      this.windFilter = windFilter;
      this.windGain = windGain;

      // Nitro jet roar + turbo turbine whine
      const nitroSrc = ctx.createBufferSource();
      nitroSrc.buffer = noiseBuf;
      nitroSrc.loop = true;
      const nitroFilter = ctx.createBiquadFilter();
      nitroFilter.type = 'bandpass';
      nitroFilter.frequency.value = 900;
      nitroFilter.Q.value = 1.1;
      const nitroGain = ctx.createGain();
      nitroGain.gain.value = 0;
      nitroSrc.connect(nitroFilter);
      nitroFilter.connect(nitroGain);
      nitroGain.connect(master);
      nitroSrc.start();
      this.nitroFilter = nitroFilter;
      this.nitroGain = nitroGain;

      const nitroWhineOsc = ctx.createOscillator();
      nitroWhineOsc.type = 'sine';
      nitroWhineOsc.frequency.value = 620;
      const nitroWhineGain = ctx.createGain();
      nitroWhineGain.gain.value = 0;
      nitroWhineOsc.connect(nitroWhineGain);
      nitroWhineGain.connect(master);
      nitroWhineOsc.start();
      this.nitroWhineOsc = nitroWhineOsc;
      this.nitroWhineGain = nitroWhineGain;

      // Tire screech bed (braking / hard cuts)
      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = noiseBuf;
      screechSrc.loop = true;
      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 1650;
      screechFilter.Q.value = 7.5;
      const screechGain = ctx.createGain();
      screechGain.gain.value = 0;
      screechSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(master);
      screechSrc.start();
      this.screechGain = screechGain;

      // Pre-allocated persistent coin chime voices (triangle)
      this.coinVoices.length = 0;
      for (let i = 0; i < COIN_VOICE_COUNT; i++) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = 880;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        osc.connect(gain);
        gain.connect(master);
        osc.start();
        this.coinVoices.push({ osc, gain });
      }

      // Pre-allocated persistent noise-burst voices (whoosh / shift pop / scrape)
      this.noiseVoices.length = 0;
      for (let i = 0; i < NOISE_VOICE_COUNT; i++) {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        src.loop = true;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1000;
        filter.Q.value = 1;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        src.connect(filter);
        filter.connect(gain);
        gain.connect(master);
        src.start(0, (i * 0.31) % 1);
        this.noiseVoices.push({ filter, gain });
      }

      // Pre-allocated persistent sine ping voices (near miss / nitro ignite)
      this.pingVoices.length = 0;
      for (let i = 0; i < PING_VOICE_COUNT; i++) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = 440;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        osc.connect(gain);
        gain.connect(master);
        osc.start();
        this.pingVoices.push({ osc, gain });
      }

      this.unlocked = true;
      if (!this.paused && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    } catch {
      // Audio unavailable
    }
  }

  /** Zero-allocation continuous bed updater, throttled to ~30 Hz with epsilon guards. */
  public updateContinuous(
    active: boolean,
    menuCruise: boolean,
    speedNorm: number,
    rpmNorm: number,
    gear: number,
    pitchMult: number,
    throttle: boolean,
    braking: boolean,
    nitro: boolean,
    steerHard: number,
    force = false
  ): void {
    if (!this.unlocked || this.muted) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;

    if (!active && !menuCruise) {
      if (this.silentActive && !force) return;
      this.silentActive = true;
      this.lastUpdateTime = t;
      this.lastEngineVol = 0;
      this.lastWindVol = 0;
      this.lastNitroVol = 0;
      this.lastWhineVol = 0;
      this.lastScreechVol = 0;
      this.engineGain?.gain.setTargetAtTime(0, t, 0.08);
      this.windGain?.gain.setTargetAtTime(0, t, 0.08);
      this.nitroGain?.gain.setTargetAtTime(0, t, 0.06);
      this.nitroWhineGain?.gain.setTargetAtTime(0, t, 0.06);
      this.screechGain?.gain.setTargetAtTime(0, t, 0.05);
      return;
    }

    this.silentActive = false;

    if (active && gear > this.lastGear && speedNorm > 0.35) {
      this.playShiftPop();
    }
    this.lastGear = gear;

    if (!force && t - this.lastUpdateTime < CONTINUOUS_INTERVAL_S) return;
    this.lastUpdateTime = t;

    const baseFreq = (52 + rpmNorm * 145 + (nitro ? 26 : 0)) * pitchMult;
    if (Math.abs(baseFreq - this.lastBaseFreq) > 0.35) {
      this.lastBaseFreq = baseFreq;
      this.oscPrimary?.frequency.setTargetAtTime(baseFreq, t, 0.03);
      this.oscSub?.frequency.setTargetAtTime(baseFreq * 0.5, t, 0.03);
      this.oscHarm?.frequency.setTargetAtTime(baseFreq * 1.498, t, 0.03);
    }

    let filterCutoff = menuCruise
      ? 240
      : 280 +
        rpmNorm * 980 +
        (throttle ? 240 : 0) +
        (nitro ? 580 : 0) -
        (braking ? 220 : 0);
    if (filterCutoff < 160) filterCutoff = 160;
    if (Math.abs(filterCutoff - this.lastFilterCutoff) > 4) {
      this.lastFilterCutoff = filterCutoff;
      this.engineFilter?.frequency.setTargetAtTime(filterCutoff, t, 0.04);
    }

    const targetEngineVol = menuCruise
      ? 0.042
      : 0.115 + rpmNorm * 0.065 + (nitro ? 0.04 : 0) + (throttle ? 0.02 : 0);
    if (Math.abs(targetEngineVol - this.lastEngineVol) > 0.002) {
      this.lastEngineVol = targetEngineVol;
      this.engineGain?.gain.setTargetAtTime(targetEngineVol, t, 0.06);
    }

    const rawWind = (speedNorm - 0.15) * 0.145;
    const windLevel = menuCruise
      ? 0.022
      : Math.min(0.24, (rawWind > 0 ? rawWind : 0) + (nitro ? 0.08 : 0));
    if (Math.abs(windLevel - this.lastWindVol) > 0.002) {
      this.lastWindVol = windLevel;
      this.windGain?.gain.setTargetAtTime(windLevel, t, 0.08);
    }
    const windFreq = 340 + speedNorm * 580;
    if (Math.abs(windFreq - this.lastWindFreq) > 5) {
      this.lastWindFreq = windFreq;
      this.windFilter?.frequency.setTargetAtTime(windFreq, t, 0.08);
    }

    const nVol = active && nitro ? 0.24 : 0;
    if (Math.abs(nVol - this.lastNitroVol) > 0.002) {
      this.lastNitroVol = nVol;
      this.nitroGain?.gain.setTargetAtTime(nVol, t, 0.045);
    }
    const nFreq = nitro ? 1180 + speedNorm * 420 : 700;
    if (Math.abs(nFreq - this.lastNitroFreq) > 8) {
      this.lastNitroFreq = nFreq;
      this.nitroFilter?.frequency.setTargetAtTime(nFreq, t, 0.06);
    }
    const wVol = active && nitro ? 0.055 : 0;
    if (Math.abs(wVol - this.lastWhineVol) > 0.002) {
      this.lastWhineVol = wVol;
      this.nitroWhineGain?.gain.setTargetAtTime(wVol, t, 0.05);
    }
    if (wVol > 0 || this.lastWhineFreq < 0) {
      const wFreq = 680 + speedNorm * 560;
      if (Math.abs(wFreq - this.lastWhineFreq) > 6) {
        this.lastWhineFreq = wFreq;
        this.nitroWhineOsc?.frequency.setTargetAtTime(wFreq, t, 0.08);
      }
    }

    const steerExtra = steerHard - 0.72;
    const screech =
      active && speedNorm > 0.45
        ? Math.min(0.055, (braking ? 0.036 : 0) + (steerExtra > 0 ? steerExtra * 0.08 : 0))
        : 0;
    if (Math.abs(screech - this.lastScreechVol) > 0.002) {
      this.lastScreechVol = screech;
      this.screechGain?.gain.setTargetAtTime(screech, t, 0.04);
    }
  }

  private triggerNoiseBurst(
    type: BiquadFilterType,
    q: number,
    freqStart: number,
    freqEnd: number,
    freqDur: number,
    attack: number,
    peakVol: number,
    dur: number,
    t: number
  ): void {
    const v = this.noiseVoices[this.noiseCursor];
    this.noiseCursor = (this.noiseCursor + 1) % NOISE_VOICE_COUNT;
    const f = v.filter;
    const g = v.gain.gain;
    if (f.type !== type) f.type = type;
    f.Q.value = q;
    f.frequency.cancelScheduledValues(t);
    f.frequency.setValueAtTime(freqStart, t);
    f.frequency.exponentialRampToValueAtTime(freqEnd, t + freqDur);
    g.cancelScheduledValues(t);
    g.setValueAtTime(0.0005, t);
    if (attack > 0) {
      g.linearRampToValueAtTime(peakVol, t + attack);
    } else {
      g.setValueAtTime(peakVol, t);
    }
    g.exponentialRampToValueAtTime(0.0005, t + dur);
    g.setValueAtTime(0, t + dur + 0.01);
  }

  private triggerPing(
    freqStart: number,
    freqEnd: number,
    freqDur: number,
    attack: number,
    peakVol: number,
    dur: number,
    t: number
  ): void {
    const v = this.pingVoices[this.pingCursor];
    this.pingCursor = (this.pingCursor + 1) % PING_VOICE_COUNT;
    const f = v.osc.frequency;
    const g = v.gain.gain;
    f.cancelScheduledValues(t);
    f.setValueAtTime(freqStart, t);
    f.exponentialRampToValueAtTime(freqEnd, t + freqDur);
    g.cancelScheduledValues(t);
    g.setValueAtTime(0.0005, t);
    if (attack > 0) {
      g.linearRampToValueAtTime(peakVol, t + attack);
    } else {
      g.setValueAtTime(peakVol, t);
    }
    g.exponentialRampToValueAtTime(0.0005, t + dur);
    g.setValueAtTime(0, t + dur + 0.01);
  }

  private playShiftPop(): void {
    if (this.muted || !this.ctx || this.noiseVoices.length === 0) return;
    this.triggerNoiseBurst('lowpass', 1.0, 280, 90, 0.09, 0, 0.16, 0.1, this.ctx.currentTime);
  }

  public playNitroIgnite(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running' || this.pingVoices.length === 0) {
      return;
    }
    this.triggerPing(140, 42, 0.28, 0, 0.32, 0.3, this.ctx.currentTime);
  }

  private triggerCoinTone(freq: number, startTime: number, dur: number, vol: number): void {
    const v = this.coinVoices[this.coinCursor];
    this.coinCursor = (this.coinCursor + 1) % COIN_VOICE_COUNT;
    v.osc.frequency.cancelScheduledValues(startTime);
    v.osc.frequency.setValueAtTime(freq, startTime);
    const g = v.gain.gain;
    g.cancelScheduledValues(startTime);
    g.setValueAtTime(0.0005, startTime);
    g.linearRampToValueAtTime(vol, startTime + 0.01);
    g.exponentialRampToValueAtTime(0.0005, startTime + dur);
    g.setValueAtTime(0, startTime + dur + 0.01);
  }

  public playCoin(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running' || this.coinVoices.length === 0) {
      return;
    }
    const t = this.ctx.currentTime;
    if (t - this.lastCoinTime < 1.05) {
      this.coinStreak = this.coinStreak < 10 ? this.coinStreak + 1 : 10;
    } else {
      this.coinStreak = 0;
    }
    this.lastCoinTime = t;

    const base = PENTATONIC[this.coinStreak];
    this.triggerCoinTone(base, t, 0.14, 0.16);
    this.triggerCoinTone(base * 1.5, t + 0.045, 0.18, 0.12);
  }

  public playWhoosh(heavy = false, nearMiss = false): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running' || this.noiseVoices.length === 0) {
      return;
    }
    const t = this.ctx.currentTime;
    if (!nearMiss && t - this.lastWhooshTime < 0.22) return;
    this.lastWhooshTime = t;

    this.triggerNoiseBurst(
      'bandpass',
      nearMiss ? 1.6 : 1.0,
      heavy ? 680 : 1200,
      heavy ? 110 : 190,
      heavy ? 0.34 : 0.24,
      0.045,
      nearMiss ? 0.28 : 0.12,
      heavy ? 0.36 : 0.26,
      t
    );

    if (nearMiss && this.pingVoices.length > 0) {
      this.triggerPing(880, 1320, 0.14, 0.015, 0.11, 0.18, t);
    }
  }

  public playScrape(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running' || this.noiseVoices.length === 0) {
      return;
    }
    const t = this.ctx.currentTime;
    if (t - this.lastScrapeTime < 0.16) return;
    this.lastScrapeTime = t;
    this.triggerNoiseBurst('bandpass', 3.2, 2200, 650, 0.18, 0, 0.24, 0.2, t);
  }

  public playRev(pitchMult = 1): void {
    this.unlock();
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(68 * pitchMult, t);
    osc.frequency.exponentialRampToValueAtTime(195 * pitchMult, t + 0.22);
    osc.frequency.exponentialRampToValueAtTime(84 * pitchMult, t + 0.52);

    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(280, t);
    f.frequency.exponentialRampToValueAtTime(1300, t + 0.2);
    f.frequency.exponentialRampToValueAtTime(340, t + 0.52);
    f.Q.value = 3;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.18, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);

    osc.connect(f);
    f.connect(g);
    g.connect(this.masterGain);
    disconnectOnEnd(osc, [osc, f, g]);
    osc.start(t);
    osc.stop(t + 0.58);
  }

  public playNitroPickup(): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < NITRO_NOTES.length; i++) {
      const start = t + i * 0.045;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(NITRO_NOTES[i], start);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.14, start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
      osc.connect(g);
      g.connect(this.masterGain);
      disconnectOnEnd(osc, [osc, g]);
      osc.start(start);
      osc.stop(start + 0.26);
    }
  }

  public playCrash(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuffer || this.ctx.state !== 'running') {
      return;
    }
    const t = this.ctx.currentTime;

    const boom = this.ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(130, t);
    boom.frequency.exponentialRampToValueAtTime(24, t + 0.55);
    const bg = this.ctx.createGain();
    bg.gain.setValueAtTime(0.65, t);
    bg.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    boom.connect(bg);
    bg.connect(this.masterGain);
    disconnectOnEnd(boom, [boom, bg]);
    boom.start(t);
    boom.stop(t + 0.62);

    const crunch = this.ctx.createBufferSource();
    crunch.buffer = this.noiseBuffer;
    const cf = this.ctx.createBiquadFilter();
    cf.type = 'lowpass';
    cf.frequency.setValueAtTime(3400, t);
    cf.frequency.exponentialRampToValueAtTime(220, t + 0.68);
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.58, t);
    cg.gain.exponentialRampToValueAtTime(0.001, t + 0.72);
    crunch.connect(cf);
    cf.connect(cg);
    cg.connect(this.masterGain);
    disconnectOnEnd(crunch, [crunch, cf, cg]);
    crunch.start(t);
    crunch.stop(t + 0.75);

    const chimes = this.isMobile ? 4 : 6;
    for (let i = 0; i < chimes; i++) {
      const delay = 0.02 + Math.random() * 0.22;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(2100 + Math.random() * 2600, t + delay);
      const gg = this.ctx.createGain();
      gg.gain.setValueAtTime(0.08, t + delay);
      gg.gain.exponentialRampToValueAtTime(0.001, t + delay + 0.12);
      osc.connect(gg);
      gg.connect(this.masterGain);
      disconnectOnEnd(osc, [osc, gg]);
      osc.start(t + delay);
      osc.stop(t + delay + 0.14);
    }

    const skid = this.ctx.createBufferSource();
    skid.buffer = this.noiseBuffer;
    const sf = this.ctx.createBiquadFilter();
    sf.type = 'bandpass';
    sf.frequency.value = 1480;
    sf.Q.value = 6.5;
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.001, t + 0.08);
    sg.gain.linearRampToValueAtTime(0.11, t + 0.16);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.78);
    skid.connect(sf);
    sf.connect(sg);
    sg.connect(this.masterGain);
    disconnectOnEnd(skid, [skid, sf, sg]);
    skid.start(t + 0.08);
    skid.stop(t + 0.8);
  }

  public playClick(): void {
    this.unlock();
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, t);
    osc.frequency.exponentialRampToValueAtTime(920, t + 0.045);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.09, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    osc.connect(g);
    g.connect(this.masterGain);
    disconnectOnEnd(osc, [osc, g]);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  public playUnlock(): void {
    this.unlock();
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    for (let idx = 0; idx < UNLOCK_CHORD.length; idx++) {
      const start = t + idx * 0.055;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(UNLOCK_CHORD[idx], start);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.14, start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
      osc.connect(g);
      g.connect(this.masterGain);
      disconnectOnEnd(osc, [osc, g]);
      osc.start(start);
      osc.stop(start + 0.55);
    }
  }

  public dispose(): void {
    this.clearMuteTimer();
    this.coinVoices.length = 0;
    this.noiseVoices.length = 0;
    this.pingVoices.length = 0;
    try {
      if (this.ctx) {
        void this.ctx.close().catch(() => {});
      }
    } catch {
      // Ignore
    }
    this.ctx = null;
    this.masterGain = null;
    this.unlocked = false;
  }
}

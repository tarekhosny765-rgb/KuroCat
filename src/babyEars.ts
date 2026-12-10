// The baby's ears: listens to the microphone (only while the baby skin is on and the user has not turned
// it off), reacts to voices and claps, and recognises his name by comparing what it hears with short
// recordings of the family saying it (MFCC + subsequence DTW). Everything runs locally; nothing is
// recorded or sent anywhere.

import { babyBus } from './babyBus';

export const SR = 16000;
const HOP = 160; // 10 ms
const WIN = 400; // 25 ms
const NFFT = 512;
const NMEL = 26;
const NCEP = 12;

// ------------------------------------------------------------------ features (shared with the pack builder)
let melBank: Float32Array[] | null = null;
let hamming: Float32Array | null = null;

function mel(f: number): number {
  return 2595 * Math.log10(1 + f / 700);
}
function imel(m: number): number {
  return 700 * (10 ** (m / 2595) - 1);
}
function initTables(): void {
  if (melBank) return;
  hamming = new Float32Array(WIN);
  for (let i = 0; i < WIN; i++) hamming[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (WIN - 1));
  const lo = mel(80);
  const hi = mel(7600);
  const pts: number[] = [];
  for (let i = 0; i < NMEL + 2; i++) pts.push(Math.floor(((NFFT + 1) * imel(lo + ((hi - lo) * i) / (NMEL + 1))) / SR));
  melBank = [];
  for (let m = 1; m <= NMEL; m++) {
    const f = new Float32Array(NFFT / 2 + 1);
    for (let k = pts[m - 1]; k < pts[m]; k++) f[k] = (k - pts[m - 1]) / Math.max(1, pts[m] - pts[m - 1]);
    for (let k = pts[m]; k < pts[m + 1]; k++) f[k] = (pts[m + 1] - k) / Math.max(1, pts[m + 1] - pts[m]);
    melBank.push(f);
  }
}

function fftPower(re: Float32Array, im: Float32Array): void {
  // in-place radix-2 FFT, n = NFFT
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ar = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
        const ai = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j + len / 2] = re[i + j] - ar;
        im[i + j + len / 2] = im[i + j] - ai;
        re[i + j] += ar;
        im[i + j] += ai;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** One MFCC frame (c1..c12, liftered) from WIN samples starting at `off`; also returns log energy. */
export function mfccFrame(x: Float32Array, off: number): { c: Float32Array; e: number } {
  initTables();
  const re = new Float32Array(NFFT);
  const im = new Float32Array(NFFT);
  let e = 0;
  let prev = off > 0 ? x[off - 1] : 0;
  for (let i = 0; i < WIN; i++) {
    const s = x[off + i] ?? 0;
    const pe = s - 0.97 * prev;
    prev = s;
    re[i] = pe * hamming![i];
    e += s * s;
  }
  fftPower(re, im);
  const pw = new Float32Array(NFFT / 2 + 1);
  for (let k = 0; k <= NFFT / 2; k++) pw[k] = re[k] * re[k] + im[k] * im[k];
  const lm = new Float32Array(NMEL);
  for (let m = 0; m < NMEL; m++) {
    let s = 0;
    const f = melBank![m];
    for (let k = 0; k < f.length; k++) if (f[k]) s += f[k] * pw[k];
    lm[m] = Math.log(s + 1e-10);
  }
  const c = new Float32Array(NCEP);
  for (let i = 1; i <= NCEP; i++) {
    let s = 0;
    for (let m = 0; m < NMEL; m++) s += lm[m] * Math.cos((Math.PI * i * (m + 0.5)) / NMEL);
    c[i - 1] = s * (1 + (22 / 2) * Math.sin((Math.PI * i) / 22)) * 0.1;
  }
  return { c, e: Math.log(e / WIN + 1e-12) };
}

export function mfccSeq(x: Float32Array): Float32Array[] {
  const out: Float32Array[] = [];
  for (let off = 0; off + WIN <= x.length; off += HOP) out.push(mfccFrame(x, off).c);
  return out;
}

export function meanNorm(seq: Float32Array[], mean?: Float32Array): Float32Array[] {
  const m = mean ?? new Float32Array(NCEP);
  if (!mean) {
    for (const f of seq) for (let i = 0; i < NCEP; i++) m[i] += f[i] / Math.max(1, seq.length);
  }
  return seq.map((f) => f.map((v, i) => v - m[i]));
}

/** Per-utterance cepstral mean normalisation (removes the microphone / room colouring). */
export function cmn(seq: Float32Array[]): Float32Array[] {
  const m = new Float32Array(NCEP);
  for (const f of seq) for (let i = 0; i < NCEP; i++) m[i] += f[i] / Math.max(1, seq.length);
  return seq.map((f) => f.map((v, i) => v - m[i]));
}

function cosDist(a: Float32Array, b: Float32Array): number {
  let s = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
  return 1 - s / Math.sqrt(x * y + 1e-9);
}

/** Whole-word DTW with cosine frame distance, normalised by the warping path length. */
export function dtwWord(a: Float32Array[], b: Float32Array[]): number {
  const n = a.length, m = b.length;
  if (!n || !m || n > 3 * m || m > 3 * n) return 1;
  const INF = 1e18;
  let prev = new Float64Array(m + 1).fill(INF), cur = new Float64Array(m + 1);
  let pl = new Float64Array(m + 1), cl = new Float64Array(m + 1);
  prev[0] = 0;
  for (let i = 1; i <= n; i++) {
    cur[0] = INF;
    for (let j = 1; j <= m; j++) {
      const d = cosDist(a[i - 1], b[j - 1]);
      let best = prev[j - 1], L = pl[j - 1];
      if (prev[j] < best) { best = prev[j]; L = pl[j]; }
      if (cur[j - 1] < best) { best = cur[j - 1]; L = cl[j - 1]; }
      cur[j] = best + d; cl[j] = L + 1;
    }
    [prev, cur] = [cur, prev];
    [pl, cl] = [cl, pl];
  }
  return prev[m] / Math.max(1, pl[m]);
}

/** Mean of the k best template distances (lower = more like the name). */
export function nameScore(utt: Float32Array[], templates: Float32Array[][], k = 3): number {
  const d = templates.map((t) => dtwWord(t, utt)).sort((x, y) => x - y);
  const kk = Math.min(k, d.length);
  return kk ? d.slice(0, kk).reduce((x, y) => x + y, 0) / kk : 1;
}

export function decodeTemplate(b64: string, frames: number): Float32Array[] {
  const bin = atob(b64);
  const out: Float32Array[] = [];
  for (let f = 0; f < frames; f++) {
    const v = new Float32Array(NCEP);
    for (let i = 0; i < NCEP; i++) {
      const byte = bin.charCodeAt(f * NCEP + i);
      v[i] = ((byte > 127 ? byte - 256 : byte) / 127) * 6;
    }
    out.push(v);
  }
  return out;
}

export function encodeTemplate(seq: Float32Array[]): string {
  let s = '';
  for (const f of seq) for (const v of f) {
    const q = Math.max(-127, Math.min(127, Math.round((v / 6) * 127)));
    s += String.fromCharCode(q < 0 ? q + 256 : q);
  }
  return btoa(s);
}

export interface EarsSpec {
  templates: { who: string; word: string; frames: number; data: string }[];
  threshold: number;
  /** a looser score that counts when the name is called twice within a few seconds (strangers' voices) */
  repeatThreshold?: number;
}

// ------------------------------------------------------------------ live listener
interface Pending {
  frames: Float32Array[];
  energies: number[];
  start: number;
  lastSpeech: number;
}

class EarListener {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: ScriptProcessorNode | null = null;
  private buf = new Float32Array(0);
  private floor = -9;
  private ring: { c: Float32Array; e: number }[] = [];
  private seg: Pending | null = null;
  private speechRun = 0;
  private silenceRun = 0;
  private lastVoiceAt = 0;
  private lastNameAt = 0;
  private lastClapAt = 0;
  private quietUntil = 0;
  private templates: Float32Array[][] = [];
  private threshold = 0;
  private repeatThreshold = 0;
  private nearMissAt = -1e9;
  private starting = false;
  isPlayingAny: () => boolean = () => false;
  debug: ((msg: string) => void) | null = null;

  setSpec(spec: EarsSpec | undefined | null): void {
    this.templates = (spec?.templates ?? []).map((t) => decodeTemplate(t.data, t.frames));
    this.threshold = spec?.threshold ?? 0;
    this.repeatThreshold = spec?.repeatThreshold ?? 0;
  }

  get running(): boolean {
    return !!this.ctx;
  }

  async start(): Promise<void> {
    if (this.ctx || this.starting) return;
    this.starting = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      const ctx = new AudioContext({ sampleRate: SR });
      const src = ctx.createMediaStreamSource(stream);
      const node = ctx.createScriptProcessor(1024, 1, 1);
      const mute = ctx.createGain();
      mute.gain.value = 0;
      node.onaudioprocess = (ev) => this.push(ev.inputBuffer.getChannelData(0));
      src.connect(node);
      node.connect(mute);
      mute.connect(ctx.destination);
      this.ctx = ctx;
      this.stream = stream;
      this.node = node;
      babyBus.earsRunning = true;
      babyBus.earsError = '';
    } catch (e) {
      babyBus.earsError = String(e);
      this.stop();
    } finally {
      this.starting = false;
    }
  }

  stop(): void {
    try { this.node?.disconnect(); } catch { /* ignore */ }
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.stream = null;
    this.node = null;
    this.seg = null;
    babyBus.earsRunning = false;
  }

  /** Feed raw 16 kHz samples (also used by tests). */
  push(chunk: Float32Array): void {
    const merged = new Float32Array(this.buf.length + chunk.length);
    merged.set(this.buf);
    merged.set(chunk, this.buf.length);
    let off = 0;
    while (off + WIN <= merged.length) {
      this.frame(mfccFrame(merged, off), merged, off);
      off += HOP;
    }
    this.buf = merged.slice(off);
  }

  private frame(f: { c: Float32Array; e: number }, _x: Float32Array, _off: number): void {
    const now = performance.now();
    const selfNoise = this.isPlayingAny();
    if (selfNoise) this.quietUntil = now + 350;
    // adaptive noise floor (log energy)
    // a low-percentile tracker (not the absolute minimum, which sits under the room's real noise)
    if (f.e < this.floor) this.floor += (f.e - this.floor) * 0.04;
    else this.floor += (f.e - this.floor) * 0.003;
    const speech = f.e > this.floor + 3.2 && f.e > -14;
    this.ring.push(f);
    if (this.ring.length > 15) this.ring.shift();

    if (!this.seg) {
      this.speechRun = speech ? this.speechRun + 1 : 0;
      if (this.speechRun >= 3) {
        // keep ~5 frames before the onset (the onset is 3 frames back)
        const pre = this.ring.slice(-8);
        this.seg = { frames: pre.map((r) => r.c), energies: pre.map((r) => r.e), start: now, lastSpeech: pre.length - 1 };
        this.silenceRun = 0;
      }
      return;
    }
    this.seg.frames.push(f.c);
    this.seg.energies.push(f.e);
    this.silenceRun = speech ? 0 : this.silenceRun + 1;
    const len = this.seg.frames.length;
    this.seg.lastSpeech = speech ? len - 1 : this.seg.lastSpeech;
    if (len === 35 && now > this.quietUntil && now - this.lastVoiceAt > 4000) {
      this.lastVoiceAt = now;
      babyBus.heard('voice');
    }
    if (this.silenceRun >= 15 || len > 300) this.finish(now);
  }

  private finish(now: number): void {
    const seg = this.seg!;
    this.seg = null;
    this.speechRun = 0;
    if (now < this.quietUntil || seg.start < this.quietUntil) return;
    const voiced = seg.energies.filter((e) => e > this.floor + 3.2).length;
    const peak = Math.max(...seg.energies);
    // clap: very short, very loud, sharp
    if (voiced <= 9 && peak > this.floor + 6.5 && now - this.lastClapAt > 1500) {
      this.lastClapAt = now;
      babyBus.heard('clap');
      return;
    }
    if (voiced < 12 || voiced > 170) return; // a called name is short; long talk / TV is ignored
    if (!this.templates.length || this.threshold <= 0) return;
    const utt = cmn(seg.frames.slice(0, Math.min(seg.frames.length, seg.lastSpeech + 6)));
    const best = nameScore(utt, this.templates);
    this.debug?.(`name score ${best.toFixed(3)} (threshold ${this.threshold})`);
    if (now - this.lastNameAt <= 3000) return;
    // a clear match fires at once; a voice the templates never heard usually scores a bit worse,
    // so two near matches within 7 s ("Мазен! Мазен!") count too
    const near = this.repeatThreshold > 0 && best < this.repeatThreshold;
    if (best < this.threshold || (near && now - this.nearMissAt < 7000)) {
      this.lastNameAt = now;
      this.nearMissAt = -1e9;
      babyBus.heard('name');
    } else if (near) {
      this.nearMissAt = now;
    }
  }
}

export const babyEars = new EarListener();

/** Starts / stops the microphone as the skin and the user's toggle change. */
export function runBabyEars(isPlayingAny: () => boolean, getSpec: () => EarsSpec | undefined | null): void {
  babyEars.isPlayingAny = isPlayingAny;
  let specRef: EarsSpec | undefined | null = undefined;
  let lastTry = -1e9;
  const tick = () => {
    const spec = getSpec();
    if (spec !== specRef) {
      specRef = spec;
      babyEars.setSpec(spec);
    }
    const want = babyBus.lifeActive && babyBus.earsEnabled && typeof navigator !== 'undefined' && !!navigator.mediaDevices;
    const now = performance.now();
    if (want && !babyEars.running && (!babyBus.earsError || now - lastTry > 60_000)) {
      lastTry = now;
      void babyEars.start();
    }
    else if (!want && babyEars.running) babyEars.stop();
  };
  tick();
  setInterval(tick, 2000);
}

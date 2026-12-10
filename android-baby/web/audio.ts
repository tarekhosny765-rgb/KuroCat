// Phone audio: the son's real laugh (loop while petting), babble (tap) and cry (shake).
import purrUrl from './purr.mp3';
import babbleUrl from './babble.mp3';
import cryUrl from './cry.mp3';

function b64ToBuf(dataUrl: string): ArrayBuffer {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

class PhoneAudio {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  bufs: Record<string, AudioBuffer> = {};
  laughSrc: AudioBufferSourceNode | null = null;
  laughGain: GainNode | null = null;
  laughStart = 0;
  laughOn = false;
  oneShot: Record<string, { src: AudioBufferSourceNode; at: number; dur?: number; off?: number } | null> = { babble: null, cry: null, giggle: null };
  sfxUntil = 0;
  volume = 1;

  async init(): Promise<void> {
    if (this.ctx) return;
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);
    const load = async (k: string, u: string) => { this.bufs[k] = await ctx.decodeAudioData(b64ToBuf(u)); };
    await Promise.all([load('laugh', purrUrl), load('babble', babbleUrl), load('cry', cryUrl)]);
  }

  resume(): void { if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume(); }
  setVolume(v: number): void { this.volume = v; if (this.master) this.master.gain.value = v; }

  setLaugh(on: boolean): void {
    const ctx = this.ctx, buf = this.bufs.laugh;
    if (!ctx || !buf || on === this.laughOn) return;
    this.laughOn = on;
    if (on) {
      this.resume();
      if (this.laughSrc) { try { this.laughSrc.stop(); } catch { /* */ } }
      const src = ctx.createBufferSource();
      const g = ctx.createGain();
      src.buffer = buf; src.loop = true;
      g.gain.setValueAtTime(0, ctx.currentTime);
      g.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.12);
      src.connect(g); g.connect(this.master!);
      src.start();
      this.laughSrc = src; this.laughGain = g; this.laughStart = ctx.currentTime;
    } else if (this.laughSrc && this.laughGain) {
      const src = this.laughSrc, g = this.laughGain;
      g.gain.cancelScheduledValues(ctx.currentTime);
      g.gain.setValueAtTime(g.gain.value, ctx.currentTime);
      g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.35);
      setTimeout(() => { try { src.stop(); } catch { /* */ } }, 420);
      this.laughSrc = null; this.laughGain = null;
    }
  }

  play(kind: 'babble' | 'cry', restart: boolean): boolean {
    const ctx = this.ctx, buf = this.bufs[kind];
    if (!ctx || !buf) return false;
    this.resume();
    if (this.time(kind) !== null && !restart) return true;
    const cur = this.oneShot[kind];
    if (cur) { try { cur.src.stop(); } catch { /* */ } }
    const src = ctx.createBufferSource();
    src.buffer = buf; src.connect(this.master!);
    const at = ctx.currentTime + 0.005;
    src.start(at);
    this.oneShot[kind] = { src, at };
    return true;
  }

  time(kind: 'babble' | 'cry' | 'giggle'): number | null {
    const o = this.oneShot[kind], ctx = this.ctx, buf = this.bufs[kind === 'giggle' ? 'laugh' : kind];
    if (!o || !ctx || !buf) return null;
    const t = ctx.currentTime - o.at;
    const dur = o.dur ?? buf.duration;
    return t >= 0 && t < dur ? t + (o.off ?? 0) : null;
  }

  slice(kind: 'giggle' | 'cry', seconds: number, gain: number, random: boolean): void {
    const ctx = this.ctx, buf = this.bufs[kind === 'giggle' ? 'laugh' : 'cry'];
    if (!ctx || !buf || this.laughOn || this.time(kind) !== null) return;
    this.resume();
    const dur = Math.min(seconds, buf.duration);
    const off = random ? Math.random() * Math.max(0, buf.duration - dur - 0.1) : 0;
    const src = ctx.createBufferSource();
    const g = ctx.createGain();
    const t0 = ctx.currentTime + 0.005;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.05);
    g.gain.setValueAtTime(gain, t0 + dur - 0.25);
    g.gain.linearRampToValueAtTime(0, t0 + dur);
    src.buffer = buf; src.connect(g); g.connect(this.master!);
    src.start(t0, off, dur);
    // a whimper shows the crying face through time('cry'): keep its clock starting at 0
    this.oneShot[kind] = { src, at: t0, dur, off: kind === 'giggle' ? off : 0 };
    this.sfxUntil = Math.max(this.sfxUntil, performance.now() + dur * 1000 + 300);
  }

  sfx(kind: string): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    this.resume();
    const out = this.master;
    const t0 = ctx.currentTime + 0.005;
    const noise = (dur: number) => {
      const n = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const b = ctx.createBuffer(1, n, ctx.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource(); src.buffer = b; return src;
    };
    const env = (g: GainNode, peak: number, a: number, d: number) => {
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(peak, t0 + a);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d);
    };
    const tone = (type: OscillatorType, f0: number, f1: number, peak: number, a: number, d: number) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(f0, t0); o.frequency.exponentialRampToValueAtTime(f1, t0 + a + d);
      env(g, peak, a, d); o.connect(g); g.connect(out); o.start(t0); o.stop(t0 + a + d + 0.05);
    };
    const hiss = (ft: BiquadFilterType, f: number, q: number, peak: number, a: number, d: number) => {
      const src = noise(a + d + 0.05); const fl = ctx.createBiquadFilter(); fl.type = ft; fl.frequency.value = f; fl.Q.value = q;
      const g = ctx.createGain(); env(g, peak, a, d); src.connect(fl); fl.connect(g); g.connect(out); src.start(t0);
    };
    switch (kind) {
      case 'chomp': tone('triangle', 260, 90, 0.35, 0.004, 0.09); hiss('bandpass', 1800, 2, 0.25, 0.002, 0.05); break;
      case 'growl': {
        const o = ctx.createOscillator(); const lfo = ctx.createOscillator(); const lg = ctx.createGain(); const g = ctx.createGain(); const fl = ctx.createBiquadFilter();
        o.type = 'sawtooth'; o.frequency.value = 85; lfo.frequency.value = 23; lg.gain.value = 18; lfo.connect(lg); lg.connect(o.frequency);
        fl.type = 'lowpass'; fl.frequency.value = 520;
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.28, t0 + 0.12); g.gain.setValueAtTime(0.28, t0 + 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.1);
        o.connect(fl); fl.connect(g); g.connect(out); o.start(t0); lfo.start(t0); o.stop(t0 + 1.15); lfo.stop(t0 + 1.15);
        break;
      }
      case 'rattle': hiss('highpass', 4200, 0.7, 0.16, 0.003, 0.07); hiss('bandpass', 7000, 3, 0.1, 0.002, 0.05); break;
      case 'gulp': tone('sine', 420, 180, 0.12, 0.01, 0.12); break;
      case 'crunch': hiss('bandpass', 2600, 1.2, 0.22, 0.004, 0.11); hiss('bandpass', 1200, 1.5, 0.15, 0.02, 0.09); break;
      case 'pop': tone('sine', 700, 300, 0.18, 0.003, 0.08); break;
      case 'bounce': tone('sine', 220, 120, 0.25, 0.004, 0.14); break;
      case 'clap': hiss('bandpass', 1500, 0.9, 0.3, 0.002, 0.07); break;
      case 'sneeze': hiss('bandpass', 3400, 1.1, 0.25, 0.01, 0.22); tone('triangle', 900, 520, 0.08, 0.01, 0.16); break;
    }
    this.sfxUntil = Math.max(this.sfxUntil, performance.now() + 450);
  }

  private voices: Record<string, { data: string; buf: AudioBuffer | null }> = {};
  prewarmVoice(key: string, dataUrl: string): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const have = this.voices[key];
    if (have && have.data === dataUrl) return;
    const slot = { data: dataUrl, buf: null as AudioBuffer | null };
    this.voices[key] = slot;
    fetch(dataUrl).then((r) => r.arrayBuffer()).then((ab) => ctx.decodeAudioData(ab)).then((b) => { slot.buf = b; }).catch(() => {});
  }
  playVoice(key: string, dataUrl: string): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    this.resume();
    this.prewarmVoice(key, dataUrl);
    let tries = 0;
    const go = () => {
      const b = this.voices[key]?.buf;
      if (!b) { if (tries++ < 20) setTimeout(go, 50); return; }
      const src = ctx.createBufferSource(); src.buffer = b; src.connect(this.master!); src.start(ctx.currentTime + 0.01);
      this.sfxUntil = Math.max(this.sfxUntil, performance.now() + b.duration * 1000 + 300);
    };
    go();
  }

  duration(kind: string): number { return this.bufs[kind]?.duration ?? 0; }
}

export const phoneAudio = new PhoneAudio();

/** Same surface the renderer uses on desktop. */
export const catAudio = {
  getPurrFileTime: (): number | null => {
    const a = phoneAudio;
    if (!a.laughOn || !a.ctx || !a.bufs.laugh) return null;
    return (a.ctx.currentTime - a.laughStart) % a.bufs.laugh.duration;
  },
  getBabbleTime: (): number | null => phoneAudio.time('babble'),
  getCryTime: (): number | null => phoneAudio.time('cry'),
  getGiggleTime: (): number | null => phoneAudio.time('giggle'),
  playGiggle: (s = 1.5): void => phoneAudio.slice('giggle', s, 0.9, true),
  playWhimper: (): void => phoneAudio.slice('cry', 1.7, 0.55, false),
  babySfx: (k: string): void => phoneAudio.sfx(k),
  prewarmVoice: (k: string, d: string): void => phoneAudio.prewarmVoice(k, d),
  playVoice: (k: string, d: string): void => phoneAudio.playVoice(k, d),
  isPlayingAny: (): boolean =>
    performance.now() < phoneAudio.sfxUntil || phoneAudio.laughOn || phoneAudio.time('babble') !== null || phoneAudio.time('cry') !== null,
};

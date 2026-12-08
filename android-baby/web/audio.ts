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
  oneShot: Record<string, { src: AudioBufferSourceNode; at: number } | null> = { babble: null, cry: null };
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

  time(kind: 'babble' | 'cry'): number | null {
    const o = this.oneShot[kind], ctx = this.ctx, buf = this.bufs[kind];
    if (!o || !ctx || !buf) return null;
    const t = ctx.currentTime - o.at;
    return t >= 0 && t < buf.duration ? t : null;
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
};

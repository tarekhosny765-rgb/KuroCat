// Shared event hub for the baby + crocodile skin: menu actions, keyboard stats, what the baby "hears",
// and the per-day counters. No Tauri imports so the Android build can use it too.

export type BabyAction = 'bottle' | 'biscuit' | 'rattle' | 'ball' | 'photos' | 'stats' | 'ears' | 'age' | 'prayer' | 'weather' | 'papa';
export type EarEvent = 'voice' | 'clap' | 'name';
export type StatKey = 'laughs' | 'babbles' | 'cries' | 'naps' | 'feeds' | 'names' | 'claps';

function todayKey(): string {
  const d = new Date();
  return `baby-stats-${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function safeGet(k: string): string | null {
  try { return localStorage.getItem(k); } catch { return null; }
}
function safeSet(k: string, v: string): void {
  try { localStorage.setItem(k, v); } catch { /* storage unavailable */ }
}

class BabyBus {
  /** language of the bubbles: Arabic on the phone, Russian on the PC (set by main.ts) */
  lang: 'ar' | 'ru' = 'ar';
  /** true while a skin with `life` is on screen (the mic only runs then). */
  lifeActive = false;
  /** set by the renderer each frame: it is night (pyjamas, sleeps sooner). */
  night = false;
  /** performance.now() until which the engine must stay awake and render at full rate. */
  busyUntil = 0;
  /** asks the engine to wake the character up (set by main.ts / pet.ts). */
  onWake: (() => void) | null = null;
  /** mic toggle result callback (main.ts persists it). */
  earsEnabled = safeGet('baby-ears') !== 'off';
  earsRunning = false;
  /** name templates of the active skin (set by BabyLife) */
  earsSpec: import('./babyEars').EarsSpec | null = null;
  earsError = '';
  /** photos added on the device itself (Android gallery picker), as data URLs */
  extraPhotos: string[] = [];
  extraPhotosVersion = 0;
  setExtraPhotos(list: string[]): void {
    this.extraPhotos = list.slice();
    this.extraPhotosVersion++;
  }

  private actions: BabyAction[] = [];
  private ears: { kind: EarEvent; at: number }[] = [];
  private keyTimes: number[] = [];
  private backTimes: number[] = [];
  /** continuous-work tracking */
  workStart = 0;
  lastKeyAt = 0;

  action(a: string): void {
    const ok: BabyAction[] = ['bottle', 'biscuit', 'rattle', 'ball', 'photos', 'stats', 'ears', 'age', 'prayer', 'weather', 'papa'];
    if (!ok.includes(a as BabyAction)) return;
    if (a === 'ears') {
      this.earsEnabled = !this.earsEnabled;
      safeSet('baby-ears', this.earsEnabled ? 'on' : 'off');
    }
    this.actions.push(a as BabyAction);
    this.busyUntil = Math.max(this.busyUntil, performance.now() + 1500);
    this.onWake?.();
  }

  takeAction(): BabyAction | null {
    return this.actions.shift() ?? null;
  }

  heard(kind: EarEvent): void {
    const now = performance.now();
    this.ears.push({ kind, at: now });
    if (this.ears.length > 8) this.ears.shift();
    if (kind !== 'voice') {
      this.busyUntil = Math.max(this.busyUntil, now + 2500);
      if (kind === 'name') this.onWake?.();
    }
  }

  takeEar(): EarEvent | null {
    const e = this.ears.shift();
    if (!e) return null;
    return performance.now() - e.at < 1500 ? e.kind : this.takeEar();
  }

  /** set when papa comes back to the keyboard after 10+ minutes away */
  papaBack = false;

  key(vk: number): void {
    const now = performance.now();
    if (this.lastKeyAt > 0 && now - this.lastKeyAt > 10 * 60_000) this.papaBack = true;
    if (now - this.lastKeyAt > 5 * 60_000 || this.workStart === 0) this.workStart = now;
    this.lastKeyAt = now;
    this.keyTimes.push(now);
    if (vk === 0x08 || vk === 0x2e) this.backTimes.push(now);
    while (this.keyTimes.length && now - this.keyTimes[0] > 6000) this.keyTimes.shift();
    while (this.backTimes.length && now - this.backTimes[0] > 3000) this.backTimes.shift();
  }

  keysIn(ms: number): number {
    const now = performance.now();
    let n = 0;
    for (let i = this.keyTimes.length - 1; i >= 0 && now - this.keyTimes[i] <= ms; i--) n++;
    return n;
  }

  backspacesRecent(): number {
    const now = performance.now();
    return this.backTimes.filter((t) => now - t <= 3000).length;
  }

  /** minutes of continuous keyboard work (gaps under 5 minutes do not break it). */
  workMinutes(): number {
    const now = performance.now();
    if (!this.workStart || now - this.lastKeyAt > 5 * 60_000) return 0;
    return (now - this.workStart) / 60_000;
  }

  count(k: StatKey): void {
    const key = todayKey();
    let s: Record<string, number> = {};
    try { s = JSON.parse(safeGet(key) || '{}'); } catch { s = {}; }
    s[k] = (s[k] || 0) + 1;
    safeSet(key, JSON.stringify(s));
  }

  stats(): Record<StatKey, number> {
    let s: Record<string, number> = {};
    try { s = JSON.parse(safeGet(todayKey()) || '{}'); } catch { s = {}; }
    const keys: StatKey[] = ['laughs', 'babbles', 'cries', 'naps', 'feeds', 'names', 'claps'];
    const out = {} as Record<StatKey, number>;
    for (const k of keys) out[k] = s[k] || 0;
    return out;
  }
}

export const babyBus = new BabyBus();

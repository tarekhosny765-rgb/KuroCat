// "Life" layer for the baby + crocodile sprite skin: reactions, gestures, toys, feeding, occasions,
// pyjamas, crocodile chomps and hugs, speech bubbles. Driven by the sprite renderer every frame.
// All coordinates below are pixels of the skin's 620 x 620 layer canvas.

import { babyBus, type StatKey } from './babyBus';
import { catAudio } from './audio';
import { babyWeather, devicePlace, hhmm, placeName, prayerName, prayerTimes, weatherKind, weatherWords, type Place, type PrayerKey } from './babyWorld';

const tr = (ar: string, ru: string) => (babyBus.lang === 'ru' ? ru : ar);

type P = [number, number];

export interface BabyLifeSpec {
  canvas?: number;
  birthday?: string; // "MM-DD"
  /** exact birth moment, ISO with offset, e.g. 2026-06-26T07:56:00+05:00 (age counter) */
  born?: string;
  nightFrom?: number;
  nightTo?: number;
  face: { eyeL: P; eyeR: P; mouth: P; headTop: P };
  jaw?: { hinge: P; tip: P; poly: P[]; maxDeg?: number };
  photos?: string[];
  /** elbow/shoulder pivots of the arm layers and the forearm length (620-px canvas) */
  arms?: { pl: P; pr: P; len: number };
  ears?: import('./babyEars').EarsSpec;
  /** where the device is, if its time zone is not one of the known ones (prayer times, weather) */
  place?: Partial<Place>;
  /** Mazen's own recorded voice: data URL + loudness every 50 ms (drives the mouth) */
  voices?: Record<string, { data: string; env: number[] }>;
  /** content version of this pack (auto-update) */
  version?: number;
}

export type LifeFace =
  | 'happy'
  | 'sleepy'
  | 'yawn'
  | 'frown'
  | 'suck'
  | 'chew'
  | 'bite'
  | 'ahh'
  | 'choo'
  | 'surprised'
  | null;

type Occasion = '' | 'birthday' | 'month' | 'ramadan' | 'eid' | 'newyear';

type ActKind =
  | 'bottle'
  | 'biscuit'
  | 'rattle'
  | 'ball'
  | 'photos'
  | 'clap'
  | 'armsUp'
  | 'rubEyes'
  | 'listen'
  | 'startle'
  | 'fuss'
  | 'frown'
  | 'yawn'
  | 'sneeze'
  | 'afterMeal'
  | 'water'
  | 'pray'
  | 'papa';

interface Act {
  kind: ActKind;
  t: number;
  dur: number;
  n?: number;
}

interface Bubble {
  kind: 'text' | 'stats' | 'photo' | 'age';
  lines: string[];
  t: number;
  dur: number;
  photo?: number;
}

const DUR: Record<ActKind, number> = {
  bottle: 12,
  biscuit: 9,
  rattle: 7,
  ball: 10,
  photos: 14,
  clap: 2.6,
  armsUp: 3.6,
  rubEyes: 2.3,
  listen: 1.6,
  startle: 1.6,
  fuss: 4.5,
  frown: 2.6,
  yawn: 2.6,
  sneeze: 1.7,
  afterMeal: 1.8,
  water: 6,
  pray: 6,
  papa: 2.8,
};

/** activities the user asked for; nothing automatic interrupts them */
const USER_ACTS: ActKind[] = ['bottle', 'biscuit', 'rattle', 'ball', 'photos'];

const GREEN = '#8bbb33';
const GREEN_DARK = '#6e9a22';
const INK = '#3d2a10';

function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}
function ease(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}
function bell(x: number, a: number, b: number, fade = 0.25): number {
  // 0 outside [a,b], 1 inside, smooth edges of `fade` seconds
  return ease((x - a) / fade) * ease((b - x) / fade);
}
function lerpP(a: P, b: P, t: number): P {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
function arc(a: P, b: P, t: number, lift: number): P {
  const p = lerpP(a, b, t);
  return [p[0], p[1] - Math.sin(Math.PI * t) * lift];
}

function plural(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${n} ${few}`;
  return `${n} ${many}`;
}

/** Age in Egyptian Arabic: years/months/days and hours/minutes. */
export function ageLines(bornIso: string, now = new Date()): string[] {
  const born = new Date(bornIso);
  if (isNaN(born.getTime()) || now < born) return [];
  // Count calendar months in the birth place's own time zone (taken from the ISO offset),
  // so the age reads the same on a phone in Cairo, Moscow or Khanty-Mansiysk, DST or not.
  const m = /([+-])(\d\d):?(\d\d)$/.exec(bornIso);
  const off = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60000 : 0;
  const b = new Date(born.getTime() + off), n = new Date(now.getTime() + off);
  let months = (n.getUTCFullYear() - b.getUTCFullYear()) * 12 + (n.getUTCMonth() - b.getUTCMonth());
  const anchor = (k: number) => {
    const d = new Date(b.getTime());
    d.setUTCMonth(b.getUTCMonth() + k);
    return new Date(d.getTime() - off);
  };
  while (months > 0 && anchor(months) > now) months--;
  const from = anchor(months);
  let rest = Math.floor((now.getTime() - from.getTime()) / 60000);
  const days = Math.floor(rest / 1440);
  rest -= days * 1440;
  const hours = Math.floor(rest / 60);
  const mins = rest - hours * 60;
  const years = Math.floor(months / 12);
  const mo = months % 12;
  if (babyBus.lang === 'ru') {
    const ru = (n: number, one: string, few: string, many: string) => {
      const a = n % 10, b = n % 100;
      return `${n} ${a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many}`;
    };
    const bigR: string[] = [];
    if (years) bigR.push(ru(years, 'год', 'года', 'лет'));
    if (mo) bigR.push(ru(mo, 'месяц', 'месяца', 'месяцев'));
    if (days || !bigR.length) bigR.push(ru(days, 'день', 'дня', 'дней'));
    return [bigR.join(' и '), `${ru(hours, 'час', 'часа', 'часов')} и ${ru(mins, 'минута', 'минуты', 'минут')}`];
  }
  const big: string[] = [];
  if (years) big.push(plural(years, 'سنة', 'سنتين', 'سنين', 'سنة'));
  if (mo) big.push(plural(mo, 'شهر', 'شهرين', 'شهور', 'شهر'));
  if (days || !big.length) big.push(days === 0 ? '0 يوم' : plural(days, 'يوم', 'يومين', 'أيام', 'يوم'));
  const small = [
    hours === 0 ? '0 ساعة' : plural(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة'),
    mins === 0 ? '0 دقيقة' : plural(mins, 'دقيقة', 'دقيقتين', 'دقايق', 'دقيقة'),
  ];
  return [big.join(' و '), small.join(' و ')];
}

/** Hand position for an arm hanging from `pivot`, turned `deg` away from straight down (positive = toward the body centre). */
function polar(pivot: P, deg: number, len: number, side: 'L' | 'R'): P {
  const a = (deg * Math.PI) / 180;
  const k = side === 'L' ? 1 : -1;
  return [pivot[0] + Math.sin(a) * len * k, pivot[1] + Math.cos(a) * len];
}

function hijri(d: Date): { month: number; day: number } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { month: 'numeric', day: 'numeric' }).formatToParts(d);
    const month = Number(parts.find((p) => p.type === 'month')?.value);
    const day = Number(parts.find((p) => p.type === 'day')?.value);
    return month && day ? { month, day } : null;
  } catch {
    return null;
  }
}

export class BabyLife {
  spec: BabyLifeSpec | null = null;
  private act: Act | null = null;
  private bubble: Bubble | null = null;
  private clock = 0;
  private prevSleep = 0;
  private prevPet = 0;
  private prevBabble = false;
  private prevCry = false;
  private yawnDone = false;
  private nextSneezeAt = 0;
  private lastClapAt = -1e9;
  private lastFrownAt = -1e9;
  private lastFussAt = -1e9;
  private nearSnoutFor = 0;
  private chompT = -1;
  private chompCooldown = 0;
  private growlDone = false;
  private jawNow = 0;
  private occasionCache = { key: '', value: '' as Occasion };
  private photoImgs: HTMLImageElement[] = [];
  private photoSig = '';
  private confetti: { x: number; y: number; vx: number; vy: number; c: string; r: number; a: number }[] = [];
  private crumbs: { x: number; y: number; vy: number; life: number }[] = [];
  private lastRattleDir = 0;
  private lastGulp = 0;
  private extraVer = -1;
  private place: Place | null = null;
  private prayerDay = '';
  private prayers: Record<PrayerKey, Date> | null = null;
  private prayerSaid = '';
  private lastWaterAt = -1e9;
  private flakes: { x: number; y: number; v: number; r: number; ph: number }[] = [];
  private nextPapaAt = 0;
  night = false;

  setSpec(spec: BabyLifeSpec | undefined | null): void {
    this.spec = spec ?? null;
    babyBus.lifeActive = !!spec;
    babyBus.earsSpec = spec?.ears ?? null;
    this.place = devicePlace(spec?.place);
    const pv = spec?.voices?.papa;
    if (pv) catAudio.prewarmVoice?.('papa', pv.data);
    this.loadPhotos();
    if (!this.nextSneezeAt) this.nextSneezeAt = 8 * 60 + Math.random() * 7 * 60;
  }

  private loadPhotos(): void {
    this.extraVer = babyBus.extraPhotosVersion;
    const photos = [...(this.spec?.photos ?? []), ...babyBus.extraPhotos];
    const sig = photos.map((p) => p.length).join(',');
    if (sig !== this.photoSig) {
      this.photoSig = sig;
      this.photoImgs = photos.map((src) => {
        const im = new Image();
        im.src = src;
        return im;
      });
    }
  }

  // ---------------------------------------------------------------- state machine
  private start(kind: ActKind, n = 0): void {
    if (kind === 'photos') this.pickPhotos();
    this.act = { kind, t: 0, dur: kind === 'photos' ? Math.max(4, this.photoShow.length * 3.4) : DUR[kind], n };
    babyBus.busyUntil = Math.max(babyBus.busyUntil, performance.now() + 800);
    if (kind === 'armsUp') catAudio.playGiggle?.(2.6); // his name: a proper laugh
    if (kind === 'clap' || kind === 'rattle' || kind === 'afterMeal') catAudio.playGiggle?.(1.6);
    if (kind === 'startle') catAudio.playGiggle?.(1.2);
    if (kind === 'fuss') catAudio.playWhimper?.();
    if (kind === 'papa') {
      const v = this.spec?.voices?.papa;
      if (v) {
        catAudio.playVoice?.('papa', v.data);
        this.act.dur = Math.max(1.2, v.env.length * 0.05 + 0.5);
      }
    }
    if (kind === 'sneeze') this.sneezeSoundAt = 0.95;
    if (kind === 'photos') this.bubble = { kind: 'photo', lines: [], t: 0, dur: this.act.dur, photo: 0 };
  }
  private sneezeSoundAt = -1;
  private photoShow: number[] = [];

  /** Six photos per show, walking through the whole album in a shuffled order across shows. */
  private pickPhotos(): void {
    const n = this.photoImgs.length;
    let pos = 0;
    try { pos = Number(localStorage.getItem('baby-photo-pos') || '0') || 0; } catch { /* */ }
    const order = Array.from({ length: n }, (_, i) => i);
    let seed = 20260626;
    for (let i = n - 1; i > 0; i--) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const j = seed % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    this.photoShow = [];
    for (let k = 0; k < Math.min(6, n); k++) this.photoShow.push(order[(pos + k) % n]);
    try { localStorage.setItem('baby-photo-pos', String((pos + 6) % Math.max(1, n))); } catch { /* */ }
  }

  private say(lines: string[], dur = 3.6): void {
    this.bubble = { kind: 'text', lines, t: 0, dur };
  }

  private canInterrupt(kind: ActKind): boolean {
    if (!this.act) return true;
    if (USER_ACTS.includes(this.act.kind)) return USER_ACTS.includes(kind);
    const rank = (k: ActKind) =>
      USER_ACTS.includes(k) ? 3 : k === 'armsUp' || k === 'startle' || k === 'clap' || k === 'rubEyes' ? 2 : 1;
    return rank(kind) >= rank(this.act.kind);
  }

  private stat(k: StatKey): void {
    babyBus.count(k);
  }

  occasion(): Occasion {
    const d = new Date();
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (this.occasionCache.key === key) return this.occasionCache.value;
    let v: Occasion = '';
    const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const h = hijri(d);
    if (this.spec?.birthday && md === this.spec.birthday) v = 'birthday';
    else if (h && ((h.month === 10 && h.day <= 3) || (h.month === 12 && h.day >= 10 && h.day <= 13))) v = 'eid';
    else if (h && h.month === 9) v = 'ramadan';
    else if ((d.getMonth() === 11 && d.getDate() >= 25) || (d.getMonth() === 0 && d.getDate() <= 8)) v = 'newyear';
    else if (this.spec?.birthday && Number(this.spec.birthday.slice(3)) === d.getDate()) v = 'month';
    this.occasionCache = { key, value: v };
    return v;
  }

  update(
    state: {
      dt: number;
      sleepAmount: number;
      petEnergy: number;
      idleSec?: number;
      privacyMode: boolean;
      dizzyAmount?: number;
    },
    cursorLocal: P | null,
    crying: boolean,
  ): void {
    if (!this.spec) return;
    const dt = Math.min(0.05, Math.max(0.001, state.dt));
    this.clock += dt;
    const hour = new Date().getHours();
    const from = this.spec.nightFrom ?? 20;
    const to = this.spec.nightTo ?? 7;
    this.night = hour >= from || hour < to;
    babyBus.night = this.night;

    // counters
    if (state.petEnergy > 0.3 && this.prevPet <= 0.3) this.stat('laughs');
    this.prevPet = state.petEnergy;
    const babbling = catAudio.getBabbleTime() !== null;
    if (babbling && !this.prevBabble) this.stat('babbles');
    this.prevBabble = babbling;
    if (crying && !this.prevCry && (state.dizzyAmount ?? 0) > 0.1) this.stat('cries');
    this.prevCry = crying;
    if (state.sleepAmount > 0.6 && this.prevSleep <= 0.6) this.stat('naps');

    // woke up -> rub the eyes
    if (this.prevSleep > 0.6 && state.sleepAmount < 0.4 && this.canInterrupt('rubEyes')) this.start('rubEyes');
    this.prevSleep = state.sleepAmount;
    const asleep = state.sleepAmount > 0.45;
    const idle = state.idleSec ?? 0;
    if (idle < 1) this.yawnDone = false;

    // menu actions
    const a = babyBus.takeAction();
    if (a === 'stats') {
      const s = babyBus.stats();
      this.bubble = {
        kind: 'stats',
        t: 0,
        dur: 8,
        lines: [
          tr('مازن النهارده 📊', 'Мазен сегодня 📊'),
          tr(`😂 ضحك: ${s.laughs}   😴 نام: ${s.naps}`, `😂 смеялся: ${s.laughs}   😴 спал: ${s.naps}`),
          tr(`🗣️ اتكلم: ${s.babbles}   😢 عيّط: ${s.cries}`, `🗣️ лепетал: ${s.babbles}   😢 плакал: ${s.cries}`),
          tr(`🍼 أكل: ${s.feeds}   👂 سمع اسمه: ${s.names}`, `🍼 ел: ${s.feeds}   👂 слышал имя: ${s.names}`),
          ...(this.spec?.born ? [`🎂 ${ageLines(this.spec.born)[0] ?? ''}`] : []),
        ],
      };
    } else if (a === 'age') {
      this.bubble = { kind: 'age', t: 0, dur: 10, lines: [] };
    } else if (a === 'papa') {
      if (this.spec.voices?.papa) {
        this.start('papa');
        this.say([tr('بابا! 🥰', 'Папа! 🥰')], 2.6);
      }
    } else if (a === 'prayer') {
      this.bubble = { kind: 'stats', t: 0, dur: 10, lines: this.prayerLines() };
    } else if (a === 'weather') {
      const w = babyWeather.current;
      this.say(
        w
          ? babyBus.lang === 'ru'
            ? [`Погода: ${placeName(this.place)}`, `${Math.round(w.temp)}°, ${weatherWords(w)}`]
            : [`الجو في ${placeName(this.place)}`, `${weatherWords(w)}  ${Math.round(w.temp) < 0 ? `${-Math.round(w.temp)}° تحت الصفر` : `${Math.round(w.temp)}°`}`]
          : [this.place ? tr('مفيش نت دلوقتي 📡', 'Нет интернета 📡') : tr('مش عارف إحنا فين 🌍', 'Не знаю, где мы 🌍')],
        6,
      );
    } else if (a === 'ears') {
      this.say([babyBus.earsEnabled ? tr('👂 بيسمع اسمه دلوقتي', '👂 Слушаю своё имя') : tr('🙉 مش هيسمع حاجة', '🙉 Не слушаю')], 3);
    } else if (a === 'photos' && this.photoImgs.length === 0) {
      this.say([tr('📷 مفيش صور في النسخة دي', '📷 Здесь нет фото')], 3);
    } else if (a) {
      this.start(a);
      if (a === 'bottle' || a === 'biscuit') this.stat('feeds');
    }

    // what the baby hears
    const ear = babyBus.takeEar();
    if (ear === 'name') {
      this.stat('names');
      if (this.canInterrupt('armsUp')) this.start('armsUp');
    } else if (ear === 'clap' && !asleep) {
      this.stat('claps');
      if (this.canInterrupt('startle')) this.start('startle');
    } else if (ear === 'voice' && !asleep && !this.act) {
      this.start('listen');
    }

    // "papa!": when papa comes back to the keyboard after a break, and now and then on his own
    if (this.spec.voices?.papa) {
      if (babyBus.papaBack) {
        babyBus.papaBack = false;
        if (!(asleep && this.night) && this.canInterrupt('papa')) {
          if (asleep) babyBus.onWake?.();
          this.start('papa');
          this.say([tr('بابا! 🥰', 'Папа! 🥰')], 2.6);
        }
      }
      if (!this.nextPapaAt) this.nextPapaAt = this.clock + 15 * 60 + Math.random() * 20 * 60;
      if (this.clock > this.nextPapaAt && !asleep && !this.act && idle > 2) {
        this.nextPapaAt = this.clock + 20 * 60 + Math.random() * 25 * 60;
        this.start('papa');
      }
    }

    // keyboard moods
    const now = performance.now();
    const sinceKey = (now - babyBus.lastKeyAt) / 1000;
    if (!asleep && !this.act && sinceKey > 0.9 && sinceKey < 2 && babyBus.keysIn(6500) >= 28 && this.clock - this.lastClapAt > 90) {
      this.lastClapAt = this.clock;
      this.start('clap');
    }
    if (!asleep && babyBus.backspacesRecent() >= 6 && this.clock - this.lastFrownAt > 6 && this.canInterrupt('frown')) {
      this.lastFrownAt = this.clock;
      this.start('frown');
    }
    if (!asleep && babyBus.workMinutes() >= 60 && this.clock - this.lastFussAt > 30 * 60 && this.canInterrupt('fuss')) {
      this.lastFussAt = this.clock;
      this.start('fuss');
      this.say([tr('كفاية شغل يا بابا 🥺', 'Хватит работать, папа 🥺'), tr('خد بريك ☕', 'Сделай перерыв ☕')], 5);
    }

    // yawn just before falling asleep, sneeze now and then
    const sleepAfter = this.night ? 15 : 28;
    if (!asleep && !this.yawnDone && !this.act && idle > sleepAfter - 4.5 && idle < sleepAfter - 1.5) {
      this.yawnDone = true;
      this.start('yawn');
    }
    if (!asleep && !this.act && idle > 2 && this.clock > this.nextSneezeAt) {
      this.nextSneezeAt = this.clock + 8 * 60 + Math.random() * 7 * 60;
      this.start('sneeze');
    }

    // the world: photos added on the device, prayer times, weather
    if (babyBus.extraPhotosVersion !== this.extraVer) this.loadPhotos();
    babyWeather.tick(this.place);
    this.prayerTick();
    const w = babyWeather.current;
    if (w && w.temp >= 30 && !asleep && !this.act && idle > 3 && this.clock - this.lastWaterAt > 25 * 60) {
      this.lastWaterAt = this.clock;
      this.start('water');
      this.say([tr('حر أوي 🥵', 'Жарко 🥵'), tr('هشرب ميه 💧', 'Попью водички 💧')], 3.5);
    }
    this.weatherParticles(dt, weatherKind(w));

    // advance the activity
    if (this.act) {
      const prevT = this.act.t;
      this.act.t += dt;
      this.actEffects(prevT, this.act.t);
      if (USER_ACTS.includes(this.act.kind) || this.act.kind === 'armsUp' || this.act.kind === 'clap') {
        babyBus.busyUntil = Math.max(babyBus.busyUntil, now + 600);
      }
      if (this.act.t >= this.act.dur) {
        const done = this.act.kind;
        this.act = null;
        if (done === 'bottle' || done === 'biscuit') this.start('afterMeal');
      }
    }
    if (this.bubble) {
      this.bubble.t += dt;
      if (this.bubble.kind === 'photo' && this.act?.kind === 'photos') {
        this.bubble.photo = this.photoShow[Math.min(this.photoShow.length - 1, Math.floor(this.act.t / 3.4))] ?? 0;
      }
      if (this.bubble.t >= this.bubble.dur) this.bubble = null;
    }

    // crocodile: chomps at a cursor that hangs around its snout; growls while the baby cries
    const jaw = this.spec.jaw;
    let jawTarget = 0;
    if (jaw) {
      const maxDeg = jaw.maxDeg ?? 26;
      this.chompCooldown = Math.max(0, this.chompCooldown - dt);
      const near =
        !!cursorLocal &&
        !asleep &&
        Math.hypot(cursorLocal[0] - (jaw.hinge[0] + jaw.tip[0]) / 2, cursorLocal[1] - (jaw.hinge[1] + jaw.tip[1]) / 2) < 95;
      this.nearSnoutFor = near ? this.nearSnoutFor + dt : 0;
      if (this.chompT < 0 && this.nearSnoutFor > 1.1 && this.chompCooldown <= 0) {
        this.chompT = 0;
        this.chompCooldown = 3.5;
      }
      if (this.chompT >= 0) {
        const prev = this.chompT;
        this.chompT += dt;
        // two bites: open-snap, open-snap
        const t = this.chompT;
        jawTarget = maxDeg * Math.max(bell(t, 0, 0.32, 0.12), bell(t, 0.5, 0.82, 0.12));
        for (const snap of [0.34, 0.84]) if (prev < snap && t >= snap) catAudio.babySfx?.('chomp');
        if (t > 1.0) this.chompT = -1;
      }
      if (crying) {
        jawTarget = Math.max(jawTarget, maxDeg * 0.7 + Math.sin(this.clock * 30) * 2);
        if (!this.growlDone) {
          this.growlDone = true;
          catAudio.babySfx?.('growl');
        }
      } else {
        this.growlDone = false;
      }
      if (this.act?.kind === 'ball') jawTarget = Math.max(jawTarget, this.ballJaw(this.act.t) * maxDeg);
    }
    this.jawNow += (jawTarget - this.jawNow) * (1 - Math.exp(-22 * dt));

    // particles
    for (const c of this.confetti) {
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.vy += 60 * dt;
      c.a += dt * 3;
    }
    this.confetti = this.confetti.filter((c) => c.y < 640);
    if (this.occasion() === 'birthday' && this.confetti.length < 18 && Math.random() < dt * 4) {
      const cols = ['#ff5a7a', '#ffd23f', '#3fc1ff', '#7ee081', '#b47cff'];
      this.confetti.push({ x: 60 + Math.random() * 500, y: -60, vx: (Math.random() - 0.5) * 30, vy: 40 + Math.random() * 30, c: cols[Math.floor(Math.random() * cols.length)], r: 4 + Math.random() * 3, a: Math.random() * 6 });
    }
    for (const c of this.crumbs) {
      c.y += c.vy * dt;
      c.vy += 400 * dt;
      c.life -= dt;
    }
    this.crumbs = this.crumbs.filter((c) => c.life > 0);
  }

  private prayerLines(): string[] {
    if (!this.place) return [tr('🕌 مش عارف إحنا في أنهي بلد', '🕌 Не знаю, где мы')];
    const pt = prayerTimes(this.place);
    const keys: PrayerKey[] = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];
    const cell = (k: PrayerKey) => `${prayerName(k)} ${hhmm(pt[k])}`;
    return [
      tr(`🕌 مواعيد الصلاة في ${placeName(this.place)}`, `🕌 Намаз: ${placeName(this.place)}`),
      `${cell(keys[0])}   ${cell(keys[1])}`,
      `${cell(keys[2])}   ${cell(keys[3])}`,
      `${cell(keys[4])}   ${cell(keys[5])}`,
    ];
  }

  /** At each adhan: a bubble with the prayer's name, and Mazen raises his hands. */
  private prayerTick(): void {
    if (!this.place) return;
    const d = new Date();
    const day = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (day !== this.prayerDay) {
      this.prayerDay = day;
      this.prayers = prayerTimes(this.place, d);
    }
    if (!this.prayers) return;
    for (const k of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as PrayerKey[]) {
      const at = this.prayers[k].getTime();
      const id = `${day}-${k}`;
      if (d.getTime() >= at && d.getTime() - at < 90 * 1000 && this.prayerSaid !== id) {
        this.prayerSaid = id;
        const asleep = this.prevSleep > 0.45;
        if (!asleep && this.canInterrupt('pray')) this.start('pray');
        this.say([tr('🕌 الله أكبر', '🕌 Аллаху Акбар'), tr(`أذان ${prayerName(k)}`, `Азан: ${prayerName(k)}`)], 8);
        babyBus.busyUntil = Math.max(babyBus.busyUntil, performance.now() + 2000);
      }
    }
  }

  private weatherParticles(dt: number, kind: string): void {
    const want = kind === 'snow' ? 26 : kind === 'rain' || kind === 'storm' ? 30 : 0;
    for (const f of this.flakes) {
      f.y += f.v * dt;
      f.x += (kind === 'snow' ? Math.sin(this.clock * 1.5 + f.ph) * 14 : -20) * dt;
    }
    this.flakes = this.flakes.filter((f) => f.y < 560);
    if (this.flakes.length < want && Math.random() < dt * (kind === 'snow' ? 6 : 14)) {
      this.flakes.push({
        x: 20 + Math.random() * 580,
        y: -10,
        v: kind === 'snow' ? 35 + Math.random() * 25 : 330 + Math.random() * 90,
        r: kind === 'snow' ? 3 + Math.random() * 3.5 : 1.6,
        ph: Math.random() * 6,
      });
    }
    if (!want && this.flakes.length > 40) this.flakes.length = 0;
  }

  /** timed sound effects inside activities */
  private actEffects(t0: number, t1: number): void {
    const act = this.act!;
    const crossed = (x: number) => t0 < x && t1 >= x;
    if (act.kind === 'sneeze' && crossed(0.95)) catAudio.babySfx?.('sneeze');
    if ((act.kind === 'bottle' || act.kind === 'water') && t1 > 1 && t1 < act.dur - 1 && t1 - this.lastGulp > 1.3) {
      this.lastGulp = t1;
      catAudio.babySfx?.('gulp');
    }
    if ((act.kind === 'bottle' || act.kind === 'water') && t0 === 0) this.lastGulp = 0;
    if (act.kind === 'biscuit') {
      for (let k = 0; k < 5; k++) {
        if (crossed(0.9 + k * 1.6)) {
          catAudio.babySfx?.('crunch');
          for (let i = 0; i < 4; i++) this.crumbs.push({ x: 300 + Math.random() * 30, y: 335, vy: -30 - Math.random() * 40, life: 0.8 });
        }
      }
    }
    if (act.kind === 'rattle') {
      const dir = Math.sign(Math.sin(t1 * Math.PI * 2 * 3.2));
      if (dir !== this.lastRattleDir && t1 > 0.4 && t1 < act.dur - 0.5) catAudio.babySfx?.('rattle');
      this.lastRattleDir = dir;
    }
    if (act.kind === 'clap') {
      for (let k = 0; k < 5; k++) if (crossed(0.35 + k * 0.42)) catAudio.babySfx?.('clap');
    }
    if (act.kind === 'ball') {
      for (let v = 0; v < 4; v++) {
        const b = v * 2.4;
        if (crossed(b + 0.32)) catAudio.babySfx?.('pop');
        if (crossed(b + 1.15)) catAudio.babySfx?.('chomp');
        if (crossed(b + 2.25)) catAudio.babySfx?.('bounce');
      }
      if (crossed(2.3)) catAudio.playGiggle?.(1.4);
      if (crossed(7.1)) catAudio.playGiggle?.(1.4);
    }
  }

  // ---------------------------------------------------------------- outputs
  busy(): boolean {
    return !!this.act && this.act.kind !== 'listen';
  }

  /** the pacifier comes out while eating, playing, reacting */
  pacifierOut(): boolean {
    return !!this.act && !['listen', 'photos', 'yawn'].includes(this.act.kind);
  }

  wantsFrames(): boolean {
    return !!this.act || !!this.bubble || this.chompT >= 0 || this.jawNow > 0.3 || this.confetti.length > 0 || this.flakes.length > 0;
  }

  face(): LifeFace {
    const a = this.act;
    if (!a) return null;
    const t = a.t;
    switch (a.kind) {
      case 'rubEyes':
        return 'sleepy';
      case 'yawn':
        return t > 0.3 && t < 2.2 ? 'yawn' : 'sleepy';
      case 'frown':
        return 'frown';
      case 'bottle':
      case 'water':
        return t > 0.7 && t < a.dur - 0.6 ? 'suck' : 'happy';
      case 'pray':
        return null;
      case 'papa': {
        // lips together on each "p", open on each "a"
        const env = this.spec?.voices?.papa?.env ?? [];
        const v = env[Math.floor((t - 0.05) / 0.05)] ?? 0;
        return v > 0.22 ? 'ahh' : t < env.length * 0.05 ? 'suck' : 'happy';
      }
      case 'biscuit': {
        const c = (t - 0.2) % 1.6;
        if (t < 0.2) return null;
        if (c > 0.5 && c < 0.75) return 'bite';
        return c > 0.75 ? 'chew' : null;
      }
      case 'sneeze':
        return t < 0.95 ? 'ahh' : 'choo';
      case 'startle':
        return t < 0.45 ? 'surprised' : 'happy';
      case 'armsUp':
      case 'clap':
      case 'rattle':
      case 'photos':
      case 'afterMeal':
        return 'happy';
      case 'ball': {
        const v = t % 2.4;
        return v > 1.0 && v < 1.6 ? 'surprised' : 'happy';
      }
      default:
        return null;
    }
  }

  /** Extra body motion: lift (px of 620 canvas), rotation (rad) and scale. */
  body(): { dy: number; rot: number; scale: number } {
    const a = this.act;
    if (!a) return { dy: 0, rot: 0, scale: 1 };
    const t = a.t;
    switch (a.kind) {
      case 'armsUp': {
        // his name: bouncing with joy and wiggling side to side
        const k = bell(t, 0, a.dur, 0.3);
        return { dy: -Math.abs(Math.sin(t * Math.PI * 2.4)) * 16 * k, rot: Math.sin(t * Math.PI * 2 * 1.2) * 0.07 * k, scale: 1 + 0.02 * k };
      }
      case 'clap':
        return { dy: -Math.abs(Math.sin(t * Math.PI * 2.4)) * 5, rot: 0, scale: 1 };
      case 'listen':
        return { dy: 0, rot: -0.09 * bell(t, 0, a.dur, 0.35), scale: 1 };
      case 'papa':
        return { dy: -4 * bell(t, 0, a.dur, 0.3), rot: 0.04 * bell(t, 0, a.dur, 0.3), scale: 1 + 0.02 * bell(t, 0, a.dur, 0.3) };
      case 'startle':
        return { dy: t < 0.4 ? -14 * Math.sin((t / 0.4) * Math.PI) : 0, rot: 0, scale: 1 + (t < 0.4 ? 0.02 : 0) };
      case 'yawn':
        return { dy: 0, rot: 0.05 * bell(t, 0.3, 2.2, 0.4), scale: 1 + 0.015 * bell(t, 0.3, 2.2, 0.4) };
      case 'sneeze':
        return t < 0.95
          ? { dy: 0, rot: 0.06 * ease(t / 0.95), scale: 1 }
          : { dy: 8 * Math.exp(-(t - 0.95) * 6), rot: -0.07 * Math.exp(-(t - 0.95) * 5), scale: 1 };
      case 'fuss':
        return { dy: 0, rot: Math.sin(t * 9) * 0.02, scale: 1 };
      case 'rattle':
        return { dy: -Math.abs(Math.sin(t * Math.PI * 3.2)) * 3, rot: Math.sin(t * Math.PI * 3.2) * 0.02, scale: 1 };
      case 'ball':
      case 'afterMeal':
        return { dy: -Math.abs(Math.sin(t * Math.PI * 2)) * 3, rot: 0, scale: 1 };
      default:
        return { dy: 0, rot: 0, scale: 1 };
    }
  }

  // ball volley timing (2.4 s per volley, 4 volleys): returns ball position and which hand hits
  private ballAt(t: number): { p: P; hidden: boolean; hand: 'L' | 'R'; hit: number } {
    const v = Math.floor(t / 2.4);
    const u = t - v * 2.4;
    const hand: 'L' | 'R' = v % 2 === 0 ? 'R' : 'L';
    const rest: P = hand === 'R' ? [338, 498] : [272, 498];
    const mouth: P = this.spec?.jaw ? [568, 383] : [560, 380];
    if (u < 0.35) return { p: rest, hidden: false, hand, hit: bell(u, 0.05, 0.35, 0.1) };
    if (u < 1.1) return { p: arc(rest, mouth, (u - 0.35) / 0.75, 150), hidden: false, hand, hit: 0 };
    if (u < 1.5) return { p: mouth, hidden: u > 1.15 && u < 1.36, hand, hit: 0 };
    if (u < 2.25) {
      const back: P = v % 2 === 0 ? [272, 498] : [338, 498];
      return { p: arc(mouth, back, (u - 1.5) / 0.75, 130), hidden: false, hand, hit: 0 };
    }
    return { p: v % 2 === 0 ? [272, 498] : [338, 498], hidden: false, hand, hit: 0 };
  }
  private ballJaw(t: number): number {
    const u = t % 2.4;
    if (t > 9.6) return 0;
    return Math.max(bell(u, 0.85, 1.15, 0.12), bell(u, 1.34, 1.6, 0.1));
  }

  /** Hand targets (620-canvas px) for the arms; w = how strongly they override the keyboard/mouse pose.
   *  Every pose keeps the forearm within about 80 degrees of hanging down, which is what the art supports. */
  arms(): { w: number; L: P | null; R: P | null } {
    const a = this.act;
    if (!a || !this.spec) return { w: 0, L: null, R: null };
    const ar = this.spec.arms ?? { pl: [206, 389] as P, pr: [404, 389] as P, len: 128 };
    const t = a.t;
    const env = bell(t, 0, a.dur, 0.3);
    const both = (degL: number, degR: number, len = ar.len) => ({ w: env, L: polar(ar.pl, degL, len, 'L'), R: polar(ar.pr, degR, len, 'R') });
    switch (a.kind) {
      case 'rubEyes': {
        // waking up: a big stretch, arms out to the sides, then relax
        const s = bell(t, 0.1, 1.7, 0.45);
        return { w: env, L: polar(ar.pl, -70 * s, ar.len * (1 + 0.08 * s), 'L'), R: polar(ar.pr, -70 * s, ar.len * (1 + 0.08 * s), 'R') };
      }
      case 'armsUp': {
        // excited flapping when he hears his name
        const f = Math.sin(t * Math.PI * 2 * 2.6);
        return both(-48 - 22 * f, -48 + 22 * f);
      }
      case 'clap': {
        const open = (Math.cos(t * Math.PI * 2 * 2.4) + 1) / 2; // 0 = hands together
        return both(58 - 26 * open, 58 - 26 * open, 120);
      }
      case 'bottle':
      case 'water': {
        const b = this.bottlePose(t, a.dur);
        return { w: env, L: b.handL, R: b.handR };
      }
      case 'pray': {
        // du'a: both hands raised in front of the chest, a little apart
        const lift = bell(t, 0, a.dur, 0.6);
        return both(30 + 18 * lift, 30 + 18 * lift, ar.len * (1 - 0.1 * lift));
      }
      case 'biscuit': {
        const c = Math.max(0, (t - 0.2) % 1.6);
        const up = t < 0.2 ? 0 : bell(c, 0.2, 0.75, 0.25);
        return { w: env, L: null, R: polar(ar.pr, 52 + 26 * up, ar.len * 0.95, 'R') };
      }
      case 'rattle': {
        const shake = Math.sin(t * Math.PI * 2 * 3.2);
        return { w: env, L: null, R: polar(ar.pr, -42 + 14 * shake, ar.len, 'R') };
      }
      case 'ball': {
        const b = this.ballAt(t);
        const tgt: P = [b.p[0], b.p[1] - 4];
        if (b.hit > 0.01) return { w: env, L: b.hand === 'L' ? tgt : null, R: b.hand === 'R' ? tgt : null };
        return { w: 0, L: null, R: null };
      }
      default:
        return { w: 0, L: null, R: null };
    }
  }

  /** Upright bottle: nipple in the mouth, both hands holding its lower part in front of the chest. */
  private bottlePose(t: number, dur = DUR.bottle): { top: P; handL: P; handR: P; amount: number } {
    const f = this.spec!.face;
    const ar = this.spec!.arms ?? { pl: [206, 389] as P, pr: [404, 389] as P, len: 128 };
    const inT = ease(t / 0.8);
    const outT = ease((t - (dur - 0.7)) / 0.7);
    const away = (1 - inT + outT) * 110;
    const suck = t > 0.8 ? Math.sin(t * Math.PI * 2 * 1.6) * 1.8 : 0;
    const top: P = [f.mouth[0], f.mouth[1] - 2 + away + suck];
    // hands hold the lower half of the bottle
    const hy = top[1] + 102;
    const reach = (pv: P, x: number) => {
      const dx = Math.abs(x - pv[0]), dy = hy - pv[1];
      const deg = clamp((Math.atan2(dx, Math.max(1, dy)) * 180) / Math.PI, 0, 80);
      return { deg, len: clamp(Math.hypot(dx, dy), ar.len * 0.85, ar.len * 1.15) };
    };
    const l = reach(ar.pl, top[0] - 16), r = reach(ar.pr, top[0] + 16);
    return {
      top,
      handL: polar(ar.pl, l.deg, l.len, 'L'),
      handR: polar(ar.pr, r.deg, r.len, 'R'),
      amount: clamp(1 - (t - 0.8) / (dur - 1.6), 0, 1),
    };
  }

  jawDeg(): number {
    return this.jawNow;
  }

  // ---------------------------------------------------------------- drawing (ctx is in box-local space)
  private s(box: number): number {
    return box / (this.spec?.canvas ?? 620);
  }
  private tr(ctx: CanvasRenderingContext2D, box: number): void {
    const k = this.s(box);
    ctx.translate(-box / 2, -box / 2);
    ctx.scale(k, k);
  }

  /** Crocodile mouth interior + rotated upper jaw. Call after the (clipped) base. */
  drawJaw(ctx: CanvasRenderingContext2D, box: number, jawImg: HTMLImageElement | undefined): void {
    const jaw = this.spec?.jaw;
    const deg = this.jawNow;
    if (!jaw || !jawImg || deg < 0.3) return;
    const th = (-deg * Math.PI) / 180;
    const [hx, hy] = jaw.hinge;
    const [tx, ty] = jaw.tip;
    const rot = (x: number, y: number): P => {
      const dx = x - hx;
      const dy = y - hy;
      return [hx + dx * Math.cos(th) - dy * Math.sin(th), hy + dx * Math.sin(th) + dy * Math.cos(th)];
    };
    const t1 = rot(tx + 8, ty);
    ctx.save();
    this.tr(ctx, box);
    // mouth interior
    ctx.beginPath();
    ctx.moveTo(hx - 6, hy + 2);
    ctx.lineTo(tx + 8, ty + 2);
    ctx.quadraticCurveTo(tx + 26, (ty + t1[1]) / 2, t1[0], t1[1]);
    ctx.closePath();
    ctx.fillStyle = '#7a1e2a';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.stroke();
    // tongue
    ctx.save();
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(hx + (tx - hx) * 0.55, hy + (ty - hy) * 0.55 - 2, (tx - hx) * 0.4, 11, Math.atan2(ty - hy, tx - hx), 0, Math.PI * 2);
    ctx.fillStyle = '#e8798c';
    ctx.fill();
    ctx.restore();
    // upper jaw rotated around the hinge
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(th);
    ctx.translate(-hx, -hy);
    // upper teeth hang from the jaw's lower edge
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;
    for (let k = 0; k < 4; k++) {
      const u = 0.22 + k * 0.17;
      const x = hx + (tx - hx) * u;
      const y = hy + (ty - hy) * u;
      ctx.beginPath();
      ctx.moveTo(x - 7, y - 1);
      ctx.lineTo(x + 7, y - 3);
      ctx.lineTo(x + 1, y + 11);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.drawImage(jawImg, 0, 0, this.spec?.canvas ?? 620, this.spec?.canvas ?? 620);
    ctx.restore();
    ctx.restore();
  }

  /** Clip path that hides the original (closed) upper jaw on the base layer while the mouth is open. */
  clipOutJaw(ctx: CanvasRenderingContext2D, box: number): boolean {
    const jaw = this.spec?.jaw;
    if (!jaw || this.jawNow < 0.3) return false;
    const k = this.s(box);
    ctx.beginPath();
    ctx.rect(-box * 2, -box * 2, box * 4, box * 4);
    jaw.poly.forEach(([x, y], i) => {
      const px = x * k - box / 2;
      const py = y * k - box / 2;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.clip('evenodd');
    return true;
  }

  /** Behind the baby: balloons (Eid / birthday) and the Ramadan lantern. */
  drawBehind(ctx: CanvasRenderingContext2D, box: number): void {
    const occ = this.occasion();
    if (!occ || occ === 'newyear' || occ === 'month') return;
    ctx.save();
    this.tr(ctx, box);
    if (occ === 'eid' || occ === 'birthday') {
      const cols = occ === 'eid' ? ['#2bb673', '#ffcc33', '#3fa9f5'] : ['#ff5a7a', '#ffd23f', '#3fc1ff'];
      const anchors: P[] = [[90, 300], [118, 292], [70, 286]];
      const tops: P[] = [[70, 40], [140, 10], [20, 90]];
      tops.forEach((tp, i) => {
        const sway = Math.sin(this.clock * 1.3 + i * 1.7) * 8;
        const x = tp[0] + sway;
        const y = tp[1] + Math.sin(this.clock * 1.1 + i) * 4;
        ctx.strokeStyle = '#7a6a5a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, y + 52);
        ctx.quadraticCurveTo((x + anchors[i][0]) / 2 + 10, (y + anchors[i][1]) / 2, anchors[i][0], anchors[i][1]);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(x, y, 34, 42, 0, 0, Math.PI * 2);
        ctx.fillStyle = cols[i];
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(x - 11, y - 14, 7, 12, -0.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x - 6, y + 48);
        ctx.lineTo(x + 6, y + 48);
        ctx.lineTo(x, y + 41);
        ctx.closePath();
        ctx.fillStyle = cols[i];
        ctx.fill();
        ctx.stroke();
      });
    }
    if (occ === 'ramadan') {
      // hanging lantern (fanous) + crescent
      const swing = Math.sin(this.clock * 1.4) * 0.12;
      ctx.save();
      ctx.translate(96, -30);
      ctx.rotate(swing);
      ctx.strokeStyle = '#8a6d3b';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, -60);
      ctx.lineTo(0, 40);
      ctx.stroke();
      const glow = 0.55 + 0.25 * Math.sin(this.clock * 3);
      const g = ctx.createRadialGradient(0, 100, 4, 0, 100, 60);
      g.addColorStop(0, `rgba(255,214,102,${glow})`);
      g.addColorStop(1, 'rgba(255,214,102,0)');
      ctx.fillStyle = g;
      ctx.fillRect(-60, 40, 120, 120);
      ctx.fillStyle = '#c9a227';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-14, 40);
      ctx.lineTo(14, 40);
      ctx.lineTo(24, 58);
      ctx.lineTo(-24, 58);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-24, 58);
      ctx.lineTo(24, 58);
      ctx.lineTo(30, 120);
      ctx.lineTo(16, 146);
      ctx.lineTo(-16, 146);
      ctx.lineTo(-30, 120);
      ctx.closePath();
      ctx.fillStyle = '#d64545';
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = `rgba(255,236,150,${0.75 + 0.2 * Math.sin(this.clock * 3)})`;
      ctx.beginPath();
      ctx.moveTo(-12, 66);
      ctx.lineTo(12, 66);
      ctx.lineTo(16, 118);
      ctx.lineTo(0, 136);
      ctx.lineTo(-16, 118);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#c9a227';
      ctx.beginPath();
      ctx.moveTo(-16, 146);
      ctx.lineTo(16, 146);
      ctx.lineTo(0, 162);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      // crescent
      ctx.save();
      ctx.translate(548, 40);
      ctx.beginPath();
      ctx.arc(0, 0, 30, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd966';
      ctx.fill();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.arc(13, -8, 27, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  /** In front of the face: hats and confetti. */
  drawFront(ctx: CanvasRenderingContext2D, box: number): void {
    if (!this.spec) return;
    ctx.save();
    this.tr(ctx, box);
    const occ = this.occasion();
    const [hx, hy] = this.spec.face.headTop;
    const w = babyWeather.current;
    const cold = !!w && w.temp <= 3;
    if (cold) this.drawScarf(ctx);
    if (occ === 'birthday' || occ === 'month') this.drawPartyHat(ctx, hx - 10, hy + 40);
    else if (occ === 'newyear') this.drawSantaHat(ctx, hx + 4, hy + 78);
    else if (cold) this.drawBeanie(ctx, hx + 2, hy + 84);
    this.drawFlakes(ctx, weatherKind(w));
    for (const c of this.confetti) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.a);
      ctx.fillStyle = c.c;
      ctx.fillRect(-c.r, -c.r * 0.5, c.r * 2, c.r);
      ctx.restore();
    }
    ctx.restore();
  }


  private drawFlakes(ctx: CanvasRenderingContext2D, kind: string): void {
    if (!this.flakes.length) return;
    ctx.save();
    if (kind === 'snow') {
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.strokeStyle = 'rgba(120,150,190,0.6)';
      ctx.lineWidth = 1.2;
      for (const f of this.flakes) {
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else {
      ctx.strokeStyle = 'rgba(120,180,255,0.75)';
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      for (const f of this.flakes) {
        ctx.beginPath();
        ctx.moveTo(f.x, f.y);
        ctx.lineTo(f.x + 4, f.y - 18);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Knitted winter hat (cold days): same footing as the Santa hat. */
  private drawBeanie(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    // dome
    ctx.beginPath();
    ctx.moveTo(-132, 0);
    ctx.bezierCurveTo(-136, -150, 136, -150, 132, 0);
    ctx.closePath();
    ctx.fillStyle = '#3a8fd8';
    ctx.fill();
    ctx.stroke();
    // knit ribs
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 6;
    for (let i = -6; i <= 6; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 20, 4);
      ctx.quadraticCurveTo(i * 14, -60, i * 6, -120);
      ctx.stroke();
    }
    ctx.restore();
    // folded brim with a stripe
    ctx.beginPath();
    ctx.roundRect(-140, -16, 280, 38, 18);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#e94b4b';
    ctx.fillRect(-136, -2, 272, 9);
    // pompom
    ctx.beginPath();
    ctx.arc(0, -118, 24, 0, Math.PI * 2);
    ctx.fillStyle = '#ffd23f';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /** Scarf around the neck on cold days, one end hanging on his chest. */
  private drawScarf(ctx: CanvasRenderingContext2D): void {
    const [mx] = this.spec!.face.mouth;
    ctx.save();
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.fillStyle = '#e94b4b';
    // hanging end (drawn first, under the wrap)
    ctx.beginPath();
    ctx.moveTo(mx + 22, 372);
    ctx.lineTo(mx + 58, 372);
    ctx.lineTo(mx + 62, 446);
    ctx.lineTo(mx + 28, 448);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 3; i++) ctx.fillRect(mx + 27 + i * 0.6, 392 + i * 18, 33, 7);
    ctx.strokeStyle = INK;
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      ctx.moveTo(mx + 31 + k * 9, 448);
      ctx.lineTo(mx + 31 + k * 9, 458);
    }
    ctx.stroke();
    // the wrap around the neck
    ctx.beginPath();
    ctx.moveTo(mx - 74, 350);
    ctx.quadraticCurveTo(mx, 372, mx + 74, 350);
    ctx.lineTo(mx + 78, 374);
    ctx.quadraticCurveTo(mx, 398, mx - 78, 374);
    ctx.closePath();
    ctx.fillStyle = '#e94b4b';
    ctx.fill();
    ctx.stroke();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#ffffff';
    for (let i = -3; i <= 3; i++) {
      ctx.save();
      ctx.translate(mx + i * 24, 372);
      ctx.rotate(0.5);
      ctx.fillRect(-4, -30, 8, 60);
      ctx.restore();
    }
    ctx.restore();
    ctx.restore();
  }

  private drawPartyHat(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.22);
    ctx.beginPath();
    ctx.moveTo(-52, 0);
    ctx.lineTo(52, 0);
    ctx.lineTo(0, -128);
    ctx.closePath();
    ctx.fillStyle = '#3fc1ff';
    ctx.fill();
    ctx.save();
    ctx.clip();
    const cols = ['#ff5a7a', '#ffd23f'];
    for (let k = 0; k < 6; k++) {
      ctx.fillStyle = cols[k % 2];
      ctx.beginPath();
      ctx.moveTo(-70, -10 - k * 24);
      ctx.lineTo(70, -24 - k * 24);
      ctx.lineTo(70, -12 - k * 24);
      ctx.lineTo(-70, 2 - k * 24);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(-52, 0);
    ctx.lineTo(52, 0);
    ctx.lineTo(0, -128);
    ctx.closePath();
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -132, 15, 0, Math.PI * 2);
    ctx.fillStyle = '#ffd23f';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawSantaHat(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.save();
    ctx.translate(x, y);
    // floppy red cone to the right with a pompom
    ctx.beginPath();
    ctx.moveTo(-118, 8);
    ctx.quadraticCurveTo(-90, -110, 30, -116);
    ctx.quadraticCurveTo(120, -110, 150, -40);
    ctx.quadraticCurveTo(110, -60, 96, -30);
    ctx.lineTo(118, 8);
    ctx.closePath();
    ctx.fillStyle = '#d7263d';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(152, -32, 20, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.stroke();
    // fur band
    ctx.beginPath();
    ctx.roundRect(-122, -6, 244, 34, 17);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /** In front of the keyboard and hands: bottle, biscuit, rattle, ball, crumbs; then bubbles. */
  drawProps(ctx: CanvasRenderingContext2D, box: number): void {
    if (!this.spec) return;
    ctx.save();
    this.tr(ctx, box);
    const a = this.act;
    if (a?.kind === 'biscuit') this.drawBiscuit(ctx, a.t);
    if (a?.kind === 'ball' && a.t < 9.6) {
      const b = this.ballAt(a.t);
      if (!b.hidden) this.drawBall(ctx, b.p, a.t);
    }
    ctx.fillStyle = '#d9a35b';
    for (const c of this.crumbs) {
      ctx.globalAlpha = clamp(c.life * 2, 0, 1);
      ctx.fillRect(c.x, c.y, 4, 4);
    }
    ctx.globalAlpha = 1;
    this.drawBubble(ctx);
    ctx.restore();
  }

  /** Things held in the hands (bottle, rattle): drawn before the paws so the hands sit on top of them. */
  drawHeldProps(ctx: CanvasRenderingContext2D, box: number): void {
    if (!this.spec) return;
    const a = this.act;
    if (a?.kind !== 'bottle' && a?.kind !== 'rattle' && a?.kind !== 'water') return;
    ctx.save();
    this.tr(ctx, box);
    if (a.kind === 'bottle' || a.kind === 'water') this.drawBottle(ctx, a.t, a.dur, a.kind === 'water');
    else this.drawRattle(ctx, a.t);
    ctx.restore();
  }

  private drawBottle(ctx: CanvasRenderingContext2D, t: number, dur = DUR.bottle, water = false): void {
    const b = this.bottlePose(t, dur);
    ctx.save();
    ctx.translate(b.top[0], b.top[1]);
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    // nipple (in the mouth)
    ctx.beginPath();
    ctx.moveTo(-9, 22);
    ctx.quadraticCurveTo(-8, 2, 0, 0);
    ctx.quadraticCurveTo(8, 2, 9, 22);
    ctx.closePath();
    ctx.fillStyle = '#f2c48d';
    ctx.fill();
    ctx.stroke();
    // collar
    ctx.beginPath();
    ctx.roundRect(-24, 20, 48, 18, 6);
    ctx.fillStyle = water ? '#7ee081' : '#7ec8f0';
    ctx.fill();
    ctx.stroke();
    // body with milk
    ctx.beginPath();
    ctx.roundRect(-22, 36, 44, 104, 14);
    ctx.fillStyle = 'rgba(235,245,255,0.97)';
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = water ? '#9fd8ff' : '#fffdf2';
    const top = 36 + 104 * (1 - b.amount);
    ctx.fillRect(-24, top, 48, 140 - top);
    ctx.restore();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(61,42,16,0.45)';
    ctx.lineWidth = 2;
    for (let k = 1; k < 4; k++) {
      ctx.beginPath();
      ctx.moveTo(-22, 36 + k * 26);
      ctx.lineTo(-12, 36 + k * 26);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.ellipse(10, 70, 4, 18, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fill();
    ctx.restore();
  }

  private drawBiscuit(ctx: CanvasRenderingContext2D, t: number): void {
    const h = this.arms().R;
    if (!h) return;
    const bites = clamp(Math.floor((t - 0.2 + 0.85) / 1.6), 0, 5);
    if (!this.biscuitCanvas) {
      this.biscuitCanvas = document.createElement('canvas');
      this.biscuitCanvas.width = 110;
      this.biscuitCanvas.height = 60;
    }
    const oc = this.biscuitCanvas;
    const g = oc.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, 110, 60);
    g.translate(6, 30);
    this.paintBiscuit(g, bites);
    const m = this.spec!.face.mouth;
    const ang = Math.atan2(m[1] + 8 - h[1], m[0] + 6 - h[0]);
    ctx.save();
    ctx.translate(h[0] - 6, h[1] - 10);
    ctx.rotate(ang);
    ctx.drawImage(oc, -6, -30);
    ctx.restore();
  }

  private biscuitCanvas: HTMLCanvasElement | null = null;

  private paintBiscuit(ctx: CanvasRenderingContext2D, bites: number): void {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, -13, 96, 26, 12);
    ctx.fillStyle = '#e0a860';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = '#b97a35';
    for (const [x, y] of [[18, -4], [34, 5], [50, -5], [66, 4], [80, -3]]) {
      ctx.beginPath();
      ctx.arc(x, y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    // bites taken out of the far (mouth) end
    ctx.globalCompositeOperation = 'destination-out';
    for (let k = 0; k < bites; k++) {
      ctx.beginPath();
      ctx.arc(100 - k * 9, k % 2 ? 9 : -9, 11, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawRattle(ctx: CanvasRenderingContext2D, t: number): void {
    const h = this.arms().R;
    if (!h) return;
    ctx.save();
    // the fist closes around the bottom of the handle; the rattle stands up out of it
    ctx.translate(h[0] + 2, h[1] + 16);
    ctx.rotate(0.18 + Math.sin(t * Math.PI * 2 * 3.2) * 0.32);
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.beginPath();
    ctx.roundRect(-6, -62, 12, 58, 6);
    ctx.fillStyle = '#ffd23f';
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -84, 25, 0, Math.PI * 2);
    ctx.fillStyle = '#ff7aa8';
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, -84, 25, 8, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-9, -94, 6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fill();
    ctx.restore();
  }

  private drawBall(ctx: CanvasRenderingContext2D, p: P, t: number): void {
    ctx.save();
    ctx.translate(p[0], p[1] - 18);
    ctx.rotate(t * 5);
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.save();
    ctx.clip();
    const cols = ['#ff5a5a', '#3fa9f5', '#ffd23f'];
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = cols[k];
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 24, (k * 2 * Math.PI) / 3, (k * 2 * Math.PI) / 3 + 1.1);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = INK;
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawBubble(ctx: CanvasRenderingContext2D): void {
    const b = this.bubble;
    if (!b) return;
    const fade = bell(b.t, 0, b.dur, 0.25);
    if (fade < 0.01) return;
    ctx.save();
    ctx.globalAlpha = fade;
    const pop = 0.85 + 0.15 * ease(b.t / 0.25);
    if (b.kind === 'photo') {
      const img = this.photoImgs[b.photo ?? 0];
      const cx = 520;
      const cy = 110;
      const r = 78;
      ctx.translate(cx, cy);
      ctx.scale(pop, pop);
      // thought dots toward the head
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      for (const [x, y, rr] of [[-74, 82, 9], [-96, 104, 6]] as const) {
        ctx.beginPath();
        ctx.arc(x, y, rr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, r + 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.stroke();
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.clip();
        const s = Math.max((2 * r) / img.naturalWidth, (2 * r) / img.naturalHeight);
        ctx.drawImage(img, (-img.naturalWidth * s) / 2, (-img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
        ctx.restore();
      }
      // hearts
      ctx.fillStyle = '#ff5a7a';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText('♥', r - 6, -r + 18 - Math.sin(b.t * 4) * 4);
    } else {
      let lines = b.lines;
      if (b.kind === 'age') {
        const al = this.spec?.born ? ageLines(this.spec.born) : [];
        lines = al.length ? [tr('🎂 عمر مازن', '🎂 Возраст Мазена'), ...al] : ['🎂'];
      }
      const fs = b.kind === 'stats' ? 30 : 32;

      ctx.font = `bold ${fs}px "Segoe UI", "Noto Naskh Arabic", Tahoma, sans-serif`;
      ctx.direction = babyBus.lang === 'ru' ? 'ltr' : 'rtl';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let w = 0;
      for (const l of lines) w = Math.max(w, ctx.measureText(l).width);
      const lh = fs * 1.35;
      const bw = w + 56;
      const bh = lines.length * lh + 30;
      const cx = 305;
      const occ = this.occasion();
      const hatLift = occ === 'birthday' || occ === 'month' ? 90 : occ === 'newyear' ? 30 : 0;
      const cy = (this.spec?.face.headTop[1] ?? 60) - bh / 2 - 6 - hatLift;
      ctx.translate(cx, cy);
      ctx.scale(pop, pop);
      ctx.beginPath();
      ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 26);
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-14, bh / 2 - 2);
      ctx.lineTo(14, bh / 2 - 2);
      ctx.lineTo(0, bh / 2 + 20);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.fill();
      ctx.stroke();
      ctx.fillRect(-12, bh / 2 - 6, 24, 6);
      ctx.fillStyle = '#3d2a10';
      lines.forEach((l, i) => {
        ctx.font = `${i === 0 && b.kind !== 'text' ? 'bold ' : ''}${fs}px "Segoe UI", "Noto Naskh Arabic", Tahoma, sans-serif`;
        ctx.fillText(l, 0, -bh / 2 + 15 + lh * (i + 0.5));
      });
    }
    ctx.restore();
  }
}

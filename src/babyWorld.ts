// The world around the baby: where the device is (from its time zone), today's prayer times and the
// current weather. Prayer times are computed locally (no network); the weather comes from Open-Meteo
// (free, no key) every 30 minutes and is simply absent when there is no internet.

import { babyBus } from './babyBus';

const tr = (ar: string, ru: string) => (babyBus.lang === 'ru' ? ru : ar);

export interface Place {
  name: string;
  nameRu?: string;
  lat: number;
  lng: number;
  /** twilight angles for Fajr / Isha */
  fajr: number;
  isha: number;
}

const PLACES: Record<string, Place> = {
  'Africa/Cairo': { name: 'القاهرة', nameRu: 'Каир', lat: 30.0444, lng: 31.2357, fajr: 19.5, isha: 17.5 },
  'Asia/Yekaterinburg': { name: 'خانتي مانسيسك', nameRu: 'Ханты-Мансийск', lat: 61.0042, lng: 69.0019, fajr: 16, isha: 15 },
};

export function devicePlace(override?: Partial<Place> | null): Place | null {
  if (override && typeof override.lat === 'number' && typeof override.lng === 'number') {
    return { name: override.name ?? '', lat: override.lat, lng: override.lng, fajr: override.fajr ?? 18, isha: override.isha ?? 17 };
  }
  let tz = '';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    /* */
  }
  return PLACES[tz] ?? null;
}

// ------------------------------------------------------------------ prayer times
export type PrayerKey = 'fajr' | 'sunrise' | 'dhuhr' | 'asr' | 'maghrib' | 'isha';
const PRAYER_AR: Record<PrayerKey, string> = {
  fajr: 'الفجر',
  sunrise: 'الشروق',
  dhuhr: 'الظهر',
  asr: 'العصر',
  maghrib: 'المغرب',
  isha: 'العشاء',
};
const PRAYER_RU: Record<PrayerKey, string> = {
  fajr: 'Фаджр',
  sunrise: 'Восход',
  dhuhr: 'Зухр',
  asr: 'Аср',
  maghrib: 'Магриб',
  isha: 'Иша',
};
export function prayerName(k: PrayerKey): string {
  return babyBus.lang === 'ru' ? PRAYER_RU[k] : PRAYER_AR[k];
}
export function placeName(p: Place | null): string {
  if (!p) return '';
  return babyBus.lang === 'ru' ? p.nameRu ?? p.name : p.name;
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const fix = (a: number, b: number) => {
  const r = a - b * Math.floor(a / b);
  return r < 0 ? r + b : r;
};

/** Sun declination and equation of time (hours) for a Julian date. */
function sunPosition(jd: number): { decl: number; eqt: number } {
  const D = jd - 2451545.0;
  const g = fix(357.529 + 0.98560028 * D, 360);
  const q = fix(280.459 + 0.98564736 * D, 360);
  const L = fix(q + 1.915 * Math.sin(rad(g)) + 0.02 * Math.sin(rad(2 * g)), 360);
  const e = 23.439 - 0.00000036 * D;
  const RA = deg(Math.atan2(Math.cos(rad(e)) * Math.sin(rad(L)), Math.cos(rad(L)))) / 15;
  const eqt = q / 15 - fix(RA, 24);
  const decl = deg(Math.asin(Math.sin(rad(e)) * Math.sin(rad(L))));
  return { decl, eqt };
}

/**
 * Prayer times for the local calendar day containing `day`, as Date objects.
 * Computed in UTC from the place's longitude, so the device's own clock and DST shift them correctly.
 * At high latitudes (summer nights in Khanty-Mansiysk) Fajr/Isha use the angle-based night portion.
 */
export function prayerTimes(place: Place, day = new Date()): Record<PrayerKey, Date> {
  const y = day.getFullYear(), m = day.getMonth() + 1, d = day.getDate();
  // Julian date at 0h UT of that calendar date, nudged by longitude to local noon
  const A = Math.floor((14 - m) / 12);
  const yy = y + 4800 - A, mm = m + 12 * A - 3;
  const jdn = d + Math.floor((153 * mm + 2) / 5) + 365 * yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
  const jd0 = jdn - 0.5 - place.lng / 360;

  const midDay = (t: number) => fix(12 - sunPosition(jd0 + t / 24).eqt, 24);
  const angleTime = (angle: number, t: number, ccw: boolean) => {
    const { decl } = sunPosition(jd0 + t / 24);
    const noon = midDay(t);
    const c = (-Math.sin(rad(angle)) - Math.sin(rad(decl)) * Math.sin(rad(place.lat))) / (Math.cos(rad(decl)) * Math.cos(rad(place.lat)));
    if (c < -1 || c > 1) return NaN;
    const T = deg(Math.acos(c)) / 15;
    return noon + (ccw ? -T : T);
  };
  const asrTime = (t: number) => {
    const { decl } = sunPosition(jd0 + t / 24);
    const angle = -deg(Math.atan(1 / (1 + Math.tan(rad(Math.abs(place.lat - decl))))));
    return angleTime(angle, t, false);
  };

  // local-solar-time hours (0..24), refined twice
  let t = { fajr: 5, sunrise: 6, dhuhr: 12, asr: 13, maghrib: 18, isha: 18 };
  for (let it = 0; it < 2; it++) {
    t = {
      fajr: angleTime(place.fajr, t.fajr, true),
      sunrise: angleTime(0.833, t.sunrise, true),
      dhuhr: midDay(t.dhuhr),
      asr: asrTime(t.asr),
      maghrib: angleTime(0.833, t.maghrib, false),
      isha: angleTime(place.isha, t.isha, false),
    };
    for (const k of Object.keys(t) as (keyof typeof t)[]) if (isNaN(t[k])) t[k] = k === 'fajr' ? 5 : k === 'isha' ? 18 : 12;
  }
  // recompute the raw values once more to know which ones really failed
  const raw = {
    fajr: angleTime(place.fajr, t.fajr, true),
    sunrise: angleTime(0.833, t.sunrise, true),
    maghrib: angleTime(0.833, t.maghrib, false),
    isha: angleTime(place.isha, t.isha, false),
  };
  let sunrise = raw.sunrise, maghrib = raw.maghrib;
  if (isNaN(sunrise) || isNaN(maghrib)) {
    // polar day/night: fall back to 6:00 / 18:00 solar
    sunrise = 6;
    maghrib = 18;
  }
  const night = 24 - (maghrib - sunrise);
  let fajr = raw.fajr, isha = raw.isha;
  const fajrMax = night * (place.fajr / 60), ishaMax = night * (place.isha / 60);
  if (isNaN(fajr) || sunrise - fajr > fajrMax) fajr = sunrise - fajrMax;
  if (isNaN(isha) || isha - maghrib > ishaMax) isha = maghrib + ishaMax;

  // a couple of minutes of precaution after noon and sunset, as the printed timetables do
  const hours: Record<PrayerKey, number> = { fajr, sunrise, dhuhr: t.dhuhr + 1 / 60, asr: t.asr, maghrib: maghrib + 2 / 60, isha };
  const out = {} as Record<PrayerKey, Date>;
  for (const k of Object.keys(hours) as PrayerKey[]) {
    // solar hours are UTC hours of the date shifted by longitude: utc = solar - lng/15
    const utcH = hours[k] - place.lng / 15;
    const ms = Date.UTC(y, m - 1, d) + Math.round(utcH * 3600) * 1000;
    out[k] = new Date(Math.round(ms / 60000) * 60000);
  }
  return out;
}

export function hhmm(d: Date): string {
  const h = d.getHours(), m = d.getMinutes();
  if (babyBus.lang === 'ru') return `${h}:${String(m).padStart(2, '0')}`;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'ص' : 'م'}`;
}

// ------------------------------------------------------------------ weather
export interface Weather {
  temp: number;
  code: number;
  isDay: boolean;
  at: number;
}

export function weatherKind(w: Weather | null): 'snow' | 'rain' | 'storm' | 'fog' | 'cloud' | 'clear' | '' {
  if (!w) return '';
  const c = w.code;
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow';
  if (c >= 95) return 'storm';
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return 'rain';
  if (c === 45 || c === 48) return 'fog';
  if (c >= 2 && c <= 3) return 'cloud';
  return 'clear';
}

export function weatherWords(w: Weather): string {
  const k = weatherKind(w);
  const ar = { snow: 'بتتلج ❄️', rain: 'بتمطر 🌧️', storm: 'رعد ⛈️', fog: 'شبورة 🌫️', cloud: 'مغيمة ☁️', clear: w.isDay ? 'شمس ☀️' : 'صافية 🌙', '': '' };
  const ru = { snow: 'снег ❄️', rain: 'дождь 🌧️', storm: 'гроза ⛈️', fog: 'туман 🌫️', cloud: 'облачно ☁️', clear: w.isDay ? 'солнечно ☀️' : 'ясно 🌙', '': '' };
  return tr(ar[k] ?? '', ru[k] ?? '');
}

class WeatherWatch {
  current: Weather | null = null;
  private busy = false;
  private lastTry = 0;
  private place: Place | null = null;

  constructor() {
    try {
      const raw = localStorage.getItem('baby-weather');
      if (raw) {
        const w = JSON.parse(raw) as Weather;
        if (Date.now() - w.at < 3 * 3600 * 1000) this.current = w;
      }
    } catch {
      /* */
    }
  }

  /** called every frame; fetches at most every 30 min (every 2 min while it keeps failing) */
  tick(place: Place | null): void {
    this.place = place;
    if (!place || this.busy) return;
    const now = Date.now();
    const fresh = this.current && now - this.current.at < 30 * 60 * 1000;
    if (fresh || now - this.lastTry < 2 * 60 * 1000) return;
    this.lastTry = now;
    this.busy = true;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lng}&current=temperature_2m,weather_code,is_day&timezone=auto`;
    fetch(url)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => {
        const c = j?.current;
        if (c && typeof c.temperature_2m === 'number') {
          this.current = { temp: c.temperature_2m, code: Number(c.weather_code) || 0, isDay: !!c.is_day, at: Date.now() };
          try {
            localStorage.setItem('baby-weather', JSON.stringify(this.current));
          } catch {
            /* */
          }
        }
      })
      .catch(() => {
        /* offline: keep the last reading until it is 3 h old */
        if (this.current && Date.now() - this.current.at > 3 * 3600 * 1000) this.current = null;
      })
      .finally(() => {
        this.busy = false;
      });
  }

  get placeName(): string {
    return placeName(this.place);
  }
}

export const babyWeather = new WeatherWatch();

// Phone runtime for the baby + crocodile pet. Uses the same sprite renderer as the PC build.
import { PlazaSprite2DRenderer } from './renderer';
import { phoneAudio, catAudio } from './audio';
import { babyBus } from './babyBus';
import { runBabyEars } from './babyEars';

declare const SPEC: any;
declare const AndroidPet: { ready(): void } | undefined;

// Logical scene (same coordinates as the PC renderer) and the part of it shown in the phone window.
const VX = 78, VY = -14, VW = 264, VH = 320;
const CAT = { catCenterX: 210, catTopY: 50, catBaseY: 280, catHeight: 210, kbCenterY: 280, kbHeight: 70 };
const KB = { x: 96, y: 239, w: 228, h: 56, rows: 3, cols: 10, r: 9 };
const sleepAfter = () => (babyBus.night ? 20 : 45); // seconds without touching → sleep (pacifier comes first, at 6 s)

const r = new PlazaSprite2DRenderer();
const canvas = document.getElementById('c') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

const st = {
  last: performance.now(),
  lastInput: performance.now(),
  petting: false, petUntil: 0, petEnergy: 0,
  boop: 0, dizzy: 0, sleep: 0,
  cursor: null as null | { x: number; y: number }, cursorUntil: 0,
  blink: 0, nextBlink: 2.5,
  lookX: 0, lookY: 0, wander: 0,
  swing: 0, swingTarget: 0, dragging: false,
  tapL: 0, tapR: 0, keyL: null as null | { x: number; y: number }, keyR: null as null | { x: number; y: number },
  keyFlash: [] as { c: number; rr: number; until: number }[],
  t: 0,
};

const now = () => performance.now() / 1000;
const toLogical = (nx: number, ny: number) => ({ x: VX + nx * VW, y: VY + ny * VH });

function onKeyboard(p: { x: number; y: number }): { c: number; rr: number } | null {
  if (p.x < KB.x || p.x > KB.x + KB.w || p.y < KB.y || p.y > KB.y + KB.h) return null;
  const c = Math.min(KB.cols - 1, Math.floor(((p.x - KB.x) / KB.w) * KB.cols));
  const rr = Math.min(KB.rows - 1, Math.floor(((p.y - KB.y) / KB.h) * KB.rows));
  return { c, rr };
}
function keyCenter(k: { c: number; rr: number }) {
  const kw = (KB.w - 12) / KB.cols, kh = (KB.h - 10) / KB.rows;
  return { x: KB.x + 6 + kw * (k.c + 0.5), y: KB.y + 5 + kh * (k.rr + 0.5) };
}

function wake(): void {
  st.lastInput = performance.now();
  phoneAudio.resume();
}
babyBus.onWake = wake;
(window as any).babyAction = (a: string) => babyBus.action(a);
(window as any).setExtraPhotos = (list: string[]) => babyBus.setExtraPhotos(Array.isArray(list) ? list : []);
(window as any).setEars = (on: boolean) => {
  babyBus.earsEnabled = !!on;
  try { localStorage.setItem('baby-ears', on ? 'on' : 'off'); } catch { /* */ }
};

// Called from Android: kind = down | pet | drag | up | tap | shake ; nx, ny = finger position in the window (0..1).
(window as any).touch = (kind: string, nx: number, ny: number, vx = 0) => {
  const wasAsleep = st.sleep > 0.5;
  wake();
  const p = toLogical(nx, ny);
  st.cursor = p; st.cursorUntil = now() + 1.2;
  if (kind === 'pet') {
    if (!wasAsleep) { st.petting = true; st.petUntil = now() + 0.45; }
  } else if (kind === 'drag') {
    st.dragging = true;
    st.swingTarget = Math.max(-1, Math.min(1, vx / 1800));
  } else if (kind === 'up') {
    st.dragging = false; st.swingTarget = 0;
  } else if (kind === 'tap') {
    if (wasAsleep) return; // first touch only wakes him up
    const k = onKeyboard(p);
    if (k) {
      const c = keyCenter(k);
      if (c.x < CAT.catCenterX) { st.keyL = c; st.tapL = 0.2; } else { st.keyR = c; st.tapR = 0.2; }
      st.keyFlash.push({ ...k, until: now() + 0.18 });
      babyBus.key(65);
    } else {
      st.boop = 1;
      phoneAudio.play('babble', true);
    }
  } else if (kind === 'shake') {
    if (phoneAudio.time('cry') === null) phoneAudio.play('cry', false);
    st.dizzy = 1;
  }
};
(window as any).setVolume = (v: number) => phoneAudio.setVolume(v);

function drawKeyboard(): void {
  ctx.fillStyle = '#d9d9df';
  ctx.beginPath(); (ctx as any).roundRect(KB.x, KB.y, KB.w, KB.h, KB.r); ctx.fill();
  const kw = (KB.w - 12) / KB.cols, kh = (KB.h - 10) / KB.rows, t = now();
  for (let rr = 0; rr < KB.rows; rr++) for (let c = 0; c < KB.cols; c++) {
    const lit = st.keyFlash.some((k) => k.c === c && k.rr === rr && k.until > t);
    ctx.fillStyle = lit ? '#bfe3ff' : '#ffffff';
    ctx.beginPath();
    (ctx as any).roundRect(KB.x + 6 + kw * c + 1.2, KB.y + 5 + kh * rr + 1.2 + (lit ? 1 : 0), kw - 2.4, kh - 2.4, 2.5);
    ctx.fill();
  }
}

function frame(): void {
  const tms = performance.now();
  const dt = Math.min(0.05, Math.max(0.001, (tms - st.last) / 1000));
  st.last = tms; st.t += dt;
  const t = now();
  const idle = (tms - st.lastInput) / 1000;

  if (st.petting && t > st.petUntil) st.petting = false;
  const k = (rate: number) => 1 - Math.exp(-rate * dt);
  st.petEnergy += ((st.petting ? 1 : 0) - st.petEnergy) * k(st.petting ? 6 : 2.5);
  phoneAudio.setLaugh(st.petEnergy > 0.3 && st.petting);
  st.boop = Math.max(0, st.boop - dt / 1.65);
  const crying = phoneAudio.time('cry');
  const cryLeft = crying === null ? 0 : phoneAudio.duration('cry') - crying;
  st.dizzy = crying !== null && cryLeft > 0.4 ? 1 : Math.max(0, st.dizzy - dt * 1.5);
  if (tms < babyBus.busyUntil) st.lastInput = Math.max(st.lastInput, tms - 1000);
  const sa = sleepAfter();
  st.sleep += ((idle > sa ? 1 : 0) - st.sleep) * k(idle > sa ? 0.8 : 6);
  st.swing += (st.swingTarget - st.swing) * k(8);
  st.tapL = Math.max(0, st.tapL - dt); st.tapR = Math.max(0, st.tapR - dt);
  if (t > st.cursorUntil) st.cursor = null;

  // blinking
  st.nextBlink -= dt;
  if (st.nextBlink <= 0) { st.blink = 0.16; st.nextBlink = 2.5 + Math.random() * 4; }
  st.blink = Math.max(0, st.blink - dt);
  // gaze: toward the finger, otherwise a slow wander
  st.wander += dt;
  let lx = Math.sin(st.wander * 0.37) * 0.35, ly = Math.sin(st.wander * 0.23) * 0.2;
  if (st.cursor) { lx = (st.cursor.x - CAT.catCenterX) / 90; ly = (st.cursor.y - 130) / 90; }
  st.lookX += (Math.max(-1, Math.min(1, lx)) - st.lookX) * k(6);
  st.lookY += (Math.max(-1, Math.min(1, ly)) - st.lookY) * k(6);

  const restL = { x: 175, y: 262 }, restR = { x: 245, y: 262 };
  const state: any = {
    dt, ...CAT,
    lookX: st.lookX, lookY: st.lookY,
    leftTapTarget: st.tapL > 0.05 ? 1 : 0, rightTapTarget: st.tapR > 0.05 ? 1 : 0,
    leftOffsetX: 0, rightOffsetX: 0, squash: 0,
    headTilt: st.petEnergy * Math.sin(st.t * 2.2) * 0.12,
    purrShift: st.petEnergy * Math.sin(st.t * 22) * 0.3,
    scruffAmount: st.dragging ? 0.6 : 0, scruffSwing: st.swing,
    petEnergy: st.petEnergy, boopAmount: st.boop, sleepAmount: st.sleep,
    blinkProgress: st.blink > 0 ? 1 : 0, privacyMode: false,
    mouseActive: false, mouseTarget: null, mouseHome: null,
    idleSec: idle, dizzyAmount: st.dizzy,
    leftPawPos: st.tapL > 0 && st.keyL ? st.keyL : restL,
    rightPawPos: st.tapR > 0 && st.keyR ? st.keyR : restR,
    cursorX: st.cursor ? st.cursor.x : null, cursorY: st.cursor ? st.cursor.y : null,
  };

  const dpr = window.devicePixelRatio || 1;
  const cw = Math.round(canvas.clientWidth * dpr), ch = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  const sc = Math.min(cw / VW, ch / VH);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  ctx.setTransform(sc, 0, 0, sc, (cw - VW * sc) / 2 - VX * sc, (ch - VH * sc) / 2 - VY * sc);
  r.renderBody(ctx, state);
  drawKeyboard();
  r.renderPaws(ctx, state);
  const calm = st.sleep > 0.9 && !r.lifeWantsFrames();
  setTimeout(() => requestAnimationFrame(frame), calm ? 60 : 0); // calmer frame rate while asleep
}

async function start(): Promise<void> {
  let ready = 0;
  r.setOnImageReady(() => ready++);
  r.setSpec(SPEC);
  const need = Object.keys(SPEC.layers).length;
  await new Promise<void>((res) => { const w = () => (ready >= need ? res() : setTimeout(w, 30)); w(); });
  try { await phoneAudio.init(); } catch (e) { console.log('audio init failed', e); }
  requestAnimationFrame(frame);
  runBabyEars(() => catAudio.isPlayingAny(), () => babyBus.earsSpec);
  try { AndroidPet?.ready(); } catch { /* not on Android */ }
}
void start();

import type { Sprite2DLayerKey, Sprite2DSpec } from './wardrobeTypes';
import { catAudio } from './audio';
import { BabyLife, type LifeFace } from './babyLife';

export interface PlazaSprite2DFrameState {
  dt: number;
  catCenterX: number;
  catTopY: number;
  catBaseY: number;
  catHeight: number;
  kbCenterY: number;
  kbHeight: number;
  lookX: number;
  lookY: number;
  leftTapTarget: number;
  rightTapTarget: number;
  leftOffsetX: number;
  rightOffsetX: number;
  squash: number;
  headTilt: number;
  purrShift: number;
  scruffAmount: number;
  scruffSwing: number;
  petEnergy: number;
  boopAmount: number;
  sleepAmount: number;
  blinkProgress: number;
  privacyMode: boolean;
  /** True while user is actively moving or clicking the desk mouse/trackpad. */
  mouseActive?: boolean;
  mouseLeftDown?: boolean;
  mouseRightDown?: boolean;
  /** Current logical canvas position of the desk mouse top (viewer-left). */
  mouseTarget?: { x: number; y: number } | null;
  /** Resting logical canvas home position of the desk mouse (for delta tracking on custom leftPawMouse layers). */
  mouseHome?: { x: number; y: number } | null;
  /** Continuous AI-companion "Thinking (思考中)" pose weight [0, 1] and phase-accumulated clock. */
  thinkAmt?: number;
  thinkPhase?: number;
  /** Seconds since the last keyboard / mouse input. */
  idleSec?: number;
  /** 0..1 while the character is dizzy from being shaken (drives the crying face). */
  dizzyAmount?: number;
  /** Live logical positions of the engine's paws (key being pressed, desk mouse, or rest). */
  leftPawPos?: { x: number; y: number };
  rightPawPos?: { x: number; y: number };
  /** Logical canvas position of the pointer, or null when unknown (touch / no pointer). */
  cursorX?: number | null;
  cursorY?: number | null;
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function approach(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

interface ComputedSpriteTransform {
  cx: number;
  cy: number;
  boxSize: number;
  sx: number;
  sy: number;
  rot: number;
  mouseDxTotal: number;
  mouseDyTotal: number;
  bodyShiftRatio: number;
  mouseMoveDx: number;
  mouseMoveDy: number;
  thinkAmt: number;
  thinkPhase: number;
}

/**
 * Desktop Canvas 2D renderer for Skin Plaza `kind: "sprite_2d"` layered characters.
 * Integrates cleanly with KuroCat's real 2D mechanical keyboard, mouse, Edge-Peek,
 * scruff drag, pet/boop/sleep/privacy modes, and strictly uses phase-accumulated timers.
 *
 * Mouse grip works in two automatic tiers:
 * 1. If the skin supplies an optional `leftPawMouse` pose layer, it switches smoothly to that
 *    layer while tracking live mouse displacement & clicks.
 * 2. Otherwise (all existing 12-slot skins), the engine automatically blends a natural body
 *    side-lean + leftPaw reach straight onto KuroCat's left-side desk mouse!
 */
export class PlazaSprite2DRenderer {
  private spec: Sprite2DSpec | null = null;
  private laughClock = 0;
  private guardClock = 0;
  private pupilX = 0;
  private pupilY = 0;
  private anger = 0;
  private reachL = 0;
  private reachR = 0;
  private keyLean = 0;
  private cryAmt = 0;
  private homeHold = 0;
  private pacAmt = 0;
  private life = new BabyLife();
  private specSig = '';
  private images = new Map<Sprite2DLayerKey, HTMLImageElement>();
  private onImageReady: (() => void) | null = null;

  // Strictly phase-accumulated animation clocks (no elapsed * dynamicFreq glitches)
  private breathPhase = 0;
  private tailPhase = 0;
  private leftTap = 0;
  private rightTap = 0;

  // Smooth mouse-grip blend & click depression states
  private mouseBlend = 0;
  private mousePress = 0;

  public setOnImageReady(cb: (() => void) | null): void {
    this.onImageReady = cb;
  }

  /** Baby skin: true while an activity / bubble / croc bite is animating (engine keeps full frame rate). */
  public lifeWantsFrames(): boolean {
    return !!this.spec?.life && this.life.wantsFrames();
  }

  public isActive(): boolean {
    return this.spec !== null;
  }

  public shouldShowKeyboard(): boolean {
    return this.spec ? this.spec.showKuroKeyboard !== false : true;
  }

  public setSpec(spec: Sprite2DSpec | null): void {
    if (!spec || !spec.layers || Object.keys(spec.layers).length === 0) {
      if (this.spec !== null) {
        this.spec = null;
        this.specSig = '';
        this.images.clear();
        this.mouseBlend = 0;
        this.mousePress = 0;
      }
      this.life.setSpec(null);
      return;
    }

    const sig = Object.entries(spec.layers)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}:${v?.assetId || ''}:${v?.dataUrl ? v.dataUrl.length : v?.url || ''}`)
      .join('|');
    this.life.setSpec(spec.life);
    if (sig === this.specSig && this.spec) {
      this.spec = spec;
      return;
    }

    this.spec = spec;
    this.specSig = sig;
    this.images.clear();

    const loadToken = sig;
    for (const [k, ref] of Object.entries(spec.layers)) {
      if (!ref) continue;
      const src = ref.dataUrl || ref.url;
      if (!src) continue;
      const img = new Image();
      if (!src.startsWith('data:')) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        if (this.specSig !== loadToken) return;
        this.images.set(k as Sprite2DLayerKey, img);
        this.onImageReady?.();
      };
      img.src = src;
    }
  }

  public clear(): void {
    this.setSpec(null);
  }

  private computeTransform(state: PlazaSprite2DFrameState): ComputedSpriteTransform {
    const dt = Math.min(0.05, Math.max(0.001, state.dt));
    const breathFreq = state.sleepAmount > 0.35 ? 1.35 : 2.35;
    const tailFreq = state.sleepAmount > 0.35 ? 1.1 : 3.0;
    this.breathPhase = (this.breathPhase + dt * breathFreq) % (Math.PI * 2);
    this.tailPhase = (this.tailPhase + dt * tailFreq) % (Math.PI * 2);

    const mouseWanted =
      Boolean(state.mouseActive) &&
      !state.privacyMode &&
      state.sleepAmount < 0.45 &&
      state.scruffAmount < 0.2;
    const clickWanted = mouseWanted && Boolean(state.mouseLeftDown || state.mouseRightDown);

    this.mouseBlend += ((mouseWanted ? 1 : 0) - this.mouseBlend) * approach(12, dt);
    if (this.mouseBlend < 0.003 && !mouseWanted) this.mouseBlend = 0;

    this.mousePress += ((clickWanted ? 1 : 0) - this.mousePress) * approach(28, dt);
    if (this.mousePress < 0.003 && !clickWanted) this.mousePress = 0;

    // Smooth snappy rise + natural spring decay for left & right paw strikes
    const riseRate = Math.min(1, dt * 36);
    const fallRate = Math.min(1, dt * 15);
    const effectiveLeftTap = mouseWanted ? 0 : state.leftTapTarget;
    this.leftTap +=
      (effectiveLeftTap - this.leftTap) * (effectiveLeftTap > this.leftTap ? riseRate : fallRate);
    this.rightTap +=
      (state.rightTapTarget - this.rightTap) * (state.rightTapTarget > this.rightTap ? riseRate : fallRate);

    const amp = this.spec?.breathAmp ?? 0.025;
    const breath = Math.sin(this.breathPhase) * amp * (1 + state.sleepAmount * 0.45);
    const typingSquash = Math.max(-0.08, Math.min(0.12, state.squash * 0.07));
    const scruffStretch = state.scruffAmount * 0.08;

    const sob = this.cryAmt > 0.05 ? Math.abs(Math.sin(this.guardClock * 9)) * 0.022 * this.cryAmt : 0;
    const sy = 1 + breath - typingSquash + scruffStretch - this.mousePress * 0.015 - sob;
    const sx = 1 - breath * 0.55 + typingSquash * 0.65 - scruffStretch * 0.55 + this.mousePress * 0.01;

    // Fit cleanly right above KuroCat's 2D mechanical keyboard so the sprite rests naturally on the desk
    // (bottom 80%..100% tucks neatly behind the 316..390 keyboard deck with zero floating gap or bottom bleed)
    const kbTop = state.kbCenterY - state.kbHeight * 0.5;
    const boxSize = Math.max(216, Math.min(268, state.catHeight * 1.18));
    const petBob = state.petEnergy > 0.05 ? -Math.abs(Math.sin(this.breathPhase * 2.4)) * 5 * state.petEnergy : 0;
    const boopLift = state.boopAmount > 0.02 ? -state.boopAmount * 7 : 0;
    const scruffLift = -state.scruffAmount * 22;

    const mouseCfg = this.spec?.mouse;
    const hasCustomMouseLayer = this.images.has('leftPawMouse');
    const bodyShiftRatio = clampNum(
      mouseCfg?.bodyShiftRatio ?? (hasCustomMouseLayer ? 0.24 : 0.36),
      0,
      0.65,
    );

    const restPawX = state.catCenterX - boxSize * 0.22;
    const restPawY = kbTop + 8;
    const mouseDxTotal = state.mouseTarget
      ? clampNum(state.mouseTarget.x - restPawX, -boxSize * 0.56, boxSize * 0.14)
      : -boxSize * 0.36;
    const mouseDyTotal = state.mouseTarget
      ? clampNum(state.mouseTarget.y - restPawY, -boxSize * 0.16, boxSize * 0.24)
      : boxSize * 0.05;

    const mouseMoveDx =
      state.mouseTarget && state.mouseHome
        ? clampNum(state.mouseTarget.x - state.mouseHome.x, -22, 22)
        : 0;
    const mouseMoveDy =
      state.mouseTarget && state.mouseHome
        ? clampNum(state.mouseTarget.y - state.mouseHome.y, -14, 14)
        : 0;

    let bodyShiftX = mouseDxTotal * bodyShiftRatio * this.mouseBlend;
    if (this.spec?.armReach) {
      // Cursor near the character (about to pet / click it) -> stay at home so the engine's hit zones match.
      const homeY = kbTop - boxSize * 0.3;
      const near =
        state.petEnergy > 0.1 ||
        (typeof state.cursorX === 'number' &&
          typeof state.cursorY === 'number' &&
          Math.abs(state.cursorX - state.catCenterX) < boxSize * 0.62 &&
          state.cursorY > homeY - boxSize * 0.62 &&
          state.cursorY < kbTop + boxSize * 0.1);
      this.homeHold += ((near ? 1 : 0) - this.homeHold) * approach(near ? 14 : 3, dt);
    }
    if (this.spec?.armReach && state.mouseTarget) {
      // Scoot the whole body toward the desk mouse so the left hand can really sit on it.
      const handX = this.spec.layers.leftPaw?.handX ?? 0.38;
      const restHandX = state.catCenterX + (handX - 0.5) * boxSize;
      const want = clampNum((state.mouseTarget.x - restHandX) * 0.82, -boxSize * 0.85, boxSize * 0.3);
      bodyShiftX = want * this.mouseBlend * (1 - this.homeHold);
    }
    if (this.spec?.armReach) {
      // Lean the whole body a little toward far keys so the reaching arm does not over-stretch.
      let want = 0;
      if (state.leftTapTarget > 0.3 && state.leftPawPos) want += state.leftPawPos.x - (state.catCenterX - boxSize * 0.12);
      if (state.rightTapTarget > 0.3 && state.rightPawPos) want += state.rightPawPos.x - (state.catCenterX + boxSize * 0.12);
      const leanK = clampNum(this.spec.armReach.lean ?? 0.32, 0, 1);
      const leanMax = boxSize * clampNum(this.spec.armReach.leanMax ?? 0.16, 0, 0.5);
      want = clampNum(want * leanK, -leanMax, leanMax) * (1 - this.mouseBlend);
      this.keyLean += (want - this.keyLean) * approach(want !== 0 ? 14 : 6, dt);
      bodyShiftX += this.keyLean;
    }
    const thinkAmt =
      !state.privacyMode && state.sleepAmount < 0.35 && state.scruffAmount < 0.15
        ? clampNum(state.thinkAmt ?? 0, 0, 1) * (1 - this.mouseBlend)
        : 0;
    const thinkPhase = state.thinkPhase ?? 0;

    const lb = this.life.body();
    const lifeK = boxSize / (this.spec?.life?.canvas ?? 620);
    const cx = state.catCenterX + state.purrShift + bodyShiftX;
    const cy =
      (this.shouldShowKeyboard() ? kbTop - boxSize * 0.26 : state.catTopY + state.catHeight * 0.52) +
      petBob +
      boopLift +
      scruffLift +
      this.mousePress * 1.5 -
      Math.sin(thinkPhase) * 1.6 * thinkAmt +
      lb.dy * lifeK;
    const sleepSway = Math.sin(this.breathPhase * 0.5) * 0.022 * clampNum(state.sleepAmount, 0, 1);
    const rot =
      sleepSway +
      state.headTilt * 0.28 +
      state.scruffSwing * 0.24 * Math.max(0.25, state.scruffAmount) +
      (this.rightTap - this.leftTap) * 0.028 -
      this.mouseBlend * (this.spec?.armReach ? 0.09 : 0.055) +
      (0.055 + Math.sin(thinkPhase) * 0.024) * thinkAmt +
      lb.rot;

    return {
      cx,
      cy,
      boxSize,
      sx: sx * lb.scale,
      sy: sy * lb.scale,
      rot,
      mouseDxTotal,
      mouseDyTotal,
      bodyShiftRatio,
      mouseMoveDx,
      mouseMoveDy,
      thinkAmt,
      thinkPhase,
    };
  }

  private drawLayer(
    ctx: CanvasRenderingContext2D,
    key: Sprite2DLayerKey,
    boxSize: number,
    extraRotDeg = 0,
    extraDx = 0,
    extraDy = 0,
  ): void {
    const img = this.images.get(key);
    const ref = this.spec?.layers[key];
    if (!img || !ref) return;
    const scale = ref.scale ?? 1;
    const px = ((ref.pivotX ?? 0.5) - 0.5) * boxSize;
    const py = ((ref.pivotY ?? 0.5) - 0.5) * boxSize;
    ctx.save();
    ctx.translate((ref.x ?? 0) * boxSize * 0.5 + extraDx + px, (ref.y ?? 0) * boxSize * 0.5 + extraDy + py);
    if (extraRotDeg) ctx.rotate((extraRotDeg * Math.PI) / 180);
    ctx.scale(scale, scale);
    ctx.drawImage(img, -boxSize / 2 - px, -boxSize / 2 - py, boxSize, boxSize);
    ctx.restore();
  }

  private lastTransform: ComputedSpriteTransform | null = null;

  private toLocal(x: number, y: number, tf: ComputedSpriteTransform): { x: number; y: number } {
    const dx = x - tf.cx;
    const dy = y - tf.cy;
    const c = Math.cos(-tf.rot);
    const s = Math.sin(-tf.rot);
    return { x: (dx * c - dy * s) / (tf.sx || 1), y: (dx * s + dy * c) / (tf.sy || 1) };
  }

  /**
   * armReach: every arm turns around its elbow pivot and stretches along itself so the hand point lands on the
   * engine's paw position (pressed key / desk mouse). Returns false when the layers lack the needed anchors.
   */
  private renderReachingPaws(ctx: CanvasRenderingContext2D, state: PlazaSprite2DFrameState, tf: ComputedSpriteTransform): boolean {
    const spec = this.spec;
    if (!spec?.armReach) return false;
    const box = tf.boxSize;
    const dt = Math.min(0.05, Math.max(0.001, state.dt));
    const maxStretch = clampNum(spec.armReach.maxStretch ?? 1.5, 1, 2.5);
    const maxRad = (clampNum(spec.armReach.maxDeg ?? 60, 5, 90) * Math.PI) / 180;
    const mouseOn = this.mouseBlend > 0.25 && this.homeHold < 0.5;
    const g = spec.life ? this.life.arms() : { w: 0, L: null, R: null };
    const lifeK = box / (spec.life?.canvas ?? 620);
    const night = !!spec.life && this.life.night && !state.privacyMode;

    const side = (
      key: 'leftPaw' | 'rightPaw',
      downKey: 'leftPawDown' | 'rightPawDown',
      tap: number,
      pos: { x: number; y: number } | undefined,
      grabsMouse: boolean,
      current: number,
      gesture: [number, number] | null,
    ): number => {
      const ref = spec.layers[key];
      const active = (tap > 0.25 || grabsMouse) && !!pos && state.sleepAmount < 0.45 && !state.privacyMode;
      const w = current + ((active ? 1 : 0) - current) * approach(active ? 22 : 9, dt);
      if (!ref || ref.handX === undefined || ref.handY === undefined) return w;
      const px = ((ref.pivotX ?? 0.5) - 0.5) * box;
      const py = ((ref.pivotY ?? 0.5) - 0.5) * box;
      const rx = (ref.handX - 0.5) * box - px;
      const ry = (ref.handY - 0.5) * box - py;
      const rLen = Math.hypot(rx, ry) || 1;
      let theta = 0;
      let stretch = 1;
      if (pos && w > 0.001) {
        const aim = grabsMouse && state.mouseTarget ? { x: state.mouseTarget.x, y: state.mouseTarget.y + 4 } : pos;
        const t = this.toLocal(aim.x, aim.y, tf);
        const tx = t.x - px;
        const ty = t.y - py + (grabsMouse ? box * 0.014 * this.mousePress : box * 0.012 * tap);
        theta = Math.atan2(ty, tx) - Math.atan2(ry, rx);
        while (theta > Math.PI) theta -= Math.PI * 2;
        while (theta < -Math.PI) theta += Math.PI * 2;
        theta = clampNum(theta, -maxRad, maxRad) * w;
        const limit = grabsMouse ? Math.max(maxStretch, 1.3) : maxStretch;
        stretch = 1 + (clampNum(Math.hypot(tx, ty) / rLen, 0.85, limit) - 1) * w;
      }
      if (gesture && g.w > 0.001) {
        // activity pose (clapping, rubbing eyes, holding the bottle...): free rotation around the elbow
        const gx = gesture[0] * lifeK - box / 2 - px;
        const gy = gesture[1] * lifeK - box / 2 - py;
        let gth = Math.atan2(gy, gx) - Math.atan2(ry, rx);
        while (gth > Math.PI) gth -= Math.PI * 2;
        while (gth < -Math.PI) gth += Math.PI * 2;
        gth = clampNum(gth, -1.45, 1.45); // the forearm art only looks right within ~80 degrees of hanging down
        const gst = clampNum(Math.hypot(gx, gy) / rLen, 0.85, 1.2);
        theta = theta * (1 - g.w) + gth * g.w;
        stretch = stretch * (1 - g.w) + gst * g.w;
      }
      const down = !grabsMouse && tap > 0.35 && g.w < 0.5;
      let useKey: Sprite2DLayerKey = down && this.images.has(downKey) ? downKey : key;
      if (night) {
        const pj = `${useKey}PJ` as Sprite2DLayerKey;
        if (this.images.has(pj)) useKey = pj;
      }
      const img = this.images.get(useKey);
      if (img) {
        const beta = Math.atan2(-rx, ry);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(theta);
        ctx.rotate(beta);
        ctx.scale(1, stretch);
        ctx.rotate(-beta);
        ctx.translate(-px, -py);
        ctx.drawImage(img, -box / 2, -box / 2, box, box);
        ctx.restore();
      }
      return w;
    };

    this.reachL = side('leftPaw', 'leftPawDown', this.leftTap, state.leftPawPos, mouseOn && g.w < 0.5, this.reachL, g.L);
    this.reachR = side('rightPaw', 'rightPawDown', this.rightTap, state.rightPawPos, false, this.reachR, g.R);
    return true;
  }

  /** Pacifier: hangs on its chain while busy; in the mouth (gently sucked) when idle or asleep. */
  private drawPacifier(ctx: CanvasRenderingContext2D, state: PlazaSprite2DFrameState, box: number, crying: boolean): void {
    const cfg = this.spec?.pacifier;
    if (!cfg || !this.images.has('pacifierHang') || !this.images.has('pacifierMouth')) return;
    const dt = Math.min(0.05, Math.max(0.001, state.dt));
    const busy =
      crying ||
      state.privacyMode ||
      state.petEnergy > 0.25 ||
      state.boopAmount > 0.1 ||
      catAudio.getBabbleTime() !== null ||
      this.mouseBlend > 0.2 ||
      this.leftTap > 0.2 ||
      this.rightTap > 0.2;
    const idle = (state.idleSec ?? 0) > (cfg.idleSec ?? 6) || state.sleepAmount > 0.45;
    const want = !busy && idle ? 1 : 0;
    this.pacAmt += (want - this.pacAmt) * approach(want ? 5 : 12, dt);
    const a = clampNum(this.pacAmt, 0, 1);
    if (a < 0.98) {
      ctx.save();
      ctx.globalAlpha = 1 - a;
      this.drawLayer(ctx, 'pacifierHang', box);
      ctx.restore();
    }
    if (a > 0.02) {
      const rate = state.sleepAmount > 0.45 ? 0.9 : 1.7;
      const suck = Math.sin(this.guardClock * Math.PI * 2 * rate);
      ctx.save();
      ctx.globalAlpha = a;
      this.drawLayer(ctx, 'pacifierMouth', box, 0, 0, suck * box * 0.0035);
      ctx.restore();
    }
  }

  /** Crying while shaken (dizzy) or while the cry recording plays. Returns true when the cry face should show. */
  private updateCry(state: PlazaSprite2DFrameState): boolean {
    if (!this.images.has('cry') || state.privacyMode) {
      this.cryAmt = 0;
      return false;
    }
    const want = (state.dizzyAmount ?? 0) > 0.12 || catAudio.getCryTime() !== null;
    const dt = Math.min(0.05, Math.max(0.001, state.dt));
    this.cryAmt += ((want ? 1 : 0) - this.cryAmt) * approach(want ? 16 : 4, dt);
    return this.cryAmt > 0.3;
  }

  private drawCry(ctx: CanvasRenderingContext2D, box: number): void {
    this.drawLayer(ctx, 'cry', box);
    const level = this.envLevel(this.spec?.cryMouth, catAudio.getCryTime(), 0.016);
    if (level < 0.4 && this.images.has('cryMouthSmall')) this.drawLayer(ctx, 'cryMouthSmall', box);
    // tears: drops slide down the cheeks and fade, two per eye, staggered
    for (const key of ['tearDropL', 'tearDropR'] as const) {
      if (!this.images.has(key)) continue;
      for (let k = 0; k < 2; k++) {
        const cyc = (this.guardClock * 1.25 + k * 0.5 + (key === 'tearDropR' ? 0.27 : 0)) % 1;
        ctx.save();
        ctx.globalAlpha = Math.min(1, (1 - cyc) * 1.6) * Math.min(1, cyc * 6);
        const side = key === 'tearDropL' ? -1 : 1;
        this.drawLayer(ctx, key, box, 0, side * cyc * box * 0.008, cyc * box * 0.07);
        ctx.restore();
      }
    }
  }

  /** Two zZ copies drifting up and fading in a loop while asleep. */
  private drawSleepZ(ctx: CanvasRenderingContext2D, box: number, sleepAmount: number): void {
    if (!this.images.has('sleepZ')) return;
    const fade = clampNum((sleepAmount - 0.45) / 0.4, 0, 1);
    for (let k = 0; k < 2; k++) {
      const cyc = (this.guardClock / 3.2 + k * 0.5) % 1;
      ctx.save();
      ctx.globalAlpha = fade * Math.sin(cyc * Math.PI);
      this.drawLayer(ctx, 'sleepZ', box, 0, box * (cyc * 0.05 - 0.035), box * (0.06 - cyc * 0.12));
      ctx.restore();
    }
  }

  /** Guardian sidekick: pupil follows the cursor; gets angry while the cursor is close to the head. */
  private drawGuard(ctx: CanvasRenderingContext2D, state: PlazaSprite2DFrameState, tf: ComputedSpriteTransform): void {
    const g = this.spec?.guard;
    if (!g) return;
    const dt = Math.min(0.05, Math.max(0.001, state.dt));
    const box = tf.boxSize;
    this.guardClock = (this.guardClock + dt) % 1000;

    // Cursor in the sprite's local (unrotated, unscaled) space, origin at the box centre.
    let local: { x: number; y: number } | null = null;
    if (typeof state.cursorX === 'number' && typeof state.cursorY === 'number') {
      const dx = state.cursorX - tf.cx;
      const dy = state.cursorY - tf.cy;
      const c = Math.cos(-tf.rot);
      const s = Math.sin(-tf.rot);
      local = { x: (dx * c - dy * s) / (tf.sx || 1), y: (dx * s + dy * c) / (tf.sy || 1) };
    }

    if (state.sleepAmount > 0.45 && this.images.has('crocSleep')) {
      this.anger = 0;
      this.drawLayer(ctx, 'crocSleep', box);
      return;
    }

    // Pupil
    const ex = (g.eyeX - 0.5) * box;
    const ey = (g.eyeY - 0.5) * box;
    let tx = clampNum(state.lookX, -1, 1) * g.travelX * box;
    let ty = clampNum(state.lookY, -1, 1) * g.travelY * box;
    if (local) {
      const vx = local.x - ex;
      const vy = local.y - ey;
      const len = Math.hypot(vx, vy);
      // Exact cursor only when it is close (the engine stops updating it far from the window); else gaze direction.
      if (len > 0.5 && len < box * 0.95) {
        const reach = Math.min(1, len / (box * 0.3));
        tx = (vx / len) * reach * g.travelX * box;
        ty = (vy / len) * reach * g.travelY * box;
      }
    }
    this.pupilX += (tx - this.pupilX) * approach(16, dt);
    this.pupilY += (ty - this.pupilY) * approach(16, dt);
    this.drawLayer(ctx, 'crocPupil', box, 0, this.pupilX, this.pupilY);

    // Anger
    let near = this.cryAmt > 0.3;
    if (!near && local && !state.privacyMode) {
      const hx = (g.headX - 0.5) * box;
      const hy = (g.headY - 0.5) * box;
      near = Math.hypot(local.x - hx, local.y - hy) < g.radius * box;
    }
    this.anger += ((near ? 1 : 0) - this.anger) * approach(near ? 7 : 2.6, dt);
    if (this.anger < 0.01) {
      this.anger = near ? this.anger : 0;
      return;
    }
    const a = clampNum(this.anger, 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    const shake = a > 0.6 ? Math.sin(this.guardClock * 47) * 0.9 : 0;
    this.drawLayer(ctx, 'crocAngry', box, 0, shake, 0);
    const bob = Math.sin(this.guardClock * 9) * 2.2;
    this.drawLayer(ctx, 'crocAngryFx', box, 0, Math.sin(this.guardClock * 23) * 1.2, bob);
    ctx.restore();
  }

  private hasMouthLayers(): boolean {
    return this.images.has('mouthWide') || this.images.has('mouthClosed');
  }

  /** Mouth-open level 0..1 from a loudness envelope at time t (seconds); playful fallback when t is unknown. */
  private envLevel(lm: { fps: number; env: number[] } | undefined, t: number | null, dt: number): number {
    if (lm && lm.env.length > 0 && lm.fps > 0 && t !== null) {
      const i = Math.min(lm.env.length - 1, Math.max(0, Math.floor(t * lm.fps)));
      return clampNum((lm.env[i] ?? 0) / 100, 0, 1);
    }
    this.laughClock = (this.laughClock + Math.min(0.05, Math.max(0, dt))) % 1000;
    return 0.5 + 0.5 * Math.sin(this.laughClock * Math.PI * 2 * 3.2);
  }

  /** closed below 0.22, the base (half-open) mouth in between, wide above 0.58. */
  private drawMouth(ctx: CanvasRenderingContext2D, boxSize: number, level: number): void {
    if (level < 0.22 && this.images.has('mouthClosed')) {
      this.drawLayer(ctx, 'mouthClosed', boxSize);
    } else if (level > 0.58 && this.images.has('mouthWide')) {
      this.drawLayer(ctx, 'mouthWide', boxSize);
    }
  }

  /** Faces asked for by the baby's activities (eating, yawning, frowning, sneezing...). */
  private drawLifeFace(ctx: CanvasRenderingContext2D, box: number, face: LifeFace, state: PlazaSprite2DFrameState): void {
    const has = (k: Sprite2DLayerKey) => this.images.has(k);
    switch (face) {
      case 'happy': {
        const gt = catAudio.getGiggleTime?.() ?? null;
        const level = gt !== null ? this.envLevel(this.spec?.laughMouth, gt, state.dt) : 1;
        if (gt !== null && level < 0.22 && has('happyClosed')) this.drawLayer(ctx, 'happyClosed', box);
        else this.drawLayer(ctx, 'happy', box);
        break;
      }
      case 'sleepy':
        this.drawLayer(ctx, 'sleep', box);
        break;
      case 'yawn':
        this.drawLayer(ctx, 'sleep', box);
        this.drawLayer(ctx, 'mouthWide', box, 0, 0, box * 0.006);
        break;
      case 'frown':
        if (has('frown')) this.drawLayer(ctx, 'frown', box);
        break;
      case 'suck':
        if (state.blinkProgress > 0.45) this.drawLayer(ctx, 'blink', box);
        this.drawLayer(ctx, 'mouthPucker', box);
        break;
      case 'chew':
        if (Math.floor(this.guardClock * 8) % 2 === 0) this.drawLayer(ctx, 'mouthClosed', box);
        else this.drawLayer(ctx, 'mouthPucker', box);
        break;
      case 'bite':
        this.drawLayer(ctx, 'mouthWide', box);
        break;
      case 'ahh':
        this.drawLayer(ctx, 'blink', box);
        this.drawLayer(ctx, 'mouthWide', box);
        break;
      case 'choo':
        if (has('happyClosed')) this.drawLayer(ctx, 'happyClosed', box);
        else this.drawLayer(ctx, 'blink', box);
        break;
      case 'surprised':
        this.drawLayer(ctx, 'mouthPucker', box);
        break;
      default:
        break;
    }
  }

  /** Layer 1 (behind keyboard): tail, base body, cursor-tracking eyes, expressions & overlay. */
  public renderBody(ctx: CanvasRenderingContext2D, state: PlazaSprite2DFrameState): void {
    if (!this.spec) return;
    if (this.spec.life) {
      // cursor in the 620-px layer canvas of the previous frame (for the crocodile's bites)
      let cur: [number, number] | null = null;
      const lt = this.lastTransform;
      if (lt && typeof state.cursorX === 'number' && typeof state.cursorY === 'number') {
        const l = this.toLocal(state.cursorX, state.cursorY, lt);
        const k = (this.spec.life.canvas ?? 620) / lt.boxSize;
        cur = [l.x * k + (this.spec.life.canvas ?? 620) / 2, l.y * k + (this.spec.life.canvas ?? 620) / 2];
      }
      this.life.update(state, cur, this.cryAmt > 0.3 && (state.dizzyAmount ?? 0) > 0.05);
    }
    const tf = this.computeTransform(state);
    this.lastTransform = tf;

    ctx.save();
    ctx.translate(tf.cx, tf.cy);
    ctx.rotate(tf.rot);
    ctx.scale(tf.sx, tf.sy);

    const life = this.spec.life ? this.life : null;
    life?.drawBehind(ctx, tf.boxSize);
    this.drawLayer(ctx, 'tail', tf.boxSize, Math.sin(this.tailPhase) * 9);
    ctx.save();
    if (life && this.images.has('crocJaw')) life.clipOutJaw(ctx, tf.boxSize);
    this.drawLayer(ctx, 'base', tf.boxSize);
    ctx.restore();
    if (life?.night && !state.privacyMode) this.drawLayer(ctx, 'pajama', tf.boxSize);
    life?.drawJaw(ctx, tf.boxSize, this.images.get('crocJaw'));
    this.drawGuard(ctx, state, tf);
    this.drawLayer(
      ctx,
      'eyes',
      tf.boxSize,
      0,
      Math.max(-1, Math.min(1, state.lookX)) * tf.boxSize * 0.02,
      Math.max(-1, Math.min(1, state.lookY)) * tf.boxSize * 0.015,
    );

    const crying = this.updateCry(state);
    if (state.privacyMode && this.images.has('privacy')) {
      this.drawLayer(ctx, 'privacy', tf.boxSize);
    } else if (crying) {
      this.drawCry(ctx, tf.boxSize);
    } else if (life && life.face()) {
      this.drawLifeFace(ctx, tf.boxSize, life.face(), state);
    } else if (state.sleepAmount > 0.45 && this.images.has('sleep')) {
      this.drawLayer(ctx, 'sleep', tf.boxSize);
      // Breathing: little "o" on the inhale, relaxed closed mouth on the exhale.
      if (this.images.has('mouthClosed') && Math.sin(this.breathPhase) < -0.15) {
        this.drawLayer(ctx, 'mouthClosed', tf.boxSize);
      }
      this.drawSleepZ(ctx, tf.boxSize, state.sleepAmount);
    } else if ((this.spec.babbleMouth || this.spec.babbleShapes) && catAudio.getBabbleTime() !== null && this.hasMouthLayers()) {
      // Funny-mouth clip (face click): eyes stay open, the mouth follows the recording.
      if (state.blinkProgress > 0.45 && this.images.has('blink')) {
        this.drawLayer(ctx, 'blink', tf.boxSize);
      }
      const bt = catAudio.getBabbleTime();
      const shapes = this.spec.babbleShapes;
      if (shapes && shapes.seq.length > 0 && shapes.fps > 0 && bt !== null) {
        const shape = shapes.seq[Math.min(shapes.seq.length - 1, Math.max(0, Math.floor(bt * shapes.fps)))] ?? 1;
        if (shape === 0 && this.images.has('mouthClosed')) {
          this.drawLayer(ctx, 'mouthClosed', tf.boxSize);
        } else if (shape === 2 && this.images.has('mouthWide')) {
          this.drawLayer(ctx, 'mouthWide', tf.boxSize);
        } else if (shape === 3 && this.images.has('mouthPucker')) {
          // pursed lips push forward a little in a slow rhythm
          this.drawLayer(ctx, 'mouthPucker', tf.boxSize, 0, 0, Math.sin(bt * Math.PI * 2 * 2.2) * tf.boxSize * 0.0025);
        }
      } else {
        this.drawMouth(ctx, tf.boxSize, this.envLevel(this.spec.babbleMouth, bt, state.dt));
      }
    } else if (state.petEnergy > 0.25 && this.spec.laughMouth && this.images.has('happy')) {
      // Laughing while petted: squinting happy face, mouth closes in the quiet gaps of the laugh loop.
      const level = this.envLevel(this.spec.laughMouth, catAudio.getPurrFileTime(), state.dt);
      if (level < 0.22 && this.images.has('happyClosed')) {
        this.drawLayer(ctx, 'happyClosed', tf.boxSize);
      } else {
        this.drawLayer(ctx, 'happy', tf.boxSize);
        if (level < 0.22 && !this.images.has('happyClosed') && this.images.has('mouthClosed')) {
          this.drawLayer(ctx, 'mouthClosed', tf.boxSize);
        }
      }
    } else if (state.petEnergy > 0.25 && this.images.has('happy')) {
      this.drawLayer(ctx, 'happy', tf.boxSize);
    } else if (state.blinkProgress > 0.45 && this.images.has('blink')) {
      this.drawLayer(ctx, 'blink', tf.boxSize);
    }

    this.drawPacifier(ctx, state, tf.boxSize, crying || !!life?.pacifierOut());
    life?.drawFront(ctx, tf.boxSize);
    this.drawLayer(ctx, 'overlay', tf.boxSize);
    ctx.restore();
  }

  /** Layer 3 (in front of keyboard): left & right paws slapping real pressed keys or gripping the desk mouse. */
  public renderPaws(ctx: CanvasRenderingContext2D, state: PlazaSprite2DFrameState): void {
    if (!this.spec) return;
    const tf = this.lastTransform ?? this.computeTransform(state);

    ctx.save();
    ctx.translate(tf.cx, tf.cy);
    ctx.rotate(tf.rot);
    ctx.scale(tf.sx, tf.sy);

    if (this.spec.life) this.life.drawHeldProps(ctx, tf.boxSize);
    if (this.spec.armReach && this.renderReachingPaws(ctx, state, tf)) {
      if (this.spec.life) this.life.drawProps(ctx, tf.boxSize);
      ctx.restore();
      return;
    }

    const strikeDrop = tf.boxSize * 0.075;
    const mb = this.mouseBlend;
    const mouseCfg = this.spec.mouse;
    const extraReachX = clampNum(mouseCfg?.reachX ?? 0, -0.6, 0.6) * tf.boxSize * 0.5;
    const extraReachY = clampNum(mouseCfg?.reachY ?? 0, -0.4, 0.4) * tf.boxSize * 0.5;
    const clickDrop = this.mousePress * tf.boxSize * 0.024;

    const swing = this.spec.armSwing === true;
    const armLen = tf.boxSize * clampNum(this.spec.armLength ?? 0.13, 0.05, 0.5);
    const paw = (key: Sprite2DLayerKey, deg: number, dx: number, dy: number): void => {
      if (!swing) {
        this.drawLayer(ctx, key, tf.boxSize, deg, dx, dy);
        return;
      }
      // Arm stays attached at the elbow: horizontal reach becomes rotation, vertical travel is kept tiny.
      const maxDeg = clampNum(this.spec?.armSwingMaxDeg ?? 22, 2, 45);
      const swingDeg = clampNum((-Math.atan2(dx, armLen) * 180) / Math.PI, -maxDeg, maxDeg);
      const safeDy = clampNum(dy, -tf.boxSize * 0.01, tf.boxSize * 0.022);
      this.drawLayer(ctx, key, tf.boxSize, deg + swingDeg, 0, safeDy);
    };

    const lpRef = this.spec.layers.leftPaw;
    if (mb > 0.25 && this.images.has('leftPawMouse')) {
      // Tier 1: Author-drawn dedicated mouse-holding paw layer with live mouse delta tracking
      const mRef = this.spec.layers.leftPawMouse;
      const baseDeg = mRef?.restDeg ?? 0;
      const clickDeg = mRef?.tapDeg ?? baseDeg - 5;
      const deg = baseDeg + (clickDeg - baseDeg) * this.mousePress;
      const followDx = swing ? tf.mouseDxTotal * (1 - tf.bodyShiftRatio) * 0.6 : tf.mouseMoveDx * 0.72 + extraReachX;
      const followDy = tf.mouseMoveDy * 0.72 + extraReachY + clickDrop;
      paw('leftPawMouse', deg, followDx, followDy);
    } else if (mb > 0.01) {
      // Tier 2: Zero-config built-in mouse reach — smoothly slides & tilts leftPaw onto the left desk mouse
      const restDeg = lpRef?.restDeg ?? 0;
      const tapDeg = lpRef?.tapDeg ?? -16;
      const keyDeg = restDeg + (tapDeg - restDeg) * this.leftTap;
      const mouseTilt = clampNum(mouseCfg?.tiltDeg ?? 14, -45, 45);
      const mouseDeg = restDeg + mouseTilt - this.mousePress * 5;
      const deg = keyDeg * (1 - mb) + mouseDeg * mb;

      const pawReachX = tf.mouseDxTotal * (1 - tf.bodyShiftRatio) + extraReachX;
      const pawReachY = tf.mouseDyTotal * 0.85 + extraReachY + clickDrop;
      const dx = state.leftOffsetX * (1 - mb) + pawReachX * mb;
      const dy = this.leftTap * strikeDrop * (1 - mb) + pawReachY * mb;
      paw('leftPaw', deg, dx, dy);
    } else if (this.leftTap > 0.35 && this.images.has('leftPawDown')) {
      paw('leftPawDown', 0, state.leftOffsetX, this.leftTap * tf.boxSize * 0.02);
    } else {
      const restDeg = lpRef?.restDeg ?? 0;
      const tapDeg = lpRef?.tapDeg ?? -16;
      const deg = restDeg + (tapDeg - restDeg) * this.leftTap;
      paw('leftPaw', deg, state.leftOffsetX, this.leftTap * strikeDrop);
    }

    const rpRef = this.spec.layers.rightPaw;
    if (this.rightTap > 0.35 && this.images.has('rightPawDown')) {
      paw('rightPawDown', 0, state.rightOffsetX, this.rightTap * tf.boxSize * 0.02);
    } else {
      const restDeg = rpRef?.restDeg ?? 0;
      const tapDeg = rpRef?.tapDeg ?? 16;
      const baseDeg = restDeg + (tapDeg - restDeg) * this.rightTap;
      const ta = tf.thinkAmt * (1 - Math.min(1, this.rightTap * 5));
      const thinkDx = -tf.boxSize * 0.045 * ta;
      const thinkDy = (-tf.boxSize * 0.115 + Math.sin(tf.thinkPhase * 2.0) * 2.0) * ta;
      const deg = baseDeg - 22 * ta;
      const dx = state.rightOffsetX * (1 - ta) + thinkDx;
      const dy = this.rightTap * strikeDrop * (1 - ta) + thinkDy;
      paw('rightPaw', deg, dx, dy);
    }

    ctx.restore();
  }

  public getCrownAnchor(): { x: number; y: number; tilt: number } {
    const tf = this.lastTransform;
    if (!tf) return { x: 196, y: 92, tilt: 0 };
    return {
      x: tf.cx,
      y: tf.cy - tf.boxSize * 0.44,
      tilt: tf.rot,
    };
  }
}

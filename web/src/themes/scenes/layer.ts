/**
 * The moving picture behind the app: one canvas, one WebGL context, at most.
 * It is behind everything (z-index -1, no pointer events) and every way it can
 * cost something has a limit:
 *
 *   resolution   half of the device's at most, and never more than MAX_PIXELS
 *   frames       30 a second, 15 after 10 s without input
 *   nothing      while the page is hidden, or something covers it (cover())
 *   held         while typing or scrolling on a device that is slow
 *   one frame    with Flair off, reduced motion, or drawn by the processor
 *   too slow     for 3 s: fewer pixels, twice, then it stands still. Remembered per scene, with
 *                a few more tries later, never endlessly
 *   lost, none   the canvas goes away and the theme's still gradient shows
 */
import type { FlairId } from '../compile';
import { loadScene } from './index';
import { SceneGl } from './gl';
import type { SceneLook, SceneShader } from './look';

export const LIMITS = {
  frame: 1000 / 30, idleFrame: 1000 / 15, idleAfter: 10_000,
  pixels: 640_000, steps: [1, 0.7, 0.5], slowFor: 3000, hold: 500,
  /** Seconds after which the picture fades out and starts again: later, numbers get too coarse for smooth motion. */
  wrap: 7200, fade: 700,
  pulseEvery: 10_000,
  /** A scene that stands still gets another go after this long, when the page is shown again and when it is chosen again: this many in all. */
  retryAfter: 120_000, tries: 3,
  /** After this long without a late frame, one step more pixels; once per scene. */
  betterAfter: 60_000,
} as const;

/** How fast and how bright per Flair level. */
const LEVEL: Record<FlairId, { speed: number; gain: number }> = { off: { speed: 0, gain: 0.85 }, subtle: { speed: 0.5, gain: 0.7 }, full: { speed: 1, gain: 1 } };
/** Brighter by this much while Claude works, and at the top of the pulse when a turn ends. */
export const WORK_GAIN = 0.16;
export const PULSE_GAIN = 0.14;
/** Shape of the pulse: up in about a second, down in three. */
export const pulseAt = (s: number): number => (s <= 0 || s >= 4.2 ? 0 : s < 1.2 ? 0.5 - 0.5 * Math.cos((Math.PI * s) / 1.2) : 0.5 + 0.5 * Math.cos((Math.PI * (s - 1.2)) / 3));

const media = (q: string) => (typeof matchMedia === 'function' ? matchMedia(q) : null);

/** How one scene gets on with this device, for as long as the app is open. */
interface Pace { step: number; frozen: boolean; tries: number; raised: boolean }

export class SceneLayer {
  private look: SceneLook | null = null;
  private key = '';
  private flair: FlairId = 'full';
  private shader: SceneShader | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private gl: SceneGl | null = null;
  /** Counts up with every wish: work that finishes late sees that it is no longer wanted. */
  private turn = 0;
  private ready = false;

  private time = 0;
  private last = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private raf = 0;
  private paces = new Map<string, Pace>();
  private pace: Pace = { step: 0, frozen: false, tries: 0, raised: false };
  private retry: ReturnType<typeof setTimeout> | undefined;
  private late: number[] = [];
  private lateSince = 0;
  private goodSince = 0;
  private losses = 0;
  private wrapping = false;

  private size: [number, number] = [0, 0];
  private covered = false;
  private pinned: number | null = null;
  private lastInput = 0;
  private heldUntil = 0;
  private resizeTimer: ReturnType<typeof setTimeout> | undefined;
  private onTimer: ReturnType<typeof setTimeout> | undefined;

  private work = 0;
  private working = false;
  private pulse = -1;
  private lastPulse = -Infinity;
  private shift: [number, number] = [0, 0];
  private shiftTo: [number, number] = [0, 0];
  private tops = new WeakMap<EventTarget, number>();
  private tilt0: [number, number] | null = null;
  private off: (() => void)[] = [];

  /** Told after every start: a first frame is on screen, or there is no scene. */
  onStart: (up: boolean) => void = () => undefined;

  /** For tests and measuring: frames drawn so far. */
  frames = 0;

  /** Shows a scene, changes the one shown, or (null) takes everything away. */
  show(look: SceneLook | null, flair: FlairId): void {
    if (!look) return this.destroy();
    const key = JSON.stringify(look);
    this.flair = flair;
    if (media('(forced-colors: active)')?.matches) {
      // Still listening, for the moment they are switched off again.
      this.turn++;
      this.look = look;
      this.key = '';
      this.removeCanvas();
      this.listen();
      this.onStart(false);
      return;
    }
    if (key === this.key && this.canvas) {
      this.refresh();
      if (this.ready) this.onStart(true);
      return;
    }
    const other = look.id !== this.look?.id || !this.canvas;
    if (look.id !== this.look?.id) {
      // What was too much for this device was the other scene.
      this.losses = 0;
      this.pace = this.paces.get(look.id) ?? { step: 0, frozen: false, tries: 0, raised: false };
      this.paces.set(look.id, this.pace);
      this.tryAgain();
    }
    this.look = look;
    this.key = key;
    void this.start(++this.turn, other);
  }

  destroy(): void {
    this.turn++;
    this.look = null;
    this.key = '';
    this.shader = null;
    this.removeCanvas();
    this.off.forEach((f) => f());
    this.off = [];
    this.losses = 0;
  }

  /** Any session is working. Only this yes or no gets here, never what it is about. */
  setWorking(on: boolean): void {
    this.working = on;
  }

  /** One soft pulse; more of them within ten seconds are left out. */
  turnEnded(): void {
    const now = performance.now();
    if (now - this.lastPulse < LIMITS.pulseEvery || !this.running) return;
    this.lastPulse = now;
    this.pulse = 0;
  }

  /** Something full-screen lies over the app: nobody sees the scene. */
  cover(on: boolean): void {
    this.covered = on;
    this.refresh();
  }

  /** For pictures and tests: stand still at this second (null: go on). */
  pin(time: number | null): void {
    this.pinned = time;
    if (time !== null) this.time = time;
    this.refresh();
  }

  /** What is on screen, for tests and measuring. */
  get state() {
    return { running: this.running, ready: this.ready, step: this.pace.step, frozen: this.pace.frozen, time: this.time, frames: this.frames, software: this.gl?.software ?? null };
  }

  private get running(): boolean {
    return this.timer !== undefined || this.raf !== 0;
  }

  private get moves(): boolean {
    return this.flair !== 'off' && this.pinned === null && !this.pace.frozen && !(this.gl?.software && !allowSoftware()) && !media('(prefers-reduced-motion: reduce)')?.matches;
  }

  private async start(turn: number, other: boolean): Promise<void> {
    this.stop();
    this.setOn(false);
    if (other) this.ready = false;
    const none = () => { this.removeCanvas(); this.onStart(false); };
    try {
      const shader = other || !this.shader ? await loadScene(this.look!.id) : this.shader;
      if (turn !== this.turn) return;
      if (!shader) return none();
      if (!this.canvas) this.addCanvas();
      if (!this.gl) return none();
      if (!this.ready) {
        const ok = await this.gl.use(shader.code);
        if (turn !== this.turn) return;
        if (!ok) return none();
      }
      if (this.shader !== shader) this.time = this.pinned ?? shader.still;
      this.shader = shader;
      this.gl.setLook(this.look!);
      this.ready = true;
      this.listen();
      this.fit();
      this.draw();
      this.setOn(true);
      this.refresh();
      this.onStart(true);
    } catch (err) {
      // Offline, or a shader the device will not take: the still gradient is there already.
      console.log('Scene could not be loaded:', err);
      if (turn === this.turn) none();
    }
  }

  private addCanvas(): void {
    const canvas = document.createElement('canvas');
    canvas.className = 'scene-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    this.gl = SceneGl.open(canvas);
    if (!this.gl) return;
    this.canvas = canvas;
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    document.body.prepend(canvas);
  }

  private removeCanvas(): void {
    this.stop();
    this.ready = false;
    this.setOn(false);
    const { canvas } = this;
    if (canvas) {
      canvas.removeEventListener('webglcontextlost', this.onLost);
      canvas.removeEventListener('webglcontextrestored', this.onRestored);
      canvas.remove();
    }
    this.gl?.dispose();
    this.gl = null;
    this.canvas = null;
    this.size = [0, 0];
  }

  private onLost = (e: Event): void => {
    // Without this the browser never gives it back.
    e.preventDefault();
    this.stop();
    this.ready = false;
    this.setOn(false);
    // Twice is a device that cannot do it: stay with the gradient.
    if (++this.losses > 2) this.removeCanvas();
  };

  private onRestored = (): void => {
    // Everything in the old context is gone, so begin with a new canvas.
    this.removeCanvas();
    if (this.look) void this.start(++this.turn, true);
  };

  /** Fades in over the still gradient; that and its drifting glow are switched off once they are out of sight. */
  private setOn(on: boolean): void {
    clearTimeout(this.onTimer);
    if (this.canvas) this.canvas.style.opacity = on ? '1' : '0';
    if (on) this.onTimer = setTimeout(() => { document.documentElement.dataset.sceneOn = ''; }, LIMITS.fade + 100);
    else delete document.documentElement.dataset.sceneOn;
  }

  private listen(): void {
    if (this.off.length) return;
    const on = (target: EventTarget, type: string, f: (e: any) => void) => {
      target.addEventListener(type, f, { capture: true, passive: true });
      this.off.push(() => target.removeEventListener(type, f, { capture: true }));
    };
    this.lastInput = performance.now();
    const touch = () => this.input(false);
    const busy = () => this.input(true);
    for (const type of ['pointerdown', 'pointermove']) on(window, type, touch);
    for (const type of ['keydown', 'input', 'wheel', 'touchmove']) on(window, type, busy);
    on(window, 'scroll', (e: Event) => { busy(); this.scrolled(e.target); });
    on(document, 'visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.lastInput = performance.now();
        this.tryAgain();
      }
      this.refresh();
    });
    on(window, 'resize', () => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => { if (this.fit()) this.draw(); }, 180);
    });
    for (const q of ['(prefers-reduced-motion: reduce)', '(forced-colors: active)']) {
      const mq = media(q);
      const change = () => (this.look ? this.show(this.look, this.flair) : undefined);
      mq?.addEventListener?.('change', change);
      this.off.push(() => mq?.removeEventListener?.('change', change));
    }
    // Tilt only where nobody has to be asked (not on iOS).
    const Orientation = (window as any).DeviceOrientationEvent;
    if (Orientation && !Orientation.requestPermission) on(window, 'deviceorientation', this.tilted);
  }

  /** It may have been slow for a reason that is gone: another go with few pixels, but not for ever. */
  private tryAgain(): void {
    if (!this.pace.frozen || this.pace.tries >= LIMITS.tries) return;
    this.pace.tries++;
    this.pace.frozen = false;
  }

  private retryLater(): void {
    clearTimeout(this.retry);
    if (this.pace.frozen && this.pace.tries < LIMITS.tries) this.retry = setTimeout(() => { this.tryAgain(); this.refresh(); }, LIMITS.retryAfter);
  }

  private input(busy: boolean): void {
    const now = performance.now();
    const wasIdle = now - this.lastInput > LIMITS.idleAfter;
    this.lastInput = now;
    // The slower idle frames say nothing about the device.
    if (wasIdle) this.late = [];
    if (busy && this.slow) {
      this.heldUntil = now + LIMITS.hold;
      if (this.running) this.wait(LIMITS.hold);
    } else if (wasIdle && this.running) {
      this.wait(0);
    }
  }

  private scrolled(target: EventTarget | null): void {
    if (!this.shader?.shifts || !(target instanceof Element)) return;
    const top = target.scrollTop;
    const before = this.tops.get(target) ?? top;
    this.tops.set(target, top);
    // A jump to the end of a chat is no gesture: count at most half a window at a time.
    const h = innerHeight || 1;
    this.shiftTo[1] += Math.max(-0.5, Math.min(0.5, (top - before) / h));
  }

  private tilted = (e: DeviceOrientationEvent): void => {
    if (!this.shader?.shifts || e.gamma === null || e.beta === null) return;
    // Against a slowly following middle: however the phone is held, only turning it counts.
    const now: [number, number] = [e.gamma, e.beta];
    this.tilt0 ??= now;
    this.tilt0 = [0, 1].map((i) => this.tilt0![i] + (now[i] - this.tilt0![i]) * 0.01) as [number, number];
    this.shiftTo[0] = Math.max(-1, Math.min(1, (now[0] - this.tilt0[0]) / 40));
  };

  /** Known to be weak, already reduced, or frames come late right now. */
  private get slow(): boolean {
    const nav = navigator as Navigator & { deviceMemory?: number };
    if (this.pace.step > 0 || (nav.deviceMemory ?? 8) <= 4 || (nav.hardwareConcurrency || 8) <= 2) return true;
    const recent = this.late.slice(-6);
    return recent.length === 6 && median(recent) > LIMITS.frame * 1.3;
  }

  /** The canvas in CSS pixels and in its own. Returns whether something changed. */
  private fit(): boolean {
    if (!this.canvas || !this.gl) return false;
    const w = innerWidth || 1;
    let h = innerHeight || 1;
    // A soft keyboard makes the window lower for a moment: the picture keeps its size and is only covered.
    const soft = !!media('(pointer: coarse)')?.matches;
    if (soft && w === this.size[0]) h = Math.max(h, this.size[1]);
    this.size = [w, h];
    this.canvas.style.height = soft ? `${h}px` : '100%';
    let scale = Math.min(devicePixelRatio || 1, 2) / 2;
    scale *= Math.min(1, Math.sqrt(LIMITS.pixels / (w * h * scale * scale))) * LIMITS.steps[this.pace.step];
    const before = [this.canvas.width, this.canvas.height].join();
    this.gl.resize(w * scale, h * scale);
    return before !== [this.canvas.width, this.canvas.height].join();
  }

  /** Decides anew whether it moves; if not, one frame for the present state. */
  private refresh(): void {
    if (!this.ready) return;
    this.stop();
    if (document.visibilityState === 'hidden' || this.covered) return;
    this.draw();
    if (this.moves) this.wait(LIMITS.frame);
    else this.retryLater();
  }

  private stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.last = 0;
    this.late = [];
    this.lateSince = 0;
    this.goodSince = 0;
    clearTimeout(this.retry);
  }

  /** A timer first, then the next frame of the screen: a 120 Hz phone is not woken 120 times a second. */
  private wait(ms: number): void {
    clearTimeout(this.timer);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.raf = requestAnimationFrame(this.tick);
    }, Math.max(0, ms - 4));
  }

  private tick = (): void => {
    this.raf = 0;
    const now = performance.now();
    if (now < this.heldUntil) {
      this.last = 0;
      this.late = [];
      this.lateSince = 0;
      this.wait(this.heldUntil - now);
      return;
    }
    const target = now - this.lastInput > LIMITS.idleAfter ? LIMITS.idleFrame : LIMITS.frame;
    const gap = this.last ? now - this.last : 0;
    this.last = now;
    if (gap && this.tooSlow(gap, target, now)) return;
    // After a pause it goes on from where it was, never with a jump.
    this.move(Math.min(gap || target, 100) / 1000);
    this.draw();
    this.wait(target);
  };

  /** Three seconds of frames that come late: fewer pixels, then none. True = it stands still now. */
  private tooSlow(gap: number, target: number, now: number): boolean {
    this.late.push(gap);
    this.lateSince ||= now;
    if (now - this.lateSince < LIMITS.slowFor || this.late.length < 6) return false;
    const slow = median(this.late) > target * 1.5;
    this.late = [];
    this.lateSince = 0;
    const { pace } = this;
    if (!slow) {
      this.goodSince ||= now;
      if (pace.step > 0 && !pace.raised && now - this.goodSince >= LIMITS.betterAfter) {
        pace.raised = true;
        pace.step--;
        this.goodSince = 0;
        this.fit();
      }
      return false;
    }
    this.goodSince = 0;
    if (pace.step < LIMITS.steps.length - 1) {
      pace.step++;
      this.fit();
      return false;
    }
    pace.frozen = true;
    this.stop();
    this.retryLater();
    return true;
  }

  private move(dt: number): void {
    this.time += dt * LEVEL[this.flair].speed;
    // Slow enough to be felt, not seen as a signal: 2.5 s to come up, the same to go.
    this.work += ((this.working ? 1 : 0) - this.work) * (1 - Math.exp(-dt / 2.5));
    if (this.pulse >= 0 && (this.pulse += dt) > 4.2) this.pulse = -1;
    for (const i of [0, 1]) this.shift[i] += (this.shiftTo[i] - this.shift[i]) * (1 - Math.exp(-dt * 7));
    if (this.time > LIMITS.wrap && !this.wrapping) {
      this.wrapping = true;
      const turn = this.turn;
      this.setOn(false);
      setTimeout(() => {
        this.wrapping = false;
        if (turn !== this.turn) return;
        this.time = this.shader?.still ?? 0;
        this.draw();
        this.setOn(true);
      }, LIMITS.fade);
    }
  }

  private draw(): void {
    if (!this.ready || !this.gl) return;
    const gain = LEVEL[this.flair].gain * (1 + WORK_GAIN * this.work + PULSE_GAIN * pulseAt(this.pulse));
    this.frames++;
    this.gl.draw({ time: this.time, gain, view: this.size, shift: this.shift });
  }
}

const median = (list: number[]): number => [...list].sort((a, b) => a - b)[list.length >> 1];

/** Moving pictures drawn by the processor, for machines without a graphics chip (screenshots and measurements). */
function allowSoftware(): boolean {
  try {
    return localStorage.getItem('companion_scene_software') === '1';
  } catch {
    return false;
  }
}

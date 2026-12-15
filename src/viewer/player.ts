import { RotationTracker, watchOrientation } from '../capture/orientation';
import type { SpinKind } from '../share/format';
import { blendAt, frameAt } from './frames';

/** Ancho máximo de los fotogramas decodificados para reproducir. */
const PLAYBACK_WIDTH = 720;
/** Duración de una vuelta en reproducción automática. */
const TURN_MS: Record<SpinKind, number> = { object: 6000, panorama: 30000 };
/** Campo de visión horizontal aproximado de la cámara en vertical: lo que abarca el ancho de la pantalla en paisaje. */
const PANORAMA_FOV_DEG = 45;

/**
 * Reproductor de vistas 360 en canvas: arrastre con inercia, reproducción
 * automática, control por inclinación del teléfono y zoom con dos dedos.
 */
export class SpinPlayer {
  private bitmaps: ImageBitmap[] = [];
  private hiRes: { index: number; bmp: ImageBitmap } | null = null;
  private hiResPending = -1;
  private pos = 0;
  private velocity = 0; // fotogramas por ms
  private raf = 0;
  private lastTime = 0;
  private autoplay = false;
  private stopGyro: (() => void) | null = null;
  private gyroBase: { pos: number; gamma: number } | null = null;
  private scale = 1;
  private tx = 0;
  private ty = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private drag: { x: number; y: number; pos: number; t: number; tx: number; ty: number } | null = null;
  private pinch: { d: number; mx: number; my: number; s: number; tx: number; ty: number } | null = null;
  private lastTap = 0;
  /** true cuando el usuario ya tocó la vista (para no iniciar la reproducción automática encima). */
  interacted = false;
  private resizeObs: ResizeObserver;
  onFrame?: (index: number) => void;
  onAutoplayChange?: (on: boolean) => void;
  /** Mensaje para el usuario sobre el uso del giroscopio (se emite una sola vez). */
  onGyroHint?: (message: string) => void;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly frames: Blob[],
    private readonly opts: { reverse: boolean; start: number; frameWidth: number; frameHeight: number; kind: SpinKind },
  ) {
    const c = canvas;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', this.onDown);
    c.addEventListener('pointermove', this.onMove);
    c.addEventListener('pointerup', this.onUp);
    c.addEventListener('pointercancel', this.onUp);
    c.addEventListener('wheel', this.onWheel, { passive: false });
    c.tabIndex = 0;
    c.addEventListener('keydown', this.onKey);
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(c);
  }

  get count(): number {
    return this.frames.length;
  }

  /** Decodifica los fotogramas a tamaño de reproducción. Informa el progreso. */
  async load(onProgress?: (loaded: number, total: number) => void): Promise<void> {
    const { frameWidth: fw, frameHeight: fh } = this.opts;
    const fit = this.fitRect(this.canvas.clientWidth, this.canvas.clientHeight);
    const w = Math.min(fw, PLAYBACK_WIDTH, Math.ceil(fit.w * devicePixelRatio) || PLAYBACK_WIDTH);
    const h = Math.round((w * fh) / fw);
    for (let i = 0; i < this.frames.length; i++) {
      this.bitmaps.push(await createImageBitmap(this.frames[i], { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }));
      if (i === 0) this.draw();
      onProgress?.(i + 1, this.frames.length);
    }
    this.draw();
  }

  get index(): number {
    return this.frameAt(Math.round(this.pos));
  }

  private frameAt(k: number): number {
    return frameAt(k, this.frames.length, this.opts.reverse, this.opts.start);
  }

  private get isPanorama(): boolean {
    return this.opts.kind === 'panorama';
  }

  /** Índice relativo al fotograma inicial (lo que ve el usuario). */
  get displayIndex(): number {
    const n = this.frames.length;
    return (((this.index - this.opts.start) % n) + n) % n;
  }

  /** Rectángulo donde cabe el fotograma completo dentro de W×H (con franjas si sobra espacio). */
  private fitRect(W: number, H: number): { x: number; y: number; w: number; h: number } {
    const { frameWidth: fw, frameHeight: fh } = this.opts;
    const s = Math.min(W / fw, H / fh);
    const w = fw * s;
    const h = fh * s;
    return { x: (W - w) / 2, y: (H - h) / 2, w, h };
  }

  setOptions(o: Partial<{ reverse: boolean; start: number }>): void {
    Object.assign(this.opts, o);
    this.draw();
  }

  setAutoplay(on: boolean): void {
    if (this.autoplay === on) return;
    this.autoplay = on;
    this.onAutoplayChange?.(on);
    if (on) this.loop();
  }

  get isAutoplay(): boolean {
    return this.autoplay;
  }

  setGyro(on: boolean): boolean {
    if (on && !this.stopGyro) {
      this.gyroBase = null;
      const n = this.frames.length;
      if (this.isPanorama) {
        // Mirar alrededor: el giro del teléfono mueve la vista en relación 1:1.
        const tracker = new RotationTracker(0.5);
        let warned = false;
        this.stopGyro = watchOrientation((s) => {
          if (s.heading === null) {
            if (!warned) this.onGyroHint?.('Sostén el teléfono vertical para mirar alrededor.');
            warned = true;
            return;
          }
          if (!this.gyroBase) this.gyroBase = { pos: this.pos, gamma: 0 };
          this.pos = this.gyroBase.pos + tracker.update(s.heading) / (360 / n);
          this.draw();
        });
      } else {
        this.stopGyro = watchOrientation((s) => {
          if (!this.gyroBase) this.gyroBase = { pos: this.pos, gamma: s.gamma };
          // ±35° de inclinación lateral recorren una vuelta completa
          this.pos = this.gyroBase.pos + ((s.gamma - this.gyroBase.gamma) / 70) * n;
          this.draw();
        });
      }
      this.setAutoplay(false);
    } else if (!on && this.stopGyro) {
      this.stopGyro();
      this.stopGyro = null;
    }
    return !!this.stopGyro;
  }

  get isGyro(): boolean {
    return !!this.stopGyro;
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.setGyro(false);
    this.resizeObs.disconnect();
    this.bitmaps.forEach((b) => b.close());
    this.hiRes?.bmp.close();
    this.bitmaps = [];
  }

  // ---------- Dibujo ----------

  private resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.round(r.width * devicePixelRatio);
    this.canvas.height = Math.round(r.height * devicePixelRatio);
    this.clampPan();
    this.draw();
  }

  draw(): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const W = this.canvas.clientWidth;
    const H = this.canvas.clientHeight;
    const dpr = devicePixelRatio;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const idx = this.index;
    const img = this.hiRes?.index === idx ? this.hiRes.bmp : this.bitmaps[idx];
    if (!img) return;
    const r = this.fitRect(W, H);
    ctx.setTransform(dpr * this.scale, 0, 0, dpr * this.scale, dpr * this.tx, dpr * this.ty);
    ctx.imageSmoothingQuality = 'high';
    if (this.isPanorama) {
      // Fundido entre las dos fotos vecinas para que el giro se vea fluido.
      const { a, b, t } = blendAt(this.pos);
      const imgA = this.bitmaps[this.frameAt(a)];
      const imgB = this.bitmaps[this.frameAt(b)];
      if (imgA && imgB) {
        ctx.drawImage(imgA, r.x, r.y, r.w, r.h);
        if (t > 0.01) {
          ctx.globalAlpha = t;
          ctx.drawImage(imgB, r.x, r.y, r.w, r.h);
          ctx.globalAlpha = 1;
        }
      } else ctx.drawImage(img, r.x, r.y, r.w, r.h);
    } else ctx.drawImage(img, r.x, r.y, r.w, r.h);
    this.onFrame?.(this.displayIndex);
    if (this.scale > 1.3) this.loadHiRes(idx);
  }

  private async loadHiRes(idx: number): Promise<void> {
    // Solo vale la pena si el original es más grande que lo decodificado para reproducir.
    if ((this.bitmaps[0]?.width ?? 0) >= this.opts.frameWidth) return;
    if (this.hiRes?.index === idx || this.hiResPending === idx) return;
    this.hiResPending = idx;
    const bmp = await createImageBitmap(this.frames[idx]);
    this.hiResPending = -1;
    if (this.index !== idx || this.bitmaps.length === 0) {
      bmp.close();
      return;
    }
    this.hiRes?.bmp.close();
    this.hiRes = { index: idx, bmp };
    this.draw();
  }

  private loop = (): void => {
    cancelAnimationFrame(this.raf);
    this.lastTime = performance.now();
    const tick = (t: number) => {
      const dt = Math.min(50, t - this.lastTime);
      this.lastTime = t;
      let active = false;
      if (this.autoplay) {
        this.pos += (dt * this.frames.length) / TURN_MS[this.opts.kind];
        active = true;
      } else if (Math.abs(this.velocity) > 0.0005 && !this.drag) {
        this.pos += this.velocity * dt;
        this.velocity *= Math.pow(0.94, dt / 16);
        active = true;
      }
      this.draw();
      if (active) this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  };

  // ---------- Interacción ----------

  private pxPerFrame(): number {
    const W = this.canvas.clientWidth;
    // Paisaje: el ancho de la pantalla equivale al campo de visión, como si se moviera la vista.
    if (this.isPanorama) return (W * (360 / this.frames.length)) / PANORAMA_FOV_DEG;
    return Math.max(3, (W * 1.2) / this.frames.length);
  }

  private onDown = (e: PointerEvent): void => {
    this.interacted = true;
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    this.setAutoplay(false);
    this.velocity = 0;
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.drag = null;
      this.pinch = {
        d: Math.hypot(a.x - b.x, a.y - b.y),
        mx: (a.x + b.x) / 2,
        my: (a.y + b.y) / 2,
        s: this.scale,
        tx: this.tx,
        ty: this.ty,
      };
    } else if (this.pointers.size === 1) {
      const now = performance.now();
      if (now - this.lastTap < 300) {
        this.toggleZoom(e.offsetX, e.offsetY);
        this.lastTap = 0;
      } else this.lastTap = now;
      this.drag = { x: e.offsetX, y: e.offsetY, pos: this.pos, t: now, tx: this.tx, ty: this.ty };
    }
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const p = this.pinch;
      const s = Math.min(4, Math.max(1, (p.s * Math.hypot(a.x - b.x, a.y - b.y)) / (p.d || 1)));
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      // mantener bajo los dedos el mismo punto de la imagen
      this.tx = mx - (s * (p.mx - p.tx)) / p.s;
      this.ty = my - (s * (p.my - p.ty)) / p.s;
      this.scale = s;
      this.clampPan();
      this.draw();
      return;
    }
    if (!this.drag) return;
    const dx = e.offsetX - this.drag.x;
    if (this.scale > 1.01) {
      this.tx = this.drag.tx + dx;
      this.ty = this.drag.ty + (e.offsetY - this.drag.y);
      this.clampPan();
    } else {
      const now = performance.now();
      const newPos = this.drag.pos - dx / this.pxPerFrame();
      const dt = Math.max(1, now - this.drag.t);
      this.velocity = 0.7 * this.velocity + 0.3 * ((newPos - this.pos) / dt);
      this.drag.t = now;
      this.pos = newPos;
    }
    this.draw();
  };

  private onUp = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    if (this.pointers.size === 0) {
      const wasDragging = this.drag && this.scale <= 1.01;
      this.drag = null;
      if (wasDragging) this.loop();
    } else if (this.pointers.size === 1) {
      const [p] = [...this.pointers.values()];
      this.drag = { x: p.x, y: p.y, pos: this.pos, t: performance.now(), tx: this.tx, ty: this.ty };
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const s = Math.min(4, Math.max(1, this.scale * Math.exp(-e.deltaY / 300)));
    this.tx = e.offsetX - (s * (e.offsetX - this.tx)) / this.scale;
    this.ty = e.offsetY - (s * (e.offsetY - this.ty)) / this.scale;
    this.scale = s;
    this.clampPan();
    this.draw();
  };

  private onKey = (e: KeyboardEvent): void => {
    if (e.key === 'ArrowLeft') this.pos -= 1;
    else if (e.key === 'ArrowRight') this.pos += 1;
    else if (e.key === ' ') this.setAutoplay(!this.autoplay);
    else return;
    e.preventDefault();
    this.draw();
  };

  private toggleZoom(x: number, y: number): void {
    if (this.scale > 1.01) {
      this.scale = 1;
      this.tx = this.ty = 0;
    } else {
      this.scale = 2.5;
      this.tx = x - 2.5 * x;
      this.ty = y - 2.5 * y;
      this.clampPan();
    }
    this.draw();
  }

  private clampPan(): void {
    const W = this.canvas.clientWidth;
    const H = this.canvas.clientHeight;
    this.tx = Math.min(0, Math.max(W - this.scale * W, this.tx));
    this.ty = Math.min(0, Math.max(H - this.scale * H, this.ty));
    if (this.scale <= 1.01) {
      this.scale = 1;
      this.tx = this.ty = 0;
    }
  }
}

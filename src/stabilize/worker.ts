/// <reference lib="webworker" />
/**
 * Worker de estabilización: prepara las fotos en gris, sigue el objeto,
 * calcula los recortes y genera las fotos finales sin bloquear la interfaz.
 */
import { applyPlan, drawUpright, newCanvas } from './apply';
import { identityPlan, planCrops } from './plan';
import { toGray, track, type Gray } from './track';

export interface StabilizeRequest {
  frames: Blob[];
  /** Ángulo para enderezar cada foto (radianes). */
  angles: number[];
  /** Punto tocado sobre el objeto en la primera foto, en píxeles de la foto; null = no estabilizar. */
  tap: { x: number; y: number } | null;
  /** Tamaño de salida cuando no se estabiliza. */
  plainW: number;
  plainH: number;
}

export type StabilizeMessage =
  | { type: 'progress'; stage: 'prep' | 'track' | 'apply'; done: number; total: number }
  | { type: 'done'; frames: Blob[]; outW: number; outH: number; stabilized: boolean; reason?: string }
  | { type: 'error'; message: string };

/** Ancho de las imágenes en gris para el seguimiento. */
const GRAY_W = 180;

const post = (m: StabilizeMessage) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

async function run(req: StabilizeRequest): Promise<void> {
  const n = req.frames.length;
  const first = await createImageBitmap(req.frames[0]);
  const W = first.width;
  const H = first.height;
  first.close();

  let plan = identityPlan(n, W, H, req.plainW, req.plainH);
  let stabilized = false;
  let reason: string | undefined;

  if (req.tap && n >= 3) {
    const gw = GRAY_W;
    const gh = Math.round((GRAY_W * H) / W);
    const k = W / gw;
    const c = newCanvas(gw, gh);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const grays: Gray[] = [];
    for (let i = 0; i < n; i++) {
      const bmp = await createImageBitmap(req.frames[i]);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, gw, gh);
      drawUpright(ctx, bmp, req.angles[i], gw, gh);
      bmp.close();
      grays.push(toGray(ctx.getImageData(0, 0, gw, gh).data, gw, gh));
      post({ type: 'progress', stage: 'prep', done: i + 1, total: n });
    }
    // El toque se hizo sobre la foto sin enderezar: llevarlo a la foto enderezada.
    const a = req.angles[0];
    const dx = req.tap.x - W / 2;
    const dy = req.tap.y - H / 2;
    const start = {
      x: (dx * Math.cos(a) - dy * Math.sin(a) + W / 2) / k,
      y: (dx * Math.sin(a) + dy * Math.cos(a) + H / 2) / k,
    };
    const result = track(grays, start, {}, (done) => post({ type: 'progress', stage: 'track', done, total: n - 1 }));
    if (result.ok) {
      const poses = result.poses.map((p) => ({ x: p.x * k, y: p.y * k, s: p.s }));
      plan = planCrops(poses, req.angles, W, H, { maxOutW: req.plainW, minOutW: Math.round(req.plainW * 0.8) });
      stabilized = true;
    } else {
      reason = result.reason;
    }
  }

  const frames = await applyPlan(req.frames, plan, (done) => post({ type: 'progress', stage: 'apply', done, total: n }));
  post({ type: 'done', frames, outW: plan.outW, outH: plan.outH, stabilized, reason });
}

self.onmessage = (e: MessageEvent<StabilizeRequest>) => {
  run(e.data).catch((err: unknown) => post({ type: 'error', message: err instanceof Error ? `${err.name}: ${err.message}` : String(err) }));
};

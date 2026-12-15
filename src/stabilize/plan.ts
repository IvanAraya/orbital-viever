/**
 * Cálculo del recorte de cada foto para que el objeto quede centrado y del
 * mismo tamaño en toda la vuelta. Funciones puras (sin DOM).
 */
import type { Pose } from './track';

export interface Crop {
  /** Centro del recorte, en píxeles de la foto enderezada. */
  cx: number;
  cy: number;
  /** Ancho del recorte en píxeles de la foto (el alto sigue la proporción). */
  w: number;
  /** Ángulo con que se endereza la foto (radianes), alrededor de su centro. */
  angle: number;
}

export interface CropPlan {
  crops: Crop[];
  outW: number;
  outH: number;
  /** Fracción del ancho original que conserva el recorte más grande. */
  factor: number;
}

/** Media móvil circular (la vuelta se cierra: la última foto es vecina de la primera). */
export function circularSmooth(values: number[], window: number): number[] {
  const n = values.length;
  const half = Math.floor(window / 2);
  if (n < window) return values.slice();
  return values.map((_, i) => {
    let s = 0;
    for (let k = -half; k <= half; k++) s += values[(i + k + n) % n];
    return s / (2 * half + 1);
  });
}

/** Indica si un rectángulo (en coordenadas enderezadas) cabe dentro de la foto girada. */
export function fits(cx: number, cy: number, w: number, h: number, angle: number, W: number, H: number): boolean {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (const [px, py] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    // Esquina respecto del centro de la foto, deshaciendo el giro
    const x = cx + (px * w) / 2 - W / 2;
    const y = cy + (py * h) / 2 - H / 2;
    const ox = x * cos + y * sin + W / 2;
    const oy = -x * sin + y * cos + H / 2;
    if (ox < -0.5 || oy < -0.5 || ox > W + 0.5 || oy > H + 0.5) return false;
  }
  return true;
}

export interface PlanOptions {
  /** Recorte mínimo, como fracción del ancho (por defecto 0,6). */
  minFactor?: number;
  /**
   * Ventana de suavizado, en fotos (impar). Por defecto 1 (sin suavizar): el
   * seguimiento es preciso y suavizar descentra el objeto cuando se mueve rápido.
   */
  smooth?: number;
  /** Ancho de salida máximo y mínimo. */
  maxOutW?: number;
  minOutW?: number;
}

/**
 * Calcula los recortes. `poses` y `angles` van en píxeles de la foto completa
 * (W×H), ya enderezada con `angles`.
 */
export function planCrops(poses: Pose[], angles: number[], W: number, H: number, options: PlanOptions = {}): CropPlan {
  const minFactor = options.minFactor ?? 0.6;
  const win = options.smooth ?? 1;
  const maxOutW = options.maxOutW ?? 540;
  const minOutW = options.minOutW ?? 432;
  const ar = H / W;

  const xs = circularSmooth(poses.map((p) => p.x), win);
  const ys = circularSmooth(poses.map((p) => p.y), win);
  const ls = circularSmooth(poses.map((p) => Math.log(p.s)), win);
  const ss = ls.map(Math.exp);
  const sMax = Math.max(...ss);

  const widthFor = (factor: number, i: number) => (factor * W * ss[i]) / sMax;
  const allFit = (factor: number) =>
    poses.every((_, i) => {
      const w = widthFor(factor, i);
      return fits(xs[i], ys[i], w, w * ar, angles[i], W, H);
    });

  // Mayor recorte con el que todas las fotos quedan centradas en el objeto
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 20; k++) {
    const mid = (lo + hi) / 2;
    if (allFit(mid)) lo = mid;
    else hi = mid;
  }
  const factor = Math.max(minFactor, lo);

  const crops: Crop[] = poses.map((_, i) => {
    const w = widthFor(factor, i);
    const h = w * ar;
    let cx = xs[i];
    let cy = ys[i];
    if (!fits(cx, cy, w, h, angles[i], W, H)) {
      // Centrado parcial: acercar el centro al de la foto lo justo para que quepa
      let a = 0;
      let b = 1;
      for (let k = 0; k < 20; k++) {
        const t = (a + b) / 2;
        const x = cx + (W / 2 - cx) * t;
        const y = cy + (H / 2 - cy) * t;
        if (fits(x, y, w, h, angles[i], W, H)) b = t;
        else a = t;
      }
      cx += (W / 2 - cx) * b;
      cy += (H / 2 - cy) * b;
    }
    return { cx, cy, w, angle: angles[i] };
  });

  const smallest = Math.min(...crops.map((c) => c.w));
  let outW = Math.round(Math.min(maxOutW, Math.max(minOutW, smallest)) / 2) * 2;
  if (outW > maxOutW) outW = maxOutW;
  const outH = Math.round((outW * ar) / 2) * 2;
  return { crops, outW, outH, factor };
}

/** Recortes que no estabilizan: la foto completa, solo reducida. */
export function identityPlan(n: number, W: number, H: number, outW: number, outH: number): CropPlan {
  return {
    crops: Array.from({ length: n }, () => ({ cx: W / 2, cy: H / 2, w: W, angle: 0 })),
    outW,
    outH,
    factor: 1,
  };
}

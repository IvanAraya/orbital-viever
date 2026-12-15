/**
 * Seguimiento ligero de un objeto entre fotos consecutivas, sin IA.
 *
 * Trabaja sobre imágenes en gris pequeñas. Una «plantilla» es una rejilla de
 * muestras alrededor del objeto; en la foto siguiente se busca la posición y
 * la escala cuya rejilla se parece más (correlación cruzada normalizada, NCC).
 * Primero se busca a media resolución y luego se refina.
 */

export interface Gray {
  w: number;
  h: number;
  data: Float32Array;
}

export interface Pose {
  /** Centro del objeto, en píxeles de la imagen en gris. */
  x: number;
  y: number;
  /** Escala relativa a la primera foto (mayor = objeto más grande). */
  s: number;
}

export interface TrackResult {
  poses: Pose[];
  /** Parecido de cada paso (NCC, de -1 a 1); el primero es 1. */
  scores: number[];
  /** Desfase que quedaba al volver a la primera foto, antes de corregirlo. */
  loopError: { dx: number; dy: number; ds: number };
  ok: boolean;
  reason?: string;
}

/** Convierte RGBA a gris (luminancia). */
export function toGray(rgba: Uint8ClampedArray, w: number, h: number): Gray {
  const data = new Float32Array(w * h);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) {
    data[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  }
  return { w, h, data };
}

/** Reduce la imagen a la mitad promediando bloques de 2×2. */
export function half(g: Gray): Gray {
  const w = g.w >> 1;
  const h = g.h >> 1;
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 2 * y * g.w + 2 * x;
      data[y * w + x] = (g.data[i] + g.data[i + 1] + g.data[i + g.w] + g.data[i + g.w + 1]) / 4;
    }
  }
  return { w, h, data };
}

function sample(g: Gray, x: number, y: number): number {
  if (x < 0) x = 0;
  else if (x > g.w - 1.001) x = g.w - 1.001;
  if (y < 0) y = 0;
  else if (y > g.h - 1.001) y = g.h - 1.001;
  const x0 = x | 0;
  const y0 = y | 0;
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * g.w + x0;
  const d = g.data;
  return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + g.w] * (1 - fx) + d[i + g.w + 1] * fx) * fy;
}

/**
 * Toma una rejilla de n×n muestras centrada en (x, y) y de lado `side` px,
 * normalizada (media 0, norma 1). Devuelve null si la zona es plana.
 */
export function patch(g: Gray, x: number, y: number, side: number, n: number): Float32Array | null {
  const out = new Float32Array(n * n);
  const step = side / n;
  const x0 = x - side / 2 + step / 2;
  const y0 = y - side / 2 + step / 2;
  let mean = 0;
  for (let v = 0, k = 0; v < n; v++) {
    for (let u = 0; u < n; u++, k++) {
      out[k] = sample(g, x0 + u * step, y0 + v * step);
      mean += out[k];
    }
  }
  mean /= out.length;
  let norm = 0;
  for (let k = 0; k < out.length; k++) {
    out[k] -= mean;
    norm += out[k] * out[k];
  }
  norm = Math.sqrt(norm);
  if (norm < 1e-3 * out.length) return null;
  for (let k = 0; k < out.length; k++) out[k] /= norm;
  return out;
}

/** NCC entre una plantilla normalizada y la zona de `g` en (x, y), sin crear arreglos. */
function ncc(tpl: Float32Array, g: Gray, x: number, y: number, side: number, n: number): number {
  const step = side / n;
  const x0 = x - side / 2 + step / 2;
  const y0 = y - side / 2 + step / 2;
  let sum = 0;
  let sum2 = 0;
  let dot = 0;
  for (let v = 0, k = 0; v < n; v++) {
    const yy = y0 + v * step;
    for (let u = 0; u < n; u++, k++) {
      const val = sample(g, x0 + u * step, yy);
      sum += val;
      sum2 += val * val;
      dot += tpl[k] * val; // la plantilla tiene media 0: no hace falta restar la media
    }
  }
  const N = n * n;
  const varSum = sum2 - (sum * sum) / N;
  if (varSum < 1e-6 * N * N) return -1;
  return dot / Math.sqrt(varSum);
}

export interface TrackOptions {
  /** Lado de la plantilla, como fracción del ancho de la imagen. */
  size?: number;
  /** Desplazamiento máximo entre fotos, como fracción del ancho. */
  range?: number;
  scales?: number[];
}

/** Busca en `next` la pose del objeto que en `prev` estaba en `pose`. */
export function step(
  prev: [Gray, Gray],
  next: [Gray, Gray],
  pose: Pose,
  baseSide: number,
  opts: Required<TrackOptions>,
): { pose: Pose; score: number } {
  const [prevFull, prevHalf] = prev;
  const [nextFull, nextHalf] = next;
  // 1) Búsqueda gruesa a media resolución
  const nc = 12;
  const sideH = (baseSide * pose.s) / 2;
  const tplH = patch(prevHalf, pose.x / 2, pose.y / 2, sideH, nc);
  if (!tplH) return { pose, score: -1 };
  const r = Math.round((opts.range * nextHalf.w));
  let best = { x: pose.x / 2, y: pose.y / 2, f: 1, score: -2 };
  for (const f of opts.scales) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = pose.x / 2 + dx;
        const y = pose.y / 2 + dy;
        const sc = ncc(tplH, nextHalf, x, y, sideH * f, nc);
        if (sc > best.score) best = { x, y, f, score: sc };
      }
    }
  }
  // 2) Refinamiento a resolución completa, con medios píxeles
  const nf = 24;
  const side = baseSide * pose.s;
  const tpl = patch(prevFull, pose.x, pose.y, side, nf);
  if (!tpl) return { pose, score: -1 };
  let fine = { x: best.x * 2, y: best.y * 2, f: best.f, score: -2 };
  const cx = best.x * 2;
  const cy = best.y * 2;
  for (const df of [-0.02, 0, 0.02]) {
    const f = best.f + df;
    for (let dy = -2; dy <= 2; dy += 0.5) {
      for (let dx = -2; dx <= 2; dx += 0.5) {
        const sc = ncc(tpl, nextFull, cx + dx, cy + dy, side * f, nf);
        if (sc > fine.score) fine = { x: cx + dx, y: cy + dy, f, score: sc };
      }
    }
  }
  return { pose: { x: fine.x, y: fine.y, s: pose.s * fine.f }, score: fine.score };
}

/**
 * Sigue el objeto marcado en la primera foto a lo largo de toda la vuelta.
 * Al final compara la última foto con la primera y reparte el desfase
 * acumulado entre todas («cierre del círculo»).
 */
export function track(
  frames: Gray[],
  start: { x: number; y: number },
  options: TrackOptions = {},
  onProgress?: (done: number) => void,
): TrackResult {
  const opts: Required<TrackOptions> = {
    size: options.size ?? 0.25,
    range: options.range ?? 0.12,
    scales: options.scales ?? [0.9, 0.95, 1, 1.05, 1.1],
  };
  const n = frames.length;
  const pyr = frames.map((g) => [g, half(g)] as [Gray, Gray]);
  const baseSide = opts.size * frames[0].w;
  const poses: Pose[] = [{ x: start.x, y: start.y, s: 1 }];
  const scores = [1];
  for (let i = 1; i < n; i++) {
    const r = step(pyr[i - 1], pyr[i], poses[i - 1], baseSide, opts);
    poses.push(r.pose);
    scores.push(r.score);
    onProgress?.(i);
  }
  // Cierre del círculo: dónde queda el objeto de la última foto en la primera
  const back = step(pyr[n - 1], pyr[0], poses[n - 1], baseSide, opts);
  scores.push(back.score);
  const loopError = {
    dx: back.pose.x - poses[0].x,
    dy: back.pose.y - poses[0].y,
    ds: Math.log(back.pose.s / poses[0].s),
  };
  const corrected = poses.map((p, i) => ({
    x: p.x - (loopError.dx * i) / n,
    y: p.y - (loopError.dy * i) / n,
    s: p.s * Math.exp((-loopError.ds * i) / n),
  }));

  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const w = frames[0].w;
  let reason: string | undefined;
  if (mean < 0.5) reason = 'poco parecido entre fotos';
  else if (Math.hypot(loopError.dx, loopError.dy) > 0.25 * w) reason = 'la vuelta no cierra';
  else if (corrected.some((p, i) => i > 0 && Math.hypot(p.x - corrected[i - 1].x, p.y - corrected[i - 1].y) > 0.3 * w))
    reason = 'saltos demasiado grandes';
  return { poses: corrected, scores, loopError, ok: !reason, reason };
}

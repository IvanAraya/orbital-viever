/** Recorta, endereza y escala las fotos según un plan. Funciona en un worker o en la página. */
import type { CropPlan } from './plan';

type AnyCanvas = OffscreenCanvas;

export function newCanvas(w: number, h: number): AnyCanvas {
  return new OffscreenCanvas(w, h);
}

/** Dibuja la foto enderezada (girada `angle` alrededor de su centro). */
export function drawUpright(
  ctx: OffscreenCanvasRenderingContext2D,
  bmp: ImageBitmap,
  angle: number,
  W: number,
  H: number,
): void {
  ctx.translate(W / 2, H / 2);
  ctx.rotate(angle);
  ctx.translate(-W / 2, -H / 2);
  ctx.drawImage(bmp, 0, 0, W, H);
}

export async function encode(c: AnyCanvas, quality: number): Promise<Blob> {
  try {
    return await c.convertToBlob({ type: 'image/jpeg', quality });
  } catch {
    return c.convertToBlob({ type: 'image/jpeg', quality: Math.max(0.5, quality - 0.15) });
  }
}

export async function applyPlan(
  frames: Blob[],
  plan: CropPlan,
  onProgress?: (done: number) => void,
): Promise<Blob[]> {
  const c = newCanvas(plan.outW, plan.outH);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  const out: Blob[] = [];
  for (let i = 0; i < frames.length; i++) {
    const bmp = await createImageBitmap(frames[i]);
    const W = bmp.width;
    const H = bmp.height;
    const crop = plan.crops[i];
    const k = plan.outW / crop.w;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, plan.outW, plan.outH);
    ctx.translate(plan.outW / 2, plan.outH / 2);
    ctx.scale(k, k);
    ctx.translate(-crop.cx, -crop.cy);
    drawUpright(ctx, bmp, crop.angle, W, H);
    bmp.close();
    out.push(await encode(c, 0.88));
    onProgress?.(i + 1);
  }
  c.width = c.height = 0;
  return out;
}

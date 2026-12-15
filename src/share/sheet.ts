import {
  HEADER_BITS,
  bitsFromLuma,
  computeLayout,
  decodeHeader,
  encodeHeader,
  gridGeometry,
  insertJpegComment,
  readJpegComment,
  type SheetHeader,
  type SpinKind,
} from './format';

export interface DecodedSheet {
  header: SheetHeader;
  name: string | null;
  createdAt: number | null;
  frames: Blob[];
  frameWidth: number;
  frameHeight: number;
  /** true si se leyeron los metadatos completos (imagen sin recomprimir). */
  intact: boolean;
}

export class NotASpinError extends Error {
  constructor() {
    super('La imagen no es una vista Spin360.');
  }
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: false });
  if (!ctx) throw new Error('Canvas 2D no disponible');
  return [c, ctx];
}

function toBlobOnce(c: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => c.toBlob(resolve, type, quality));
}

/**
 * Codifica el canvas. Si el navegador devuelve null (típico de falta de
 * memoria en teléfonos), reintenta una vez con algo menos de calidad.
 */
export async function canvasToBlob(c: HTMLCanvasElement, type = 'image/jpeg', quality = 0.88): Promise<Blob> {
  const b = (await toBlobOnce(c, type, quality)) ?? (await toBlobOnce(c, type, Math.max(0.5, quality - 0.15)));
  if (!b) throw new Error(`El navegador no pudo codificar una imagen de ${c.width}×${c.height} (memoria insuficiente)`);
  return b;
}

/** Compone la imagen para compartir a partir de los fotogramas (ya ordenados). */
export async function buildSheet(
  frames: Blob[],
  opts: {
    frameWidth: number;
    frameHeight: number;
    reverse: boolean;
    kind: SpinKind;
    name: string;
    createdAt: number;
  },
): Promise<Blob> {
  const L = computeLayout(frames.length, opts.frameWidth, opts.frameHeight, { reverse: opts.reverse, kind: opts.kind });
  const [c, ctx] = canvas(L.width, L.height);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, L.width, L.height);

  // Franja de cabecera
  const bits = encodeHeader(L);
  const bw = L.width / HEADER_BITS;
  bits.forEach((bit, i) => {
    ctx.fillStyle = bit ? '#fff' : '#000';
    ctx.fillRect(Math.floor(i * bw), 0, Math.ceil(bw), L.band);
  });

  // Fotogramas
  for (let i = 0; i < frames.length; i++) {
    const bmp = await createImageBitmap(frames[i], { resizeWidth: L.cellW, resizeHeight: L.cellH, resizeQuality: 'high' });
    ctx.drawImage(bmp, (i % L.cols) * L.cellW, L.band + Math.floor(i / L.cols) * L.cellH, L.cellW, L.cellH);
    bmp.close();
  }

  let encoded: Blob;
  try {
    encoded = await canvasToBlob(c, 'image/jpeg', 0.85);
  } finally {
    c.width = 0; // libera la memoria del canvas grande
  }
  const jpeg = new Uint8Array(await encoded.arrayBuffer());
  const meta = JSON.stringify({ app: 'spin360', v: 1, name: opts.name, createdAt: opts.createdAt });
  const withMeta = insertJpegComment(jpeg, meta);
  return new Blob([withMeta.buffer as ArrayBuffer], { type: 'image/jpeg' });
}

/** Lee una imagen Spin360 (original o recomprimida) y extrae los fotogramas. */
export async function readSheet(file: Blob): Promise<DecodedSheet> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch (e) {
    // Un archivo que no es imagen no es una vista; otros fallos se informan.
    if (e instanceof DOMException && e.name === 'InvalidStateError') throw new NotASpinError();
    if (!file.type.startsWith('image/') && file.type !== '') throw new NotASpinError();
    throw e;
  }
  try {
    const W = bmp.width;
    const H = bmp.height;
    // Leer la franja: se muestrea el centro de cada bloque
    const bandH = Math.max(4, Math.round(W / HEADER_BITS));
    const [bc, bctx] = canvas(W, bandH);
    bctx.drawImage(bmp, 0, 0, W, bandH, 0, 0, W, bandH);
    const data = bctx.getImageData(0, 0, W, bandH).data;
    const bw = W / HEADER_BITS;
    const luma: number[] = [];
    for (let i = 0; i < HEADER_BITS; i++) {
      const x0 = Math.floor(i * bw + bw * 0.3);
      const x1 = Math.max(x0 + 1, Math.floor(i * bw + bw * 0.7));
      const y0 = Math.floor(bandH * 0.3);
      const y1 = Math.max(y0 + 1, Math.floor(bandH * 0.7));
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const p = (y * W + x) * 4;
          sum += 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
          n++;
        }
      }
      luma.push(sum / n);
    }
    bc.width = 0;
    const header = decodeHeader(bitsFromLuma(luma));
    if (!header) throw new NotASpinError();

    const { cellW, cellH, top } = gridGeometry(W, H, header);
    if (top < bandH * 0.5) throw new NotASpinError();
    const outW = Math.max(16, Math.round(cellW));
    const outH = Math.max(16, Math.round(cellH));
    const inset = cellW > 64 ? 1 : 0; // evita el borde contaminado por la compresión
    // Un único canvas pequeño reutilizado para todas las fotos.
    const [fc, fctx] = canvas(outW, outH);
    const frames: Blob[] = [];
    try {
      for (let i = 0; i < header.frames; i++) {
        const sx = (i % header.cols) * cellW + inset;
        const sy = top + Math.floor(i / header.cols) * cellH + inset;
        fctx.drawImage(bmp, sx, sy, cellW - inset * 2, cellH - inset * 2, 0, 0, outW, outH);
        frames.push(await canvasToBlob(fc, 'image/jpeg', 0.88));
      }
    } finally {
      fc.width = 0;
    }
    bmp.close();

    const meta = readJpegComment(new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer()));
    return {
      header,
      name: meta?.name ?? null,
      createdAt: meta?.createdAt ?? null,
      frames,
      frameWidth: outW,
      frameHeight: outH,
      intact: meta !== null,
    };
  } finally {
    bmp.close();
  }
}

/** Miniatura JPEG de 270 px de ancho que conserva la proporción del fotograma. */
export async function makeThumb(frame: Blob, width = 270): Promise<Blob> {
  const src = await createImageBitmap(frame);
  const height = Math.round((width * src.height) / src.width);
  src.close();
  const bmp = await createImageBitmap(frame, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
  const [c, ctx] = canvas(width, height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  try {
    return await canvasToBlob(c, 'image/jpeg', 0.8);
  } finally {
    c.width = 0;
  }
}

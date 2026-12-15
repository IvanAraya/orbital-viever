import { frameDims, type SpinMeta } from '../storage/db';
import { buildSheet } from './sheet';

/** Fotogramas en orden de reproducción (empezando por el fotograma inicial). */
export function orderedFrames(meta: SpinMeta, frames: Blob[]): Blob[] {
  return [...frames.slice(meta.start), ...frames.slice(0, meta.start)];
}

export function exportSheet(meta: SpinMeta, frames: Blob[]): Promise<Blob> {
  const { width, height, kind } = frameDims(meta);
  return buildSheet(orderedFrames(meta, frames), {
    frameWidth: width,
    frameHeight: height,
    kind,
    reverse: meta.reverse,
    name: meta.name,
    createdAt: meta.createdAt,
  });
}

export function sheetFile(meta: SpinMeta, sheet: Blob): File {
  const slug = meta.name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
    .slice(0, 40) || 'vista';
  return new File([sheet], `spin360-${slug}.jpg`, { type: 'image/jpeg' });
}

export function appUrl(): string {
  const u = new URL('./', location.href);
  u.hash = '';
  u.search = '';
  return u.href;
}

/**
 * Enlace del mensaje. Si la vista ya está en el dispositivo (quien la envió, o
 * quien ya la abrió antes), se abre directamente; si no, se pide elegir la imagen.
 */
export function openLink(meta: SpinMeta): string {
  return `${appUrl()}#/abrir?desde=enlace&v=${encodeURIComponent(meta.shareId ?? meta.id)}`;
}

export type ShareResult = 'shared' | 'cancelled' | 'downloaded' | 'needs-gesture';

/** Comparte la imagen con el menú del sistema (WhatsApp, etc.) o la descarga. */
export async function shareFile(meta: SpinMeta, file: File): Promise<ShareResult> {
  const text = `Vista 360° de «${meta.name}». Toca el enlace y elige esta imagen para girarla: ${openLink(meta)}`;
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text, title: meta.name });
      return 'shared';
    } catch (e) {
      const name = (e as DOMException).name;
      if (name === 'AbortError') return 'cancelled';
      if (name === 'NotAllowedError') return 'needs-gesture';
      throw e;
    }
  }
  downloadFile(file);
  return 'downloaded';
}

export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

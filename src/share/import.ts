import { newId, saveSpin } from '../storage/db';
import { makeThumb, NotASpinError, readSheet } from './sheet';

export interface ImportResult {
  ids: string[];
  errors: string[];
}

/** Importa imágenes Spin360 a la galería local. */
export async function importFiles(
  files: { file: Blob; name: string }[],
  shareId?: string,
): Promise<ImportResult> {
  const result: ImportResult = { ids: [], errors: [] };
  for (const { file, name } of files) {
    try {
      const s = await readSheet(await toMemory(file));
      const id = newId();
      await saveSpin(
        {
          id,
          name: s.name ?? 'Vista compartida',
          createdAt: Date.now(),
          frameCount: s.frames.length,
          frameSize: s.frameWidth,
          frameWidth: s.frameWidth,
          frameHeight: s.frameHeight,
          kind: s.header.kind,
          reverse: s.header.reverse,
          start: 0,
          thumb: await makeThumb(s.frames[0]),
          // Solo se asocia al enlace si se eligió una única imagen.
          shareId: files.length === 1 ? shareId : undefined,
        },
        s.frames,
      );
      result.ids.push(id);
    } catch (e) {
      result.errors.push(describeError(e, name));
      if (!(e instanceof NotASpinError)) console.error('Spin360: error al abrir', name, e);
    }
  }
  return result;
}

export class FileReadError extends Error {
  constructor(cause: unknown) {
    super(errorDetail(cause));
    this.name = 'FileReadError';
  }
}

function errorDetail(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  if (e instanceof Event) return `Evento ${e.type}`;
  return String(e);
}

/** Mensaje para el usuario, con una línea técnica que ayuda a diagnosticar. */
export function describeError(e: unknown, name: string): string {
  if (e instanceof NotASpinError) return `«${name}» no es una vista Spin360.`;
  if (e instanceof DOMException && e.name === 'QuotaExceededError')
    return `No hay espacio suficiente en el dispositivo para guardar «${name}».`;
  if (e instanceof FileReadError)
    return `El navegador no pudo leer «${name}». Prueba elegirla desde la app Archivos. (${e.message})`;
  return `No se pudo abrir «${name}». (${errorDetail(e)})`;
}

/**
 * Copia el archivo a memoria antes de procesarlo. En Chrome para Android,
 * los archivos del selector de fotos apuntan a contenido externo
 * (content://) y pueden fallar en lecturas parciales posteriores; una
 * copia completa evita depender del origen después de la primera lectura.
 */
export async function toMemory(file: Blob): Promise<Blob> {
  let buf: ArrayBuffer;
  try {
    buf = await file.arrayBuffer();
  } catch (first) {
    try {
      buf = await new Response(file).arrayBuffer();
    } catch {
      throw new FileReadError(first);
    }
  }
  if (buf.byteLength === 0) throw new FileReadError(new Error('El archivo está vacío'));
  return new Blob([buf], { type: file.type || 'image/jpeg' });
}

/** Abre un selector de archivos de imagen. */
export function pickFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    // Solo «image/*»: así Chrome para Android usa el selector de fotos del
    // sistema, que muestra primero las imágenes recientes (las de WhatsApp incluidas).
    input.accept = 'image/*';
    input.multiple = true;
    input.addEventListener('change', () => resolve([...(input.files ?? [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

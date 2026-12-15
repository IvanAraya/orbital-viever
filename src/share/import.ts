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
      const s = await readSheet(file);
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
      result.errors.push(
        e instanceof NotASpinError ? `«${name}» no es una vista Spin360.` : `No se pudo abrir «${name}».`,
      );
      if (!(e instanceof NotASpinError)) console.error(e);
    }
  }
  return result;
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

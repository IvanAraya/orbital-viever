import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { SpinKind } from '../share/format';

export interface SpinMeta {
  id: string;
  name: string;
  createdAt: number;
  frameCount: number;
  /** Ancho de los fotogramas (en vistas antiguas, cuadradas, también el alto). */
  frameSize: number;
  frameWidth?: number;
  frameHeight?: number;
  kind?: SpinKind;
  /** Invierte el sentido de giro al reproducir. */
  reverse: boolean;
  /** Índice del fotograma inicial. */
  start: number;
  thumb: Blob;
  /**
   * Identificador que viaja en el enlace compartido. En las vistas creadas
   * aquí es su propio id; en las recibidas, el id del enlace con que se abrieron.
   */
  shareId?: string;
  /** Espacio que ocupa la vista en el dispositivo (fotos y miniatura), en bytes. */
  bytes?: number;
}

export interface InboxItem {
  id: string;
  file: Blob;
  name: string;
  receivedAt: number;
}

interface Schema extends DBSchema {
  spins: { key: string; value: SpinMeta; indexes: { byDate: number } };
  frames: { key: string; value: Blob };
  inbox: { key: string; value: InboxItem };
}

let dbPromise: Promise<IDBPDatabase<Schema>> | undefined;

function db(): Promise<IDBPDatabase<Schema>> {
  dbPromise ??= openDB<Schema>('spin360', 1, {
    upgrade(d) {
      const spins = d.createObjectStore('spins', { keyPath: 'id' });
      spins.createIndex('byDate', 'createdAt');
      d.createObjectStore('frames');
      d.createObjectStore('inbox', { keyPath: 'id' });
    },
  });
  return dbPromise;
}

/** Dimensiones y tipo de una vista, con valores por defecto para las vistas antiguas (cuadradas). */
export function frameDims(meta: SpinMeta): { width: number; height: number; kind: SpinKind } {
  return {
    width: meta.frameWidth ?? meta.frameSize,
    height: meta.frameHeight ?? meta.frameSize,
    kind: meta.kind ?? 'object',
  };
}

const frameKey = (id: string, i: number) => `${id}:${String(i).padStart(4, '0')}`;

export function newId(): string {
  return crypto.randomUUID();
}

let persistAsked = false;

export async function saveSpin(meta: SpinMeta, frames: Blob[]): Promise<void> {
  if (!persistAsked) {
    persistAsked = true;
    // Pide que el navegador no borre las vistas cuando falte espacio.
    navigator.storage?.persist?.().catch(() => {});
  }
  const d = await db();
  const tx = d.transaction(['spins', 'frames'], 'readwrite');
  frames.forEach((f, i) => tx.objectStore('frames').put(f, frameKey(meta.id, i)));
  const bytes = frames.reduce((n, f) => n + f.size, meta.thumb.size);
  tx.objectStore('spins').put({ ...meta, frameCount: frames.length, bytes });
  await tx.done;
}

export async function listSpins(): Promise<SpinMeta[]> {
  const all = await (await db()).getAllFromIndex('spins', 'byDate');
  return all.reverse();
}

export async function getSpin(id: string): Promise<SpinMeta | undefined> {
  return (await db()).get('spins', id);
}

/** Busca la vista que corresponde al identificador de un enlace compartido. */
export async function findByShareId(shareId: string): Promise<SpinMeta | undefined> {
  const d = await db();
  const own = await d.get('spins', shareId);
  if (own) return own;
  return (await d.getAll('spins')).find((s) => s.shareId === shareId);
}

export async function updateSpin(id: string, patch: Partial<Omit<SpinMeta, 'id'>>): Promise<void> {
  const d = await db();
  const cur = await d.get('spins', id);
  if (cur) await d.put('spins', { ...cur, ...patch });
}

export async function getFrames(meta: SpinMeta): Promise<Blob[]> {
  const d = await db();
  const range = IDBKeyRange.bound(`${meta.id}:`, `${meta.id};`, false, true);
  return d.getAll('frames', range);
}

/** Tamaño de la vista; en las vistas antiguas se calcula una vez y se guarda. */
export async function spinBytes(meta: SpinMeta): Promise<number> {
  if (meta.bytes !== undefined) return meta.bytes;
  const frames = await getFrames(meta);
  const bytes = frames.reduce((n, f) => n + f.size, meta.thumb.size);
  await updateSpin(meta.id, { bytes });
  return bytes;
}

export async function deleteSpin(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['spins', 'frames'], 'readwrite');
  await tx.objectStore('frames').delete(IDBKeyRange.bound(`${id}:`, `${id};`, false, true));
  await tx.objectStore('spins').delete(id);
  await tx.done;
}

export async function addToInbox(file: Blob, name: string): Promise<void> {
  await (await db()).put('inbox', { id: newId(), file, name, receivedAt: Date.now() });
}

/** Devuelve y vacía la bandeja de archivos recibidos. */
export async function takeInbox(): Promise<InboxItem[]> {
  const d = await db();
  const tx = d.transaction('inbox', 'readwrite');
  const items = await tx.store.getAll();
  await tx.store.clear();
  await tx.done;
  return items.sort((a, b) => a.receivedAt - b.receivedAt);
}

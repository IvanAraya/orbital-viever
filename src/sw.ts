/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { registerRoute } from 'workbox-routing';
import { NetworkFirst } from 'workbox-strategies';
import { addToInbox } from './storage/db';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

const CACHE = 'spin360-app';
const NETWORK_TIMEOUT = 3;
const scopeUrl = (path: string) => new URL(path, self.registration.scope).href;
const appShell = () => self.__WB_MANIFEST.map((e) => scopeUrl(e.url));

// ---------- Recepción de archivos compartidos (Web Share Target) ----------
// Debe registrarse antes que las rutas de Workbox.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.href === scopeUrl('share-target')) {
    event.respondWith(receiveShare(event.request));
  }
});

async function receiveShare(request: Request): Promise<Response> {
  try {
    const form = await request.formData();
    const files = form.getAll('file').filter((f): f is File => f instanceof File);
    for (const f of files) await addToInbox(f, f.name || 'imagen.jpg');
  } catch (err) {
    console.error('share-target', err);
  }
  return Response.redirect(scopeUrl('./#/abrir?origen=compartir'), 303);
}

// ---------- Instalación: precarga del contenido para uso sin conexión ----------
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      // cache: 'reload' evita copiar respuestas viejas de la caché HTTP
      await Promise.all(
        appShell().map(async (url) => {
          const res = await fetch(url, { cache: 'reload' });
          if (res.ok) await cache.put(url, res);
        }),
      );
      const index = await cache.match(scopeUrl('index.html'));
      if (index) await cache.put(scopeUrl('./'), index);
    }),
  );
});

// ---------- Activación: limpiar archivos de versiones anteriores ----------
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([...appShell(), scopeUrl('./')]);
      const cache = await caches.open(CACHE);
      for (const req of await cache.keys()) {
        const u = new URL(req.url);
        u.search = '';
        if (!keep.has(u.href)) await cache.delete(req);
      }
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});

clientsClaim();

// ---------- Estrategia network first ----------
const networkFirst = new NetworkFirst({
  cacheName: CACHE,
  networkTimeoutSeconds: NETWORK_TIMEOUT,
  matchOptions: { ignoreSearch: true },
});

// Navegación: red primero; sin conexión, la página principal en caché.
registerRoute(
  ({ request }) => request.mode === 'navigate',
  async (options) => {
    try {
      return await networkFirst.handle(options);
    } catch {
      return (
        (await caches.match(scopeUrl('index.html'), { cacheName: CACHE })) ??
        (await caches.match(scopeUrl('./'), { cacheName: CACHE })) ??
        Response.error()
      );
    }
  },
);

// Resto de archivos de la app (JS, CSS, íconos, manifiesto): red primero.
registerRoute(
  ({ url, request }) => url.origin === self.location.origin && request.method === 'GET',
  networkFirst,
);

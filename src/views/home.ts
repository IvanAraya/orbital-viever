import { navigate, type View } from '../router';
import { canInstall, onInstallChange, promptInstall } from '../pwa/install';
import { importFiles, pickFiles } from '../share/import';
import { listSpins, spinBytes } from '../storage/db';
import { formatBytes, formatDate, h, icon, toast } from '../ui/dom';

export async function openFiles(files: File[], shareId?: string): Promise<void> {
  if (files.length === 0) return;
  toast('Abriendo…');
  const { ids, errors } = await importFiles(files.map((f) => ({ file: f, name: f.name })), shareId);
  if (errors.length) toast(errors.join(' '), undefined, 6000);
  if (ids.length === 1) navigate(`ver/${ids[0]}`);
  else if (ids.length > 1) {
    toast(`Se agregaron ${ids.length} vistas a tu galería.`);
    navigate('', true);
  }
}

export const homeView: View = async ({ root, signal }) => {
  const installBtn = h('button', { class: 'btn btn-ghost', onClick: () => void promptInstall(), 'aria-label': 'Instalar app' },
    icon('install'), h('span', {}, 'Instalar'));
  const syncInstall = () => { installBtn.hidden = !canInstall(); };
  syncInstall();
  signal.addEventListener('abort', onInstallChange(syncInstall));

  const total = h('span', { class: 'total' });
  const gallery = h('div', { class: 'gallery', 'aria-live': 'polite' });

  root.append(
    h('header', { class: 'topbar' },
      h('div', { class: 'brand' }, h('img', { src: 'icons/icon.svg', alt: '', width: 28, height: 28 }), 'Spin360'),
      h('div', { class: 'topbar-actions' },
        installBtn,
        h('button', { class: 'btn btn-ghost', onClick: async () => openFiles(await pickFiles()), 'aria-label': 'Abrir vista 360' },
          icon('open'), h('span', {}, 'Abrir')),
      ),
    ),
    h('main', { class: 'home' },
      h('section', { class: 'hero' },
        h('h1', {}, 'Vistas 360° de tus productos'),
        h('p', {}, 'Rodea un objeto, o gira sobre ti mismo para un paisaje: la app toma una foto en cada ángulo usando el giroscopio.'),
        h('button', { class: 'btn btn-primary btn-lg', onClick: () => navigate('capturar') }, icon('camera'), 'Nueva vista 360'),
      ),
      h('h2', { class: 'section-title' }, 'Tu galería', total),
      gallery,
      h('p', { class: 'hint' },
        '¿Te enviaron una vista 360 por WhatsApp? Compártela desde WhatsApp con Spin360, o guárdala y pulsa «Abrir».'),
    ),
  );

  // Arrastrar y soltar archivos (escritorio)
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    void openFiles([...(e.dataTransfer?.files ?? [])]);
  };
  const onDragOver = (e: DragEvent) => e.preventDefault();
  document.addEventListener('drop', onDrop);
  document.addEventListener('dragover', onDragOver);
  signal.addEventListener('abort', () => {
    document.removeEventListener('drop', onDrop);
    document.removeEventListener('dragover', onDragOver);
  });

  const spins = await listSpins();
  if (signal.aborted) return;
  if (spins.length === 0) {
    gallery.append(h('div', { class: 'empty' }, 'Aún no tienes vistas 360. Crea la primera con el botón de arriba.'));
    return;
  }
  const urls: string[] = [];
  signal.addEventListener('abort', () => urls.forEach((u) => URL.revokeObjectURL(u)));
  const sizes: Promise<number>[] = [];
  for (const s of spins) {
    const url = URL.createObjectURL(s.thumb);
    urls.push(url);
    const info = h('small', {}, `${s.frameCount} fotos`);
    const size = spinBytes(s).catch(() => 0);
    sizes.push(size);
    void size.then((b) => { if (b) info.textContent += ` · ${formatBytes(b)}`; });
    gallery.append(
      h('a', { class: 'card', href: `#/ver/${s.id}` },
        h('img', { src: url, alt: '', loading: 'lazy' }),
        h('span', { class: 'badge' }, s.kind === 'panorama' ? 'Paisaje 360°' : '360°'),
        h('div', { class: 'card-body' },
          h('strong', {}, s.name),
          h('small', {}, formatDate(s.createdAt)),
          info,
        ),
      ),
    );
  }
  const sum = (await Promise.all(sizes)).reduce((a, b) => a + b, 0);
  if (!signal.aborted && sum) total.textContent = ` · ${formatBytes(sum)} en total`;
};

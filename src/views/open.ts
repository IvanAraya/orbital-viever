import { navigate, type View } from '../router';
import { importFiles, pickFiles } from '../share/import';
import { takeInbox } from '../storage/db';
import { h, icon, toast } from '../ui/dom';
import { openFiles } from './home';

/** Procesa archivos recibidos (Share Target o file_handlers) o permite elegir uno. */
export const openView: View = async ({ root, params, signal }) => {
  const status = h('p', { class: 'muted' }, 'Buscando archivos recibidos…');
  root.append(
    h('header', { class: 'topbar' },
      h('button', { class: 'btn btn-icon', onClick: () => navigate(''), 'aria-label': 'Volver' }, icon('back')),
      h('div', { class: 'brand' }, 'Abrir vista 360'),
    ),
    h('main', { class: 'page' }, status),
  );

  const items = await takeInbox();
  if (signal.aborted) return;

  if (items.length > 0) {
    status.textContent = 'Abriendo la vista 360…';
    const { ids, errors } = await importFiles(items);
    if (errors.length) toast(errors.join(' '), undefined, 6000);
    if (ids.length === 1) return navigate(`ver/${ids[0]}`, true);
    if (ids.length > 1) {
      toast(`Se agregaron ${ids.length} vistas a tu galería.`);
      return navigate('', true);
    }
  }

  // Desde el enlace del mensaje: la imagen llegó en el mismo chat y está entre las fotos recientes.
  const fromLink = params.get('desde') === 'enlace';
  status.replaceWith(
    h('div', { class: 'open-help' },
      fromLink
        ? h('div', {},
          h('h1', {}, 'Te enviaron una vista 360°'),
          h('p', {}, 'Toca el botón y elige la imagen que llegó junto al enlace. La encontrarás entre tus fotos recientes.'))
        : h('p', {}, 'Elige una imagen de Spin360 (la cuadrícula de fotos que recibiste por WhatsApp).'),
      h('button', { class: 'btn btn-primary btn-lg', onClick: async () => openFiles(await pickFiles()) },
        icon('open'), fromLink ? 'Elegir la imagen recibida' : 'Elegir imagen'),
      h('h2', { class: 'section-title' }, 'Desde WhatsApp'),
      h('ol', {},
        h('li', {}, 'Abre la imagen que recibiste.'),
        h('li', {}, 'Pulsa «Compartir» y elige Spin360 (necesitas tener la app instalada).'),
        h('li', {}, 'Si no aparece Spin360, guarda la imagen y ábrela aquí con el botón de arriba.'),
      ),
    ),
  );
};

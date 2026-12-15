import { navigate, type View } from '../router';
import { downloadFile, exportSheet, sheetFile, shareFile } from '../share/share';
import { deleteSpin, frameDims, getFrames, getSpin, updateSpin, type SpinMeta } from '../storage/db';
import { dialog, h, icon, toast } from '../ui/dom';
import { SpinPlayer } from '../viewer/player';

export const viewerView: View = async ({ root, arg, signal }) => {
  const meta = arg ? await getSpin(arg) : undefined;
  if (signal.aborted) return;
  if (!meta) {
    root.append(
      h('header', { class: 'topbar' },
        h('button', { class: 'btn btn-icon', onClick: () => navigate(''), 'aria-label': 'Volver' }, icon('back'))),
      h('main', { class: 'page' }, h('p', {}, 'No se encontró esta vista 360.')),
    );
    return;
  }
  const frames = await getFrames(meta);
  if (signal.aborted) return;

  const dims = frameDims(meta);
  const panorama = dims.kind === 'panorama';
  const title = h('button', { class: 'title-btn', onClick: () => void rename(), 'aria-label': 'Renombrar' }, meta.name);
  const canvas = h('canvas', {
    class: 'player',
    'aria-label': `Vista 360 de ${meta.name}. ${panorama ? 'Arrastra para mirar alrededor.' : 'Arrastra para girar.'}`,
  });
  const progress = h('div', { class: 'player-loading' }, 'Cargando…');
  const counter = h('span', { class: 'frame-counter' });
  const stage = h('div', { class: 'player-stage' }, canvas, progress, h('div', { class: 'drag-hint' },
    panorama ? '⟷ Arrastra para mirar alrededor' : '⟷ Arrastra para girar'));
  const playBtn = h('button', { class: 'btn btn-icon', onClick: () => player.setAutoplay(!player.isAutoplay), 'aria-label': 'Reproducir' });
  const gyroBtn = h('button', {
    class: 'btn btn-icon',
    'aria-label': panorama ? 'Mirar alrededor moviendo el teléfono' : 'Girar inclinando el teléfono',
    onClick: () => gyroBtn.classList.toggle('active', player.setGyro(!player.isGyro)),
  }, icon('gyro'));
  const shareBtn = h('button', { class: 'btn btn-primary', onClick: () => void share() }, icon('share'), 'Compartir');

  root.append(
    h('header', { class: 'topbar' },
      h('button', { class: 'btn btn-icon', onClick: () => navigate(''), 'aria-label': 'Volver' }, icon('back')),
      title,
      h('button', { class: 'btn btn-icon', onClick: () => void menu(), 'aria-label': 'Más opciones' }, icon('more')),
    ),
    h('main', { class: 'viewer' },
      stage,
      h('div', { class: 'toolbar' },
        playBtn,
        gyroBtn,
        counter,
        h('button', { class: 'btn btn-icon', onClick: () => void toggleFullscreen(), 'aria-label': 'Pantalla completa' }, icon('fullscreen')),
      ),
      shareBtn,
      h('p', { class: 'hint' },
        `Se comparte una imagen con todas las fotos. Quien la reciba puede abrirla con Spin360 y ${panorama ? 'mirar alrededor' : 'girar el producto'}. `,
        'Para conservar la calidad máxima, envíala en WhatsApp como documento o en HD.'),
    ),
  );

  stage.style.setProperty('--ar', `${dims.width} / ${dims.height}`);
  const player = new SpinPlayer(canvas, frames, {
    reverse: meta.reverse,
    start: meta.start,
    frameWidth: dims.width,
    frameHeight: dims.height,
    kind: dims.kind,
  });
  player.onGyroHint = (message) => toast(message);
  player.onFrame = (i) => (counter.textContent = `${i + 1} / ${frames.length}`);
  player.onAutoplayChange = (on) => {
    playBtn.replaceChildren(icon(on ? 'pause' : 'play'));
    playBtn.setAttribute('aria-label', on ? 'Pausar' : 'Reproducir');
  };
  player.onAutoplayChange(false);
  signal.addEventListener('abort', () => player.destroy());

  // ---------- Imagen para compartir (se prepara por adelantado) ----------
  // navigator.share exige un gesto reciente del usuario, así que la imagen
  // se genera antes de pulsar «Compartir».
  let sheet: Promise<File> | null = null;
  const prepareSheet = () => {
    const snapshot: SpinMeta = { ...meta };
    sheet = exportSheet(snapshot, frames).then((b) => sheetFile(snapshot, b));
    sheet.catch(() => undefined);
    return sheet;
  };

  async function share(): Promise<void> {
    shareBtn.disabled = true;
    try {
      const file = await (sheet ?? prepareSheet());
      const res = await shareFile(meta!, file);
      if (res === 'downloaded') toast('Se descargó la imagen. Envíala por WhatsApp desde tu galería o archivos.');
      if (res === 'needs-gesture') toast('La imagen está lista.', { label: 'Compartir', run: () => void share() });
    } catch (e) {
      console.error(e);
      toast('No se pudo compartir la vista.');
    } finally {
      shareBtn.disabled = false;
    }
  }

  async function rename(): Promise<void> {
    const input = h('input', { type: 'text', value: meta!.name, maxLength: 60, class: 'input', 'aria-label': 'Nombre' });
    const p = dialog({ title: 'Renombrar', body: input, actions: [
      { label: 'Cancelar', value: 'cancel' },
      { label: 'Guardar', value: 'save', primary: true },
    ] });
    input.focus();
    input.select();
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') (input.closest('dialog') as HTMLDialogElement).close('save');
    });
    if ((await p) !== 'save') return;
    const name = input.value.trim();
    if (!name) return;
    meta!.name = name;
    title.textContent = name;
    await updateSpin(meta!.id, { name });
    prepareSheet();
  }

  async function menu(): Promise<void> {
    const choice = await dialog({
      title: 'Opciones',
      body: '',
      actions: [
        { label: 'Renombrar', value: 'rename' },
        { label: 'Invertir sentido de giro', value: 'reverse' },
        { label: 'Usar esta foto como inicio', value: 'start' },
        { label: 'Descargar imagen', value: 'download' },
        { label: 'Eliminar', value: 'delete' },
        { label: 'Cerrar', value: 'close', primary: true },
      ],
    });
    const m = meta!;
    switch (choice) {
      case 'rename':
        return rename();
      case 'reverse':
        m.reverse = !m.reverse;
        player.setOptions({ reverse: m.reverse });
        await updateSpin(m.id, { reverse: m.reverse });
        prepareSheet();
        return toast('Se invirtió el sentido de giro.');
      case 'start':
        m.start = player.index;
        player.setOptions({ start: m.start });
        await updateSpin(m.id, { start: m.start });
        prepareSheet();
        return toast('Esta foto será la primera al abrir la vista.');
      case 'download':
        return downloadFile(await (sheet ?? prepareSheet()));
      case 'delete': {
        const ok = await dialog({
          title: '¿Eliminar esta vista 360?',
          body: 'Esta acción no se puede deshacer.',
          actions: [
            { label: 'Cancelar', value: 'no' },
            { label: 'Eliminar', value: 'yes', primary: true },
          ],
        });
        if (ok === 'yes') {
          await deleteSpin(m.id);
          navigate('', true);
        }
      }
    }
  }

  async function toggleFullscreen(): Promise<void> {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await stage.requestFullscreen().catch(() => toast('No se pudo activar la pantalla completa.'));
  }

  await player.load((n, total) => (progress.textContent = `Cargando ${Math.round((n / total) * 100)} %`));
  if (signal.aborted) return;
  progress.remove();
  // Si el usuario ya empezó a girar la vista mientras cargaba, no se le quita el control.
  if (!player.interacted && !player.isGyro) player.setAutoplay(true);
  if (!sheet) prepareSheet();
};

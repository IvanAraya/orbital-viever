import { OrbitPlanner } from '../capture/orbit';
import { RotationTracker, requestOrientationPermission, watchOrientation, watchRoll } from '../capture/orientation';
import { MAX_TURN_S, MIN_TURN_S, formatSeconds, shotTimes, validateTurn } from '../capture/turntable';
import { navigate, type View } from '../router';
import { canvasToBlob, makeThumb } from '../share/sheet';
import { applyPlan } from '../stabilize/apply';
import { stabilize } from '../stabilize';
import { identityPlan } from '../stabilize/plan';
import { newId, saveSpin } from '../storage/db';
import type { SpinKind } from '../share/format';
import { dialog, formatDate, h, icon, toast } from '../ui/dom';

// Fotogramas verticales de teléfono (9:16), livianos para ver y compartir.
const FRAME_W = 540;
const FRAME_H = 960;
// En modo Objeto se captura con más píxeles para poder recortar al estabilizar.
const ORBIT_W = 720;
const ORBIT_H = 1280;
/** Inclinación máxima que se corrige (unos 20°); más allá se supone un error del sensor. */
const MAX_ROLL = 0.35;
type Mode = 'orbit' | 'turntable' | 'panorama';
const MODES: { mode: Mode; label: string }[] = [
  { mode: 'orbit', label: 'Objeto' },
  { mode: 'turntable', label: 'Plataforma' },
  { mode: 'panorama', label: 'Paisaje' },
];
/** Modos que usan el giroscopio para decidir cuándo tomar cada foto. */
const usesGyro = (m: Mode) => m === 'orbit' || m === 'panorama';
const SVG = 'http://www.w3.org/2000/svg';

export const captureView: View = async ({ root, signal }) => {
  const savedMode = localStorage.getItem('spin360.mode') as Mode;
  let mode: Mode = MODES.some((m) => m.mode === savedMode) ? savedMode : 'orbit';
  let frameCount = Number(localStorage.getItem('spin360.frames')) || 36;
  let turnSeconds = Number(localStorage.getItem('spin360.turnSeconds')) || 20;
  let running = false;
  let shotTimers: number[] = [];
  let progressRaf = 0;
  let stopwatch: { start: number; raf: number } | null = null;
  let stream: MediaStream | null = null;
  let stopSensors: (() => void) | null = null;
  let timer = 0;
  let wakeLock: WakeLockSentinel | null = null;
  let frames: Promise<Blob>[] = [];
  /** Inclinación del teléfono al tomar cada foto (modo Objeto). */
  let rolls: number[] = [];
  let currentRoll = 0;
  let stopRoll: (() => void) | null = null;
  let grabW = FRAME_W;
  let grabH = FRAME_H;
  let ghostUrl = '';

  // ---------- Interfaz ----------
  const video = h('video', { playsInline: true, muted: true, autoplay: true, class: 'stage-video' });
  const ghost = h('img', { class: 'ghost', alt: '', hidden: true });
  const ring = document.createElementNS(SVG, 'svg');
  ring.setAttribute('viewBox', '-50 -50 100 100');
  ring.classList.add('ring');
  const hint = h('div', { class: 'stage-hint', role: 'status', 'aria-live': 'polite' });
  const counter = h('div', { class: 'stage-counter' });
  const reticle = h('div', { class: 'reticle' });
  const stage = h('div', { class: 'stage' }, video, ghost, reticle, ring, counter, hint);

  const modeBtns = MODES.map(({ mode: m, label }) =>
    h('button', {
      class: 'seg-btn',
      onClick: () => { mode = m; localStorage.setItem('spin360.mode', m); syncControls(); },
    }, label),
  );
  const framesSel = h('select', {
    'aria-label': 'Fotos por vuelta',
    onChange: () => { frameCount = Number(framesSel.value); localStorage.setItem('spin360.frames', framesSel.value); drawRing(0); syncControls(); },
  }, ...[24, 36, 48, 72].map((n) => h('option', { value: n, selected: n === frameCount }, `${n} fotos`)));
  // Plataforma: tiempo que tarda en dar una vuelta completa (escrito o cronometrado).
  const turnInput = h('input', {
    type: 'number', class: 'input turn-input', step: '0.1', min: MIN_TURN_S, max: MAX_TURN_S,
    inputMode: 'decimal', value: String(turnSeconds), 'aria-label': 'Tiempo por vuelta en segundos',
    onInput: () => {
      turnSeconds = Number(turnInput.value.replace(',', '.'));
      if (Number.isFinite(turnSeconds) && turnSeconds > 0) localStorage.setItem('spin360.turnSeconds', String(turnSeconds));
      syncControls();
    },
  });
  const timeBtn = h('button', { class: 'btn stopwatch-btn', onClick: () => toggleStopwatch() });
  const turnRow = h('label', { class: 'turn-row' },
    h('span', {}, 'Tiempo por vuelta (s)'), turnInput, timeBtn);
  const mainBtn = h('button', { class: 'btn btn-primary btn-lg capture-btn', onClick: () => (running ? cancel() : start()) });
  const help = h('p', { class: 'muted capture-help' });

  // Pantalla completa en vertical: la barra superior y los controles van sobre el video.
  stage.prepend(
    h('header', { class: 'topbar capture-topbar' },
      h('button', { class: 'btn btn-icon', onClick: () => navigate(''), 'aria-label': 'Volver' }, icon('back')),
      h('div', { class: 'brand' }, 'Nueva vista 360'),
    ),
  );
  stage.append(
    h('div', { class: 'capture-panel' },
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Modo de captura' }, ...modeBtns),
      h('div', { class: 'capture-opts' }, framesSel),
      turnRow,
      help,
      mainBtn,
    ),
  );
  root.append(h('div', { class: 'capture' }, stage));

  function syncControls(): void {
    modeBtns.forEach((b, i) => b.classList.toggle('active', MODES[i].mode === mode));
    // En paisaje no hay un objeto que centrar.
    reticle.hidden = mode === 'panorama';
    modeBtns.forEach((b) => (b.disabled = running));
    framesSel.disabled = turnInput.disabled = timeBtn.disabled = running;
    turnRow.hidden = mode !== 'turntable';
    if (mode !== 'turntable' || running) cancelStopwatch();
    if (!stopwatch) timeBtn.textContent = 'Cronometrar';
    mainBtn.replaceChildren(icon(running ? 'stop' : 'camera'), running ? 'Cancelar' : 'Empezar captura');
    mainBtn.classList.toggle('btn-danger', running);
    const error = mode === 'turntable' && !running ? validateTurn(turnSeconds * 1000, frameCount) : null;
    mainBtn.disabled = !!error;
    help.classList.toggle('error', !!error);
    if (running) {
      if (mode === 'turntable') help.textContent = 'Mantén el teléfono quieto hasta que termine la vuelta.';
      return;
    }
    help.textContent = error ?? (mode === 'orbit'
      ? 'Coloca el objeto en el centro y camina a su alrededor a velocidad constante, manteniendo la misma altura. Las fotos se toman solas.'
      : mode === 'panorama'
        ? 'Quédate en el mismo lugar, sostén el teléfono vertical frente a ti y gira sobre ti mismo lentamente. Las fotos se toman solas.'
        : stopwatch
        ? 'Toca Detener cuando la marca vuelva a pasar frente al mismo punto.'
        : 'Deja el teléfono fijo frente a la plataforma girando e indica cuánto tarda en dar una vuelta. Para medirlo, toca Cronometrar cuando una marca de la plataforma pase frente a un punto fijo y Detener cuando vuelva a pasar.');
  }

  // ---------- Cronómetro de la vuelta ----------
  function toggleStopwatch(): void {
    if (!stopwatch) {
      stopwatch = { start: performance.now(), raf: 0 };
      const tick = () => {
        if (!stopwatch) return;
        timeBtn.textContent = `Detener · ${formatSeconds(performance.now() - stopwatch.start)} s`;
        stopwatch.raf = requestAnimationFrame(tick);
      };
      tick();
      syncControls();
      return;
    }
    const ms = performance.now() - stopwatch.start;
    cancelStopwatch();
    turnSeconds = Math.round(ms / 100) / 10;
    turnInput.value = String(turnSeconds);
    localStorage.setItem('spin360.turnSeconds', String(turnSeconds));
    syncControls();
  }

  function cancelStopwatch(): void {
    if (stopwatch) cancelAnimationFrame(stopwatch.raf);
    stopwatch = null;
  }

  function drawRing(done: number, progressDeg = 0): void {
    ring.replaceChildren();
    const n = frameCount;
    const r = 46;
    for (let i = 0; i < n; i++) {
      const a0 = ((i / n) * 360 - 90 + 0.8) * (Math.PI / 180);
      const a1 = (((i + 1) / n) * 360 - 90 - 0.8) * (Math.PI / 180);
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('d', `M ${r * Math.cos(a0)} ${r * Math.sin(a0)} A ${r} ${r} 0 0 1 ${r * Math.cos(a1)} ${r * Math.sin(a1)}`);
      p.classList.add('ring-seg');
      if (i < done) p.classList.add('done');
      ring.appendChild(p);
    }
    if (running) {
      const a = (progressDeg - 90) * (Math.PI / 180);
      const dot = document.createElementNS(SVG, 'circle');
      dot.setAttribute('cx', String(r * Math.cos(a)));
      dot.setAttribute('cy', String(r * Math.sin(a)));
      dot.setAttribute('r', '2.6');
      dot.classList.add('ring-dot');
      ring.appendChild(dot);
    }
    counter.textContent = running ? `${done} / ${n}` : '';
  }

  // ---------- Cámara ----------
  async function startCamera(): Promise<void> {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      if (signal.aborted) return stopCamera();
      // Mantener la pantalla en vertical (solo funciona en la app instalada o en pantalla completa).
      (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })
        .lock?.('portrait')
        .catch(() => undefined);
      video.srcObject = stream;
      await video.play().catch(() => undefined);
    } catch (e) {
      const name = (e as DOMException).name;
      hint.textContent = name === 'NotAllowedError'
        ? 'Necesitas permitir el acceso a la cámara para capturar.'
        : 'No se pudo abrir la cámara.';
      mainBtn.disabled = true;
    }
  }

  function stopCamera(): void {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  const grabCanvas = document.createElement('canvas');

  /** Recorta el mayor rectángulo 9:16 centrado del video (lo mismo que se ve en pantalla). */
  function grab(): Promise<Blob> {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    let sw = vw;
    let sh = (vw * FRAME_H) / FRAME_W;
    if (sh > vh) {
      sh = vh;
      sw = (vh * FRAME_W) / FRAME_H;
    }
    grabCanvas.width = grabW;
    grabCanvas.height = grabH;
    const ctx = grabCanvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, grabW, grabH);
    // toBlob copia el contenido al llamarlo, así que el canvas puede reutilizarse.
    return canvasToBlob(grabCanvas, 'image/jpeg', 0.85);
  }

  function flash(): void {
    stage.classList.remove('flash');
    void stage.offsetWidth;
    stage.classList.add('flash');
    navigator.vibrate?.(15);
  }

  // ---------- Captura ----------
  async function start(): Promise<void> {
    if (!stream || video.videoWidth === 0) return toast('La cámara aún no está lista.');
    if (usesGyro(mode) && !(await requestOrientationPermission())) {
      return toast(
        'Chrome bloqueó los sensores de movimiento. Actívalos en la configuración del sitio (ícono junto a la dirección) o usa el modo plataforma giratoria.',
        undefined,
        7000,
      );
    }
    if (mode === 'turntable') {
      const error = validateTurn(turnSeconds * 1000, frameCount);
      if (error) return toast(error);
    }
    running = true;
    frames = [];
    rolls = [];
    currentRoll = 0;
    const stabilizable = mode === 'orbit';
    grabW = stabilizable ? ORBIT_W : FRAME_W;
    grabH = stabilizable ? ORBIT_H : FRAME_H;
    if (stabilizable) {
      stopRoll = watchRoll((r) => { currentRoll = Math.max(-MAX_ROLL, Math.min(MAX_ROLL, r)); });
    }
    syncControls();
    wakeLock = await navigator.wakeLock?.request('screen').catch(() => null) ?? null;
    if (usesGyro(mode)) startOrbit();
    else startTurntable();
  }

  function startOrbit(): void {
    const planner = new OrbitPlanner(frameCount);
    const tracker = new RotationTracker();
    let baseBeta: number | null = null;
    let lastWarn = 0;
    let sensorSeen = false;

    frames[0] = grab();
    rolls[0] = currentRoll;
    frames[0].then((b) => {
      ghostUrl = URL.createObjectURL(b);
      ghost.src = ghostUrl;
    });
    flash();
    drawRing(1);
    const panorama = mode === 'panorama';
    hint.textContent = panorama ? 'Empieza a girar sobre ti mismo.' : 'Empieza a caminar alrededor del objeto.';

    stopSensors = watchOrientation((s) => {
      sensorSeen = true;
      if (s.heading === null) {
        hint.textContent = 'Sostén el teléfono en vertical, apuntando al objeto.';
        return;
      }
      baseBeta ??= s.beta;
      const total = tracker.update(s.heading);
      const now = performance.now();
      for (const e of planner.update(total)) {
        if (e.type === 'capture') {
          frames[e.index] = grab();
          rolls[e.index] = currentRoll;
          flash();
          if (e.duplicate && now - lastWarn > 1500) {
            hint.textContent = 'Más despacio, por favor.';
            lastWarn = now;
          }
        } else if (e.type === 'backwards' && now - lastWarn > 1500) {
          hint.textContent = 'Sigue girando en el mismo sentido.';
          lastWarn = now;
        } else if (e.type === 'done') {
          // Objeto: la vista gira al revés que la cámara. Paisaje: la vista sigue a la cámara.
          if (panorama) void finish(planner.direction < 0, 'panorama');
          else void finish(planner.direction > 0, 'object');
          return;
        }
      }
      if (now - lastWarn > 1500) {
        hint.textContent = Math.abs(s.beta - baseBeta) > 12
          ? 'Mantén el teléfono a la misma altura e inclinación.'
          : 'Bien, sigue así.';
      }
      // Fantasma del primer fotograma para cerrar bien la vuelta
      ghost.hidden = planner.progress < 360 - planner.step * 3;
      drawRing(planner.captured, planner.progress);
    });

    timer = window.setTimeout(() => {
      if (!sensorSeen && running) {
        cancel(true);
        toast('No se detecta el giroscopio en este dispositivo. Usa el modo plataforma giratoria.', undefined, 6000);
      }
    }, 2000);
  }

  function startTurntable(): void {
    const turnMs = turnSeconds * 1000;
    const times = shotTimes(turnMs, frameCount);
    let countdown = 3;
    hint.textContent = `Empieza en ${countdown}…`;
    drawRing(0);
    timer = window.setInterval(() => {
      countdown--;
      if (countdown > 0) {
        hint.textContent = `Empieza en ${countdown}…`;
        return;
      }
      clearInterval(timer);
      // Cada foto se programa respecto de t0 (no encadenando intervalos), así no se acumula desfase.
      const t0 = performance.now();
      const shoot = () => {
        frames.push(grab());
        flash();
        if (frames.length >= frameCount) void finish(false, 'object');
      };
      shotTimers = times.map((t) => window.setTimeout(shoot, Math.max(0, t0 + t - performance.now())));
      const progress = () => {
        if (!running) return;
        const elapsed = Math.min(performance.now() - t0, turnMs);
        drawRing(frames.length, (360 * elapsed) / turnMs);
        hint.textContent = `Capturando… ${formatSeconds(elapsed)} / ${formatSeconds(turnMs)} s`;
        progressRaf = requestAnimationFrame(progress);
      };
      progress();
    }, 1000);
  }

  function stopCapture(): void {
    running = false;
    clearTimeout(timer);
    clearInterval(timer);
    shotTimers.forEach((t) => clearTimeout(t));
    shotTimers = [];
    cancelAnimationFrame(progressRaf);
    stopSensors?.();
    stopSensors = null;
    stopRoll?.();
    stopRoll = null;
    void wakeLock?.release().catch(() => undefined);
    wakeLock = null;
    ghost.hidden = true;
  }

  async function cancel(silent = false): Promise<void> {
    if (!silent) {
      const ok = await dialog({
        title: '¿Cancelar la captura?',
        body: 'Se descartarán las fotos tomadas.',
        actions: [
          { label: 'Seguir', value: 'no' },
          { label: 'Descartar', value: 'yes', primary: true },
        ],
      });
      if (ok !== 'yes' || !running) return;
    }
    stopCapture();
    frames = [];
    hint.textContent = '';
    syncControls();
    drawRing(0);
  }

  async function finish(reverse: boolean, kind: SpinKind): Promise<void> {
    stopCapture();
    hint.textContent = 'Guardando…';
    mainBtn.disabled = true;
    try {
      let blobs = await Promise.all(frames);
      let frameW = FRAME_W;
      let frameH = FRAME_H;
      if (grabW !== FRAME_W) {
        ({ blobs, frameW, frameH } = await stabilizeFrames(blobs));
      }
      const id = newId();
      const createdAt = Date.now();
      await saveSpin(
        {
          id,
          name: `Vista ${formatDate(createdAt)}`,
          createdAt,
          frameCount: blobs.length,
          frameSize: frameW,
          frameWidth: frameW,
          frameHeight: frameH,
          kind,
          reverse,
          start: 0,
          thumb: await makeThumb(blobs[0]),
        },
        blobs,
      );
      navigate(`ver/${id}`, true);
    } catch (e) {
      console.error(e);
      toast('No se pudo guardar la captura.');
      mainBtn.disabled = false;
      syncControls();
    }
  }

  // ---------- Estabilización (modo Objeto) ----------
  /** Muestra la primera foto y espera a que se toque el objeto. Devuelve el punto en píxeles de la foto, o null. */
  function askTap(first: Blob): Promise<{ x: number; y: number } | null> {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(first);
      let point: { x: number; y: number } | null = null;
      const img = h('img', { class: 'tap-image', src: url, alt: 'Primera foto de la vuelta' });
      const marker = h('div', { class: 'tap-marker', hidden: true });
      const done = h('button', { class: 'btn btn-primary', disabled: true, onClick: () => close(point) }, 'Estabilizar');
      const overlay = h('div', { class: 'tap-overlay' },
        img, marker,
        h('div', { class: 'tap-text' }, 'Toca el objeto para mantenerlo centrado en toda la vuelta.'),
        h('div', { class: 'tap-actions' },
          h('button', { class: 'btn', onClick: () => close(null) }, 'Omitir'),
          done,
        ),
      );
      img.addEventListener('click', (e) => {
        const r = img.getBoundingClientRect();
        point = {
          x: ((e.clientX - r.left) / r.width) * grabW,
          y: ((e.clientY - r.top) / r.height) * grabH,
        };
        marker.style.left = `${e.clientX - r.left}px`;
        marker.style.top = `${e.clientY - r.top}px`;
        marker.hidden = false;
        done.disabled = false;
      });
      function close(p: { x: number; y: number } | null): void {
        overlay.remove();
        URL.revokeObjectURL(url);
        resolve(p);
      }
      signal.addEventListener('abort', () => close(null));
      stage.append(overlay);
    });
  }

  async function stabilizeFrames(blobs: Blob[]): Promise<{ blobs: Blob[]; frameW: number; frameH: number }> {
    const tap = await askTap(blobs[0]);
    hint.textContent = tap ? 'Estabilizando… 0 %' : 'Guardando…';
    const angles = blobs.map((_, i) => rolls[i] ?? 0);
    try {
      const r = await stabilize(
        { frames: blobs, angles, tap, plainW: FRAME_W, plainH: FRAME_H },
        (f) => { if (tap) hint.textContent = `Estabilizando… ${Math.round(f * 100)} %`; },
      );
      if (tap && !r.stabilized) {
        toast(`No se pudo estabilizar (${r.reason ?? 'seguimiento inseguro'}); se guardó sin cambios.`, undefined, 6000);
      }
      return { blobs: r.frames, frameW: r.outW, frameH: r.outH };
    } catch (e) {
      // Si el worker falla, se guardan las fotos solo reducidas.
      console.error('Spin360: error al estabilizar', e);
      if (tap) toast('No se pudo estabilizar; se guardó sin cambios.', undefined, 6000);
      hint.textContent = 'Guardando…';
      const plan = identityPlan(blobs.length, grabW, grabH, FRAME_W, FRAME_H);
      return { blobs: await applyPlan(blobs, plan), frameW: FRAME_W, frameH: FRAME_H };
    }
  }

  signal.addEventListener('abort', () => {
    cancelStopwatch();
    stopCapture();
    stopCamera();
    if (ghostUrl) URL.revokeObjectURL(ghostUrl);
  });

  syncControls();
  drawRing(0);
  await startCamera();
};

import './styles.css';
import { initInstall } from './pwa/install';
import { initUpdates } from './pwa/updates';
import { navigate, startRouter } from './router';
import { addToInbox } from './storage/db';
import { captureView } from './views/capture';
import { homeView } from './views/home';
import { openView } from './views/open';
import { viewerView } from './views/viewer';

initInstall();
initUpdates();

// Archivos abiertos con la app desde el sistema (file_handlers, Chrome de escritorio)
window.launchQueue?.setConsumer(async (params) => {
  if (!params.files?.length) return;
  for (const handle of params.files) {
    const file = await handle.getFile();
    await addToInbox(file, file.name);
  }
  navigate('abrir');
});

startRouter({
  '': homeView,
  capturar: captureView,
  ver: viewerView,
  abrir: openView,
});

# Spin360

PWA para crear **vistas 360° de productos**, como las de las tiendas en línea, usando la cámara y el giroscopio del teléfono. Las vistas se comparten por WhatsApp y se abren con la misma app. No tiene backend: todo se guarda en el dispositivo y se publica en GitHub Pages.

Está pensada para **Google Chrome** (Android y escritorio), el navegador con la implementación de PWA más completa: instalación, Web Share, Web Share Target, `file_handlers` y `launch_handler`.

## Funciones

- **Captura orbital**: rodea el objeto con el teléfono. La app calcula hacia dónde apunta la cámara con el giroscopio y toma una foto cada 360/N grados (24, 36, 48 o 72 fotos). Incluye una guía circular de progreso, avisos si giras demasiado rápido, retrocedes o cambias de altura, y una superposición del primer fotograma para cerrar bien la vuelta.
- **Estabilización**: al terminar una captura de objeto, tocas el objeto en la primera foto y la app lo sigue en toda la vuelta (seguimiento por correlación, sin IA ni descargas). Endereza cada foto con la inclinación medida por el acelerómetro y la recorta para que el objeto quede centrado y del mismo tamaño. Las fotos se capturan a 720×1280 para conservar resolución al recortar; si el seguimiento no es confiable, la vista se guarda sin estabilizar.
- **Paisaje**: te quedas en un mismo lugar y giras sobre ti mismo con el teléfono vertical. Las fotos se toman con el giroscopio, igual que con los objetos. En el visor, el modo «mirar alrededor» hace que la vista gire con el teléfono.
- **Plataforma giratoria**: el teléfono queda fijo e indicas cuánto tarda la plataforma en dar una vuelta (puedes cronometrarla con la app). Las fotos se reparten de forma pareja en ese tiempo, así que la vista cierra exactamente en una vuelta.
- **Visor 360**: se arrastra con inercia, tiene reproducción automática, giro inclinando el teléfono, zoom con dos dedos, rueda del mouse o doble toque, y pantalla completa.
- **Galería local** en IndexedDB: renombrar, invertir el sentido de giro, elegir la foto inicial y eliminar.
- **Compartir por WhatsApp** con el menú nativo de compartir.
- **Abrir vistas recibidas**:
  - Android con la app instalada: en WhatsApp, Compartir → Spin360 (Web Share Target).
  - Desde la app: botón «Abrir» o arrastrar y soltar el archivo.
  - Chrome de escritorio: «Abrir con» → Spin360 (`file_handlers`).
- **PWA network first**: siempre intenta la red primero (tiempo límite de 3 s) y, sin conexión, usa la caché. Propone instalarse la primera vez que se abre y avisa cuando hay una versión nueva.

## Formato de intercambio

Sin servidor no se puede enviar un enlace a la vista, así que se comparte **una sola imagen JPEG** con todos los fotogramas en cuadrícula:

```
┌───────────────────────────────┐
│ ■□■■□□■ … (48 bloques)        │  franja de cabecera: identificador, versión, tipo (objeto
├───┬───┬───┬───┬───┬───┬───┬───┤  o paisaje), proporción, columnas, filas, fotogramas,
│ 0 │ 1 │ 2 │ 3 │ 4 │ 5 │ 6 │ 7 │  sentido de giro y CRC-8
├───┼───┼───┼───┼───┼───┼───┼───┤
│ 8 │ … │   │   │   │   │   │   │  fotogramas verticales 9:16 de 540×960 (máx. 4096 px de lado)
└───┴───┴───┴───┴───┴───┴───┴───┘
```

- La versión 2 del formato usa fotos verticales 9:16; la versión 1 (fotos cuadradas) se sigue leyendo.
- Los bloques de la cabecera son grandes y se leen con un umbral adaptativo, así que **resisten la recompresión y el reescalado de WhatsApp** al enviarla como foto. La cuadrícula se ubica por proporciones.
- Si la imagen llega intacta (enviada como **documento**), también se leen el nombre y la fecha desde un segmento COM del JPEG, y se conserva la resolución completa.
- En el chat se ve una vista previa con la cuadrícula, así que se entiende qué es.

Detalle en [`src/share/format.ts`](src/share/format.ts).

## Desarrollo

```bash
npm install
npm run dev      # servidor de desarrollo
npm test         # pruebas unitarias (Vitest)
npm run build    # compilación en dist/
npm run icons    # regenera los PNG de public/icons a partir de icon.svg (requiere Playwright)
```

La cámara y los sensores necesitan HTTPS. Para probar en el teléfono durante el desarrollo, usa `npm run dev -- --host` con depuración remota de Chrome (`chrome://inspect`, reenvío de puertos) o despliega en GitHub Pages.

## Despliegue en GitHub Pages

1. En el repositorio: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Cada push a `main` ejecuta las pruebas, compila y publica. En las otras ramas solo se ejecutan las pruebas y la compilación.

La app usa rutas relativas (`base: './'`), así que funciona con cualquier nombre de repositorio: `https://<usuario>.github.io/spin360/`.

## Estructura

```
src/
├─ main.ts            punto de entrada, rutas y launchQueue
├─ router.ts          rutas por hash (#/, #/capturar, #/ver/:id, #/abrir)
├─ sw.ts              service worker: network first y Web Share Target
├─ capture/           orientación (rumbo de la cámara) y planificador de la órbita
├─ viewer/player.ts   reproductor 360 en canvas
├─ share/             formato de la imagen, compartir e importar
├─ storage/db.ts      IndexedDB
├─ pwa/               aviso de instalación y de actualización
├─ views/             pantallas
└─ ui/dom.ts          utilidades de interfaz
```

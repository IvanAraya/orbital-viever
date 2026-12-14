import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// base relativa: la app funciona en https://<usuario>.github.io/<cualquier-repo>/
export default defineConfig({
  base: './',
  build: { target: 'es2022' },
  plugins: [
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
      },
      manifest: {
        id: './',
        name: 'Spin360 – Vistas 360° de productos',
        short_name: 'Spin360',
        description: 'Crea vistas 360° de productos con la cámara y el giroscopio, y compártelas por WhatsApp.',
        lang: 'es',
        dir: 'ltr',
        start_url: './',
        scope: './',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        orientation: 'portrait',
        theme_color: '#0f1115',
        background_color: '#0f1115',
        categories: ['photo', 'shopping', 'productivity'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          {
            name: 'Nueva captura',
            short_name: 'Capturar',
            url: './#/capturar',
            icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
        // Recibir imágenes compartidas desde WhatsApp (Android, app instalada)
        share_target: {
          action: './share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            title: 'title',
            text: 'text',
            url: 'url',
            files: [{ name: 'file', accept: ['image/jpeg', 'image/png', 'image/webp', 'image/*'] }],
          },
        },
        // Abrir archivos .jpg con la app (Chrome de escritorio)
        file_handlers: [
          { action: './', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } },
        ],
        launch_handler: { client_mode: ['navigate-existing', 'auto'] },
      },
    }),
  ],
});

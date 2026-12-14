// Genera los PNG de los íconos a partir de public/icons/icon.svg (usa Playwright).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// Playwright puede estar instalado en el proyecto o de forma global.
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const svg = readFileSync(new URL('../public/icons/icon.svg', import.meta.url), 'utf8');
const toUrl = (s) => 'data:image/svg+xml;base64,' + Buffer.from(s).toString('base64');
// Maskable: mismo dibujo con el fondo a sangre (sin esquinas); el dibujo ya cabe en la zona segura del 80 %.
const maskableSvg = svg.replace('rx="112"', 'rx="0"');
const out = (f) => new URL(`../public/icons/${f}`, import.meta.url).pathname;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function render(size, file, maskable = false) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">
    <img src="${toUrl(maskable ? maskableSvg : svg)}" width="${size}" height="${size}" style="display:block"></body></html>`);
  await page.screenshot({ path: out(file), omitBackground: true });
}
await render(192, 'icon-192.png');
await render(512, 'icon-512.png');
await render(512, 'maskable-512.png', true);
await browser.close();
console.log('Íconos generados');

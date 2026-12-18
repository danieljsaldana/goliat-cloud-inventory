// Render the public product page artwork locally. No connection to an Azure tenant is needed.
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const asset = (file) => new URL('../site/assets/' + file, import.meta.url);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.route('**/*', (route) => route.abort());
  const fonts = await Promise.all(
    [500, 700].map(async (weight) => {
      const file = await readFile(asset('dm-sans-latin-' + weight + '-normal.woff2'));
      return `@font-face { font-family: 'DM Sans'; font-weight: ${weight}; src: url(data:font/woff2;base64,${file.toString('base64')}) format('woff2'); }`;
    }),
  );
  const artwork = await readFile(asset('social-card.svg'), 'utf8');
  await page.setContent(
    '<style>body{margin:0}svg{display:block}' + fonts.join('') + '</style>' + artwork,
  );
  await page.evaluate(async () => document.fonts.ready);
  await writeFile(asset('social-card.png'), await page.screenshot());

  const icon = await readFile(asset('favicon.svg'), 'utf8');
  for (const [file, size] of [
    ['favicon-32.png', 32],
    ['apple-touch-icon.png', 180],
  ]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      '<style>body{margin:0;background:' +
        (size === 180 ? '#006f65' : 'transparent') +
        '}svg{width:100%;height:auto;display:block}</style>' +
        icon,
    );
    await writeFile(asset(file), await page.screenshot({ omitBackground: true }));
  }
} finally {
  await browser.close();
}

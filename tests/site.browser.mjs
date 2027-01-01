import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { demoFrame } from '../scripts/demo-history.mjs';
import { demoDate } from '../scripts/site-insights.mjs';
import { records } from '../src/core/table/index.js';
import { getCategoryOverview, resourceTags } from '../src/core/inventory/categories.js';
import { getOverviewData } from '../src/core/inventory/overview.js';
import { METRIC_PERIODS } from '../src/features/administration/metricPeriods.js';
import { validateSchedule } from '../server/administration/schedule.mjs';

const state = {};
const { files: seed } = demoFrame(0, demoDate);
const prefix = '/goliat-cloud-inventory/';

const starsURL =
  'https://raw.githubusercontent.com/danieljsaldana/goliat-cloud-inventory/github-stats/stars.json';
const repository = 'https://github.com/danieljsaldana/goliat-cloud-inventory';
const starsCacheKey = 'goliat:github-stars-snapshot:danieljsaldana/goliat-cloud-inventory';
const isStarsURL = (value) => {
  const url = new URL(value);
  return `${url.origin}${url.pathname}` === starsURL;
};
async function createSitePage(options = {}) {
  const page = await state.browser.newPage(options);
  await page.route(isStarsURL, (route) =>
    route.fulfill({
      json: {
        repository: 'https://github.com/danieljsaldana/goliat-cloud-inventory',
        count: 0,
        checked_at: new Date().toISOString(),
      },
    }),
  );
  return page;
}

const contentTypes = {
  js: 'text/javascript',
  json: 'application/json',
  css: 'text/css',
  html: 'text/html',
  svg: 'image/svg+xml',
  png: 'image/png',
  woff2: 'font/woff2',
  txt: 'text/plain',
};

before(async () => {
  const files = new Map([
    [
      prefix,
      { body: await readFile(new URL('../site/index.html', import.meta.url)), type: 'text/html' },
    ],
  ]);
  for (const name of [
    'demo.js',
    'overview.js',
    'demo.css',
    'demo-dom.js',
    'admin-demo.js',
    'admin-demo.css',
    'insights-demo.js',
    'insights-model.js',
    'insights-demo.css',
    'github.js',
  ]) {
    files.set(`${prefix}${name}`, {
      body: await readFile(new URL(`../site/${name}`, import.meta.url)),
      type: contentTypes[name.split('.').at(-1)],
    });
  }
  const assets = fileURLToPath(new URL('../site/assets/', import.meta.url));
  for (const entry of await readdir(assets, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const name = relative(assets, path).split(sep).join('/');
    files.set(`${prefix}assets/${name}`, {
      body: await readFile(path),
      type: contentTypes[name.split('.').at(-1)] || 'application/octet-stream',
    });
  }
  state.server = createServer((request, response) => {
    const file = files.get(new URL(request.url, 'http://localhost').pathname);
    response.writeHead(file ? 200 : 404, { 'Content-Type': file?.type || 'text/plain' });
    response.end(file?.body || 'Not found');
  });
  await new Promise((resolve, reject) => {
    state.server.once('error', reject);
    state.server.listen(0, '127.0.0.1', resolve);
  });
  state.url = `http://127.0.0.1:${state.server.address().port}${prefix}`;
  state.browser = await chromium.launch();
});

after(async () => {
  await state.browser?.close();
  if (state.server?.listening) {
    await new Promise((resolve, reject) => {
      state.server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test('los datos publicados proceden exclusivamente de la semilla del repositorio', async () => {
  const data = JSON.parse(
    await readFile(new URL('../site/assets/demo-data.json', import.meta.url), 'utf8'),
  );
  assert.equal(data.source, 'repository-demo-seed');
  assert.equal(data.resources.length, 218);
  assert.deepEqual(data.insights, {
    counts: { added: 2, modified: 10, removed: 1 },
    opportunities: 30,
    score: 93,
  });
  assert.equal(data.resources.find((r) => r.name === 'vm-demo-004').demoCostCents, 1872);
  assert.equal(data.subscriptions.length, 5);
  assert.equal(data.management.source, 'synthetic-management-example');
  assert.equal(data.management.members.length, 6);
  assert.ok(
    data.management.members.every(
      (member) =>
        member.name.startsWith('Demo ') &&
        member.email.endsWith('@demo.example') &&
        member.objectId.startsWith('00000000-0000-4000-8000-'),
    ),
  );
  assert.deepEqual(
    data.resources.map(({ id }) => id),
    records(seed.resources).map(({ id }) => id),
  );
  for (const category of data.categories) {
    assert.deepEqual(
      category.resourceIds,
      getCategoryOverview(seed, category.id).rows.map(({ id }) => id),
    );
  }
  assert.equal(
    data.resources.every(
      ({ demoCostCents }) => Number.isInteger(demoCostCents) && demoCostCents > 0,
    ),
    true,
  );
});

for (const [locale, width] of [
  ['en', 1440],
  ['es', 390],
]) {
  test(`el menú, la búsqueda y la paginación usan datos reales de prueba en ${locale} a ${width}px`, async () => {
    const page = await createSitePage({ viewport: { width, height: 1000 }, locale });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const panel = page.locator('#inventory-panel');
    async function choose(view) {
      const link = page.locator(`[data-view="${view}"]`);
      if (await link.isVisible()) await link.click();
      else await panel.locator('[data-control="view"]').selectOption(view);
    }
    try {
      await page.goto(state.url);
      await expect(page.locator('.dashboard')).toHaveAttribute('data-demo-ready', 'true');
      const overview = getOverviewData(seed);
      await expect(panel.locator('[data-metric="resources"] strong')).toHaveText(
        String(overview.total),
      );
      await expect(panel.locator('[data-metric="providers"] strong')).toHaveText(
        String(overview.providerCount),
      );
      await expect(panel.locator('[data-metric="subscriptions"] strong')).toHaveText(
        String(overview.activeSubscriptions),
      );
      await expect(panel.locator('[data-metric="coverage"] strong')).toHaveText(
        `${overview.coveragePercent}%`,
      );
      for (const group of [
        'compute',
        'containers',
        'web',
        'network',
        'databases',
        'security',
        'tags',
      ]) {
        await choose(group);
        const rows = getCategoryOverview(seed, group).rows;
        await expect(panel.locator('[data-metric="resources"] strong')).toHaveText(
          String(rows.length),
        );
        assert.deepEqual(
          await panel.locator('tbody .demo-resource-name').allTextContents(),
          rows.slice(0, 5).map(({ name }) => name),
        );
      }
      await choose('resources');
      await panel.locator('[data-control="page-size"]').selectOption('20');
      const visited = [];
      for (const index of Array.from(
        { length: Math.ceil(overview.total / 20) },
        (_, index) => index,
      )) {
        await expect(panel.locator('.demo-page')).toContainText(`${index + 1} / 11`);
        visited.push(...(await panel.locator('tbody .demo-resource-name').allTextContents()));
        if (await panel.locator('[data-page="next"]').isEnabled())
          await panel.locator('[data-page="next"]').click();
      }
      assert.deepEqual(
        visited,
        records(seed.resources).map(({ name }) => name),
      );
      await expect(panel.locator('[data-page="next"]')).toBeDisabled();
      const resource = records(seed.resources)[0];
      await panel.locator('[data-control="search"]').fill(resource.name);
      await expect(panel.locator('tbody tr')).toHaveCount(1);
      await expect(panel.locator('[data-page="previous"]')).toBeDisabled();
      await panel.locator('tbody .demo-resource-name').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(resource.id);
      await expect(dialog).toContainText(Object.keys(resourceTags(resource))[0]);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await choose('subscriptions');
      await expect(panel.locator('tbody tr')).toHaveCount(5);
      const empty = records(seed.subscriptions)[3];
      await panel.getByRole('button', { name: empty.subscriptionName, exact: true }).click();
      await expect(panel.locator('tbody tr')).toHaveCount(0);
      await expect(panel.locator('.demo-empty')).toBeVisible();
      await expect(panel.locator('[data-metric="resources"] strong')).toHaveText('0');
      await panel.locator('.demo-empty button').click();
      await expect(panel.locator('[data-metric="resources"] strong')).toHaveText('218');
      await choose('tags');
      await panel.locator('[data-control="tags"]').selectOption('without');
      const untagged = records(seed.resources).filter(
        (row) => Object.keys(resourceTags(row)).length === 0,
      );
      assert.deepEqual(
        await panel.locator('tbody .demo-resource-name').allTextContents(),
        untagged.map(({ name }) => name),
      );
      await choose('resources');
      const scope = records(seed.subscriptions)[1].subscriptionId;
      await panel.locator('[data-control="scope"]').selectOption(scope);
      await expect(panel.locator('[data-metric="resources"] strong')).toHaveText(
        String(
          records(seed.resources).filter(({ subscriptionId }) => subscriptionId === scope).length,
        ),
      );
      await panel.locator('[data-control="search"]').fill('not-a-real-resource');
      await expect(panel.locator('tbody tr')).toHaveCount(0);
      await expect(panel.locator('[data-demo-results]')).toContainText('0–0');
      await page.locator(`[data-set-lang="${locale === 'en' ? 'es' : 'en'}"]`).click();
      await expect(panel.locator('[data-control="search"]')).toHaveValue('not-a-real-resource');
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
      );
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
}

test('el resumen abre la misma vista de la demo y mantiene su selección al traducir', async () => {
  const page = await createSitePage({
    locale: 'es',
    viewport: { width: 390, height: 900 },
    reducedMotion: 'reduce',
  });
  try {
    await page.goto(state.url);
    const overview = page.locator('.overview');
    const value = overview.locator('.ring strong');
    await expect(overview.locator('[data-summary="inventory"]')).toBeVisible();
    await expect(value).toHaveText('218');
    await overview.locator('.step-controls button').last().click();
    await expect(overview.locator('[data-summary="finops"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await overview.locator('a').click();
    await expect(page.locator('#finops-panel')).toBeVisible();
    await expect(page.locator('#finops-panel [data-metric="spend"] strong')).toHaveText(
      await value.innerText(),
    );
    await overview.locator('[data-summary="insights"]').click();
    await expect(value).toHaveText('13');
    await overview.locator('a').click();
    await expect(page.locator('#insights-panel [data-metric="changes"] strong')).toHaveText('13');
    await overview.locator('[data-summary="tags"]').click();
    await page.locator('[data-set-lang="en"]').click();
    await expect(overview.locator('.breakdown h3')).toHaveText('Resources by tag status');
    await expect(value).toHaveText('94%');
    await overview.locator('a').click();
    await expect(page.locator('#inventory-panel [data-control="view"]')).toHaveValue('tags');
    const productLink = page.locator('.top-nav a[href="#features"]');
    await expect(productLink).toBeVisible();
    await productLink.click();
    await expect(productLink).toHaveAttribute('aria-current', 'location');
    await expect(page.locator('#features h2')).toBeInViewport();
  } finally {
    await page.close();
  }
});

test('Insights: la carga se aplaza hasta abrir la pestaña y los fallos se pueden reintentar', async () => {
  const page = await createSitePage({ locale: 'es', reducedMotion: 'reduce' });
  const panel = page.locator('#insights-panel');
  const requests = [];
  try {
    await page.route('**/assets/insights/snapshots.json', (route) => {
      requests.push(route.request().url());
      return route.fulfill({ status: 503, body: 'unavailable' });
    });
    await page.goto(state.url);
    await expect(page.locator('.dashboard')).toHaveAttribute('data-demo-ready', 'true');
    assert.deepEqual(requests, []);
    await page.locator('.hero a[href="#insights"]').click();
    await expect(panel.getByRole('alert')).toBeVisible();
    assert.equal(requests.length, 1);
    await page.locator('#inventory-tab').click();
    await expect(page.locator('#inventory-panel [data-metric="resources"] strong')).toHaveText(
      '218',
    );
    await page.locator('#insights-tab').click();
    await page.unroute('**/assets/insights/snapshots.json');
    await panel.getByRole('alert').getByRole('button').click();
    await expect(panel.locator('[data-metric="score"] strong')).toHaveText('93/100');
    await page.reload();
    await expect(page.locator('#insights-tab')).toHaveAttribute('aria-selected', 'true');
    await expect(panel.locator('.insight-point')).toHaveCount(12);
  } finally {
    await page.close();
  }
});

for (const [locale, width] of [
  ['es', 320],
  ['en', 1440],
]) {
  test(`Insights: comparación, historial, filtros, simulación y cuatro CSV en ${locale} a ${width}px`, async () => {
    const page = await createSitePage({
      viewport: { width, height: 980 },
      locale,
      reducedMotion: 'reduce',
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const panel = page.locator('#insights-panel');
    const control = (key) => panel.locator(`[data-control="${key}"]`);
    const metric = (key) => panel.locator(`[data-metric="${key}"] strong`);
    const view = (name) => panel.locator(`[data-insight-view="${name}"]`);
    const dialog = page.getByRole('dialog');
    const download = panel.locator('.insight-actions .demo-button-primary');
    async function csv(name, date = '2027-01-01') {
      const request = page.waitForEvent('download', { timeout: 5000 });
      await download.click();
      const file = await request;
      assert.equal(file.suggestedFilename(), `goliat-demo-${name}-${date}.csv`);
      const text = await readFile(await file.path(), 'utf8');
      assert.ok(text.startsWith('\uFEFF') && !text.includes('insights.'));
      return text.split('\r\n');
    }
    async function checkLayout(name) {
      await expect(view(name)).toHaveAttribute('aria-pressed', 'true');
      await expect(panel).not.toContainText('insights.');
      const overflow = await panel.evaluate((root) => {
        const nodes = [
          document.documentElement,
          root,
          ...root.querySelectorAll(
            '.insight-table, .metric, .insight-actions, .insight-views, .insight-bar, .insight-point',
          ),
        ];
        return nodes
          .filter((item) => item.scrollWidth > item.clientWidth + 1)
          .map((item) => [item.className, item.scrollWidth, item.clientWidth]);
      });
      assert.deepEqual(overflow, [], name);
      await panel.screenshot({ path: `test-results/site/${locale}-${width}-insights-${name}.png` });
    }
    try {
      await page.goto(`${state.url}#insights`);
      await expect(metric('resources')).toHaveText('218');
      await expect(metric('score')).toHaveText('93/100');
      await expect(metric('changes')).toHaveText('13');
      await expect(metric('monthly')).toHaveText(/1[,.]?153[.,]25/);
      await expect(panel.locator('.insight-point')).toHaveCount(12);
      await checkLayout('overview');
      await panel.locator('.insight-point').last().focus();
      await page.keyboard.press('Home');
      await expect(panel.locator('.insight-sample')).toHaveText(/2026.*71\/100/);
      await page.keyboard.press('ArrowRight');
      await expect(panel.locator('.insight-sample')).toHaveText(/74\/100/);
      await page.keyboard.press('End');
      await expect(panel.locator('.insight-sample')).toHaveText(/2027.*93\/100/);
      // Scrolling a focused chart under a stationary mouse can emit pointerenter.
      const firstPoint = panel.locator('.insight-point').first();
      await firstPoint.dispatchEvent('pointerenter', { pointerType: 'mouse' });
      await expect(panel.locator('.insight-sample')).toHaveText(/2027.*93\/100/);
      await firstPoint.hover();
      await expect(panel.locator('.insight-sample')).toHaveText(/2026.*71\/100/);
      await expect(panel.locator('.insight-point').last()).toBeFocused();
      await page.mouse.move(1, 1);
      await expect(panel.locator('.insight-sample')).toHaveText(/2027.*93\/100/);
      const overview = await csv('overview');
      assert.equal(overview.length, 13);
      assert.ok(overview.at(-1).endsWith('"4","218","93","13","1153.25","13839.00","EUR"'));
      await panel.locator('.insight-event').filter({ hasText: 'vm-demo-004' }).click();
      await expect(dialog).toContainText('PowerState/running → PowerState/stopped');
      await page.keyboard.press('Escape');
      await panel.locator('.insight-bar').first().click();
      await expect(control('insight-filter')).toHaveValue('vm');
      await expect(metric('candidates')).toHaveText('30');
      await expect(panel.locator('[data-demo-results]')).toContainText('27');
      await checkLayout('savings');
      const vms = await csv('savings');
      assert.equal(vms.length, 28);
      assert.match(
        vms.find((row) => row.includes('vm-demo-004')),
        /"2026-12","18.72","224.64","EUR"/,
      );
      await control('search').fill('vm-demo-004');
      await expect(panel.locator('tbody tr')).toHaveCount(1);
      await expect(panel.locator('tbody tr')).toContainText(/18[.,]72/);
      await panel.locator('tbody button').click();
      await expect(dialog).toContainText('PowerState/running → PowerState/stopped');
      await control('history').selectOption({ label: 'vm-demo-001' });
      await expect(dialog.locator('li')).toHaveCount(3);
      await expect(dialog).toContainText('Standard_B2s → Standard_D2s_v5');
      await expect(dialog).toContainText('Standard_D2s_v5 → Standard_D4s_v5');
      await page.keyboard.press('Escape');
      await expect(panel.locator('tbody button')).toBeFocused();
      await page.locator('[data-example="changes"]').click();
      await checkLayout('changes');
      await expect(metric('added')).toHaveText('2');
      await expect(metric('modified')).toHaveText('10');
      await expect(metric('removed')).toHaveText('1');
      await control('to').selectOption('2');
      await expect(control('from')).toHaveValue('3');
      await control('search').fill('disk-demo');
      await expect(panel.locator('tbody tr')).toHaveCount(1);
      await expect(panel.locator('tbody tr')).toContainText('Attached → Unattached');
      const changes = await csv('changes', '2026-12-30');
      assert.equal(changes.length, 3);
      assert.ok(changes[1].includes('2026-12-29') && changes[2].includes('vm-demo-001'));
      await control('from').selectOption('11');
      await control('to').selectOption('0');
      await expect(control('from')).toHaveValue('11');
      await page.locator('[data-example="governance"]').click();
      await checkLayout('governance');
      await expect(metric('passed')).toHaveText('418 / 451');
      await expect(metric('failed')).toHaveText('33');
      await panel.locator('.insight-bar').first().click();
      await expect(control('insight-filter')).toHaveValue('tags');
      assert.equal((await csv('governance')).length, 22);
      await panel
        .getByRole('button', { name: locale === 'es' ? 'Reglas' : 'Rules', exact: true })
        .click();
      const tags = dialog.locator('[name="tags"]');
      await tags.fill('owner,OWNER');
      await dialog.locator('button[type="submit"]').click();
      await expect(dialog.getByRole('alert')).not.toBeEmpty();
      await tags.fill('environment, cost_center, owner, ');
      await dialog.locator('button[type="submit"]').click();
      await expect(dialog).toBeHidden();
      await expect(metric('score')).toHaveText('49/100');
      await expect(metric('passed')).toHaveText('223 / 451');
      await expect(panel.locator('.demo-notice')).toBeVisible();
      await page.locator(`[data-set-lang="${locale === 'es' ? 'en' : 'es'}"]`).click();
      await expect(metric('score')).toHaveText('49/100');
      await panel
        .getByRole('button', { name: locale === 'es' ? 'End simulation' : 'Finalizar simulación' })
        .click();
      await expect(metric('score')).toHaveText('93/100');
      await page.locator('[data-example="savings"]').click();
      await expect(view('savings')).toHaveAttribute('aria-pressed', 'true');
      await view('overview').click();
      await control('scope').selectOption({ index: 1 });
      await expect(metric('resources')).toHaveText('94');
      await expect(metric('changes')).toHaveText('10');
      await expect(metric('monthly')).toHaveText(/327[.,]85/);
      await control('scope').selectOption({ index: 4 });
      await expect(metric('resources')).toHaveText('0');
      await expect(metric('score')).toHaveText('—');
      await view('governance').click();
      await expect(panel.locator('.demo-empty strong')).toHaveText(
        /No hay comprobaciones evaluables|No checks can be evaluated/,
      );
      await expect(download).toBeDisabled();
      await control('scope').selectOption('');
      await expect(download).toBeEnabled();
      await control('search').fill('missing-demo-resource');
      await expect(download).toBeDisabled();
      await control('search').clear();
      await expect(download).toBeEnabled();
      await view('overview').click();
      await control('scope').selectOption({ index: 5 });
      await expect(download).toBeDisabled();
      await expect(panel).toContainText(/Sin cobertura|No coverage/);
      await control('scope').selectOption('');
      await expect(metric('score')).toHaveText('93/100');
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
}

test('FinOps simula costes de los recursos seleccionados, sin facturación cloud', async () => {
  const page = await createSitePage({ locale: 'es' });
  const data = JSON.parse(
    await readFile(new URL('../site/assets/demo-data.json', import.meta.url), 'utf8'),
  );
  const money = (cents) =>
    new Intl.NumberFormat('es', {
      style: 'currency',
      currency: 'EUR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(cents / 100);
  try {
    await page.goto(state.url);
    await expect(page.locator('.dashboard')).toHaveAttribute('data-demo-ready', 'true');
    const scope = data.subscriptions[1].id;
    await page.locator('#inventory-panel [data-control="scope"]').selectOption(scope);
    await page.locator('#finops-tab').click();
    const panel = page.locator('#finops-panel');
    await expect(panel.locator('[data-control="scope"]')).toHaveValue(scope);
    await expect(panel).toContainText('no son facturas ni precios de Azure');
    const scoped = data.resources.filter(({ subscriptionId }) => subscriptionId === scope);
    await expect(panel.locator('[data-metric="spend"] strong')).toHaveText(
      money(scoped.reduce((sum, row) => sum + row.demoCostCents, 0)),
    );
    await panel.locator('[data-control="month"]').selectOption('2026-11');
    await panel.locator('[data-control="basis"]').selectOption('amortized');
    await expect(panel.locator('[data-metric="spend"] strong')).toHaveText(
      money(scoped.reduce((sum, row) => sum + Math.round(row.demoCostCents * 1.1 * 0.8), 0)),
    );
    await panel.locator('[data-control="search"]').fill(scoped[0].name);
    await expect(panel.locator('tbody tr')).toHaveCount(1);
    await expect(panel.locator('tbody tr')).toContainText(
      money(Math.round(scoped[0].demoCostCents * 1.1 * 0.8)),
    );
  } finally {
    await page.close();
  }
});

test('los fallos de datos son visibles y la demo permite reintentar', async () => {
  const page = await createSitePage({ locale: 'en' });
  try {
    await page.route('**/assets/demo-data.json', (route) =>
      route.fulfill({ status: 503, body: 'unavailable' }),
    );
    await page.goto(state.url);
    await expect(page.locator('.demo-status')).toHaveAttribute('role', 'alert');
    await expect(page.locator('.demo-status')).toContainText('could not be loaded');
    await expect(page.locator('.app-body')).toBeHidden();
    await page.unroute('**/assets/demo-data.json');
    await page.locator('.demo-status button').click();
    await expect(page.locator('.dashboard')).toHaveAttribute('data-demo-ready', 'true');
    await expect(page.locator('.demo-status')).toBeHidden();
    await expect(page.locator('#inventory-panel [data-metric="resources"] strong')).toHaveText(
      '218',
    );
  } finally {
    await page.close();
  }
});
for (const locale of ['en', 'es']) {
  for (const width of [320, 390, 768, 1440]) {
    test(`la portada ${locale} funciona bajo la ruta de Pages a ${width}px`, async () => {
      const page = await createSitePage({
        viewport: { width, height: 1000 },
        locale,
        reducedMotion: 'reduce',
      });
      const failures = [];
      page.on('pageerror', (error) => failures.push(error.message));
      page.on('requestfailed', (request) => failures.push(request.url()));
      page.on('response', (response) => {
        if (response.status() >= 400) failures.push(`${response.status()}: ${response.url()}`);
      });
      page.on('request', (request) => {
        if (!request.url().startsWith(state.url) && !isStarsURL(request.url()))
          failures.push(`External request: ${request.url()}`);
      });
      try {
        await page.goto(state.url);
        await expect(page.locator('.dashboard')).toHaveAttribute('data-demo-ready', 'true');
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(page.locator('header .sponsor-button')).toHaveCount(0);
        await expect(page.locator('footer nav a').last()).toHaveAttribute(
          'href',
          'https://github.com/sponsors/danieljsaldana',
        );
        await expect(page.locator('footer .sponsor-button')).toBeVisible();
        assert.equal(await page.locator('h1:visible').count(), 1);
        const providerMark = await readFile(
          new URL('../src/components/branding/ProviderMark/index.jsx', import.meta.url),
          'utf8',
        );
        await expect(page.locator('#i-azure path')).toHaveAttribute(
          'd',
          providerMark.match(/\sd="([^"]+)"/)[1],
        );
        await expect(page.locator('.hero .provider-mark')).toBeVisible();
        for (const tab of ['inventory', 'finops', 'insights', 'users', 'admin']) {
          await page.locator(`#${tab}-tab`).click();
          await expect(page.locator(`#${tab}-panel`)).toBeVisible();
          await expect(page.locator(`#${tab}-tab`)).toHaveAttribute('aria-selected', 'true');
          if (['inventory', 'finops', 'insights'].includes(tab)) {
            const { scopeWidth, rowWidth } = await page
              .locator(`#${tab}-panel [data-control="scope"]`)
              .evaluate((select) => ({
                scopeWidth: select.getBoundingClientRect().width,
                rowWidth: select.closest('.demo-controls').getBoundingClientRect().width,
              }));
            assert.ok(scopeWidth > 0, `${tab}: selector de suscripciones visible`);
            if (width <= 540) {
              assert.equal(scopeWidth, rowWidth, `${tab}: suscripción a todo el ancho en móvil`);
            } else {
              assert.ok(scopeWidth <= 240, `${tab}: suscripción de hasta 240 px en escritorio`);
            }
          }
          await expect(page.locator('.app-tabs [aria-selected="true"]')).toHaveCount(1);
          await expect(page.locator('.app-body [role="tabpanel"]:visible')).toHaveCount(1);
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
            true,
            `${tab} overflows at ${width}px`,
          );
          await mkdir('test-results/site', { recursive: true });
          await page.screenshot({
            path: `test-results/site/${locale}-${width}-${tab}.png`,
            fullPage: true,
          });
        }
        const brokenAnchors = await page
          .locator('a[href^="#"]')
          .evaluateAll((links) =>
            links
              .map((link) => link.getAttribute('href'))
              .filter((href) => !document.getElementById(href.slice(1))),
          );
        assert.deepEqual(brokenAnchors, []);
        assert.deepEqual(failures, []);
      } finally {
        await page.close();
      }
    });
  }
}

for (const locale of ['en', 'es']) {
  test(`Usuarios permite cambios locales de rol y protege cuentas en ${locale}`, async () => {
    const page = await createSitePage({
      locale,
      viewport: { width: locale === 'es' ? 390 : 1440, height: 1000 },
    });
    const writes = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET') writes.push(request.url());
    });
    try {
      await page.goto(state.url);
      await expect(page.locator('.dashboard')).toHaveAttribute('data-demo-ready', 'true');
      await page.locator('#users-tab').click();
      const panel = page.locator('#users-panel');
      await expect(panel.locator('[data-metric="accounts"] strong')).toHaveText('6');
      await expect(panel.locator('[data-metric="administrators"] strong')).toHaveText('2');
      await expect(panel.locator('[data-metric="enabled"] strong')).toHaveText('5');
      await expect(page.locator('.app-sidebar')).toBeHidden();
      await panel.locator('[data-control="page-size"]').selectOption('10');
      await expect(panel.locator('tbody tr')).toHaveCount(6);
      for (const name of ['Demo Admin', 'Demo Disabled']) {
        await expect(
          panel.getByRole('row').filter({ hasText: name }).locator('[data-member-action]'),
        ).toHaveCount(0);
      }
      await panel.locator('[data-control="role"]').selectOption('administrator');
      await expect(panel.locator('tbody tr')).toHaveCount(2);
      await panel.locator('[data-control="role"]').selectOption('member');
      await panel.locator('[data-control="search"]').fill('reader');
      await expect(panel.locator('tbody tr')).toHaveCount(1);
      await panel.locator('[data-member-action]').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText('Demo Reader');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(panel.locator('[data-metric="administrators"] strong')).toHaveText('2');
      await panel.locator('[data-member-action]').click();
      await dialog.locator('[data-confirm-role]').click();
      await expect(dialog).toBeHidden();
      await expect(panel.locator('[data-metric="administrators"] strong')).toHaveText('3');
      await expect(panel.locator('.demo-notice')).toBeVisible();
      await expect(panel.locator('tbody tr')).toHaveCount(0);
      await panel.locator('.demo-empty button').click();
      const reader = panel.getByRole('row').filter({ hasText: 'Demo Reader' });
      await reader.locator('[data-member-action]').click();
      await dialog.locator('[data-confirm-role]').click();
      await expect(panel.locator('[data-metric="administrators"] strong')).toHaveText('2');
      await reader.locator('[data-member-action]').click();
      await dialog.locator('[data-confirm-role]').click();
      await expect(panel.locator('[data-metric="administrators"] strong')).toHaveText('3');
      await page.locator('#admin-tab').click();
      await page.locator('#users-tab').click();
      await expect(panel.locator('[data-metric="administrators"] strong')).toHaveText('3');
      await page.reload();
      await expect(page.locator('.dashboard')).toHaveAttribute('data-demo-ready', 'true');
      await page.locator('#users-tab').click();
      await expect(panel.locator('[data-metric="administrators"] strong')).toHaveText('2');
      assert.deepEqual(writes, []);
    } finally {
      await page.close();
    }
  });

  test(`Administración guarda y descarta horarios solo en memoria en ${locale}`, async () => {
    const fixture = JSON.parse(
      await readFile(new URL('../site/assets/demo-data.json', import.meta.url), 'utf8'),
    ).management.administration;
    const executions = fixture.metrics.find(({ id }) => id === 'executions').data;
    const page = await createSitePage({
      locale,
      viewport: { width: locale === 'es' ? 390 : 1440, height: 1000 },
    });
    const writes = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET') writes.push(request.url());
    });
    try {
      await page.goto(state.url);
      await expect(page.locator('.dashboard')).toHaveAttribute('data-demo-ready', 'true');
      await page.locator('#admin-tab').click();
      const panel = page.locator('#admin-panel');
      await expect(panel.locator('[data-save-schedule]')).toBeDisabled();
      await expect(panel.locator('[data-control="timer"]')).toBeChecked();
      await expect(panel.locator('[data-schedule-summary]')).toContainText('02:00 UTC');
      await expect(panel.locator('[data-metric="executions"] strong')).toHaveText(
        String(executions.slice(-24).reduce((sum, point) => sum + point.value, 0)),
      );
      await panel.locator('[data-control="metric-period"]').selectOption('168');
      await expect(panel.locator('[data-metric="executions"] strong')).toHaveText(
        String(executions.reduce((sum, point) => sum + point.value, 0)),
      );
      await panel.locator('[data-control="time"]').fill('04:15');
      await expect(panel.locator('[data-save-schedule]')).toBeEnabled();
      await panel.locator('[data-discard-schedule]').click();
      await expect(panel.locator('[data-control="time"]')).toHaveValue('02:00');
      await panel.locator('[data-control="time"]').fill('');
      await panel.locator('[data-save-schedule]').click();
      assert.equal(
        await panel.locator('.demo-schedule').evaluate((form) => form.checkValidity()),
        false,
      );
      await expect(panel.locator('[data-schedule-summary]')).toContainText('02:00 UTC');
      await expect(panel.locator('.demo-notice')).toBeHidden();
      await panel.locator('[data-control="time"]').fill('03:30');
      await panel.locator('[data-save-schedule]').click();
      await expect(panel.locator('[data-schedule-summary]')).toContainText('03:30 UTC');
      await expect(panel.locator('.demo-notice')).toBeVisible();
      await expect(panel.locator('[data-save-schedule]')).toBeDisabled();
      await panel.locator('[data-control="frequency"]').selectOption('hourly');
      await expect(panel.locator('[data-control="time"]')).toBeHidden();
      await expect(panel.locator('[data-control="time"]')).toBeDisabled();
      await panel.locator('[data-control="interval"]').selectOption('4');
      await panel.locator('[data-control="timer"]').uncheck();
      await panel.locator('[data-save-schedule]').click();
      await expect(panel.locator('[data-schedule-summary]')).toContainText(
        locale === 'es' ? 'Pausada' : 'Paused',
      );
      await page.locator('#inventory-tab').click();
      await page.locator('#admin-tab').click();
      await expect(panel.locator('[data-control="frequency"]')).toHaveValue('hourly');
      await expect(panel.locator('[data-control="interval"]')).toHaveValue('4');
      await expect(panel.locator('[data-control="timer"]')).not.toBeChecked();
      await page.reload();
      await expect(page.locator('.dashboard')).toHaveAttribute('data-demo-ready', 'true');
      await page.locator('#admin-tab').click();
      await expect(panel.locator('[data-control="frequency"]')).toHaveValue('daily');
      await expect(panel.locator('[data-control="time"]')).toHaveValue('02:00');
      await expect(panel.locator('[data-control="timer"]')).toBeChecked();
      assert.deepEqual(writes, []);
    } finally {
      await page.close();
    }
  });
}

for (const locale of ['es', 'en']) {
  test(`Admin usa períodos, sincronización y etiquetas del producto en ${locale}`, async () => {
    const fixture = JSON.parse(
      await readFile(new URL('../site/assets/demo-data.json', import.meta.url), 'utf8'),
    ).management.administration;
    const page = await createSitePage({
      locale,
      viewport: { width: locale === 'es' ? 1440 : 390, height: 1000 },
    });
    const failures = [];
    page.on('pageerror', (error) => failures.push(error.message));
    page.on('request', (request) => {
      if (
        request.method() !== 'GET' ||
        (!request.url().startsWith(state.url) && !isStarsURL(request.url()))
      )
        failures.push(request.url());
    });
    const panel = page.locator('#admin-panel');
    try {
      await page.goto(state.url);
      await expect(page.locator('.dashboard')).toHaveAttribute('data-demo-ready', 'true');
      await page.locator('#admin-tab').click();
      assert.deepEqual(
        await panel
          .locator('[data-control="metric-period"] option')
          .evaluateAll((entries) => entries.map(({ value }) => Number(value))),
        METRIC_PERIODS,
      );
      for (const hours of METRIC_PERIODS) {
        await panel.locator('[data-control="metric-period"]').selectOption(String(hours));
        for (const metric of fixture.metrics) {
          const values = metric.data
            .slice(-hours)
            .map(({ value }) => value)
            .filter(Number.isFinite);
          const total = values.reduce((sum, value) => sum + value, 0);
          const result = metric.aggregation === 'Total' ? total : total / values.length;
          const divisor = metric.unit === 'bytes' ? 1048576 : 1;
          const suffix = { bytes: ' MiB', percent: ' %' }[metric.unit] || '';
          const expected = new Intl.NumberFormat(locale, {
            maximumFractionDigits: metric.unit === 'count' ? 0 : 1,
          }).format(result / divisor);
          await expect(panel.locator(`[data-metric="${metric.id}"] .admin-demo-value`)).toHaveText(
            `${expected}${suffix}`,
          );
        }
      }
      await panel.locator('[data-control="database-period"]').selectOption('24');
      await expect(panel.locator('[data-control="metric-period"]')).toHaveValue('24');
      await expect(panel.locator('[data-control="storage-period"]')).toHaveValue('24');
      await expect(panel.locator('[data-inventory-sync]')).toHaveAttribute(
        'data-inventory-sync',
        'synced',
      );
      const storage = panel.locator('[data-admin-service="storage"]');
      await storage.locator('[data-metric-view="traffic"]').click();
      const traffic = storage.locator('.admin-demo-chart');
      await expect(traffic.locator('svg polyline')).toHaveCount(3);
      await traffic.focus();
      await page.keyboard.press('End');
      for (const index of Array.from({ length: 7 }, (_, index) => index)) {
        await page.keyboard.press('ArrowLeft');
        if (index === 6) await expect(traffic.locator('.admin-demo-tooltip')).toContainText('—');
      }
      const database = panel.locator('[data-admin-service="database"]');
      await database.locator('[data-metric-view="connections"]').click();
      await expect(database.locator('.admin-demo-chart')).toHaveAttribute(
        'data-chart',
        'connections',
      );
      const refresh = panel.locator('[data-admin-refresh]');
      await expect(refresh.locator('svg use')).toHaveAttribute('href', '#i-refresh');
      const refreshSize = await refresh.locator('svg').boundingBox();
      assert.equal(refreshSize.width, 16);
      assert.equal(refreshSize.height, 16);
      await expect(page.locator('#i-refresh path')).toHaveCount(4);
      const configuration = panel.locator('.admin-demo-configuration > .admin-demo-card');
      const functionBounds = await configuration.nth(0).boundingBox();
      const scheduleBounds = await configuration.nth(1).boundingBox();
      if (locale === 'es') {
        assert.equal(functionBounds.y, scheduleBounds.y);
        assert.equal(functionBounds.height, scheduleBounds.height);
      } else {
        assert.ok(scheduleBounds.y >= functionBounds.y + functionBounds.height);
      }
      await refresh.click();
      await expect(refresh).toHaveAttribute('aria-busy', 'true');
      await expect(refresh.locator('svg')).toHaveClass(/admin-demo-spin/);
      await expect(panel.locator('[data-metric="executions"] .admin-demo-value')).toBeVisible();
      await expect(refresh).toHaveAttribute('aria-busy', 'false');
      await expect(refresh.locator('svg')).not.toHaveClass(/admin-demo-spin/);
      await panel.screenshot({ path: `test-results/site/admin-detailed-${locale}.png` });
      await panel.locator('[data-control="admin-scenario"]').selectOption('newer');
      await expect(panel.locator('[data-inventory-sync]')).toHaveAttribute(
        'data-inventory-sync',
        'storageNewer',
      );
      await panel.locator('[data-inventory-sync] button').click();
      await expect(page.locator('#inventory-tab')).toHaveAttribute('aria-selected', 'true');
      await page.locator('#admin-tab').click();
      await panel.locator('[data-control="admin-scenario"]').selectOption('unavailable');
      await expect(panel.locator('[data-inventory-sync]')).toHaveAttribute(
        'data-inventory-sync',
        'unknown',
      );
      await expect(database.locator('.admin-demo-size')).toHaveText('—');
      await expect(storage.locator('.admin-demo-size')).toHaveText('—');
      await expect(panel.locator('.admin-demo-data .admin-demo-chart')).toHaveCount(0);
      await expect(panel.locator('.admin-demo-unavailable')).toHaveCount(2);
      await panel.locator('[data-control="admin-scenario"]').selectOption('healthy');
      await panel.locator('[data-control="time"]').fill('03:45');
      await panel.locator('[data-control="admin-scenario"]').selectOption('collecting');
      await expect(panel.locator('[data-save-schedule]')).toBeDisabled();
      await expect(panel.locator('[data-control="time"]')).toBeDisabled();
      await expect(panel.locator('[data-save-tags]')).toBeDisabled();
      await panel.locator('[data-control="admin-scenario"]').selectOption('healthy');
      await expect(panel.locator('[data-control="time"]')).toHaveValue('03:45');
      await panel.locator('[data-save-schedule]').click();
      await expect(panel.locator('[data-schedule-cron]')).toHaveText(
        validateSchedule({
          enabled: true,
          mode: 'daily',
          time: '03:45',
          version: '0'.repeat(64),
        }).cron,
      );
      await panel.locator('[data-control="frequency"]').selectOption('hourly');
      await panel.locator('[data-control="interval"]').selectOption('4');
      await panel.locator('[data-save-schedule]').click();
      await expect(panel.locator('[data-schedule-cron]')).toHaveText(
        validateSchedule({
          enabled: true,
          mode: 'hourly',
          hours: 4,
          version: '0'.repeat(64),
        }).cron,
      );
      await panel.locator('[data-clear-tags]').click();
      await expect(panel.locator('[data-save-tags]')).toBeDisabled();
      await expect(panel.locator('.admin-demo-tag-options input:checked')).toHaveCount(0);
      await panel.locator('[data-control="tags-automatic"]').check();
      await panel.locator('[data-save-tags]').click();
      await expect(panel.locator('[data-save-tags]')).toBeDisabled();
      await expect(panel.locator('.admin-demo-tag-options input').first()).toBeDisabled();
      await panel.locator('[data-control="tags-automatic"]').uncheck();
      await panel.locator('[data-clear-tags]').click();
      await panel.locator('[data-control="admin-tags-search"]').fill('environment');
      await panel.locator('[data-tag-key="environment"]').check();
      await expect(panel.locator('[data-tag-key="environment"]')).toBeFocused();
      await panel.locator('[data-save-tags]').click();
      await expect(panel.locator('.demo-notice')).toBeVisible();
      await page.locator('#inventory-tab').click();
      const tagsLink = page.locator('[data-view="tags"]');
      if (await tagsLink.isVisible()) await tagsLink.click();
      else await page.locator('#inventory-panel [data-control="view"]').selectOption('tags');
      await expect(page.locator('#inventory-panel th')).toHaveCount(3);
      await expect(page.locator('#inventory-panel th').last()).toHaveText('environment');
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
      );
      assert.deepEqual(failures, []);
    } finally {
      await page.close();
    }
  });
}

test('la tarjeta social incluye imagen y metadatos estáticos sin JavaScript', async () => {
  const page = await createSitePage({
    javaScriptEnabled: false,
    userAgent: 'Twitterbot/1.0',
  });
  const publicUrl = 'https://danieljsaldana.github.io/goliat-cloud-inventory/';
  async function versionedAsset(file) {
    const bytes = await readFile(new URL('../site/assets/' + file, import.meta.url));
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    return 'assets/' + file + '?v=' + hash;
  }
  const imageUrl = publicUrl + (await versionedAsset('social-card.png'));
  const title = 'Goliat Cloud Inventory · Azure inventory, FinOps and Insights';
  const description =
    'Try Insights with 12 Azure snapshots. Compare changes, review potential savings and test governance rules by subscription. Free for noncommercial use.';
  const alt =
    'Goliat Cloud Inventory demo with 218 Azure resources, 3 subscriptions with resources and 94% tag coverage.';
  try {
    await page.goto(state.url);
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute('href', publicUrl);
    for (const [property, content] of Object.entries({
      'og:type': 'website',
      'og:site_name': 'Goliat Cloud Inventory',
      'og:url': publicUrl,
      'og:locale': 'en_US',
      'og:title': title,
      'og:description': description,
      'og:image': imageUrl,
      'og:image:secure_url': imageUrl,
      'og:image:type': 'image/png',
      'og:image:width': '1200',
      'og:image:height': '630',
      'og:image:alt': alt,
    })) {
      const meta = page.locator(`head meta[property="${property}"]`);
      await expect(meta).toHaveCount(1);
      await expect(meta).toHaveAttribute('content', content);
    }
    for (const [name, content] of Object.entries({
      'twitter:card': 'summary_large_image',
      'twitter:title': title,
      'twitter:description': description,
      'twitter:image': imageUrl,
      'twitter:image:alt': alt,
    })) {
      const meta = page.locator(`head meta[name="${name}"]`);
      await expect(meta).toHaveCount(1);
      await expect(meta).toHaveAttribute('content', content);
    }
    const response = await page.request.get(new URL(new URL(imageUrl).pathname, state.url).href);
    assert.equal(response.status(), 200);
    assert.equal(response.headers()['content-type'], 'image/png');
    const bytes = await response.body();
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(bytes.readUInt32BE(16), 1200);
    assert.equal(bytes.readUInt32BE(20), 630);
    assert.deepEqual(
      bytes,
      await readFile(new URL('../site/assets/social-card.png', import.meta.url)),
    );
    await expect(page.locator('head link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute(
      'href',
      await versionedAsset('favicon.svg'),
    );
    for (const [file, rel, size] of [
      ['favicon-32.png', 'icon', 32],
      ['apple-touch-icon.png', 'apple-touch-icon', 180],
    ]) {
      const url = await versionedAsset(file);
      await expect(
        page.locator(`head link[rel="${rel}"][sizes="${size}x${size}"]`),
      ).toHaveAttribute('href', url);
      const response = await page.request.get(new URL(url, state.url).href);
      assert.equal(response.status(), 200);
      const image = await response.body();
      assert.equal(image.readUInt32BE(16), size);
      assert.equal(image.readUInt32BE(20), size);
    }
  } finally {
    await page.close();
  }
});

test('idioma persistente, enlaces localizados y pestañas accesibles por teclado', async () => {
  const page = await createSitePage({ locale: 'en' });
  try {
    await page.goto(state.url);
    await page.locator('[data-set-lang="es"]').click();
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('[data-doc-link]')).toHaveAttribute('href', /README\.es\.md#/);
    await page.locator('#inventory-tab').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#finops-tab')).toBeFocused();
    await expect(page.locator('#finops-panel')).toBeVisible();
    await expect(page.locator('#inventory-panel')).toBeHidden();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#insights-tab')).toBeFocused();
    await expect(page.locator('#insights-panel')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#users-tab')).toBeFocused();
    await expect(page.locator('#users-panel')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#admin-tab')).toBeFocused();
    await expect(page.locator('#admin-panel')).toBeVisible();
    await page.keyboard.press('Home');
    await expect(page.locator('#inventory-tab')).toBeFocused();
    await expect(page.locator('#inventory-panel')).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#admin-tab')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#admin-panel')).toBeFocused();
    await page.locator('[data-set-lang="en"]').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('[data-doc-link]')).toHaveAttribute('href', /#quick-start$/);
    await expect(page.locator('#admin-panel')).toBeVisible();
  } finally {
    await page.close();
  }
});

test('Insights: la flecha deja margen en suscripciones y fechas, también en móvil', async () => {
  const page = await createSitePage({ locale: 'es', reducedMotion: 'reduce' });
  try {
    await page.goto(`${state.url}#insights`);
    await page.locator('[data-insight-view="changes"]').click();
    await page.evaluate(() => document.fonts.ready);
    const panel = page.locator('#insights-panel');
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const widths = new Set();
      for (const key of ['scope', 'from', 'to']) {
        const select = panel.locator(`[data-control="${key}"]`);
        await expect(select).toBeVisible();
        const metrics = await select.evaluate((element) => {
          const style = getComputedStyle(element);
          const ctx = document.createElement('canvas').getContext('2d');
          ctx.font = style.font;
          if (style.letterSpacing !== 'normal') ctx.letterSpacing = style.letterSpacing;
          const text = Math.max(
            ...Array.from(element.options, (option) => ctx.measureText(option.textContent).width),
          );
          return {
            width: element.clientWidth,
            available: element.clientWidth - parseFloat(style.paddingLeft) - text,
            reserved: parseFloat(style.paddingRight),
            position: style.backgroundPositionX,
          };
        });
        assert.match(metrics.position, /100% - 10px|right 10px/);
        assert.ok(metrics.reserved >= 36);
        assert.ok(metrics.available >= metrics.reserved, `${key} at ${width}px`);
        widths.add(metrics.width);
      }
      if (width <= 540) assert.equal(widths.size, 1);
    }
    await page.emulateMedia({ forcedColors: 'active' });
    const scope = panel.locator('[data-control="scope"]');
    await expect(scope).toHaveCSS('background-image', 'none');
    await expect(scope).not.toHaveCSS('appearance', 'none');
  } finally {
    await page.close();
  }
});

test('el selector de idioma, las vistas de Insights y los comandos de instalación son accesibles', async () => {
  const page = await createSitePage({
    locale: 'en',
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  });
  try {
    await page.goto(`${state.url}#insights`);
    const setup = page.locator('.terminal pre');
    await expect(setup).toHaveAccessibleName('Local setup');
    for (const [locale, name] of [
      ['en', 'English'],
      ['es', 'Español'],
    ]) {
      const option = page.locator(`[data-set-lang="${locale}"]`);
      await expect(option).toHaveAccessibleName(`${locale.toUpperCase()} · ${name}`);
    }
    const savings = page.locator('[data-insight-view="savings"]');
    await savings.hover();
    await expect(savings).toHaveCSS('color', 'rgb(0, 90, 158)');
    await page.locator('[data-set-lang="es"]').click();
    await expect(setup).toHaveAccessibleName('Instalación local');
    await page.locator('[data-doc-link]').focus();
    await page.keyboard.press('Tab');
    await expect(setup).toBeFocused();
    await expect(setup).toContainText('npm run db:seed:history');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => setup.evaluate((item) => item.scrollLeft)).toBeGreaterThan(0);
  } finally {
    await page.close();
  }
});

test('la portada conserva contenido sin JavaScript y funciona sin almacenamiento', async () => {
  const noScript = await createSitePage({ javaScriptEnabled: false });
  const noStorage = await createSitePage({ locale: 'es' });
  try {
    await noScript.goto(state.url);
    await expect(noScript.locator('#inventory-panel')).toBeVisible();
    await expect(noScript.locator('h1')).toContainText('Your Azure inventory.');
    await expect(noScript.locator('.diagram-select')).toBeHidden();
    await expect(noScript.locator('.architecture-diagram noscript a')).toHaveAttribute(
      'href',
      'assets/azure-deployment.html?theme=light',
    );
    await noStorage.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('Storage blocked', 'SecurityError');
        },
      });
    });
    await noStorage.goto(state.url);
    await expect(noStorage.locator('html')).toHaveAttribute('lang', 'es');
    await noStorage.locator('[data-set-lang="en"]').click();
    await expect(noStorage.locator('html')).toHaveAttribute('lang', 'en');
    await noStorage.locator('#finops-tab').click();
    await expect(noStorage.locator('#finops-panel')).toBeVisible();
  } finally {
    await noScript.close();
    await noStorage.close();
  }
});

test('Archify reutiliza los documentos publicados y conserva el aislamiento', async () => {
  for (const name of ['architecture', 'azure-deployment']) {
    assert.deepEqual(
      await readFile(new URL(`../site/assets/${name}.html`, import.meta.url)),
      await readFile(new URL(`../docs/${name}.html`, import.meta.url)),
    );
  }
  const page = await createSitePage({ viewport: { width: 1440, height: 1000 } });
  try {
    await page.goto(state.url);
    const iframe = page.locator('.architecture-diagram iframe');
    await iframe.scrollIntoViewIfNeeded();
    await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-downloads');
    const frame = page.frameLocator('.architecture-diagram iframe');
    await expect(frame.locator('#node-api')).toBeVisible();
    await expect(frame.locator('#node-cost')).toBeVisible();
    await expect(frame.locator('html')).toHaveAttribute('data-present', 'true');
    await expect(page.locator('a[rel="author"]')).toHaveAttribute(
      'href',
      'https://danieljsaldana.dev',
    );
    await page.locator('#how').screenshot({
      path: 'test-results/site/archify-desktop.png',
      style: '.site-header, .skip-link { visibility: hidden; }',
    });
    await page.setViewportSize({ width: 390, height: 844 });
    const diagram = frame.locator('.diagram-container > svg');
    await expect
      .poll(() =>
        diagram.evaluate(
          (svg) => svg.getBoundingClientRect().width <= svg.parentElement.clientWidth,
        ),
      )
      .toBe(true);
    const initialTransform = await diagram.getAttribute('style');
    await frame.getByRole('button', { name: 'Acercar', exact: true }).click();
    await expect(diagram).not.toHaveAttribute('style', initialTransform);
    await frame.getByRole('button', { name: /Restablecer la vista del diagrama/ }).click();
    await expect(diagram).toHaveAttribute('style', /scale\(1\)/);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      true,
    );
    await page.locator('#how').screenshot({
      path: 'test-results/site/archify-mobile.png',
      style: '.site-header, .skip-link { visibility: hidden; }',
    });
  } finally {
    await page.close();
  }
});

for (const [locale, width] of [
  ['es', 1440],
  ['en', 320],
]) {
  test(`el selector Archify cambia ambos diagramas y conserva el zoom al traducir en ${locale}`, async () => {
    const page = await createSitePage({ locale, viewport: { width, height: 1000 } });
    const navigations = [];
    const failures = [];
    page.on('framenavigated', (frame) => {
      if (
        frame !== page.mainFrame() &&
        /assets\/(?:architecture|azure-deployment)\.html/.test(frame.url())
      )
        navigations.push(frame.url());
    });
    page.on('pageerror', (error) => failures.push(error.message));
    try {
      await page.goto(state.url);
      const select = page.locator('#diagram-select');
      const iframe = page.locator('#architecture-document');
      await expect(select).toBeVisible();
      await expect(select).toHaveAccessibleName(locale === 'es' ? 'Diagrama' : 'Diagram');
      await iframe.scrollIntoViewIfNeeded();
      const frame = page.frameLocator('#architecture-document');
      await expect(frame.locator('#node-api')).toBeVisible();
      await select.selectOption('azure');
      await expect(iframe).toHaveAttribute(
        'src',
        'assets/azure-deployment.html?theme=light&present=1',
      );
      await expect(frame.locator('#node-web')).toBeVisible();
      await expect(frame.locator('#node-function')).toBeVisible();
      await expect(page.locator('[data-full-diagram]')).toHaveAttribute(
        'href',
        'assets/azure-deployment.html?theme=light',
      );
      await expect(page.locator('[data-diagram-help="azure"]')).toBeVisible();
      await expect(page.locator('[data-diagram-help="application"]')).toBeHidden();
      await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-downloads');
      const diagram = frame.locator('.diagram-container > svg');
      await frame.getByRole('button', { name: 'Acercar', exact: true }).click();
      await expect(diagram).not.toHaveAttribute('data-view-scale', '1');
      const scale = await diagram.getAttribute('data-view-scale');
      const transform = await diagram.evaluate((svg) => svg.style.transform);
      const count = navigations.length;
      const nextLocale = locale === 'es' ? 'en' : 'es';
      await page.locator(`[data-set-lang="${nextLocale}"]`).click();
      await expect(select).toHaveValue('azure');
      await expect(iframe).toHaveAttribute(
        'title',
        nextLocale === 'es' ? 'Archify — Despliegue en Azure' : 'Archify — Azure deployment',
      );
      await expect(diagram).toHaveAttribute('data-view-scale', scale);
      await expect.poll(() => diagram.evaluate((svg) => svg.style.transform)).toBe(transform);
      assert.equal(navigations.length, count, 'Cambiar de idioma no recarga el iframe');
      await select.focus();
      await page.keyboard.press('a');
      await page.keyboard.press('Tab');
      await expect(select).toHaveValue('application');
      await expect(frame.locator('#node-api')).toBeVisible();
      await expect(page.locator('[data-full-diagram]')).toHaveAttribute(
        'href',
        'assets/architecture.html?theme=light',
      );
      await expect(page.locator('[data-diagram-help="application"]')).toBeVisible();
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
      );
      assert.ok((await select.boundingBox()).width <= 220);
      await page.locator('.architecture-diagram').screenshot({
        path: `test-results/site/diagram-selector-${width}.png`,
        style: '.site-header, .skip-link { visibility: hidden; }',
      });
      assert.deepEqual(failures, []);
    } finally {
      await page.close();
    }
  });
}

test('hover, selección y foco del menú se distinguen sin invadir la fila vecina', async () => {
  const page = await createSitePage({
    viewport: { width: 1440, height: 1000 },
    locale: 'es',
  });
  try {
    await page.goto(state.url);
    await expect(page.locator('.dashboard')).toHaveAttribute('data-demo-ready', 'true');
    const selected = page.locator('[data-view="compute"]');
    const neighbor = page.locator('[data-view="containers"]');
    await selected.click();
    await neighbor.hover();
    await expect(selected).toHaveCSS('background-color', 'rgb(237, 246, 255)');
    await expect(neighbor).toHaveCSS('background-color', 'rgb(242, 248, 255)');
    await expect(neighbor).toHaveCSS('box-shadow', 'none');
    await expect(selected).toHaveCSS('font-weight', '600');
    await expect(page.locator('.app-sidebar [aria-current="page"]')).toHaveCount(1);
    await page.locator('.app-sidebar').screenshot({ path: 'test-results/site/menu-hover.png' });
    const selectedStyle = await selected.evaluate((element) => ({
      background: getComputedStyle(element).backgroundColor,
      shadow: getComputedStyle(element).boxShadow,
    }));
    await selected.hover();
    assert.deepEqual(
      await selected.evaluate((element) => ({
        background: getComputedStyle(element).backgroundColor,
        shadow: getComputedStyle(element).boxShadow,
      })),
      selectedStyle,
    );
    await selected.focus();
    await page.keyboard.press('Tab');
    await expect(neighbor).toBeFocused();
    await expect(neighbor).toHaveCSS('outline-width', '2px');
    await expect(neighbor).toHaveCSS('outline-offset', '-2px');
    const first = await selected.boundingBox();
    const second = await neighbor.boundingBox();
    assert.ok(first.y + first.height <= second.y);
    await page.locator('.app-sidebar').screenshot({ path: 'test-results/site/menu-states.png' });
    await page.keyboard.press('Enter');
    await expect(neighbor).toHaveAttribute('aria-current', 'page');
    await expect(selected).not.toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#inventory-panel [data-metric="resources"] strong')).toHaveText('6');
  } finally {
    await page.close();
  }
});

for (const width of [320, 390, 768, 1440]) {
  test(`paginación numerada sin solapamientos a ${width}px`, async () => {
    const page = await createSitePage({
      viewport: { width, height: 1000 },
      locale: 'es',
      hasTouch: width <= 540,
    });
    const panel = page.locator('#inventory-panel');
    const pagination = panel.locator('.demo-pagination');
    try {
      await page.goto(state.url);
      await expect(page.locator('.dashboard')).toHaveAttribute('data-demo-ready', 'true');
      await expect(pagination).toHaveAttribute('aria-label', /Paginación:/);
      await expect(pagination.locator('[data-page="previous"]')).toBeDisabled();
      await expect(pagination.locator('[aria-current="page"]')).toHaveText('1');
      await pagination.locator('[data-page-number="44"]').click();
      await expect(pagination.locator('[aria-current="page"]')).toHaveText('44');
      await expect(pagination.locator('[data-page="next"]')).toBeDisabled();
      await expect(panel.locator('tbody tr')).toHaveCount(3);
      await expect(pagination.locator('[data-demo-results]')).toContainText('216–218');
      await pagination.locator('[data-page-number="1"]').click();
      for (const index of [2, 3, 4, 5, 6]) {
        await pagination.locator('[data-page="next"]').click();
        await expect(pagination.locator('[aria-current="page"]')).toHaveText(String(index));
      }
      await expect(pagination.locator('.demo-page-ellipsis')).toHaveCount(2);
      assert.deepEqual(
        await panel.locator('tbody .demo-resource-name').allTextContents(),
        records(seed.resources)
          .slice(25, 30)
          .map(({ name }) => name),
      );
      await pagination.scrollIntoViewIfNeeded();
      const bounds = await pagination.boundingBox();
      const controls = pagination.locator('.demo-page-button:visible');
      const boxes = await Promise.all(
        (await controls.all()).map((control) => control.boundingBox()),
      );
      assert.ok(
        boxes.every((box) => Math.abs(box.y - boxes[0].y) < 1),
        'Las flechas y los números deben permanecer en una misma fila',
      );
      for (const [index, box] of boxes.entries()) {
        assert.ok(
          box.x >= bounds.x - 1 && box.x + box.width <= bounds.x + bounds.width + 1,
          'Control fuera de la paginación',
        );
        assert.ok(box.height >= (width <= 540 ? 44 : 32), 'Control demasiado pequeño');
        for (const other of boxes.slice(index + 1)) {
          const overlaps =
            box.x < other.x + other.width &&
            box.x + box.width > other.x &&
            box.y < other.y + other.height &&
            box.y + box.height > other.y;
          assert.equal(overlaps, false, 'Los controles no deben solaparse');
        }
      }
      const range = await pagination.locator('[data-demo-results]').boundingBox();
      const size = await pagination.locator('.demo-field').boundingBox();
      const navigation = await pagination.locator('.demo-page-navigation').boundingBox();
      const controlsOverlapText = [range, size].some(
        (box) =>
          navigation.x < box.x + box.width &&
          navigation.x + navigation.width > box.x &&
          navigation.y < box.y + box.height &&
          navigation.y + navigation.height > box.y,
      );
      assert.equal(controlsOverlapText, false);
      if (width === 1440) {
        const current = pagination.locator('[data-page-number="6"]');
        await current.focus();
        await page.keyboard.press('Enter');
        await expect(current).toBeFocused();
        await expect(current).toHaveCSS('outline-offset', '-2px');
        const background = await current.evaluate(
          (element) => getComputedStyle(element).backgroundColor,
        );
        await current.hover();
        await expect(current).toHaveCSS('background-color', background);
      }
      await pagination.screenshot({
        path: `test-results/site/pagination-${width}.png`,
        style: '.site-header, .skip-link { visibility: hidden; }',
      });
      await panel.locator('[data-control="page-size"]').selectOption('20');
      await expect(pagination.locator('[aria-current="page"]')).toHaveText('1');
      await expect(panel.locator('tbody tr')).toHaveCount(20);
      await panel.locator('[data-control="search"]').fill('nonexistent-resource');
      await expect(pagination.locator('[data-page-number]')).toHaveCount(0);
      await expect(pagination.locator('[data-page="previous"]')).toBeDisabled();
      await expect(pagination.locator('[data-page="next"]')).toBeDisabled();
      await expect(pagination.locator('.demo-page')).toHaveText('Sin páginas');
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
      );
    } finally {
      await page.close();
    }
  });
}

for (const [width, count] of [
  [320, 0],
  [390, 12345],
  [1440, 12],
]) {
  test(`las estrellas son visibles y no desplazan la cabecera a ${width}px`, async () => {
    const page = await createSitePage({
      viewport: { width, height: 1000 },
      locale: 'es',
      reducedMotion: 'reduce',
    });
    const calls = { api: 0 };
    await page.route(isStarsURL, (route) =>
      route.fulfill({
        json: {
          repository: 'https://github.com/danieljsaldana/goliat-cloud-inventory',
          count,
          checked_at: new Date().toISOString(),
        },
      }),
    );
    await page.route('https://api.github.com/**', (route) => {
      calls.api++;
      return route.abort();
    });
    try {
      await page.goto(state.url);
      await page.evaluate(() => document.fonts.ready);
      const link = page.locator('header .header-github');
      const value = link.locator('[data-github-count]');
      await expect(value).toHaveText(count === 12345 ? '12.3K' : String(count));
      await expect(value).toBeVisible();
      await expect(link).toHaveAttribute(
        'aria-label',
        `GitHub · ${new Intl.NumberFormat('es').format(count)} estrellas en GitHub`,
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
      );
      const before = await link.boundingBox();
      await link.hover();
      assert.deepEqual(await link.boundingBox(), before);
      assert.equal(
        calls.api,
        0,
        'El dato diario válido evita consultas a la API desde cada visitante',
      );
    } finally {
      await page.close();
    }
  });
}

test('las estrellas sustituyen el cero en caché y se revalidan al volver y cada minuto visible', async () => {
  const page = await createSitePage({ locale: 'es' });
  const at = Date.now(),
    urls = [],
    errors = [];
  const fixture = {
    snapshot: { repository, count: 1, checked_at: new Date(at + 1000).toISOString() },
  };
  await page.clock.install();
  await page.addInitScript(
    ({ repository, starsCacheKey, at }) => {
      if (window !== window.top) return;
      sessionStorage.setItem(
        starsCacheKey,
        JSON.stringify({
          at,
          snapshot: { repository, count: 0, checked_at: new Date(at - 3600000).toISOString() },
        }),
      );
    },
    { repository, starsCacheKey, at },
  );
  await page.route('**/assets/github-stars.json', (route) =>
    route.fulfill({
      json: { repository, count: 0, checked_at: new Date(at - 3600000).toISOString() },
    }),
  );
  await page.route(isStarsURL, (route) => {
    urls.push(route.request().url());
    return route.fulfill({ json: fixture.snapshot });
  });
  page.on('pageerror', (error) => errors.push(error.message));
  const count = page.locator('header [data-github-count]');
  try {
    await page.goto(state.url);
    await expect(count).toHaveText('1');
    fixture.snapshot = { repository, count: 2, checked_at: new Date(at + 2000).toISOString() };
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(count).toHaveText('2');
    fixture.snapshot = { repository, count: 0, checked_at: new Date(at + 3000).toISOString() };
    await page.clock.fastForward(60001);
    await expect(count).toHaveText('0');
    assert.notEqual(new URL(urls[0]).search, new URL(urls.at(-1)).search);
    const visibleRequests = urls.length;
    await page.evaluate(() =>
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }),
    );
    await page.clock.fastForward(60001);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    assert.equal(urls.length, visibleRequests, 'Una pestaña oculta no consulta el contador');
    fixture.snapshot = { repository, count: 3, checked_at: new Date(at + 4000).toISOString() };
    await page.evaluate(() => {
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(count).toHaveText('3');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('una copia local bloqueada no impide cargar las estrellas ni volver a actualizarlas', async () => {
  const page = await createSitePage();
  const blocked = [],
    at = Date.now();
  const fixture = {
    snapshot: { repository, count: 1, checked_at: new Date(at + 1000).toISOString() },
  };
  await page.clock.install();
  await page.route('**/assets/github-stars.json', (route) => {
    blocked.push(route);
  });
  await page.route(isStarsURL, (route) => route.fulfill({ json: fixture.snapshot }));
  const count = page.locator('header [data-github-count]');
  try {
    await page.goto(state.url);
    await expect.poll(() => blocked.length).toBe(1);
    await page.clock.fastForward(4001);
    await expect(count).toHaveText('1');
    fixture.snapshot = { repository, count: 2, checked_at: new Date(at + 2000).toISOString() };
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => blocked.length).toBe(2);
    await page.clock.fastForward(4001);
    await expect(count).toHaveText('2');
  } finally {
    for (const route of blocked) {
      try {
        await route.abort();
      } catch {
        /* The timed-out browser request may already be gone. */
      }
    }
    await page.close();
  }
});

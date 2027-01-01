import { readFile } from 'node:fs/promises';
import { test, expect } from './support/fixtures.mjs';
import { E2E_ORIGIN } from './support/constants.mjs';
import { hoverFirstSector } from './support/pie.mjs';
import { costPeriod } from '../../src/core/finops/period.js';
import { changesBetween, resourceIndex } from '../../src/core/insights/resources.js';
import { lastClosedMonth } from '../../src/core/insights/savings.js';

const insightsView = /\/api\/insights\/\?view=(?:overview|changes|savings|governance)(?:&|$)/;

async function download(page, view) {
  const pending = page.waitForEvent('download');
  await page.locator('.insights-export').click();
  const file = await pending;
  expect(file.suggestedFilename()).toMatch(
    new RegExp(`^goliat-demo-${view}-\\d{4}-\\d{2}-\\d{2}\\.csv$`),
  );
  return readFile(await file.path(), 'utf8');
}

async function select(page, locator, option) {
  await locator.click();
  await page.getByRole('option', { name: option }).click();
}

test('Insights: navegación, gráficas, filtros, exportación completa y suscripciones vacías', async ({
  signedInPage: page,
  locale,
  t,
}, info) => {
  const menu = page.getByRole('button', { name: t('nav.openMainMenu') });
  const mobile = await menu.isVisible();
  if (mobile) await menu.click();
  await page
    .locator(mobile ? '.mobile-navigation-links' : '.top-nav')
    .getByRole('link', { name: t('insights.title') })
    .click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/insights/$`));
  await expect(page.locator('.insights-metric').first()).toContainText('214');
  await expect(page.locator('.insights-graph ul.sr-only li')).toHaveCount(12);
  await expect(page.locator('.insights-area .recharts-area-dot')).toHaveCount(12);
  const trend = page.getByRole('group', { name: t('insights.evolution'), exact: true });
  await trend.locator('.recharts-area-dot').last().hover();
  await expect(trend.locator('[data-slot="chart-tooltip"]')).toContainText('/100');
  await page.locator('.insights-header h1').hover();
  await expect(page.locator('.insights-pie .recharts-pie-sector')).toHaveCount(1);
  await expect(page.locator('.insights-results tbody tr')).toHaveCount(6);
  expect(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('insights.png'), fullPage: true });
  const overview = await download(page, 'overview');
  expect(overview.split('\r\n')).toHaveLength(13);
  expect(overview).toContain(t('insights.monthly'));
  expect(overview).toContain(t('insights.coveredSubscriptions'));
  const pie = page.locator('.insights-pie');
  const position = await hoverFirstSector(pie, 0.8);
  await expect(page.locator('.insights-pie [data-slot="chart-tooltip"]')).toContainText(
    t('insights.category.vm'),
  );
  await pie.click({ position });
  await expect(page).toHaveURL(new RegExp(`/${locale}/insights/savings/\\?filter=vm$`));
  await expect(page.locator('.category-vm')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.insights-results tbody tr')).toHaveCount(10);
  const savings = await download(page, 'savings');
  expect(savings.split('\r\n')).toHaveLength(
    Number(await page.locator('.insights-size').innerText()) + 1,
  );
  expect(savings).toContain('EUR');
  await page.locator('.insights-search input').fill('vm-demo-007');
  await expect(page.locator('.insights-results tbody tr')).toHaveCount(1);
  expect((await download(page, 'savings')).split('\r\n')).toHaveLength(2);
  await page.locator('.insights-search input').clear();
  await page.locator('.category-vm').click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/insights/savings/$`));
  await page.reload();
  await expect(page.locator('.category-vm')).toHaveAttribute('aria-pressed', 'false');
  const scope = page.locator('.insights-scope');
  await select(page, scope, /Demo - Vacía/);
  await expect(page.locator('.insights-size')).toHaveText('0');
  await expect(page.locator('.insights-export')).toBeDisabled();
  await page.locator('.insights-navigation a').first().click();
  await expect(page.locator('.insights-metric strong').first()).toHaveText('0');
  await expect(page.getByText(t('insights.noChecks'))).toBeVisible();
  await select(page, scope, /Demo - Deshabilitada/);
  await expect(page.getByText(t('insights.noCoverage'), { exact: true })).toBeVisible();
  await select(page, scope, /Demo - Desarrollo/);
  await expect(page.locator('.insights-metric strong').first()).toHaveText('63');
  await page.reload();
  await expect(page.locator('.insights-metric strong').first()).toHaveText('63');
});

test('Insights: cambios entre fechas, búsqueda, historial de una baja y enlace al inventario', async ({
  signedInPage: page,
  locale,
  t,
}) => {
  await page.goto(`/${locale}/insights/changes/`);
  const from = page.getByRole('combobox', { name: t('insights.from'), exact: true });
  const to = page.getByRole('combobox', { name: t('insights.to'), exact: true });
  await expect(from).toBeEnabled();
  const initial = await from.innerText();
  await from.click();
  await page.getByRole('option').last().click();
  await expect(from).not.toHaveText(initial);
  await to.click();
  await page.getByRole('option').nth(1).click();
  await expect(to).toHaveText(initial);
  await page.reload();
  const missing = page.locator('.insights-toggles .status-removed');
  await missing.click();
  await expect(page.locator('.insights-size')).toHaveText('3');
  await page.getByRole('button', { name: 'vm-legacy-batch', exact: true }).click();
  const panel = page.getByRole('dialog');
  await expect(panel.locator('.insights-events li').first()).toContainText(t('insights.removed'));
  await expect(panel.locator('a')).toHaveCount(0);
  await panel.getByRole('combobox').click();
  await page.locator('.paginated-select-content input').fill('vm-demo-001');
  await page.locator('.paginated-select-content [data-slot="command-item"]').first().click();
  await expect(panel.locator('.insights-history-id')).toContainText('vm-demo-001');
  await expect(panel.locator('.insights-events')).toContainText('Standard_D2s_v5');
  await panel.getByRole('button', { name: t('common.close'), exact: true }).click();
  await expect(page.getByRole('button', { name: 'vm-legacy-batch', exact: true })).toBeFocused();
  await missing.click();
  await page.locator('.insights-search input').fill('vm-demo-001');
  // The disk's managedBy property also references this VM.
  await expect(page.locator('.insights-size')).toHaveText('2');
  await expect(page.locator('.insights-results tbody')).toContainText('disk-demo');
  const csv = await download(page, 'changes');
  expect(csv).toContain('vm-demo-001');
  expect(csv).toContain('Standard_D2s_v5');
  expect(csv).not.toContain('vm-legacy-batch');
  await page.getByRole('button', { name: 'vm-demo-001', exact: true }).click();
  await panel.getByRole('link', { name: t('insights.openInventory') }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/inventario/resources/\\?q=`));
  await expect(page.locator('.table-panel tbody tr')).toHaveCount(1);
  await expect(page.locator('.table-panel tbody tr')).toContainText('vm-demo-001');
});

test('Insights: simula reglas por pestaña, valida etiquetas y restaura la puntuación compartida', async ({
  signedInPage: page,
  locale,
  t,
}) => {
  const api = '/api/insights/';
  const baseline = await (await page.request.get(api)).json();
  await page.goto(`/${locale}/insights/governance/?rules=open`);
  await expect(page.getByRole('dialog', { name: t('insights.editRules') })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new RegExp(`/${locale}/insights/governance/$`));
  const score = page.locator('.insights-metric strong').first();
  await expect(score).toHaveText(`${baseline.governance.score}/100`);
  await page.locator('.insights-bars button').first().click();
  await expect(page.locator('.insights-size')).toHaveText(
    String(baseline.governance.rules[0].failed),
  );
  const csv = await download(page, 'governance');
  expect(csv).toContain(t('insights.tags'));
  expect(csv).not.toContain(t('insights.naming'));
  await page.locator('.insights-navigation button').click();
  const form = page.locator('.insights-form');
  const tags = form.locator('input').first();
  await tags.fill('Owner, OWNER');
  await form.locator('[type="submit"]').click();
  await expect(form.getByRole('status')).toHaveText(t('insights.invalidRules'));
  await tags.fill('project');
  await select(page, form.getByRole('combobox'), t('insights.option.prefix'));
  await form.getByLabel(t('insights.prefix')).fill('vm-');
  await form.getByRole('switch').first().click();
  await form.locator('[type="submit"]').click();
  await expect(page.getByText(t('insights.simulation'), { exact: false })).toBeVisible();
  await expect(score).not.toHaveText(`${baseline.governance.score}/100`);
  await expect(page.locator('.insights-bars button')).toHaveCount(4);
  await expect(page.locator('.insights-table-heading button')).toHaveCount(0);
  const simulated = await score.innerText();
  await page.reload();
  await expect(score).toHaveText(simulated);
  const persisted = await (await page.request.get(api)).json();
  expect(persisted.rules).toEqual(baseline.rules);
  expect(persisted.version).toBe(baseline.version);
  await page.getByRole('button', { name: t('insights.restore') }).click();
  await expect(score).toHaveText(`${baseline.governance.score}/100`);
  await expect(page.locator('.insights-bars button')).toHaveCount(5);
});

test('Insights: recargar actualiza el selector de historial sin pedir una nueva recogida a Azure', async ({
  signedInPage: page,
  locale,
  t,
}) => {
  await page.goto(`/${locale}/insights/changes/`);
  await expect(page.locator('.insights-resource button').first()).toBeVisible();
  const inventory = await (await page.request.get('/api/inventory/azure/')).json();
  const { headers, rows } = inventory.files.resources;
  const name = headers.indexOf('name');
  const id = headers.indexOf('id');
  const vm = rows.find((row) => row[name] === 'vm-demo-001');
  vm[name] = 'vm-new-import';
  vm[id] = vm[id].replace('vm-demo-001', vm[name]);
  const collectionRequests = [];
  await page.route('**/api/inventory/azure/refresh/**', (route) => {
    collectionRequests.push(route.request().method());
    return route.abort();
  });
  await page.route('**/api/inventory/azure/', (route) => route.fulfill({ json: inventory }));
  await page.route('**/api/insights/history/**', (route) =>
    route.fulfill({
      json: {
        snapshots: 1,
        events: [{ date: inventory.metadata.generatedAt, kind: 'observed', changes: [] }],
      },
    }),
  );
  const refresh = page.getByRole('button', { name: t('insights.refresh') });
  const read = page.waitForResponse('**/api/inventory/azure/');
  await refresh.click();
  expect((await read).request().method()).toBe('GET');
  await expect(refresh).toBeEnabled();
  await page.getByRole('button', { name: t('insights.history'), exact: true }).click();
  const panel = page.getByRole('dialog');
  await panel.getByRole('combobox').click();
  await page.locator('.paginated-select-content input').fill(vm[name]);
  await page.locator('.paginated-select-content [data-slot="command-item"]').first().click();
  await expect(panel.locator('.insights-history-id')).toContainText(vm[id]);
  await expect(panel.getByRole('link', { name: t('insights.openInventory') })).toBeVisible();
  await expect(panel.locator('.insights-events li')).toContainText(t('insights.observed'));
  expect(collectionRequests).toEqual([]);
});

test('Insights API: protege lecturas, simulación y escritura persistente', async ({
  signedInPage: page,
  request,
}) => {
  const api = '/api/insights/';
  const admin = '/api/admin/insights/rules/';
  for (const path of [api, `${api}history/`]) expect((await request.get(path)).status()).toBe(401);
  expect((await request.post(api)).status()).toBe(401);
  expect((await request.put(admin)).status()).toBe(401);
  const response = await page.request.get(api);
  expect(response.headers()['cache-control']).toContain('no-store');
  const { rules, version, runs } = await response.json();
  expect(runs).toHaveLength(12);
  const data = { rules, version };
  expect((await page.request.put(admin, { data, headers: { Origin: E2E_ORIGIN } })).status()).toBe(
    403,
  );
  expect(
    (await page.request.post(api, { data, headers: { Origin: 'https://other.example' } })).status(),
  ).toBe(403);
  expect((await page.request.get(`${api}?from=${runs[0].id}`)).status()).toBe(400);
  expect((await page.request.get(`${api}history/?id=invalid`)).status()).toBe(400);
});

test('Insights: muestra importes reales solo para coincidencias y separa las monedas', async ({
  signedInPage: page,
  locale,
  t,
}) => {
  const baseline = await (await page.request.get('/api/insights/')).json();
  const item = baseline.opportunities[0];
  const month = lastClosedMonth(baseline.runs[0].date);
  const amount = 329558955.3;
  const pendingCosts = Promise.withResolvers();
  await page.route(insightsView, (route) => route.fulfill({ json: { ...baseline, demo: false } }));
  await page.route('**/api/finops/costs/**', async (route) => {
    await pendingCosts.promise;
    const url = new URL(route.request().url());
    expect(url.searchParams.get('month')).toBe(month);
    expect(url.searchParams.get('basis')).toBe('ActualCost');
    return route.fulfill({
      json: {
        status: 'ready',
        basis: 'ActualCost',
        period: costPeriod(month),
        subscriptions: [{ id: item.subscriptionId, name: item.subscriptionName, status: 'ready' }],
        rows: ['EUR', 'USD'].map((currency, index) => ({
          date: `${month}-01`,
          resourceId: item.id,
          subscriptionId: item.subscriptionId,
          serviceName: 'VM',
          amount: index ? 100 : amount,
          currency,
        })),
      },
    });
  });
  const costsRequested = page.waitForRequest('**/api/finops/costs/**');
  await page.goto(`/${locale}/insights/?currency=USD`);
  await costsRequested;
  const navigation = page.locator('.insights-navigation a');
  try {
    await expect(navigation.nth(2)).toHaveAttribute(
      'href',
      `/${locale}/insights/savings/?currency=USD`,
    );
    await expect(page.locator('.insights-legend a').first()).toHaveAttribute(
      'href',
      `/${locale}/insights/savings/?filter=vm&currency=USD`,
    );
    await navigation.nth(2).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/insights/savings/\\?currency=USD$`));
    await expect(navigation.first()).toHaveAttribute('href', `/${locale}/insights/?currency=USD`);
  } finally {
    pendingCosts.resolve();
  }
  await expect(page.getByRole('combobox', { name: t('finops.currency') })).toHaveText('USD');
  await select(page, page.getByRole('combobox', { name: t('finops.currency') }), 'EUR');
  const euro = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
  const metrics = page.locator('.insights-metric strong');
  await expect(metrics.first()).toHaveText(euro.format(amount));
  await expect(metrics.nth(1)).toHaveText(euro.format(amount * 12));
  for (const metric of [metrics.first(), metrics.nth(1)]) {
    const lines = await metric.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length;
    });
    expect(lines).toBe(1);
  }
  await expect(page.getByText(t('insights.noPrices'))).toBeVisible();
  await expect(page.locator('.insights-demo')).toHaveCount(0);
  await expect(page.locator('.insights-navigation button')).toHaveCount(0);
  await select(page, page.getByRole('combobox', { name: t('finops.currency') }), 'USD');
  await expect(page.locator('.insights-metric strong').first()).toContainText('100');
  await expect(
    page.locator('.insights-table tbody tr').nth(1).locator('.insights-price').first(),
  ).toHaveText('—');
  await page.locator('.insights-navigation a').first().click();
  await expect(page.getByRole('combobox', { name: t('finops.currency') })).toHaveText('USD');
  await expect(page.locator('.insights-metric strong').nth(2)).toContainText('100');
  await page.locator('.insights-legend a').first().click();
  await expect(page).toHaveURL(
    new RegExp(`/${locale}/insights/savings/\\?filter=vm&currency=USD$`),
  );
  await expect(page.locator('.insights-metric strong').first()).toContainText('100');
  expect(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth)).toBe(true);
});

test('Insights: busca cambios en subredes y reglas y los identifica en el historial y el CSV', async ({
  signedInPage: page,
  locale,
  t,
}) => {
  const { files } = await (await page.request.get('/api/inventory/azure/')).json();
  const baseline = await (await page.request.get('/api/insights/?view=changes')).json();
  const before = resourceIndex(files);
  const rules = files['network-security-rules'];
  const subnets = files.subnets;
  const rule = rules.rows.find((row) => row[rules.headers.indexOf('name')] === 'AllowHttps');
  rule[rules.headers.indexOf('access')] = 'Deny';
  subnets.rows[0][subnets.headers.indexOf('addressPrefixes')] = '["10.99.0.0/24"]';
  const scopes = new Set(baseline.subscriptions.map(({ id }) => id.toLowerCase()));
  const changes = changesBetween(before, resourceIndex(files), scopes);
  expect(changes).toHaveLength(2);
  await page.route(insightsView, (route) => route.fulfill({ json: { ...baseline, changes } }));
  await page.route('**/api/insights/history/**', (route) => {
    const id = new URL(route.request().url()).searchParams.get('id');
    const item = changes.find((row) => row.id === id);
    return route.fulfill({
      json: { snapshots: 2, events: [{ ...item, date: baseline.runs[0].date }] },
    });
  });
  await page.goto(`/${locale}/insights/changes/`);
  for (const [kind, field] of [
    ['securityRule', 'access'],
    ['subnet', 'addressPrefixes'],
  ]) {
    const item = changes.find((row) => row.changes[0].child.kind === kind);
    const { child, after } = item.changes[0];
    const label = t(`insights.${kind}Field`, {
      name: child.name,
      label: t(`table.columns.${field}`),
    });
    await page.locator('.insights-search input').fill(child.name);
    await expect(page.locator('.insights-diff dt')).toHaveText(label);
    await expect(page.locator('.insights-diff dd')).toContainText(after);
    const csv = await download(page, 'changes');
    expect(csv).toContain(label);
    expect(csv.split('\r\n')).toHaveLength(2);
    await page.getByRole('button', { name: item.name, exact: true }).click();
    const history = page.getByRole('dialog');
    await expect(history.locator('.insights-diff dt')).toHaveText(label);
    await expect(history.locator('.insights-diff dd')).toContainText(after);
    await page.keyboard.press('Escape');
    await expect(history).toBeHidden();
  }
});

test('Insights: reintentar conserva las fechas y la simulación hasta que el usuario las cambie', async ({
  signedInPage: page,
  locale,
  t,
}) => {
  const { runs } = await (await page.request.get('/api/insights/')).json();
  await page.goto(`/${locale}/insights/changes/?rules=open`);
  const form = page.locator('.insights-form');
  await form.locator('input').first().fill('owner');
  await form.locator('[type="submit"]').click();
  const restore = page.getByRole('button', { name: t('insights.restore') });
  await expect(restore).toBeVisible();
  const from = page.getByRole('combobox', { name: t('insights.from'), exact: true });
  const to = page.getByRole('combobox', { name: t('insights.to'), exact: true });
  const initial = await from.innerText();
  await from.click();
  await page.getByRole('option').last().click();
  await expect(from).not.toHaveText(initial);
  const earlier = await from.innerText();
  const attempts = [];
  await page.route(insightsView, (route) => {
    const request = route.request();
    attempts.push({ url: request.url(), data: request.postDataJSON() });
    if (attempts.length === 1)
      return route.fulfill({ status: 503, json: { error: 'insights_unavailable' } });
    if (attempts.length === 3)
      return route.fulfill({ status: 404, json: { error: 'snapshot_unavailable' } });
    return route.continue();
  });
  await to.click();
  await page.getByRole('option').nth(1).click();
  await expect(page.getByRole('button', { name: t('insights.latestDates') })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.getByRole('button', { name: t('common.retry') }).click();
  await expect(to).toHaveText(initial);
  await expect(from).toHaveText(earlier);
  await expect(restore).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  const params = new URL(attempts[1].url).searchParams;
  expect(params.get('from')).toBe(runs.at(-1).id);
  expect(params.get('to')).toBe(runs[1].id);
  expect(attempts[1].data.rules.requiredTags).toEqual(['owner']);
  await page.getByRole('button', { name: t('insights.refresh') }).click();
  await page.getByRole('button', { name: t('insights.latestDates') }).click();
  await expect(from).toHaveText(initial);
  await expect(restore).toBeVisible();
  await page.reload();
  await expect(restore).toBeVisible();
  await page.unroute(insightsView);
  await restore.click();
  await expect(restore).toBeHidden();
});

test('Insights: recupera errores, explica un inventario vacío y evita comparar una sola captura', async ({
  signedInPage: page,
  locale,
  t,
}) => {
  const baseline = await (await page.request.get('/api/insights/')).json();
  const single = {
    ...baseline,
    runs: baseline.runs.slice(0, 1),
    trend: baseline.trend.slice(-1),
    from: null,
    previousScore: null,
    comparable: false,
    changes: [],
  };
  await page.route(insightsView, (route) => route.fulfill({ json: single }));
  await page.route(
    insightsView,
    (route) =>
      route.fulfill({
        json: { scope: '', demo: false, rules: baseline.rules, runs: [], subscriptions: [] },
      }),
    { times: 1 },
  );
  await page.route(
    insightsView,
    (route) => route.fulfill({ json: { ...baseline, scope: undefined, covered: undefined } }),
    { times: 1 },
  );
  await page.route(
    insightsView,
    (route) => route.fulfill({ status: 503, json: { error: 'insights_unavailable' } }),
    { times: 1 },
  );
  await page.goto(`/${locale}/insights/`);
  await expect(page.getByText(t('insights.unavailable'))).toBeVisible();
  const incomplete = page.waitForResponse(insightsView);
  await page.getByRole('button', { name: t('common.retry') }).click();
  expect((await incomplete).status()).toBe(200);
  await expect(page.getByText(t('insights.unavailable'))).toBeVisible();
  await page.getByRole('button', { name: t('common.retry') }).click();
  await expect(page.getByText(t('insights.noData'), { exact: true })).toBeVisible();
  await expect(page.locator('.insights-export')).toBeDisabled();
  await page.getByRole('button', { name: t('insights.refresh') }).click();
  await expect(page.locator('.insights-metric strong').nth(1)).toHaveText('—');
  await expect(page.locator('.insights-area .recharts-area-dot')).toHaveCount(1);
  await expect(page.getByText(t('insights.needTwo'))).toBeVisible();
  await page.locator('.insights-navigation a').nth(1).click();
  await expect(
    page.getByRole('combobox', { name: t('insights.from'), exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole('combobox', { name: t('insights.to'), exact: true })).toBeDisabled();
  await expect(page.locator('.insights-export')).toBeDisabled();
  await expect(page.getByText(t('insights.needTwo'))).toBeVisible();
});

test('Insights: la misma cantidad de suscripciones con distintos ID no muestra una tendencia comparable', async ({
  signedInPage: page,
  locale,
  t,
}) => {
  const data = await (await page.request.get('/api/insights/')).json();
  data.trend = data.trend.slice(-2);
  Object.assign(data.trend[0], { coveredSubscriptions: 1, matchesCoverage: false, score: 50 });
  Object.assign(data.trend[1], { coveredSubscriptions: 1, matchesCoverage: true, score: 80 });
  await page.route(insightsView, (route) => route.fulfill({ json: data }));
  await page.goto(`/${locale}/insights/?currency=bad-value`);
  await expect(page.getByText(t('insights.mixedCoverage'))).toBeVisible();
  await expect(page.locator('.insights-delta')).toHaveCount(0);
  await expect(page.locator('.insights-navigation a').nth(2)).toHaveAttribute(
    'href',
    `/${locale}/insights/savings/`,
  );
});

test('Insights: el eje diferencia el mismo día y mes de dos años distintos', async ({
  signedInPage: page,
  locale,
}) => {
  const data = await (await page.request.get('/api/insights/?view=overview')).json();
  data.trend = data.trend.slice(-2);
  data.trend[0].date = '2025-03-15T12:00:00.000Z';
  data.trend[1].date = '2026-03-15T12:00:00.000Z';
  await page.route(insightsView, (route) => route.fulfill({ json: data }));
  await page.goto(`/${locale}/insights/`);
  const ticks = page.locator('.insights-area .recharts-xAxis-tick-labels text');
  await expect(ticks).toHaveText([/2025/, /2026/]);
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
});

test('Insights: una captura sin cobertura interrumpe la serie y el CSV deja el recuento en blanco', async ({
  signedInPage: page,
  locale,
  t,
}) => {
  const data = await (await page.request.get('/api/insights/')).json();
  const missing = data.trend[2];
  Object.assign(missing, {
    score: null,
    coveredSubscriptions: 0,
    resources: null,
    matchesCoverage: false,
  });
  await page.route(insightsView, (route) => route.fulfill({ json: data }));
  await page.route(
    insightsView,
    (route) => route.fulfill({ json: { ...data, trend: [{ ...missing, date: 'not-a-date' }] } }),
    { times: 1 },
  );
  await page.goto(`/${locale}/insights/`);
  await expect(page.getByText(t('insights.unavailable'))).toBeVisible();
  await page.getByRole('button', { name: t('common.retry') }).click();
  await expect(page.getByText(t('insights.mixedCoverage'))).toBeVisible();
  await expect(page.locator('.insights-delta')).toHaveCount(0);
  const csv = await download(page, 'overview');
  expect(csv.split('\r\n')[3]).toBe(`"${missing.date}","0","","","","","",""`);
  const history = page.locator('.insights-row-action button').first();
  await page.route(
    '**/api/insights/history/**',
    (route) => route.fulfill({ json: { snapshots: 12, events: [{ changes: [] }] } }),
    { times: 1 },
  );
  await history.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(t('insights.unavailable'))).toBeVisible();
  await dialog.getByRole('button', { name: t('common.retry') }).click();
  await expect(dialog.locator('.insights-events li').first()).toBeVisible();
});

test('Insights: fuera del periodo de FinOps muestra recursos sin inventar costes ni consultar Azure', async ({
  signedInPage: page,
  locale,
  t,
}) => {
  const snapshot = await (await page.request.get('/api/insights/')).json();
  const missingSource = { ...structuredClone(snapshot), demo: undefined };
  snapshot.demo = false;
  snapshot.runs[0].date = '2000-02-01T12:00:00.000Z';
  const requests = [];
  await page.route(insightsView, (route) => route.fulfill({ json: snapshot }));
  await page.route(insightsView, (route) => route.fulfill({ json: missingSource }), {
    times: 1,
  });
  await page.route('**/api/finops/costs/**', (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto(`/${locale}/insights/savings/`);
  await expect(page.getByText(t('insights.unavailable'))).toBeVisible();
  await page.getByRole('button', { name: t('common.retry') }).click();
  await expect(page.getByText(t('insights.outsidePeriod'))).toBeVisible();
  await expect(page.locator('.insights-metric strong').first()).toHaveText('—');
  await expect(page.locator('.insights-metric strong').nth(1)).toHaveText('—');
  await expect(page.locator('.insights-size')).toHaveText(String(snapshot.opportunities.length));
  await expect(page.locator('.insights-table .insights-price').first()).toHaveText('—');
  expect(requests).toEqual([]);
});

test('Insights: un error de costes permite reintentar y distingue falta de permiso y gasto cero', async ({
  signedInPage: page,
  locale,
  t,
}) => {
  const snapshot = await (await page.request.get('/api/insights/')).json();
  const [item] = snapshot.opportunities;
  const month = lastClosedMonth(snapshot.runs[0].date);
  const series = {
    period: costPeriod(month),
    basis: 'ActualCost',
    rows: [],
    subscriptions: [],
  };
  const sub = { id: item.subscriptionId, name: item.subscriptionName };
  const response = { status: 'not-configured' };
  await page.route(insightsView, (route) => route.fulfill({ json: { ...snapshot, demo: false } }));
  await page.route('**/api/finops/costs/**', (route) =>
    route.fulfill({ json: { ...series, ...response } }),
  );
  await page.route(
    '**/api/finops/costs/**',
    (route) =>
      route.fulfill({
        json: { ...series, status: 'ready', subscriptions: [{ name: sub.name, status: 'ready' }] },
      }),
    { times: 1 },
  );
  await page.route(
    '**/api/finops/costs/**',
    (route) => route.fulfill({ status: 503, json: { error: 'costs_unavailable' } }),
    { times: 1 },
  );
  await page.goto(`/${locale}/insights/savings/`);
  const total = page.locator('.insights-metric strong').first();
  const refresh = page.getByRole('button', { name: t('insights.refresh') });
  await expect(page.getByText(t('finops.error'))).toBeVisible();
  await expect(total).toHaveText('—');
  await expect(page.locator('.insights-size')).toHaveText(String(snapshot.opportunities.length));
  const incomplete = page.waitForResponse('**/api/finops/costs/**');
  await page.getByRole('button', { name: t('common.retry') }).click();
  expect((await incomplete).status()).toBe(200);
  await expect(page.getByText(t('finops.error'))).toBeVisible();
  await expect(total).toHaveText('—');
  await expect(page.locator('.insights-size')).toHaveText(String(snapshot.opportunities.length));
  await page.getByRole('button', { name: t('common.retry') }).click();
  await expect(page.getByText(t('finops.notConfigured'))).toBeVisible();
  await expect(total).toHaveText('—');
  response.status = 'unavailable';
  response.subscriptions = [{ ...sub, status: 'forbidden' }];
  await refresh.click();
  await expect(page.locator('.finops-availability')).toContainText(t('finops.status.forbidden'));
  await expect(total).toHaveText('—');
  response.status = 'ready';
  response.subscriptions = [{ ...sub, status: 'ready' }];
  response.rows = [
    {
      subscriptionId: sub.id,
      resourceId: item.id,
      date: `${month}-01`,
      serviceName: 'VM',
      amount: 0,
      currency: 'EUR',
    },
  ];
  await refresh.click();
  await expect(total).toHaveText(
    new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(0),
  );
  await expect(page.locator('.finops-availability')).toHaveCount(0);
  await expect(
    page.locator('.insights-table tbody tr').nth(1).locator('.insights-price').first(),
  ).toHaveText('—');
});

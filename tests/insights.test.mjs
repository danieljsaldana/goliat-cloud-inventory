import test from 'node:test';
import assert from 'node:assert/strict';
import { changesBetween, difference, resourceIndex } from '../src/core/insights/resources.js';
import { evaluateGovernance } from '../src/core/insights/governance.js';
import { analysisBatch, analysisCache } from '../server/insights/cache.mjs';
import { opportunities } from '../server/insights/opportunities.mjs';
import { getLogger } from '../server/logging/logger.mjs';
import {
  handleInsights,
  handleResourceHistory,
  handleRules,
} from '../server/insights/handlers.mjs';
import { DEFAULT_RULES, parseRules } from '../src/core/insights/rules.js';
import { estimateSavings, lastClosedMonth } from '../src/core/insights/savings.js';
import { insightsCsv } from '../src/features/insights/export.js';
import {
  insightsPath,
  trendDateFormat,
  visibleEntries,
} from '../src/features/insights/presentation.js';
import { translate } from '../src/core/i18n/translate.js';

const subscriptionId = '12345678-0000-4000-8000-0123456789ab';
const vm = 'Microsoft.Compute/virtualMachines';
const plan = 'Microsoft.Web/serverfarms';
const disk = 'Microsoft.Compute/disks';
const storage = 'Microsoft.Storage/storageAccounts';
const app = 'Microsoft.Web/sites';
const origin = 'https://inventory.example';
const env = { AUTH_URL: origin };
const t = (key, values) => translate('es', key, values);

function resource(name, type = vm, group = 'rg-one') {
  return {
    name,
    type,
    resourceGroup: group,
    subscriptionName: 'Demo, "A"',
    subscriptionId,
    id: `/subscriptions/${subscriptionId}/resourceGroups/${group}/providers/${type}/${name}`,
    tags_json: '{"Environment":"dev","cost_center":"012"}',
  };
}

function table(...items) {
  const headers = [...new Set(items.flatMap(Object.keys))];
  return { headers, rows: items.map((item) => headers.map((header) => item[header] ?? '')) };
}

test('Insights: conserva filtros y moneda sin URLSearchParams.size', (context) => {
  context.mock.getter(URLSearchParams.prototype, 'size', () => undefined);
  const pending = { currencies: [], requestedCurrency: 'USD' };
  assert.equal(insightsPath('savings', pending, 'vm'), '/insights/savings/?filter=vm&currency=USD');
  assert.equal(insightsPath('overview', pending), '/insights/?currency=USD');
  assert.equal(insightsPath('changes', pending), '/insights/changes/');
});

test('Gobernanza: las etiquetas del eje distinguen fechas locales de distintos años', () => {
  const at = (year, day, hour) => ({ date: new Date(year, 0, day, hour).toISOString() });
  const first = at(2026, 1, 0);
  for (const locale of ['es-ES', 'en-US']) {
    const time = trendDateFormat([first, at(2026, 1, 23)], locale).resolvedOptions();
    assert.ok(time.hour && time.minute && !time.day);
    const day = trendDateFormat([first, at(2026, 2, 0)], locale).resolvedOptions();
    assert.ok(day.day && day.month && !day.year && !day.hour);
    const last = at(2027, 1, 0);
    const acrossYears = trendDateFormat([first, last], locale);
    assert.match(acrossYears.format(new Date(first.date)), /2026/);
    assert.match(acrossYears.format(new Date(last.date)), /2027/);
    assert.equal(acrossYears.resolvedOptions().hour, undefined);
  }
});

test('Insights: los errores y cancelaciones liberan las claves pendientes para reintentar', async () => {
  const pool = {};
  const cache = analysisCache(pool);
  const error = new Error('unavailable');
  const fail = () => {
    throw error;
  };
  const owner = analysisBatch(pool);
  const other = analysisBatch(pool);
  const results = [];
  const save = (value) => results.push(value);
  owner.schedule('changes', fail, save);
  owner.schedule('summary', () => 1, save);
  other.schedule('summary', () => 2, save);
  other.schedule('savings', () => 3, save);
  await other.run();
  await assert.rejects(owner.run(), error);
  await assert.rejects(other.wait(), error);
  assert.deepEqual(results, [3]);
  assert.equal(cache.pending.size, 0);
  const controller = new AbortController();
  const canceled = analysisBatch(pool, controller.signal);
  canceled.schedule('changes', fail, save);
  controller.abort();
  await assert.rejects(canceled.run(), { name: 'AbortError' });
  assert.equal(cache.pending.size, 0);
  const retry = analysisBatch(pool);
  retry.schedule('changes', () => 4, save);
  retry.schedule('summary', () => 5, save);
  await retry.run();
  await retry.wait();
  assert.deepEqual(results, [3, 4, 5]);
  assert.equal(cache.pending.size, 0);
});

test('Insights: la caché aísla bases, copia los resultados y limita entradas, filas y bytes', () => {
  const db = {};
  const cache = analysisCache(db);
  const value = { resources: 123 };
  cache.set('score', value);
  value.resources = 0;
  assert.equal(analysisCache(db).get('score').resources, 123);
  cache.get('score').resources = 99;
  assert.equal(cache.get('score').resources, 123);
  assert.equal(analysisCache({}).get('score'), undefined);
  for (const id of Array.from({ length: 511 }).keys()) cache.set(String(id), id);
  assert.equal(cache.get('score').resources, 123);
  cache.set('new', 1);
  assert.equal(cache.get('0'), undefined);
  assert.equal(cache.get('score').resources, 123);
  cache.set('large', Array(32769).fill(0));
  assert.equal(cache.get('large'), undefined);
  cache.set('oversized', 'ñ'.repeat(4 * 1024 * 1024));
  assert.equal(cache.get('oversized'), undefined);
  const chunk = 'x'.repeat(6 * 1024 * 1024);
  for (const key of ['a', 'b', 'c']) cache.set(key, chunk);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.get('b').length, chunk.length);
  assert.equal(cache.get('c').length, chunk.length);
});

test('Insights: un recurso por ID ARM; las propiedades y las etiquetas se comparan por clave', () => {
  const a = resource('vm-a');
  const b = resource('vm-b');
  const c = resource('vm-c');
  const other = { ...resource('vm-other'), subscriptionId: 'other' };
  const before = resourceIndex({
    resources: table(a, b, other),
    machines: table({ id: a.id, vmSize: 'B1', skuName: 'SKU', oldColumn: 'something' }),
  });
  const after = resourceIndex({
    resources: table(
      {
        ...a,
        id: a.id.toUpperCase(),
        subscriptionName: 'Renamed',
        sku_name: 'SKU',
        tags_json: '{"COST_CENTER":"012","environment":"dev"}',
        tag_missing: 'ignored',
      },
      c,
    ),
    machines: table({ id: a.id, vmSize: 'B2', newColumn: 'other' }, { id: b.id, vmSize: 'B2' }),
  });
  const changes = changesBetween(before, after, new Set([subscriptionId]));
  assert.deepEqual(
    changes.map(({ name, kind }) => [name, kind]),
    [
      ['vm-a', 'modified'],
      ['vm-c', 'added'],
      ['vm-b', 'removed'],
    ],
  );
  assert.deepEqual(changes[0].changes, [{ field: 'vmSize', before: 'B1', after: 'B2' }]);
  assert.deepEqual(changesBetween(null, after, new Set([subscriptionId])), []);
  assert.deepEqual(changesBetween(before, after, new Set()), []);
  assert.equal(difference(null, null), null);
});

test('Cambios: ignora diferencias de mayúsculas en referencias ARM, no en valores de etiqueta', () => {
  const diskItem = resource('disk-a', disk);
  const owner = resource('vm-a').id;
  const at = (managedBy, tag = owner) =>
    resourceIndex({
      resources: table({ ...diskItem, managedBy, tags_json: JSON.stringify({ Owner: tag }) }),
    }).get(diskItem.id.toLowerCase());
  const before = at(owner);
  assert.equal(difference(before, at(owner.toUpperCase())), null);
  assert.deepEqual(difference(before, at(owner.toUpperCase(), owner.toUpperCase())).changes, [
    { field: 'tag_Owner', before: owner, after: owner.toUpperCase() },
  ]);
  const other = resource('vm-b').id;
  assert.deepEqual(difference(before, at(other)).changes, [
    { field: 'managedBy', before: owner, after: other },
  ]);
});

test('Cambios: compara referencias ARM dentro de listas sin alterar otros valores', () => {
  const item = resource('net');
  const a = resource('a').id;
  const b = resource('b').id;
  for (const field of ['networkInterfaces', 'subnetIds', 'privateLinkServiceIds']) {
    const at = (value) =>
      resourceIndex({ resources: table({ ...item, [field]: value }) }).get(item.id.toLowerCase());
    const list = (...ids) => at(JSON.stringify(ids));
    assert.equal(difference(list(a, b), list(b.toUpperCase(), a)), null);
    assert.ok(difference(list(a, a, b), list(a, b)));
    assert.ok(difference(list(a, b), list(a, a)));
    assert.ok(difference(list(a, null, b), list(b, null, a)));
    const original = JSON.stringify([a, b, null, 'Text']);
    const before = at(original);
    assert.equal(difference(before, at(JSON.stringify([a.toUpperCase(), b, null, 'Text']))), null);
    for (const after of [
      JSON.stringify([a, b, null, 'text']),
      JSON.stringify([a, a, null, 'Text']),
      JSON.stringify([a]),
      'invalid',
    ])
      assert.deepEqual(difference(before, at(after)).changes, [{ field, before: original, after }]);
  }
});

test('Cambios: asocia los grupos de nodos por clúster y nombre en búsquedas y CSV', () => {
  const item = resource('aks-one', 'Microsoft.ContainerService/managedClusters');
  const pool = (poolName, vmSize) => ({
    subscriptionId,
    resourceGroup: 'RG-ONE',
    cluster: 'AKS-ONE',
    poolName,
    vmSize,
  });
  const at = (...pools) =>
    resourceIndex({
      resources: table(item),
      'aks-node-pools': table(...pools, { ...pool('gpu', 'ignored'), resourceGroup: 'other' }),
    }).get(item.id.toLowerCase());
  const initial = at(pool('gpu', 'A'), pool('cpu', 'B'));
  assert.equal(difference(initial, at(pool('cpu', 'B'), pool('GPU', 'A'))), null);
  const change = difference(initial, at(pool('cpu', 'C'), pool('gpu', 'D')));
  assert.deepEqual(change.changes, [
    { pool: 'gpu', field: 'vmSize', before: 'A', after: 'D' },
    { pool: 'cpu', field: 'vmSize', before: 'B', after: 'C' },
  ]);
  assert.deepEqual(difference(initial, at(pool('cpu', 'B'), pool('batch', 'D'))).changes, [
    { pool: 'gpu', field: 'poolName', before: 'gpu', after: null },
    { pool: 'batch', field: 'poolName', before: null, after: 'batch' },
  ]);
  const entries = visibleEntries([change], '', 'grupo de nodos gpu', t);
  assert.deepEqual(entries, [change]);
  const csv = insightsCsv('changes', { runs: [] }, {}, entries, t);
  assert.ok(csv.includes('Grupo de nodos gpu · Tamaño de la máquina virtual'));
  assert.ok(csv.includes('Grupo de nodos cpu · Tamaño de la máquina virtual'));
});

test('Cambios: subredes y reglas usan el ID del padre, el tipo y el nombre del hijo', () => {
  const group = resource('shared', 'Microsoft.Network/networkSecurityGroups');
  const network = resource('shared', 'Microsoft.Network/virtualNetworks');
  const other = resource('shared', group.type, 'other');
  const rule = (parent, name, access, kind = 'securityRules') => ({
    id: `${parent.id}/${kind}/${name}`,
    name,
    access,
  });
  const subnet = (name, networkSecurityGroupId) => ({
    id: `${network.id}/subnets/${name}`,
    name,
    networkSecurityGroupId,
  });
  const at = (rules, subnets) =>
    resourceIndex({
      resources: table(group, network, other),
      'network-security-rules': table(...rules, rule(other, 'api', 'Allow')),
      subnets: table(...subnets),
    });
  const rules = [rule(group, 'api', 'Deny'), rule(group, 'api', 'Allow', 'defaultSecurityRules')];
  const before = at(rules, [subnet('front', group.id)]);
  const compare = (after) => changesBetween(before, after, new Set([subscriptionId]));
  assert.deepEqual(
    compare(at([rules[1], rule(group, 'API', 'Deny')], [subnet('FRONT', group.id.toUpperCase())])),
    [],
  );
  const changes = compare(
    at(
      [rule(group, 'api', 'Allow'), rule(group, 'api', 'Deny', 'defaultSecurityRules')],
      [subnet('front', other.id)],
    ),
  );
  assert.equal(changes.length, 2);
  assert.deepEqual(changes[0].changes, [
    {
      child: { kind: 'securityRule', name: 'api' },
      field: 'access',
      before: 'Deny',
      after: 'Allow',
    },
    {
      child: { kind: 'defaultSecurityRule', name: 'api' },
      field: 'access',
      before: 'Allow',
      after: 'Deny',
    },
  ]);
  assert.deepEqual(changes[1].changes, [
    {
      child: { kind: 'subnet', name: 'front' },
      field: 'networkSecurityGroupId',
      before: group.id,
      after: other.id,
    },
  ]);
  const replacement = compare(at(rules, [subnet('back', group.id)]));
  assert.deepEqual(replacement[0].changes, [
    { child: { kind: 'subnet', name: 'front' }, field: 'name', before: 'front', after: null },
    { child: { kind: 'subnet', name: 'back' }, field: 'name', before: null, after: 'back' },
  ]);
  assert.deepEqual(visibleEntries(changes, '', 'subred front', t), [changes[1]]);
  const es = insightsCsv('changes', { runs: [] }, {}, changes, t);
  assert.ok(es.includes('Regla de seguridad api · Acceso'));
  assert.ok(es.includes('Regla de seguridad predeterminada api · Acceso'));
  const en = (key, values) => translate('en', key, values);
  assert.deepEqual(visibleEntries(changes, '', 'security rule api', en), [changes[0]]);
  assert.ok(
    insightsCsv('changes', { runs: [] }, {}, changes, en).includes(
      'Subnet front · Network security group ID',
    ),
  );
});

test('Cambios: cada informe de hijos distingue una identidad desconocida de una lista vacía', () => {
  const network = resource('net', 'Microsoft.Network/virtualNetworks');
  const group = resource('group', 'Microsoft.Network/networkSecurityGroups');
  const cluster = resource('cluster', 'Microsoft.ContainerService/managedClusters');
  const reports = {
    subnets: table({ id: `${network.id}/subnets/app` }),
    'network-security-rules': table({ id: `${group.id}/securityRules/allow` }),
    'aks-node-pools': table({
      subscriptionId,
      resourceGroup: cluster.resourceGroup,
      cluster: cluster.name,
      poolName: 'system',
    }),
  };
  const at = (files, location = 'east') =>
    resourceIndex({
      resources: table(...[network, group, cluster].map((item) => ({ ...item, location }))),
      ...files,
    });
  const full = at(reports);
  const compare = (a, b) => changesBetween(a, b, new Set([subscriptionId]));
  assert.deepEqual(compare(at({}), full), []);
  assert.deepEqual(compare(full, at({})), []);
  const empty = Object.fromEntries(
    Object.entries(reports).map(([name, { headers }]) => [name, { headers, rows: [] }]),
  );
  assert.deepEqual(
    compare(at(empty), full).map((item) => item.changes[0].after),
    ['app', 'allow', 'system'],
  );
  for (const [name, expected] of [
    ['subnets', ['allow', 'system']],
    ['network-security-rules', ['app', 'system']],
    ['aks-node-pools', ['app', 'allow']],
  ]) {
    const report = reports[name];
    for (const missing of report.headers) {
      const partial = {
        ...empty,
        [name]: { headers: report.headers.filter((h) => h !== missing), rows: [] },
      };
      const changes = compare(full, at(partial, 'west'));
      assert.equal(changes.length, 3);
      assert.ok(changes.every((item) => item.changes[0].field === 'location'));
      const removed = changes.flatMap((item) => item.changes.slice(1).map((c) => c.before));
      assert.deepEqual(removed, expected);
    }
  }
});

test('Insights: las etiquetas distinguen valor vacío, ausente y desconocido', () => {
  const item = resource('vm-api');
  const at = (tags_json) =>
    resourceIndex({ resources: table({ ...item, tags_json }) }).get(item.id.toLowerCase());
  const before = at('{"Owner":"","env":"dev"}');
  const after = at('{"ENV":"prod","cost":""}');
  assert.deepEqual(difference(before, after).changes, [
    { field: 'tag_Owner', before: '', after: null },
    { field: 'tag_ENV', before: 'dev', after: 'prod' },
    { field: 'tag_cost', before: null, after: '' },
  ]);
  assert.equal(difference(before, at('invalid')), null);
  assert.equal(difference(before, at('["env"]')), null);
});

test('Gobernanza: validación estricta de reglas y prefijos literales', () => {
  assert.deepEqual(parseRules({ ...DEFAULT_RULES, requiredTags: ['  Owner  '] }).requiredTags, [
    'Owner',
  ]);
  for (const invalid of [
    { requiredTags: ['x', ' X '] },
    { requiredTags: ['a,b'] },
    { requiredTags: ['x\n'] },
    { requiredTags: [' '] },
    { requiredTags: ['x'.repeat(129)] },
    { requiredTags: 42 },
    { requiredTags: Array.from({ length: 13 }, (_, index) => String(index)) },
    { naming: 'regex' },
    { naming: 'prefix', prefix: '.*' },
    { naming: 'prefix', prefix: '' },
    { naming: 'prefix', prefix: 'x'.repeat(41) },
    { tls: 'false' },
    { unknown: true },
  ])
    assert.equal(parseRules({ ...DEFAULT_RULES, ...invalid }), null);
  assert.equal(parseRules(null), null);
  assert.equal(parseRules({}), null);
});

test('Gobernanza: solo puntúa propiedades conocidas, las etiquetas no distinguen mayúsculas', () => {
  const index = resourceIndex({
    resources: table(
      {
        ...resource('stprod', storage),
        httpsOnly: 'TRUE',
        allowBlobPublicAccess: 'true',
        minimumTlsVersion: 'TLS1_0',
      },
      { ...resource('web-api', app), httpsOnly: 'false', tags_json: '{"environment":"  "}' },
      { ...resource('Bad_Name', storage), tags_json: 'invalid', minimumTlsVersion: 'unknown' },
    ),
  });
  const result = evaluateGovernance(index, DEFAULT_RULES);
  assert.equal(result.passed, 4);
  assert.equal(result.failed, 5);
  assert.equal(result.unknown, 4);
  assert.equal(result.score, 44);
  assert.deepEqual(
    result.findings.map(({ rule }) => rule),
    ['privateBlobs', 'tls', 'tags', 'httpsOnly', 'naming'],
  );
  assert.equal(result.findings[2].detail, 'environment, cost_center');
  assert.deepEqual(evaluateGovernance(index, DEFAULT_RULES, false), { ...result, findings: [] });
  const off = {
    ...DEFAULT_RULES,
    requiredTags: [],
    naming: 'off',
    tls: false,
    privateBlobs: false,
    httpsOnly: false,
  };
  assert.equal(evaluateGovernance(index, off).score, null);
  assert.equal(evaluateGovernance(new Map(), DEFAULT_RULES).score, null);
  assert.equal(evaluateGovernance(index, { ...off, naming: 'prefix', prefix: 'web-' }).score, 33);
  assert.equal(evaluateGovernance(index, { ...off, naming: 'hyphenated' }).score, 33);
  const tlsIndex = resourceIndex({
    resources: table(
      ...['TLS1_1', 'TLS1_2', 'TLS1_3', 'TLS2_0'].map((minimumTlsVersion, i) => ({
        ...resource(`st${i}`, storage),
        minimumTlsVersion,
      })),
    ),
  });
  assert.equal(evaluateGovernance(tlsIndex, { ...off, tls: true }).score, 75);
});

test('Ahorro: exige una evidencia de desuso y descarta planes gratuitos, de consumo o enlazados', () => {
  const empty = { skuTier: 'Basic', numberOfSites: '0' };
  const linked = resource('asp-shared', plan);
  const index = resourceIndex({
    resources: table(
      { ...resource('vm1'), powerState: 'PowerState/stopped' },
      { ...resource('vm2'), powerState: 'PowerState/deallocated' },
      { ...resource('vm3'), powerState: 'PowerState/stopping' },
      { ...resource('disk1', disk), diskState: 'Unattached', managedBy: '' },
      { ...resource('disk2', disk), diskState: 'Unattached', managedBy: 'vm2' },
      resource('disk3', disk),
      { ...linked, ...empty },
      { ...resource('web1', app), appServicePlan: linked.id.toUpperCase() },
      { ...resource('asp-shared', plan, 'rg-two'), ...empty },
      { ...resource('web2', app), appServicePlan: 'asp-linked' },
      { ...resource('asp-linked', plan), ...empty },
      { ...resource('asp-busy', plan), skuTier: 'PremiumV3', numberOfSites: '1' },
      { ...resource('asp-logic', plan), ...empty, skuTier: 'WorkflowStandard' },
      { ...resource('asp-used', plan), ...empty, skuTier: 'WorkflowStandard' },
      { ...resource('logic', app), appServicePlanId: resource('asp-used', plan).id },
      ...['Free', 'Dynamic', 'FlexConsumption', ''].map((skuTier) => ({
        ...resource(`asp-${skuTier}`, plan),
        ...empty,
        skuTier,
      })),
    ),
  });
  assert.deepEqual(
    opportunities(index).map(({ reason, name, resourceGroup }) => [reason, name, resourceGroup]),
    [
      ['vm', 'vm1', 'rg-one'],
      ['disk', 'disk1', 'rg-one'],
      ['plan', 'asp-shared', 'rg-two'],
      ['plan', 'asp-logic', 'rg-one'],
    ],
  );
});

test('Ahorro: un disco sin la columna de propietario tiene cobertura desconocida', () => {
  const resources = table({ ...resource('disk', disk), diskState: 'Unattached' });
  assert.deepEqual(opportunities(resourceIndex({ resources })), []);
});

test('Ahorro: reconoce las variantes de pago Premium e Isolated sin incluir planes enlazados', () => {
  const paid = [
    'Premium0V3',
    'PremiumMV3',
    'PremiumMV4',
    'PremiumV4',
    'PremiumContainer',
    'IsolatedV4',
    'IsolatedMV4',
    'premiumv3',
  ];
  const plans = [...paid, 'Premium0V4', 'Unknown', 'FlexConsumption', 'Dynamic', 'Free'].flatMap(
    (skuTier) => {
      const empty = { ...resource(`empty-${skuTier}`, plan), numberOfSites: '0', skuTier };
      const used = { ...empty, ...resource(`used-${skuTier}`, plan) };
      return [empty, used, { ...resource(`app-${skuTier}`, app), appServicePlanId: used.id }];
    },
  );
  const index = resourceIndex({ resources: table(...plans) });
  assert.deepEqual(
    opportunities(index).map((row) => row.name),
    paid.map((tier) => `empty-${tier}`),
  );
});

test('Ahorro: mes cerrado UTC, créditos netos, monedas separadas, sin imputar costes ausentes', () => {
  assert.equal(lastClosedMonth('2027-01-31T23:59:59Z'), '2026-12');
  assert.equal(lastClosedMonth('2026-03-01T00:01:00+01:00'), '2026-01');
  const candidates = ['one', 'two', 'three', 'four'].map((key) => ({
    ...resource(key),
    reason: 'vm',
  }));
  const row = (index, amount, currency = 'EUR') => ({
    subscriptionId,
    resourceId: candidates[index].id.toUpperCase(),
    amount,
    currency,
  });
  const data = {
    subscriptions: [
      { id: subscriptionId, status: 'ready' },
      { id: 'other', status: 'forbidden' },
    ],
    rows: [
      row(0, 100),
      row(0, -20.5),
      row(0, 10, 'USD'),
      row(1, -3),
      row(2, 20, 'USD'),
      { ...row(1, 150), subscriptionId: 'other' },
      { ...row(0, 200), resourceId: '' },
    ],
  };
  const euro = estimateSavings(candidates, data, 'EUR');
  assert.deepEqual(euro.currencies, ['EUR', 'USD']);
  assert.equal(euro.monthly, 79.5);
  assert.equal(euro.priced, 2);
  assert.deepEqual(
    euro.entries.map((entry) => entry.monthly),
    [79.5, 0, null, null],
  );
  assert.equal(estimateSavings(candidates, data, 'USD').monthly, 30);
  assert.equal(estimateSavings(candidates, null).monthly, null);
  assert.equal(estimateSavings([], data).monthly, null);
});

test('Insights: el CSV contiene todas las filas filtradas y protege las celdas de las fórmulas', () => {
  const data = {
    from: 'a',
    to: 'b',
    runs: [
      { id: 'a', date: '2026-01-01' },
      { id: 'b', date: '2026-02-01' },
    ],
  };
  const changes = [
    {
      ...resource(' =HYPERLINK(1)'),
      kind: 'modified',
      changes: [
        { field: 'vmSize', before: 'small', after: 'large' },
        { field: 'tag_Owner', before: null, after: '+42' },
      ],
    },
    { ...resource('second'), kind: 'removed', changes: [] },
  ];
  assert.deepEqual(visibleEntries(changes, 'removed', '', t), [changes[1]]);
  const filtered = visibleEntries(changes, '', 'LARGE', t);
  const csv = insightsCsv('changes', data, {}, filtered, t);
  assert.equal(csv[0], '\uFEFF');
  assert.equal(csv.split('\r\n').length, 3);
  assert.match(csv, /"Demo, ""A"""/);
  assert.ok(csv.includes(`"' =HYPERLINK(1)"`));
  assert.ok(csv.includes(`"Ausente","'+42"`));
  assert.ok(!csv.includes('second'));
  const prices = insightsCsv(
    'savings',
    {},
    { month: '2026-01', currency: 'EUR' },
    [
      { ...resource('first'), reason: 'vm', monthly: 0.1 + 0.2 },
      { ...resource('half-cent'), reason: 'vm', monthly: 1.005 },
      { ...resource('other'), reason: 'vm', monthly: null },
    ],
    t,
  );
  assert.match(prices, /"0\.30","3\.60","EUR"/);
  assert.match(prices, /"1\.01","12\.06","EUR"/);
  assert.ok(prices.endsWith('"","","EUR"'));
});

test('Resumen CSV: distingue una fecha sin cobertura de una suscripción vacía', () => {
  const trend = [
    { date: '2026-01-01', coveredSubscriptions: 0, resources: null, score: null },
    { date: '2026-01-02', coveredSubscriptions: 1, resources: 0, score: null },
  ];
  const rows = insightsCsv('overview', { trend, comparable: false }, { monthly: null }, [], t);
  const [header, uncovered, empty] = rows.split('\r\n');
  assert.ok(header.includes(t('insights.coveredSubscriptions')));
  assert.equal(uncovered, '"2026-01-01","0","","","","","",""');
  assert.equal(empty, '"2026-01-02","1","0","","","","",""');
});

function write(body, method = 'POST', headers = {}) {
  const request = new Request(`${origin}/api/insights/`, {
    method,
    headers: { origin, 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  request.auth = { authMode: 'demo' };
  return request;
}

test('Insights API: valida las fechas, el ámbito, los ID y los límites de la simulación', async () => {
  const request = (params) => new Request(`${origin}/api/insights/?${params}`);
  const read = async ({ scope, preview }) => ({ scope, preview });
  for (const query of [
    'from=bad',
    'view=unknown',
    'view=',
    'view=changes&view=savings',
    `scope=${subscriptionId}&scope=${subscriptionId}`,
    `x=${subscriptionId}`,
    'to=',
  ]) {
    assert.equal((await handleInsights(request(query), { read })).status, 400);
  }
  const response = await handleInsights(request(`scope=${subscriptionId.toUpperCase()}`), { read });
  assert.deepEqual(await response.json(), { scope: subscriptionId });
  assert.match(response.headers.get('cache-control'), /no-store/);
  for (const view of ['overview', 'changes', 'savings', 'governance']) {
    const result = await handleInsights(request(`view=${view}`), {
      read: async (input) => ({ view: input.view }),
    });
    assert.deepEqual(await result.json(), { view });
  }
  const id = resource('a').id;
  for (const params of [
    'id=invalid',
    `id=${id}&extra=1`,
    'id=https://example.com',
    `id=${id}${'a'.repeat(2048)}`,
  ]) {
    assert.equal((await handleResourceHistory(request(params), { read })).status, 400);
  }
  const history = await handleResourceHistory(request(`id=${encodeURIComponent(id)}`), {
    read: async (value) => ({ id: value }),
  });
  assert.deepEqual(await history.json(), { id });
  const input = { rules: DEFAULT_RULES };
  const preview = await handleInsights(write(input), { read, env });
  assert.deepEqual(await preview.json(), { preview: DEFAULT_RULES });
  const wrongMode = write(input);
  wrongMode.auth.authMode = 'azure-ad';
  assert.equal((await handleInsights(wrongMode, { read, env })).status, 403);
  for (const [body, headers, status] of [
    [input, { origin: 'https://other.example' }, 403],
    [input, { 'sec-fetch-site': 'cross-site' }, 403],
    [input, { 'content-type': 'text/plain' }, 400],
    ['not-json', {}, 400],
    ['a'.repeat(8193), {}, 413],
    [{ rules: {} }, {}, 400],
  ])
    assert.equal(
      (await handleInsights(write(body, 'POST', headers), { read, env })).status,
      status,
    );
});

test('Insights API: separa las cancelaciones del cliente de los errores del servicio', async (context) => {
  const warn = context.mock.method(getLogger(), 'warn', () => {});
  const path = `${origin}/api/insights/`;
  const cancel = async (reason) => {
    const controller = new AbortController();
    const request = new Request(path, { signal: controller.signal });
    const response = await handleInsights(request, {
      read: async ({ signal }) => {
        controller.abort(reason);
        signal.throwIfAborted();
      },
    });
    assert.equal(response.status, 499);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.deepEqual(await response.json(), { error: 'insights_canceled' });
  };
  await cancel();
  await cancel(new Error('navigated away'));
  const read = context.mock.fn();
  const aborted = await handleInsights(new Request(path, { signal: AbortSignal.abort() }), {
    read,
  });
  assert.equal(aborted.status, 499);
  assert.equal(read.mock.callCount(), 0);
  assert.equal(warn.mock.callCount(), 0);
  for (const error of [
    new TypeError('private'),
    Object.assign(new Error('private'), { code: '08006' }),
  ]) {
    const response = await handleInsights(new Request(path), {
      read: async () => {
        throw error;
      },
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'insights_unavailable' });
    assert.deepEqual(warn.mock.calls.at(-1).arguments[0], {
      event: 'insights.unavailable',
      code: error.code || error.name,
    });
  }
});

test('Reglas API: valida la versión y devuelve conflicto ante una edición concurrente', async () => {
  const save = async (rules, version) => (version === 1 ? { version: 2, rules } : null);
  const put = (version) =>
    handleRules(write({ rules: DEFAULT_RULES, version }, 'PUT'), { save, env });
  for (const version of [null, -1, 0.5, '1', 2147483647])
    assert.equal((await put(version)).status, 400);
  assert.equal((await put(0)).status, 409);
  assert.deepEqual(await (await put(1)).json(), { version: 2, rules: DEFAULT_RULES });
});

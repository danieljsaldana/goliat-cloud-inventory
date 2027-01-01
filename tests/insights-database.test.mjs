import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { databaseConfig } from '../server/config.mjs';
import { initializeDatabase } from '../server/database/initialize.mjs';
import { initializeInsights } from '../server/insights/initialize.mjs';
import { readRules, storeRules } from '../server/insights/settings.mjs';
import { getInsights, getResourceHistory } from '../server/insights/service.mjs';
import { getInventory } from '../server/modules/azure/services/inventory.mjs';
import { saveStorageInventory } from '../server/modules/azure/repositories/storageInventory.mjs';
import { normalizeAzureSnapshot } from '../server/modules/azure/normalization/normalizeSnapshot.mjs';
import { buildDocument } from '../functions/src/inventory/build.mjs';
import { seedHistory } from '../server/seed/seedHistory.mjs';
import { seedDatabase } from '../server/seed/seedDatabase.mjs';
import { demoFrame, DEMO_DAYS } from '../scripts/demo-history.mjs';
import { DEFAULT_RULES } from '../src/core/insights/rules.js';
import { records } from '../src/core/table/utils/records.js';

const testing = { NODE_ENV: 'test' };
const integration = { skip: process.env.RUN_DB_TESTS !== '1' };

async function database(work) {
  assert.match(process.env.DB_NAME, /_test$/);
  const schema = `insights_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Pool(databaseConfig());
  const pool = new pg.Pool({ ...databaseConfig(), options: `-c search_path=${schema}` });
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    await initializeDatabase(pool);
    await work(pool);
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
}

test('La semilla histórica se rechaza en producción antes de abrir la base', async () => {
  await assert.rejects(seedHistory(demoFrame, DEMO_DAYS, null, { NODE_ENV: 'production' }), {
    name: 'SeedError',
  });
});

test(
  'PostgreSQL: reglas por defecto, inicialización repetible y edición simultánea',
  integration,
  async () => {
    await database(async (pool) => {
      const empty = await getInsights({}, pool);
      assert.deepEqual(empty.runs, []);
      assert.equal(empty.configured, false);
      assert.deepEqual(empty.rules, DEFAULT_RULES);
      await initializeInsights(pool);
      const writes = await Promise.all([
        storeRules(DEFAULT_RULES, 0, pool),
        storeRules(DEFAULT_RULES, 0, pool),
      ]);
      assert.equal(writes.filter(Boolean).length, 1);
      const rules = { ...DEFAULT_RULES, requiredTags: ['Owner'] };
      assert.deepEqual(await storeRules(rules, 1, pool), { version: 2 });
      assert.equal(await storeRules(DEFAULT_RULES, 1, pool), null);
      await initializeInsights(pool);
      await initializeDatabase(pool);
      assert.deepEqual(await readRules(pool), { rules, version: 2, configured: true });
      const { azure } = await seedDatabase(pool, testing);
      const single = await getInsights({}, pool);
      assert.equal(single.to, azure.runId);
      assert.equal(single.from, null);
      assert.equal(single.comparable, false);
      assert.deepEqual(single.changes, []);
      assert.equal(single.trend.length, 1);
      const backfill = await seedHistory(demoFrame, 3, pool, testing);
      assert.equal(backfill.runId, azure.runId);
      const current = await getInsights({}, pool);
      assert.equal(current.resources, 214);
      assert.equal(current.runs.length, 3);
      assert.equal(current.to, azure.runId);
      assert.deepEqual(current.rules, rules);
      assert.equal(current.governance.score, single.governance.score);
      assert.equal(current.governance.failed, single.governance.failed);
      const preview = await getInsights({ preview: DEFAULT_RULES }, pool);
      assert.ok(preview.governance.failed < current.governance.failed);
      assert.deepEqual((await readRules(pool)).rules, rules);
    });
  },
);

test(
  'PostgreSQL: historial atómico, idempotente y acotado por fecha, recurso y suscripción',
  integration,
  async () => {
    await database(async (pool) => {
      const broken = (offset, now) => {
        if (!offset) throw new Error('incomplete');
        return demoFrame(offset, now);
      };
      await assert.rejects(seedHistory(broken, 2, pool, testing), /incomplete/);
      assert.deepEqual((await getInsights({}, pool)).runs, []);
      const result = await seedHistory(demoFrame, DEMO_DAYS, pool, testing);
      assert.equal((await seedHistory(demoFrame, DEMO_DAYS, pool, testing)).skipped, true);
      const data = await getInsights({}, pool);
      assert.equal(data.demo, true);
      assert.equal(data.to, result.runId);
      assert.equal(data.runs.length, 12);
      assert.equal(data.resources, 218);
      assert.equal(data.comparable, true);
      assert.equal(data.changes.length, 13);
      assert.equal(data.trend.length, 12);
      assert.equal(data.trend.at(-1).score, data.governance.score);
      assert.equal(data.trend.at(-2).score, data.previousScore);
      assert.ok(data.trend[0].score < data.governance.score);
      assert.deepEqual(
        new Set(data.opportunities.map(({ reason }) => reason)),
        new Set(['disk', 'plan', 'vm']),
      );
      const vm = data.changes.find(({ name }) => name === 'vm-demo-001');
      const history = await getResourceHistory(vm.id.toUpperCase(), pool);
      assert.equal(history.snapshots, 12);
      assert.deepEqual(
        history.events.map(({ kind }) => kind),
        ['modified', 'modified', 'observed'],
      );
      assert.equal(history.events[0].changes[0].after, 'Standard_D4s_v5');
      const missing = data.changes.find(({ kind }) => kind === 'removed');
      assert.equal((await getResourceHistory(missing.id, pool)).events[0].kind, 'removed');
      const scope = vm.subscriptionId;
      const earlier = await getInsights(
        { scope, from: data.runs[8].id, to: data.runs[2].id },
        pool,
      );
      assert.equal(earlier.trend.length, 10);
      assert.ok(earlier.resources > 0 && earlier.resources < data.resources);
      assert.ok(earlier.changes.some((item) => item.name === vm.name));
      for (const list of [earlier.changes, earlier.opportunities, earlier.governance.findings]) {
        assert.ok(list.every((item) => item.subscriptionId === scope));
      }
      const empty = await getInsights(
        { scope: data.subscriptions.find(({ name }) => name.includes('Vacía')).id },
        pool,
      );
      assert.equal(empty.resources, 0);
      assert.equal(empty.governance.score, null);
      assert.equal(empty.covered, true);
      assert.ok(empty.trend.every((p) => p.coveredSubscriptions === 1 && p.resources === 0));
      const disabled = await getInsights(
        { scope: data.subscriptions.find(({ available }) => !available).id },
        pool,
      );
      assert.equal(disabled.covered, false);
      assert.equal(disabled.comparable, false);
      assert.ok(disabled.trend.every((p) => p.coveredSubscriptions === 0 && p.resources === null));
      await assert.rejects(getInsights({ scope: randomUUID() }, pool), { status: 400 });
      await assert.rejects(getInsights({ from: data.to, to: data.from }, pool), { status: 400 });
      await assert.rejects(getInsights({ from: randomUUID() }, pool), { status: 404 });
      await assert.rejects(getResourceHistory(`${vm.id}-missing`, pool), { status: 404 });
      assert.equal((await getInventory(pool)).metadata.resources, data.resources);
    });
  },
);

test(
  'PostgreSQL: limita el historial a 90 capturas y permite comparar fuera de los 12 puntos del gráfico',
  integration,
  async () => {
    await database(async (pool) => {
      const subscriptionId = randomUUID();
      const id = `/subscriptions/${subscriptionId}/resourceGroups/rg-test/providers/Microsoft.Compute/virtualMachines/vm`;
      const { snapshot } = buildDocument({
        catalog: [
          { subscriptionId, subscriptionName: 'Demo', state: 'Enabled', tenantId: randomUUID() },
        ],
        resources: [{ subscriptionId, id, type: 'Microsoft.Compute/virtualMachines', name: 'vm' }],
        groups: [],
      });
      const { files, metadata } = normalizeAzureSnapshot(snapshot, new Date().toISOString());
      const ids = [];
      for (const day of Array.from({ length: 91 }).keys()) {
        const generatedAt = new Date(Date.UTC(2026, 0, 1 + day)).toISOString();
        const result = await saveStorageInventory(files, { ...metadata, generatedAt }, pool);
        ids.push(result.runId);
      }
      const data = await getInsights({ from: ids[1] }, pool);
      assert.equal(data.runs.length, 90);
      assert.equal(data.runs.at(-1).id, ids[1]);
      assert.equal(data.trend.length, 12);
      assert.equal(data.trend[0].date, data.runs[11].date);
      assert.equal(data.to, ids[90]);
      assert.equal(data.from, ids[1]);
      assert.deepEqual(data.changes, []);
      await assert.rejects(getInsights({ from: ids[0] }, pool), { status: 404 });
      const history = await getResourceHistory(id, pool);
      assert.equal(history.snapshots, 90);
      assert.deepEqual(history.events, [
        { date: data.runs.at(-1).date, kind: 'observed', changes: [] },
      ]);
    });
  },
);

test(
  'PostgreSQL: respeta origen, blob, tenant y cobertura actual sin inventar bajas ni filtrar otros datos',
  integration,
  async () => {
    await database(async (pool) => {
      const now = new Date('2026-08-15T12:00:00Z');
      const storage = {
        accountUrl: 'https://test.blob.core.windows.net',
        container: 'inventory',
        blob: 'latest.json',
      };
      async function publish(offset, blob, edit = () => {}) {
        const { files, metadata } = demoFrame(offset, now);
        edit(files.subscriptions);
        return saveStorageInventory(
          files,
          {
            ...metadata,
            source: 'azure-storage',
            storage: { ...storage, blob, etag: String(offset) },
          },
          pool,
        );
      }
      await seedDatabase(pool, testing);
      await publish(4, 'different.json');
      await publish(3, 'latest.json', ({ rows }) => {
        for (const row of rows) row[3] = randomUUID();
      });
      await publish(2, 'latest.json');
      await publish(1, 'latest.json', ({ rows }) => {
        rows[0][3] = randomUUID();
      });
      await publish(0, 'latest.json', ({ rows }) => {
        rows[1][2] = 'Disabled';
        rows.splice(2, 1);
      });
      const data = await getInsights({}, pool);
      assert.equal(data.demo, false);
      assert.equal(data.runs.length, 3);
      assert.equal(data.excluded, 1);
      assert.equal(data.previousScore, null);
      assert.deepEqual(data.changes, []);
      const resources = records(demoFrame(0, now).files.resources);
      const [active, disabled, removed] = records(demoFrame(0, now).files.subscriptions);
      const item = (sub) => resources.find((row) => row.subscriptionId === sub.subscriptionId);
      for (const sub of [disabled, removed]) {
        await assert.rejects(getResourceHistory(item(sub).id, pool), { status: 404 });
      }
      const history = await getResourceHistory(item(active).id, pool);
      assert.equal(history.snapshots, 2);
      assert.ok(history.events.every(({ kind }) => kind === 'observed'));
      const before = await getInsights({ to: data.runs[2].id }, pool);
      assert.ok(
        before.opportunities.every(
          ({ subscriptionId }) => subscriptionId === active.subscriptionId,
        ),
      );
      await assert.rejects(getInsights({ preview: DEFAULT_RULES }, pool), { status: 403 });
      await assert.rejects(seedHistory(demoFrame, DEMO_DAYS, pool, testing), { name: 'SeedError' });
    });
  },
);

test(
  'PostgreSQL: compara solo suscripciones recogidas por la Function y con tenant conocido',
  integration,
  async () => {
    await database(async (pool) => {
      const tenantId = randomUUID();
      const ids = Array.from({ length: 5 }, () => randomUUID());
      const vm = (subscriptionId) => ({
        subscriptionId,
        resourceGroup: 'rg-test',
        type: 'Microsoft.Compute/virtualMachines',
        name: 'vm-test',
        id: `/subscriptions/${subscriptionId}/resourceGroups/rg-test/providers/Microsoft.Compute/virtualMachines/vm-test`,
        properties: { powerState: { code: 'PowerState/stopped' } },
      });
      async function publish(date, states) {
        const catalog = ids.map((subscriptionId, i) => ({
          subscriptionId,
          subscriptionName: `Sample ${i}`,
          state: states[i],
          tenantId: i === 0 ? '' : tenantId,
        }));
        const resources = ids.filter((_, i) => states[i] === 'Enabled').map(vm);
        const { snapshot } = buildDocument({ catalog, resources, groups: [] }, [], date);
        const { files, metadata } = normalizeAzureSnapshot(snapshot, date);
        await saveStorageInventory(files, metadata, pool);
      }
      await publish('2026-01-01T00:00:00.000Z', ['Enabled', 'Enabled', 'Warned', 'Enabled', '']);
      await publish('2026-01-02T00:00:00.000Z', [
        'Enabled',
        'PastDue',
        'Enabled',
        'Enabled',
        'Enabled',
      ]);
      const current = await getInsights({}, pool);
      assert.equal(current.resources, 4);
      assert.equal(current.opportunities.length, 4);
      assert.equal(current.excluded, 3);
      assert.equal(current.comparable, true);
      assert.deepEqual(current.changes, []);
      assert.deepEqual(
        current.trend.map((p) => p.coveredSubscriptions),
        [1, 4],
      );
      const restored = await getInsights({ scope: ids[2] }, pool);
      assert.deepEqual(
        restored.trend.map((p) => [p.coveredSubscriptions, p.resources, p.score]),
        [
          [0, null, null],
          [1, 1, 50],
        ],
      );
      assert.equal((await getInsights({ scope: ids[1] }, pool)).covered, false);
      await assert.rejects(getResourceHistory(vm(ids[1]).id, pool), { status: 404 });
      for (const index of [0, 2, 4]) {
        const history = await getResourceHistory(vm(ids[index]).id, pool);
        assert.equal(history.snapshots, 1);
        assert.equal(history.events[0].kind, 'observed');
      }
      assert.equal((await getResourceHistory(vm(ids[3]).id, pool)).snapshots, 2);
    });
  },
);

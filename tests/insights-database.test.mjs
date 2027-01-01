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
import { snapshot as collectorFixture } from '../functions/tests/fixture.mjs';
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
  'PostgreSQL: repetir la inicialización de Insights no bloquea una importación activa',
  integration,
  async () => {
    await database(async (pool) => {
      await Promise.all([initializeInsights(pool), initializeInsights(pool)]);
      const indexes = async () =>
        (
          await pool.query(
            `SELECT indexrelid::oid AS id FROM pg_index
           WHERE indrelid = 'inventory_rows'::regclass ORDER BY indexrelid`,
          )
        ).rows;
      const before = await indexes();
      const writer = await pool.connect();
      try {
        await writer.query('BEGIN');
        await writer.query('LOCK TABLE inventory_rows IN ROW EXCLUSIVE MODE');
        await initializeInsights(pool);
        assert.deepEqual(await indexes(), before);
      } finally {
        await writer.query('ROLLBACK');
        writer.release();
      }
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
  'PostgreSQL: cada vista consulta solo sus informes y reutiliza resultados por captura, ámbito y reglas',
  integration,
  async () => {
    await database(async (pool) => {
      await initializeInsights(pool);
      await seedHistory(demoFrame, DEMO_DAYS, pool, testing);
      const queries = [];
      const measured = {
        async connect() {
          const db = await pool.connect();
          return {
            query(sql, params) {
              if (sql.includes('json_agg(r.payload')) queries.push(params[2]);
              return db.query(sql, params);
            },
            release: (discard) => db.release(discard),
          };
        },
      };
      const read = (view, options) => getInsights({ view, ...options }, measured);
      const all = await getInsights({}, pool);
      const candidates = await read('savings');
      assert.deepEqual(candidates.opportunities, all.opportunities);
      assert.ok(!('trend' in candidates) && !('changes' in candidates));
      assert.equal(queries.length, 1);
      assert.ok(queries[0].includes('managed-disks') && !queries[0].includes('aks'));
      queries.length = 0;
      const changes = await read('changes');
      assert.deepEqual(changes.changes, all.changes);
      assert.ok(!('governance' in changes) && !('opportunities' in changes));
      assert.deepEqual(queries.splice(0), [null, null]);
      const overview = await read('overview');
      assert.deepEqual(overview.trend, all.trend);
      assert.equal(overview.governance.score, all.governance.score);
      assert.ok(!('findings' in overview.governance));
      assert.equal(queries.length, 12);
      assert.ok(
        queries.every((reports) => reports.includes('web-apps') && !reports.includes('aks')),
      );
      queries.length = 0;
      const governance = await read('governance');
      assert.deepEqual(governance.governance, all.governance);
      assert.deepEqual(governance.trend, all.trend);
      assert.ok(!('changes' in governance) && !('opportunities' in governance));
      assert.equal(queries.length, 1);
      assert.ok(queries[0].includes('storage-accounts'));
      queries.length = 0;
      assert.deepEqual(await read(), all);
      for (const view of ['overview', 'changes', 'savings', 'governance']) await read(view);
      assert.deepEqual(queries, []);
      const alternate = await read('changes', { from: all.runs[7].id });
      assert.equal(alternate.from, all.runs[7].id);
      assert.deepEqual(queries.splice(0), [null, null]);
      const preview = { ...DEFAULT_RULES, requiredTags: ['owner'] };
      const simulated = await read('overview', { preview });
      assert.notEqual(simulated.governance.score, all.governance.score);
      assert.equal(queries.length, 12);
      assert.ok(queries.every((reports) => reports !== null));
      queries.length = 0;
      assert.deepEqual(await read(), all);
      await storeRules(preview, 0, pool);
      const shared = await read('overview');
      assert.equal(shared.version, 1);
      assert.deepEqual(shared.trend, simulated.trend);
      assert.deepEqual(queries, []);
      const scope = all.opportunities[0].subscriptionId.toLowerCase();
      const scoped = await read('savings', { scope });
      assert.deepEqual(
        scoped.opportunities,
        all.opportunities.filter((item) => item.subscriptionId.toLowerCase() === scope),
      );
      assert.equal(queries.length, 1);
      queries.length = 0;
      assert.deepEqual(await read('savings', { scope }), scoped);
      assert.deepEqual(queries, []);
      const signal = AbortSignal.abort();
      await assert.rejects(read('overview', { signal }), { name: 'AbortError' });
    });
  },
);

test(
  'PostgreSQL: las vistas simultáneas comparten el análisis y esperan sin retener conexiones',
  integration,
  async () => {
    await database(async (pool) => {
      await initializeInsights(pool);
      await seedHistory(demoFrame, 3, pool, testing);
      const expected = await getInsights({}, pool);
      const firstRead = Promise.withResolvers();
      const resume = Promise.withResolvers();
      const released = Promise.withResolvers();
      const owner = new AbortController();
      const follower = new AbortController();
      const queries = [];
      const views = ['overview', 'changes', 'governance', 'savings', undefined];
      const state = { catalogs: 0, active: 0, released: 0 };
      const measured = {
        async connect() {
          const db = await pool.connect();
          state.active++;
          return {
            async query(sql, params) {
              if (sql.includes('WITH head AS')) state.catalogs++;
              if (sql.includes('json_agg(r.payload')) {
                queries.push(params[2]);
                if (queries.length === 1) {
                  firstRead.resolve();
                  await resume.promise;
                }
              }
              return db.query(sql, params);
            },
            release(discard) {
              db.release(discard);
              state.active--;
              if (++state.released === views.length + 1) released.resolve();
            },
          };
        },
      };
      // Stop the first resource read until all other transactions have ended.
      // The timeout breaks a potential deadlock if a waiter retains its client.
      const timeout = setTimeout(() => resume.resolve(), 10000);
      const first = getInsights({ signal: owner.signal }, measured);
      await firstRead.promise;
      const canceled = getInsights({ signal: follower.signal }, measured);
      const readers = views.map((view) => getInsights({ view }, measured));
      try {
        await released.promise;
        assert.equal(state.catalogs, views.length + 2);
        assert.equal(state.active, 1);
        assert.deepEqual(queries, [null]);
        follower.abort();
        await assert.rejects(canceled, { name: 'AbortError' });
        owner.abort();
      } finally {
        clearTimeout(timeout);
        resume.resolve();
      }
      await assert.rejects(first, { name: 'AbortError' });
      const [overview, changes, governance, savings, all] = await Promise.all(readers);
      assert.equal(state.active, 0);
      assert.equal(queries.length, 3);
      assert.deepEqual(queries.slice(0, 2), [null, null]);
      assert.ok(queries[2].includes('storage-accounts'));
      assert.deepEqual(all, expected);
      assert.deepEqual(overview.trend, expected.trend);
      assert.ok(!('findings' in overview.governance));
      assert.deepEqual(changes.changes, expected.changes);
      assert.deepEqual(governance.governance, expected.governance);
      assert.deepEqual(savings.opportunities, expected.opportunities);
      changes.changes[0].name = 'edited';
      assert.deepEqual(overview.changes, expected.changes);
      assert.deepEqual(await getInsights({}, measured), expected);
      assert.equal(queries.length, 3);
    });
  },
);

test(
  'PostgreSQL: una nueva cabecera restringe datos históricos aunque ya estén en caché',
  integration,
  async () => {
    await database(async (pool) => {
      const now = new Date('2026-03-15T12:00:00Z');
      for (const offset of [2, 1]) {
        const { files, metadata } = demoFrame(offset, now);
        await saveStorageInventory(files, metadata, pool);
      }
      const original = await getInsights({}, pool);
      const { files, metadata } = demoFrame(0, now);
      const [active] = records(files.subscriptions);
      files.subscriptions.rows = files.subscriptions.rows.slice(0, 1);
      await saveStorageInventory(files, metadata, pool);
      const limited = await getInsights({ to: original.to }, pool);
      assert.equal(limited.from, original.from);
      assert.equal(limited.subscriptions.length, 1);
      assert.ok(limited.resources > 0 && limited.resources < original.resources);
      assert.ok(limited.trend.every((p) => p.coveredSubscriptions === 1));
      for (const list of [limited.changes, limited.opportunities, limited.governance.findings]) {
        assert.ok(list.every((item) => item.subscriptionId === active.subscriptionId));
      }
      const fresh = await getInsights({ to: original.to, scope: active.subscriptionId }, pool);
      assert.deepEqual(limited.trend, fresh.trend);
      assert.deepEqual(limited.governance, fresh.governance);
      assert.deepEqual(limited.opportunities, fresh.opportunities);
      assert.deepEqual(limited.changes, fresh.changes);
      await assert.rejects(getInsights({ scope: original.subscriptions[1].id }, pool), {
        status: 400,
      });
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
  'PostgreSQL: una captura sin cobertura separa observaciones incluso con una sola suscripción',
  integration,
  async () => {
    await database(async (pool) => {
      const { catalog, resources } = collectorFixture();
      const [a, b] = catalog;
      const vm = resources[0];
      async function publish(day, active, state = 'Enabled') {
        const entry = { ...active, state };
        const date = `2026-03-0${day}T12:00:00.000Z`;
        const { snapshot } = buildDocument({
          catalog: [entry],
          resources: state === 'Enabled' && active === a ? [vm] : [],
          groups: [],
        });
        const { files, metadata } = normalizeAzureSnapshot(snapshot, date);
        return (await saveStorageInventory(files, metadata, pool)).runId;
      }
      const start = await publish(1, a);
      await publish(2, a, 'Disabled');
      vm.properties.hardwareProfile.vmSize = 'Standard_D4s_v5';
      await publish(3, a);
      const result = await getInsights({}, pool);
      assert.equal(result.runs.length, 3);
      assert.equal(result.comparable, false);
      assert.equal(result.excluded, 1);
      assert.deepEqual(result.changes, []);
      assert.deepEqual(
        result.trend.map((p) => [p.resources, p.matchesCoverage]),
        [
          [1, true],
          [null, false],
          [1, true],
        ],
      );
      assert.equal(result.trend[1].score, null);
      const history = await getResourceHistory(vm.id, pool);
      assert.equal(history.snapshots, 2);
      assert.deepEqual(
        history.events.map((event) => event.kind),
        ['observed', 'observed'],
      );
      const comparison = await getInsights({ from: start }, pool);
      assert.equal(comparison.changes[0].changes[0].field, 'vmSize');

      const other = await publish(4, b);
      const { snapshot } = buildDocument({ catalog, resources: [vm], groups: [] });
      const { files, metadata } = normalizeAzureSnapshot(snapshot, '2026-03-05T12:00:00.000Z');
      await saveStorageInventory(files, metadata, pool);
      const prior = await getInsights({ to: other }, pool);
      assert.equal(prior.comparable, false);
      assert.deepEqual(
        prior.trend.slice(-2).map((p) => [p.coveredSubscriptions, p.matchesCoverage]),
        [
          [1, false],
          [1, true],
        ],
      );
    });
  },
);

test(
  'PostgreSQL: un catálogo sin las columnas de identidad interrumpe la cobertura de recursos',
  integration,
  async () => {
    await database(async (pool) => {
      const { catalog, resources } = collectorFixture();
      const [vm] = resources;
      const publish = async (day, missing) => {
        const { snapshot } = buildDocument({ catalog, resources: [vm], groups: [] });
        const report = snapshot.reports.find((item) => item.id === 'resources');
        report.headers = report.headers.filter((key) => key !== missing);
        const date = `2026-03-0${day}T12:00:00.000Z`;
        const { files, metadata } = normalizeAzureSnapshot(snapshot, date);
        return saveStorageInventory(files, metadata, pool);
      };
      await publish(1);
      await publish(2, 'id');
      await publish(3, 'subscriptionId');
      await publish(4, 'type');
      await publish(5);
      const data = await getInsights({}, pool);
      assert.equal(data.comparable, false);
      assert.deepEqual(data.changes, []);
      assert.deepEqual(
        data.trend.map((point) => point.resources),
        [1, null, null, null, 1],
      );
      const history = await getResourceHistory(vm.id, pool);
      assert.equal(history.snapshots, 2);
      assert.deepEqual(
        history.events.map((event) => event.kind),
        ['observed', 'observed'],
      );
    });
  },
);

test(
  'PostgreSQL: una captura oculta por suscripción o tenant rompe la continuidad sin revelar su fecha',
  integration,
  async () => {
    await database(async (pool) => {
      const { catalog, resources } = collectorFixture();
      const [active, other] = catalog;
      const vm = resources[0];
      async function publish(day, subscription, size) {
        vm.properties.hardwareProfile.vmSize = size;
        const { snapshot } = buildDocument({
          catalog: [subscription],
          resources: subscription === other ? [] : [vm],
          groups: [],
        });
        const date = `2026-03-0${day}T12:00:00.000Z`;
        const { files, metadata } = normalizeAzureSnapshot(snapshot, date);
        const { runId } = await saveStorageInventory(files, metadata, pool);
        return { id: runId, date };
      }
      const first = await publish(1, active, 'A');
      const excluded = await publish(2, other, 'B');
      const middle = await publish(3, active, 'C');
      const moved = await publish(4, { ...active, tenantId: randomUUID() }, 'hidden');
      const restored = await publish(5, active, 'D');
      const latest = await publish(6, active, 'E');
      const data = await getInsights({}, pool);
      assert.deepEqual(data.runs, [latest, restored, middle, first]);
      assert.deepEqual(
        data.trend.map((p) => p.date),
        data.runs.map((r) => r.date).reverse(),
      );
      const history = await getResourceHistory(vm.id, pool);
      assert.equal(history.snapshots, 4);
      assert.deepEqual(
        history.events.map(({ date, kind }) => [date, kind]),
        [
          [latest.date, 'modified'],
          [restored.date, 'observed'],
          [middle.date, 'observed'],
          [first.date, 'observed'],
        ],
      );
      assert.deepEqual(history.events[0].changes, [{ field: 'vmSize', before: 'D', after: 'E' }]);
      const response = JSON.stringify({ data, history });
      for (const { id, date } of [excluded, moved]) {
        assert.ok(!response.includes(id) && !response.includes(date));
        await assert.rejects(getInsights({ from: id }, pool), { status: 404 });
      }
      assert.ok(!response.includes('"position"') && !response.includes('hidden'));
      const explicit = await getInsights({ from: first.id, to: restored.id }, pool);
      assert.deepEqual(explicit.changes[0].changes, [{ field: 'vmSize', before: 'A', after: 'D' }]);
    });
  },
);

test(
  'PostgreSQL: la actualización no atribuye propietarios a discos antiguos ni inventa ahorro',
  integration,
  async () => {
    await database(async (pool) => {
      const {
        catalog,
        resources: [vm],
      } = collectorFixture();
      const disk = (name, state, managedBy) => ({
        ...vm,
        name,
        id: vm.id.replace('virtualMachines/vm', `disks/${name}`),
        type: 'Microsoft.Compute/disks',
        managedBy,
        properties: { diskState: state, diskSizeGB: 128 },
      });
      async function publish(day, mode, owner) {
        const date = `2026-04-0${day}T08:00:00.000Z`;
        const resources = [
          disk('owned', owner === '' ? 'Unattached' : 'Attached', owner),
          disk('loose', 'Unattached', ''),
        ];
        const { snapshot } = buildDocument({
          catalog,
          resources,
          groups: [],
          diskOwnershipCollected: true,
        });
        if (mode === 'legacy-document') delete snapshot.diskOwnershipCollected;
        const { files, metadata } = normalizeAzureSnapshot(snapshot, date);
        if (mode === 'legacy-run') delete metadata.diskOwnershipCollected;
        const { runId } = await saveStorageInventory(
          files,
          { ...metadata, source: 'azure-storage' },
          pool,
        );
        return { runId, date, id: resources[0].id };
      }
      const first = await publish(1, 'legacy-run');
      const second = await publish(2, 'legacy-document');
      const third = await publish(3, 'current', vm.id);
      const data = await getInsights({}, pool);
      assert.deepEqual(data.changes, []);
      assert.deepEqual(
        data.opportunities.map((row) => row.name),
        ['loose'],
      );
      for (const { runId } of [first, second]) {
        const old = await getInsights({ to: runId, view: 'savings' }, pool);
        assert.deepEqual(old.opportunities, []);
        assert.deepEqual((await getInsights({ from: runId, to: third.runId }, pool)).changes, []);
      }
      const last = await publish(4, 'current', '');
      const detach = await getInsights({}, pool);
      assert.deepEqual(
        detach.opportunities.map((row) => row.name),
        ['owned', 'loose'],
      );
      const expected = [
        { field: 'diskState', before: 'Attached', after: 'Unattached' },
        { field: 'managedBy', before: vm.id, after: '' },
      ];
      assert.deepEqual(detach.changes[0].changes, expected);
      assert.deepEqual((await getResourceHistory(first.id, pool)).events, [
        { date: last.date, kind: 'modified', changes: expected },
        { date: first.date, kind: 'observed', changes: [] },
      ]);
      const across = await getInsights({ from: first.runId, to: last.runId }, pool);
      assert.deepEqual(across.changes[0].changes, [expected[0]]);
    });
  },
);

test(
  'PostgreSQL: el orden de las referencias ARM no genera cambios en un punto de conexión privado',
  integration,
  async () => {
    await database(async (pool) => {
      const { catalog, resources } = collectorFixture();
      const endpoint = resources.find((row) => row.name === 'private');
      const [group] = endpoint.id.split('/providers/');
      const target = (name) => `${group}/providers/Microsoft.Storage/storageAccounts/${name}`;
      const publish = async (day, ids) => {
        endpoint.properties.privateLinkServiceConnections = ids.map((privateLinkServiceId) => ({
          properties: { privateLinkServiceId, groupIds: ['blob'] },
        }));
        const { snapshot } = buildDocument({ catalog, resources: [endpoint], groups: [] });
        const { files, metadata } = normalizeAzureSnapshot(
          snapshot,
          `2026-04-0${day}T12:00:00.000Z`,
        );
        await saveStorageInventory(files, metadata, pool);
      };
      const a = target('alpha');
      const b = target('beta');
      await publish(1, [a, b]);
      // The normalizer sorts before comparison, so casing alone moves beta ahead of alpha.
      await publish(2, [a, b.toUpperCase()]);
      assert.deepEqual((await getInsights({ view: 'changes' }, pool)).changes, []);
      await publish(3, [a, target('gamma')]);
      const { changes } = await getInsights({ view: 'changes' }, pool);
      const expected = [
        {
          field: 'privateLinkServiceIds',
          before: JSON.stringify([b.toUpperCase(), a]),
          after: JSON.stringify([a, target('gamma')]),
        },
      ];
      assert.equal(changes.length, 1);
      assert.deepEqual(changes[0].changes, expected);
      const { events } = await getResourceHistory(endpoint.id, pool);
      assert.deepEqual(
        events.map((event) => event.changes),
        [expected, []],
      );
    });
  },
);

test(
  'PostgreSQL: comparar e inspeccionar redes incluye reglas y subredes con cabeceras reordenadas',
  integration,
  async () => {
    await database(async (pool) => {
      const { catalog, resources } = collectorFixture();
      const vnet = resources.find((row) => row.name === 'vnet');
      const nsg = resources.find((row) => row.name === 'nsg');
      const other = structuredClone(nsg);
      other.id = other.id.replace('rg-demo', 'rg-other');
      other.resourceGroup = 'rg-other';
      const publish = async (day, legacy) => {
        const { snapshot } = buildDocument({ catalog, resources: [nsg, other, vnet], groups: [] });
        const { files, metadata } = normalizeAzureSnapshot(
          snapshot,
          `2026-04-0${day}T12:00:00.000Z`,
        );
        if (legacy) {
          for (const file of [files.subnets, files['network-security-rules']]) {
            file.headers.unshift(file.headers.pop());
            for (const row of file.rows) row.unshift(row.pop());
          }
        }
        await saveStorageInventory(files, metadata, pool);
      };
      await publish(1, true);
      await publish(2, false);
      await initializeInsights(pool);
      const index = await pool.query(`SELECT to_regclass('inventory_rows_network_parent') AS name`);
      assert.equal(index.rows[0].name, 'inventory_rows_network_parent');
      nsg.properties.securityRules[0].properties.access = 'Allow';
      vnet.properties.subnets[0].properties.addressPrefix = '10.0.1.0/24';
      await publish(3, false);
      const comparison = await getInsights({ view: 'changes' }, pool);
      const rule = [
        {
          child: { kind: 'securityRule', name: 'Custom' },
          field: 'access',
          before: 'Deny',
          after: 'Allow',
        },
      ];
      const subnet = [
        {
          child: { kind: 'subnet', name: 'app' },
          field: 'addressPrefixes',
          before: '["10.0.0.0/24"]',
          after: '["10.0.1.0/24"]',
        },
      ];
      assert.equal(comparison.changes.length, 2);
      for (const [resource, expected] of [
        [nsg, rule],
        [vnet, subnet],
      ]) {
        const changed = comparison.changes.find(({ id }) => id === resource.id);
        assert.equal(changed.kind, 'modified');
        assert.deepEqual(changed.changes, expected);
        const history = await getResourceHistory(resource.id.toUpperCase(), pool);
        assert.deepEqual(
          history.events.map(({ changes }) => changes),
          [expected, []],
        );
      }
      assert.equal((await getResourceHistory(other.id, pool)).events.length, 1);
      nsg.properties.defaultSecurityRules[0].properties.priority = 65001;
      vnet.properties.subnets[0].properties.privateEndpointNetworkPolicies = 'Enabled';
      await publish(4, true);
      const latest = await getInsights({}, pool);
      assert.equal(latest.resources, 3);
      assert.equal(latest.changes.length, 2);
      for (const [resource, kind, field] of [
        [nsg, 'defaultSecurityRule', 'priority'],
        [vnet, 'subnet', 'privateEndpointNetworkPolicies'],
      ]) {
        const change = latest.changes.find(({ id }) => id === resource.id);
        assert.equal(change.changes.length, 1);
        assert.equal(change.changes[0].child.kind, kind);
        assert.equal(change.changes[0].field, field);
        const history = await getResourceHistory(resource.id, pool);
        assert.equal(history.events.length, 3);
        assert.deepEqual(history.events[0].changes, change.changes);
      }
    });
  },
);

test(
  'PostgreSQL: el historial y la comparación distinguen hijos sin identificar y listas vacías',
  integration,
  async () => {
    await database(async (pool) => {
      const { catalog, resources } = collectorFixture();
      const parents = resources.filter((item) => ['vnet', 'nsg', 'aks'].includes(item.name));
      const identities = [
        ['subnets', 'id'],
        ['network-security-rules', 'id'],
        ['aks-node-pools', 'poolName'],
      ];
      const publish = async (day, mode) => {
        const { snapshot } = buildDocument({ catalog, resources: parents, groups: [] });
        for (const [name, column] of identities) {
          const report = snapshot.reports.find((item) => item.id === name);
          if (mode === 'legacy') report.headers = report.headers.filter((key) => key !== column);
          if (mode === 'empty') report.rows = [];
        }
        const { files, metadata } = normalizeAzureSnapshot(
          snapshot,
          `2026-04-0${day}T12:00:00.000Z`,
        );
        return saveStorageInventory(files, metadata, pool);
      };
      await publish(1, 'full');
      await publish(2, 'legacy');
      assert.deepEqual((await getInsights({ view: 'changes' }, pool)).changes, []);
      await publish(3, 'full');
      assert.deepEqual((await getInsights({}, pool)).changes, []);
      await publish(4, 'empty');
      const removed = (await getInsights({}, pool)).changes;
      await publish(5, 'full');
      const added = (await getInsights({ view: 'changes' }, pool)).changes;
      for (const { id, name } of parents) {
        const removal = removed.find((item) => item.id === id).changes;
        const addition = added.find((item) => item.id === id).changes;
        assert.equal(removal.length, name === 'nsg' ? 2 : 1);
        assert.ok(removal.every((field) => field.before && field.after === null));
        assert.deepEqual(
          addition,
          removal.map((field) => ({ ...field, before: null, after: field.before })),
        );
        const history = await getResourceHistory(id.toUpperCase(), pool);
        assert.equal(history.snapshots, 5);
        assert.deepEqual(
          history.events.map((event) => event.changes),
          [addition, removal, []],
        );
      }
    });
  },
);

test(
  'PostgreSQL: índices de historial sobre datos existentes y nuevos, con grupos de nodos de AKS',
  integration,
  async () => {
    await database(async (pool) => {
      const { catalog, resources } = collectorFixture();
      const cluster = resources.find((item) => item.pools);
      const other = {
        ...cluster,
        id: cluster.id.replace('rg-demo', 'rg-other'),
        resourceGroup: 'rg-other',
        pools: [{ name: 'system', count: 8 }],
      };
      const publish = async (date, legacy) => {
        const { snapshot } = buildDocument({ catalog, resources: [cluster, other], groups: [] });
        if (legacy) {
          const pools = snapshot.reports.find(({ id }) => id === 'aks-node-pools');
          pools.headers.unshift(pools.headers.pop());
        }
        const { files, metadata } = normalizeAzureSnapshot(snapshot, date);
        if (legacy) {
          for (const file of [files.resources, files.aks]) {
            file.headers.unshift(file.headers.pop());
            for (const row of file.rows) row.unshift(row.pop());
          }
        }
        await saveStorageInventory(files, metadata, pool);
      };
      cluster.pools[0].vmSize = 'Standard_B2s';
      await publish('2026-04-01T12:00:00.000Z', true);
      await publish('2026-04-02T12:00:00.000Z', false);
      await initializeInsights(pool);
      await initializeInsights(pool);
      const indexes = await pool.query(
        `SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()
         AND indexname IN ('inventory_rows_arm_id', 'inventory_rows_aks_cluster')`,
      );
      assert.equal(indexes.rowCount, 2);
      Object.assign(cluster.pools[0], {
        count: 3,
        enableAutoScaling: true,
        vmSize: 'Standard_D4s_v5',
      });
      await publish('2026-04-03T12:00:00.000Z', false);
      const data = await getInsights({}, pool);
      assert.equal(data.resources, 2);
      assert.equal(data.changes.length, 1);
      assert.equal(data.changes[0].id, cluster.id);
      const expected = [
        { pool: 'system', field: 'vmSize', before: 'Standard_B2s', after: 'Standard_D4s_v5' },
        { pool: 'system', field: 'nodeCount', before: '0', after: '3' },
        { pool: 'system', field: 'autoscaling', before: 'false', after: 'true' },
      ];
      assert.deepEqual(data.changes[0].changes, expected);
      const history = await getResourceHistory(cluster.id.toUpperCase(), pool);
      assert.equal(history.snapshots, 3);
      assert.deepEqual(
        history.events.map((event) => event.kind),
        ['modified', 'observed'],
      );
      assert.deepEqual(history.events[0].changes, expected);
      assert.equal((await getResourceHistory(other.id, pool)).events.length, 1);
      cluster.pools[0].count = 4;
      await publish('2026-04-04T12:00:00.000Z', true);
      const changed = [{ pool: 'system', field: 'nodeCount', before: '3', after: '4' }];
      assert.deepEqual((await getInsights({}, pool)).changes[0].changes, changed);
      const reordered = await getResourceHistory(cluster.id, pool);
      assert.deepEqual(
        reordered.events.map((event) => event.changes),
        [changed, expected, []],
      );
      assert.equal((await getResourceHistory(other.id, pool)).events.length, 1);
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

import { getPool, transaction } from '../db.mjs';
import { readRules } from './settings.mjs';
import { readCatalog, readResourceFrames } from './repository.mjs';
import { difference } from '../../src/core/insights/resources.js';
import { analyzeSnapshots } from './analysis.mjs';

const TREND_LENGTH = 12;

export class InsightError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function getInsights(
  { from, to, scope = '', preview, view, signal } = {},
  pool = getPool(),
) {
  const { base, finish } = await transaction(
    async (db) => {
      signal?.throwIfAborted();
      const { runs, subscriptions, demo } = await readCatalog(db);
      const settings = await readRules(db);
      if (preview && !demo) throw new InsightError('preview_unavailable', 403);
      const rules = preview || settings.rules;
      const base = {
        runs: runs.map(({ id, date }) => ({ id, date })),
        subscriptions,
        scope,
        demo,
        ...settings,
        rules,
      };
      if (!runs.length) return { base };
      const end = to ? runs.findIndex((run) => run.id === to) : 0;
      const start = from ? runs.findIndex((run) => run.id === from) : end + 1;
      if (end < 0 || start < 0) throw new InsightError('snapshot_unavailable', 404);
      if (start <= end || (scope && !subscriptions.some(({ id }) => id.toLowerCase() === scope)))
        throw new InsightError('invalid_comparison');
      const current = runs[end];
      const past = runs[start];
      const series = runs.slice(end, end + TREND_LENGTH);
      const scopes = scope
        ? new Set([scope])
        : new Set([...current.scopes.keys(), ...(past?.scopes.keys() || [])]);
      const common = new Set(
        [...scopes].filter((id) => current.scopes.has(id) && past?.scopes.has(id)),
      );
      const finish = await analyzeSnapshots(db, pool, {
        current,
        past,
        common,
        series,
        rules,
        scope,
        view,
        signal,
      });
      return {
        finish,
        base: {
          ...base,
          from: past?.id || null,
          to: current.id,
          comparable: Boolean(common.size),
          excluded: past ? scopes.size - common.size : 0,
          covered: scope ? current.scopes.has(scope) : current.scopes.size > 0,
        },
      };
    },
    pool,
    { readOnly: true },
  );
  // A concurrent reader may own part of the analysis. It never needs to
  // compete with its waiters for PostgreSQL connections.
  return finish ? { ...base, ...(await finish()) } : base;
}

export function getResourceHistory(resourceId, pool = getPool()) {
  return transaction(
    async (db) => {
      const { runs } = await readCatalog(db);
      const scope = resourceId.split('/')[2].toLowerCase();
      if (!runs.some((run) => run.scopes.has(scope)))
        throw new InsightError('unknown_resource', 404);
      const frames = await readResourceFrames(db, runs, scope, resourceId);
      if (!frames.size) throw new InsightError('unknown_resource', 404);
      const events = [];
      for (const [index, run] of runs.entries()) {
        if (!run.scopes.has(scope)) continue;
        const current = frames.get(run.id);
        const previous = runs[index + 1];
        if (!previous?.scopes.has(scope) || previous.position !== run.position + 1) {
          if (current) events.push({ date: run.date, kind: 'observed', changes: [] });
          continue;
        }
        const change = difference(frames.get(previous.id), current);
        if (change) events.push({ date: run.date, kind: change.kind, changes: change.changes });
      }
      return { events, snapshots: runs.filter((run) => run.scopes.has(scope)).length };
    },
    pool,
    { readOnly: true },
  );
}

import { getPool, transaction } from '../db.mjs';
import { readRules } from './settings.mjs';
import { readCatalog, readFrame, readResourceFrames } from './repository.mjs';
import { changesBetween, difference } from './resources.mjs';
import { evaluateGovernance } from './governance.mjs';
import { opportunities } from './opportunities.mjs';

const TREND_LENGTH = 12;

export class InsightError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function getInsights({ from, to, scope = '', preview, signal } = {}, pool = getPool()) {
  return transaction(
    async (db) => {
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
      if (!runs.length) return base;
      const end = to ? runs.findIndex((run) => run.id === to) : 0;
      const start = from ? runs.findIndex((run) => run.id === from) : end + 1;
      if (end < 0 || start < 0) throw new InsightError('snapshot_unavailable', 404);
      if (start <= end || (scope && !subscriptions.some(({ id }) => id.toLowerCase() === scope)))
        throw new InsightError('invalid_comparison');
      const current = runs[end];
      const past = runs[start];
      const series = runs.slice(end, end + TREND_LENGTH);
      const coverage = (run) => (scope ? Number(run.scopes.has(scope)) : run.scopes.size);
      const frames = new Map();
      const trend = [];
      for (const run of new Set([...series, ...(past ? [past] : [])])) {
        signal?.throwIfAborted();
        const full = run === current || run === past;
        const frame = await readFrame(db, run, scope, full);
        const governance = evaluateGovernance(frame, rules, run === current);
        if (full) frames.set(run.id, { frame, governance });
        if (series.includes(run)) {
          const coveredSubscriptions = coverage(run);
          trend.push({
            date: run.date,
            score: governance.score,
            resources: coveredSubscriptions ? frame.size : null,
            coveredSubscriptions,
            matchesCoverage:
              coveredSubscriptions === coverage(current) &&
              (Boolean(scope) || [...run.scopes.keys()].every((id) => current.scopes.has(id))),
          });
        }
      }
      const { frame, governance } = frames.get(current.id);
      const scopes = scope
        ? new Set([scope])
        : new Set([...current.scopes.keys(), ...(past?.scopes.keys() || [])]);
      const common = new Set(
        [...scopes].filter((id) => current.scopes.has(id) && past?.scopes.has(id)),
      );
      const previous = frames.get(past?.id);
      return {
        ...base,
        from: past?.id || null,
        to: current.id,
        comparable: Boolean(common.size),
        excluded: past ? scopes.size - common.size : 0,
        covered: coverage(current) > 0,
        resources: frame.size,
        changes: changesBetween(previous?.frame, frame, common),
        previousScore:
          common.size && common.size === scopes.size ? previous.governance.score : null,
        governance,
        trend: trend.reverse(),
        opportunities: opportunities(frame),
      };
    },
    pool,
    { readOnly: true },
  );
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
        if (!previous?.scopes.has(scope)) {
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

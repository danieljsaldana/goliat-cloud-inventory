import { DEFAULT_RULES } from '../../src/core/insights/rules.js';
import { evaluateGovernance } from '../../src/core/insights/governance.js';
import { changesBetween } from '../../src/core/insights/resources.js';
import { analysisCache } from './cache.mjs';
import { opportunities } from './opportunities.mjs';
import { readFrame } from './repository.mjs';

const sites = ['web-apps', 'functions', 'logic-apps'];
const checks = ['resources', 'storage-accounts', ...sites];
const savings = ['resources', 'virtual-machines', 'managed-disks', 'app-service-plans', ...sites];

export async function analyzeSnapshots(db, pool, selection) {
  const { current, past, common, series, rules, scope, view, signal } = selection;
  const cache = analysisCache(pool);
  const result = {};
  const frames = new Map();
  const include = (section) => !view || view === 'overview' || view === section;
  // A new head can narrow authorization for an older run without changing its ID.
  const key = (run) => [run.id, scope, scope ? run.scopes.get(scope) : [...run.scopes.values()]];
  const active = key(current);
  async function load(run, reports) {
    signal?.throwIfAborted();
    if (frames.has(run)) return frames.get(run);
    const frame = await readFrame(db, run, scope, reports);
    signal?.throwIfAborted();
    if (run === current || run === past) frames.set(run, frame);
    return frame;
  }

  if (include('changes')) {
    const pair = JSON.stringify(['changes', active, past && key(past)]);
    result.changes = common.size ? cache.get(pair) : [];
    if (!result.changes) {
      const after = await load(current, null);
      const before = await load(past, null);
      result.changes = changesBetween(before, after, common);
      cache.set(pair, result.changes);
    }
  }
  if (include('savings')) {
    const candidates = JSON.stringify(['savings', active]);
    result.opportunities = cache.get(candidates);
    if (!result.opportunities) {
      const reports = include('governance') ? [...savings, 'storage-accounts'] : savings;
      result.opportunities = opportunities(await load(current, reports));
      cache.set(candidates, result.opportunities);
    }
  }
  if (!include('governance')) return result;

  // PostgreSQL JSONB and a demo preview may order the same rule keys differently.
  const ruleKey = Object.keys(DEFAULT_RULES).map((field) => rules[field]);
  const summaries = new Map();
  for (const run of new Set([current, ...(past ? [past] : []), ...series])) {
    signal?.throwIfAborted();
    const details = run === current && view !== 'overview';
    const summaryKey = JSON.stringify(['summary', key(run), ruleKey]);
    const findingsKey = `findings:${summaryKey}`;
    const summary = cache.get(summaryKey);
    const findings = details && cache.get(findingsKey);
    if (summary && (!details || findings)) {
      summaries.set(run, summary);
      if (details) result.governance = { ...summary.governance, findings };
    } else {
      const frame = await load(run, checks);
      const { findings: failed, ...governance } = evaluateGovernance(frame, rules, details);
      const value = { resources: frame.size, governance };
      summaries.set(run, value);
      cache.set(summaryKey, value);
      if (details) {
        result.governance = { ...governance, findings: failed };
        cache.set(findingsKey, failed);
      }
    }
    frames.delete(run);
  }
  const coverage = (run) => (scope ? Number(run.scopes.has(scope)) : run.scopes.size);
  const matches = (run) =>
    coverage(run) === coverage(current) &&
    (Boolean(scope) || [...run.scopes.keys()].every((id) => current.scopes.has(id)));
  result.governance ??= summaries.get(current).governance;
  result.resources = summaries.get(current).resources;
  result.previousScore = common.size && matches(past) ? summaries.get(past).governance.score : null;
  result.trend = series
    .map((run) => {
      const { governance, resources } = summaries.get(run);
      const coveredSubscriptions = coverage(run);
      return {
        date: run.date,
        score: governance.score,
        resources: coveredSubscriptions ? resources : null,
        coveredSubscriptions,
        matchesCoverage: matches(run),
      };
    })
    .reverse();
  return result;
}

import { DEFAULT_RULES } from '../../src/core/insights/rules.js';
import { evaluateGovernance } from '../../src/core/insights/governance.js';
import { changesBetween } from '../../src/core/insights/resources.js';
import { analysisBatch } from './cache.mjs';
import { opportunities } from './opportunities.mjs';
import { readFrame } from './repository.mjs';

const sites = ['web-apps', 'functions', 'logic-apps'];
const checks = ['resources', 'storage-accounts', ...sites];
const savings = ['resources', 'virtual-machines', 'managed-disks', 'app-service-plans', ...sites];

export async function analyzeSnapshots(db, pool, selection) {
  const { current, past, common, series, rules, scope, view, signal } = selection;
  signal?.throwIfAborted();
  const batch = analysisBatch(pool, signal);
  const result = {};
  const frames = new Map();
  const include = (section) => !view || view === 'overview' || view === section;
  // A new head can narrow authorization for an older run without changing its ID.
  const key = (run) => [run.id, scope, scope ? run.scopes.get(scope) : [...run.scopes.values()]];
  const active = key(current);
  async function load(run, reports) {
    batch.checkCancellation();
    if (frames.has(run)) return frames.get(run);
    const frame = await readFrame(db, run, scope, reports);
    batch.checkCancellation();
    if (run === current || run === past) frames.set(run, frame);
    return frame;
  }

  if (include('changes')) {
    const pair = JSON.stringify(['changes', active, past && key(past)]);
    result.changes = [];
    if (common.size)
      batch.schedule(
        pair,
        async () => {
          const after = await load(current, null);
          const before = await load(past, null);
          return changesBetween(before, after, common);
        },
        (changes) => {
          result.changes = changes;
        },
      );
  }
  if (include('savings')) {
    const candidates = JSON.stringify(['savings', active]);
    batch.schedule(
      candidates,
      async () => {
        const reports = include('governance') ? [...savings, 'storage-accounts'] : savings;
        return opportunities(await load(current, reports));
      },
      (rows) => {
        result.opportunities = rows;
      },
    );
  }

  // PostgreSQL JSONB and a demo preview may order the same rule keys differently.
  const ruleKey = Object.keys(DEFAULT_RULES).map((field) => rules[field]);
  const summaries = new Map();
  const runs = include('governance') ? new Set([current, ...(past ? [past] : []), ...series]) : [];
  for (const run of runs) {
    const details = run === current && view !== 'overview';
    const summaryKey = JSON.stringify(['summary', key(run), ruleKey]);
    // Keep summary and findings independently cacheable but evaluate a run at
    // most once if this transaction needs both.
    const evaluation = {};
    async function evaluate() {
      if (evaluation.summary) return evaluation;
      const frame = await load(run, checks);
      const { findings, ...governance } = evaluateGovernance(frame, rules, details);
      frames.delete(run);
      evaluation.summary = { resources: frame.size, governance };
      evaluation.findings = findings;
      return evaluation;
    }
    batch.schedule(
      summaryKey,
      async () => (await evaluate()).summary,
      (value) => summaries.set(run, value),
    );
    if (details)
      batch.schedule(
        `findings:${summaryKey}`,
        async () => (await evaluate()).findings,
        (findings) => {
          result.governance = { findings };
        },
      );
  }
  await batch.run();
  frames.clear();
  return async () => {
    await batch.wait();
    if (include('governance')) addTrend(result, summaries, selection);
    return result;
  };
}

function addTrend(result, summaries, { scope, current, common, past, series }) {
  const coverage = (run) => (scope ? Number(run.scopes.has(scope)) : run.scopes.size);
  const matches = (run) =>
    coverage(run) === coverage(current) &&
    (Boolean(scope) || [...run.scopes.keys()].every((id) => current.scopes.has(id)));
  result.governance = { ...summaries.get(current).governance, ...result.governance };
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
}

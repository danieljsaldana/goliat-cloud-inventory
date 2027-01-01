import {
  changesBetween,
  difference,
  resourceIndex,
} from './assets/insights/core/insights/resources.js';
import { evaluateGovernance } from './assets/insights/core/insights/governance.js';
import {
  estimateSavings,
  lastClosedMonth,
  sampleCosts,
} from './assets/insights/core/insights/savings.js';

// The static example uses one fixed set of eligible subscriptions for all
// twelve days. Only synthetic reports produced by scripts/site-insights.mjs
// belong here; the dashboard handles authorization and gaps on the server.
export function demoAnalysis(data, subscriptions) {
  if (
    data.source !== 'repository-demo-history' ||
    data.runs?.length !== 12 ||
    !Array.isArray(data.candidates)
  )
    throw new Error('Invalid demo history');
  const runs = data.runs.map(({ date, reports }, id) => {
    const files = Object.fromEntries(
      Object.entries(reports).map(([name, report]) => [
        name,
        { headers: data.rows[report.headers], rows: report.rows.map((row) => data.rows[row]) },
      ]),
    );
    if (!files.resources || !Number.isFinite(Date.parse(date)))
      throw new Error('Invalid demo snapshot');
    return { id, date, index: resourceIndex(files) };
  });
  const enabled = subscriptions.filter((item) => item.state === 'Enabled').map(({ id }) => id);
  const costs = sampleCosts({ subscriptions, opportunities: data.candidates });
  const cache = {};

  function read(scope, rules, from, to) {
    // Paging and typing in the table do not require re-evaluating the series.
    if (scope !== cache.scope || rules !== cache.rules) {
      const selected = new Set(enabled.filter((id) => !scope || scope === id));
      const includes = (item) => selected.has(item.subscriptionId);
      const frames = runs.map(
        ({ index }) => new Map([...index].filter(([, row]) => includes(row.info))),
      );
      const resources = new Map(frames.flatMap((frame) => [...frame]));
      const governance = evaluateGovernance(frames[0], rules);
      const trend = runs
        .map(({ date }, id) => ({
          date,
          score: id ? evaluateGovernance(frames[id], rules, false).score : governance.score,
          coveredSubscriptions: selected.size,
          resources: selected.size ? frames[id].size : null,
        }))
        .reverse();
      const savings = estimateSavings(data.candidates.filter(includes), costs, 'EUR');
      savings.month = lastClosedMonth(runs[0].date);
      cache.scope = scope;
      cache.rules = rules;
      cache.selected = selected;
      cache.current = {
        demo: true,
        runs,
        rules,
        resources,
        trend,
        governance,
        savings,
        comparable: selected.size > 0,
      };
      cache.comparison = null;
    }
    if (cache.comparison?.from !== from || cache.comparison?.to !== to) {
      const changes = changesBetween(runs[from].index, runs[to].index, cache.selected);
      cache.comparison = { from, to, changes };
    }
    return { ...cache.current, ...cache.comparison };
  }

  function history(id) {
    return runs.flatMap(({ date, index }, day) => {
      const current = index.get(id);
      const previous = runs[day + 1];
      if (!previous) return current ? [{ date, kind: 'observed', changes: [] }] : [];
      const change = difference(previous.index.get(id), current);
      return change ? [{ date, ...change }] : [];
    });
  }
  return { read, history, runs };
}

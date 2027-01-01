import { appBaseUrl } from '@/app/routing/navigation.js';
import { parseRules } from '@/core/insights/rules.js';
import { requestJson } from '@/services/requestJson.js';

const list = (items, valid) => Array.isArray(items) && items.every(valid);
const dated = (item) => typeof item?.date === 'string' && Number.isFinite(Date.parse(item.date));
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const score = (value) => value === null || (count(value) && value <= 100);
const resource = (item) => typeof item?.id === 'string' && typeof item.subscriptionId === 'string';
const fieldValue = (value) => value === null || typeof value === 'string';
const validChild = (child) =>
  ['subnet', 'securityRule', 'defaultSecurityRule'].includes(child?.kind) &&
  typeof child.name === 'string' &&
  Boolean(child.name);
const differences = (item) =>
  list(
    item.changes,
    (change) =>
      typeof change?.field === 'string' &&
      (change.pool === undefined || typeof change.pool === 'string') &&
      (change.child === undefined || validChild(change.child)) &&
      fieldValue(change.before) &&
      fieldValue(change.after),
  );
const checks = (item) =>
  score(item?.score) && count(item.passed) && count(item.failed) && count(item.unknown);

function validAnalysis(data, view) {
  const include = (section) => !view || view === 'overview' || view === section;
  if (typeof data.covered !== 'boolean' || !data.runs.some((run) => run.id === data.to))
    return false;
  if (include('changes') && !list(data.changes, (item) => resource(item) && differences(item)))
    return false;
  if (include('savings') && !list(data.opportunities, resource)) return false;
  if (!include('governance')) return true;
  return (
    count(data.resources) &&
    score(data.previousScore) &&
    list(
      data.trend,
      (point) =>
        dated(point) &&
        score(point.score) &&
        count(point.coveredSubscriptions) &&
        typeof point.matchesCoverage === 'boolean' &&
        (point.coveredSubscriptions ? count(point.resources) : point.resources === null),
    ) &&
    data.trend.length > 0 &&
    checks(data.governance) &&
    list(data.governance.rules, (rule) => checks(rule) && typeof rule.id === 'string') &&
    (view === 'overview' || list(data.governance.findings, resource))
  );
}

export async function loadInsights({ view, from, to, scope = '', preview }, signal) {
  const url = new URL('api/insights/', appBaseUrl());
  for (const [key, value] of Object.entries({ view, from, to, scope })) {
    if (value) url.searchParams.set(key, value);
  }
  const options = preview ? { method: 'POST', json: { rules: preview } } : {};
  const data = await requestJson(url, { ...options, signal });
  if (
    data?.scope !== scope.toLowerCase() ||
    typeof data.demo !== 'boolean' ||
    !list(data.runs, (run) => dated(run) && typeof run.id === 'string') ||
    !list(
      data.subscriptions,
      (item) =>
        typeof item?.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.available === 'boolean',
    ) ||
    !parseRules(data.rules) ||
    (data.runs.length && !validAnalysis(data, view))
  )
    throw new Error('invalid_insights');
  return data;
}

export async function loadHistory(id, signal) {
  const url = new URL('api/insights/history/', appBaseUrl());
  url.searchParams.set('id', id);
  const data = await requestJson(url, { signal });
  if (!count(data?.snapshots) || !list(data.events, (item) => dated(item) && differences(item)))
    throw new Error('invalid_history');
  return data;
}

export function saveRules(rules, version) {
  return requestJson(new URL('api/admin/insights/rules/', appBaseUrl()), {
    method: 'PUT',
    json: { rules, version },
  });
}

import { columnLabel } from '../../core/table/utils/columnLabel.js';

export const changeKinds = ['added', 'modified', 'removed'];
export const reasons = ['vm', 'plan', 'disk'];

export function insightsPath(view, savings, filter) {
  const path = view === 'overview' ? '/insights/' : `/insights/${view}/`;
  const params = new URLSearchParams();
  if (filter) params.set('filter', filter);
  if ((view === 'overview' || view === 'savings') && savings.currencies.length > 1)
    params.set('currency', savings.currency);
  return params.size ? `${path}?${params}` : path;
}

export function snapshotLabel(value, localeTag) {
  return new Intl.DateTimeFormat(localeTag, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export function fieldText(value, t) {
  if (value === null) return t('insights.absent');
  if (value === '') return t('insights.emptyValue');
  return value;
}

export function recommendation(item, rules, t) {
  if (item.rule === 'naming') return t(`insights.naming.${rules.naming}`, { prefix: rules.prefix });
  return t(`insights.action.${item.rule || item.reason}`, { detail: item.detail });
}

export function visibleEntries(entries, filter, query, t) {
  const search = query.trim().toLocaleLowerCase();
  return entries.filter((row) => {
    const category = row.kind || row.reason || row.rule;
    if (filter && category !== filter) return false;
    if (!search) return true;
    const differences =
      row.changes?.flatMap((change) => [
        columnLabel(change.field, t),
        change.before,
        change.after,
      ]) || [];
    return [
      row.name,
      row.id,
      row.subscriptionName,
      row.type,
      row.resourceGroup,
      row.detail,
      t(`insights.${category}`),
      ...differences,
    ]
      .join(' ')
      .toLocaleLowerCase()
      .includes(search);
  });
}

// Show a variety of actual changes in the overview even after a bulk tag edit.
export function recentChanges(entries) {
  const examples = new Map();
  for (const row of entries) {
    const key = row.changes[0]?.field || row.kind;
    if (!examples.has(key)) examples.set(key, row);
  }
  return [...new Set([...examples.values(), ...entries])].slice(0, 6);
}

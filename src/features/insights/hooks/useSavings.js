import { useCallback, useMemo } from 'react';
import { useAsyncResource } from '@/hooks/useAsyncResource.js';
import { loadCosts } from '@/features/finops/api/costs.js';
import { costPeriod } from '@/core/finops/period.js';
import { estimateSavings, lastClosedMonth } from '@/core/insights/savings.js';

// Synthetic amounts only for snapshots marked as demo-seed by the backend.
function sampleCosts(data) {
  const amounts = {
    128: 48.5,
    256: 92.15,
    B1: 126.4,
    Standard_B2s: 18.72,
    Standard_D2s_v5: 31.35,
    Standard_D4s_v5: 49.8,
  };
  return {
    subscriptions: data.subscriptions.map(({ id }) => ({ id, status: 'ready' })),
    rows: data.opportunities.map((row) => ({
      subscriptionId: row.subscriptionId,
      resourceId: row.id,
      currency: 'EUR',
      amount: amounts[row.detail] ?? 12.5,
    })),
  };
}

export function useSavings(data, enabled, localeTag, selected) {
  const date = data?.runs.find((run) => run.id === data.to)?.date;
  const month = date ? lastClosedMonth(date) : '';
  const load = useCallback((signal) => loadCosts(month, 'ActualCost', signal), [month]);
  const eligible = enabled && !data?.demo && Boolean(month && data?.opportunities.length);
  const outsidePeriod = useMemo(() => {
    if (!eligible) return false;
    try {
      costPeriod(month);
      return false;
    } catch {
      return true;
    }
  }, [eligible, month]);
  const remote = eligible && !outsidePeriod;
  const { data: costs, loading, error, reload } = useAsyncResource(load, { enabled: remote });
  const matchingCosts = remote && costs?.period?.month === month ? costs : null;
  const summary = useMemo(() => {
    if (!enabled || !data?.to) return estimateSavings([], null);
    const source = data.demo ? sampleCosts(data) : matchingCosts;
    return estimateSavings(data.opportunities, source, selected);
  }, [enabled, data, matchingCosts, selected]);
  const scope = new Set(summary.entries.map(({ subscriptionId }) => subscriptionId.toLowerCase()));
  const subscriptions =
    matchingCosts?.subscriptions.filter(({ id }) => scope.has(id.toLowerCase())) || [];
  const format = new Intl.NumberFormat(localeTag, {
    style: 'currency',
    currency: summary.currency || 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return {
    ...summary,
    requestedCurrency: /^[A-Z]{3}$/.test(selected) ? selected : '',
    month,
    outsidePeriod,
    subscriptions,
    loading: remote && !matchingCosts && !error,
    error: remote && error && !loading,
    unconfigured: Boolean(matchingCosts && !subscriptions.length),
    reload: remote ? reload : null,
    money: (value) => (value === null ? '—' : format.format(value)),
  };
}

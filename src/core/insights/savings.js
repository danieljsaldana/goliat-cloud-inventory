export function lastClosedMonth(date) {
  const instant = new Date(date);
  return new Date(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth() - 1, 1))
    .toISOString()
    .slice(0, 7);
}

const resourceKey = ({ subscriptionId, id }) => `${subscriptionId}:${id}`.toLowerCase();

// Only for the static example and snapshots marked as demo-seed by the backend.
export function sampleCosts(data) {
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

// Only net costs in a single currency for matching ARM IDs. No prices are inferred
// from catalogue SKUs. A credit can offset a charge, but cannot create a saving.
export function estimateSavings(opportunities, costs, selectedCurrency) {
  const prices = new Map();
  const currencies = new Set();
  const ready = new Set(
    costs?.subscriptions.filter((s) => s.status === 'ready').map((s) => s.id.toLowerCase()),
  );
  const candidates = new Set(opportunities.map(resourceKey));
  for (const row of costs?.rows || []) {
    if (!ready.has(row.subscriptionId.toLowerCase())) continue;
    const key = resourceKey({ ...row, id: row.resourceId });
    if (!candidates.has(key)) continue;
    currencies.add(row.currency);
    const amounts = prices.get(key) || new Map();
    amounts.set(row.currency, (amounts.get(row.currency) || 0) + row.amount);
    prices.set(key, amounts);
  }
  const options = [...currencies].sort();
  const currency = currencies.has(selectedCurrency) ? selectedCurrency : options[0];
  const entries = opportunities.map((item) => {
    const net = prices.get(resourceKey(item))?.get(currency);
    return { ...item, monthly: net === undefined ? null : Math.max(0, net) };
  });
  entries.sort((a, b) => (b.monthly ?? -1) - (a.monthly ?? -1));
  const priced = entries.filter((entry) => entry.monthly !== null);
  const monthly = priced.length ? priced.reduce((sum, item) => sum + item.monthly, 0) : null;
  return { monthly, currency, currencies: options, entries, priced: priced.length };
}

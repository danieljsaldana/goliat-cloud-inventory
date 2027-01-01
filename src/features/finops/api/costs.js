import { requestJson } from '@/services/requestJson.js';
import { appBaseUrl } from '@/app/routing/navigation.js';

const subscriptionStatuses = ['ready', 'forbidden', 'unsupported', 'rate-limited', 'unavailable'];

export async function loadCosts(month, basis, signal) {
  const url = new URL('api/finops/costs/', appBaseUrl());
  url.search = new URLSearchParams({ month, basis }).toString();
  const data = await requestJson(url, { signal });
  if (
    !['ready', 'partial', 'unavailable', 'not-configured'].includes(data?.status) ||
    data.basis !== basis ||
    data.period?.month !== month ||
    !Number.isFinite(Date.parse(data.period.from)) ||
    !Number.isFinite(Date.parse(data.period.to)) ||
    (data.checkedAt !== undefined && !Number.isFinite(Date.parse(data.checkedAt))) ||
    !Array.isArray(data.rows) ||
    !Array.isArray(data.subscriptions) ||
    data.subscriptions.some(
      (item) =>
        typeof item?.id !== 'string' ||
        !item.id ||
        typeof item.name !== 'string' ||
        !subscriptionStatuses.includes(item.status),
    ) ||
    data.rows.some(
      (row) =>
        !Number.isFinite(row?.amount) ||
        typeof row.date !== 'string' ||
        typeof row.resourceId !== 'string' ||
        typeof row.serviceName !== 'string' ||
        typeof row.subscriptionId !== 'string' ||
        typeof row.currency !== 'string' ||
        !/^[A-Z]{3}$/.test(row.currency),
    )
  )
    throw new Error('invalid_cost_response');
  return data;
}

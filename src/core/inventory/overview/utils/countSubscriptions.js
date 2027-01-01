import { number } from '../../../table/utils/number.js';

// The collector also publishes totals for disabled and empty subscriptions.
export function countSubscriptions(rows) {
  const ids = new Set();
  for (const { subscriptionId, resources } of rows) {
    if (subscriptionId && number(resources) > 0) ids.add(subscriptionId.toLowerCase());
  }
  return ids.size;
}

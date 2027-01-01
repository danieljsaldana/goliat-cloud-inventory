import { number, records } from '../../../core/table/index.js';
import { countSubscriptions } from '../../../core/inventory/overview/utils/countSubscriptions.js';

export function inventoryStats(files) {
  const totals = records(files['resource-totals']).filter(
    (row) => row.subscriptionId && row.subscriptionId !== 'ALL',
  );
  const source = totals.length > 0 ? totals : records(files['resource-types']);
  return {
    resources: source.reduce((sum, row) => sum + number(row.resources), 0),
    subscriptions: countSubscriptions(source),
    views: Object.keys(files).length,
  };
}

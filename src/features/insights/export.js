import { columnLabel } from '../../core/table/utils/columnLabel.js';
import { fieldText, recommendation } from './presentation.js';

// Match the dashboard's decimal rounding while keeping CSV amounts machine-readable.
const decimal = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function cell(value) {
  const text = String(value ?? '');
  const safe = /^[\s\uFEFF]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

function table(view, data, savings, rows, t) {
  const titles = (...keys) => keys.map((key) => t(`insights.${key}`));
  const amounts = (monthly) =>
    monthly === null ? ['', ''] : [decimal.format(monthly), decimal.format(monthly * 12)];
  if (view === 'overview') {
    return [
      titles(
        'snapshot',
        'coveredSubscriptions',
        'resources',
        'score',
        'changes',
        'monthly',
        'yearly',
        'currency',
      ),
      ...data.trend.map((item, index) => {
        const values = [item.date, item.coveredSubscriptions, item.resources, item.score];
        if (index !== data.trend.length - 1) return [...values, '', '', '', ''];
        return [
          ...values,
          data.comparable ? data.changes.length : null,
          ...amounts(savings.monthly),
          savings.currency,
        ];
      }),
    ];
  }
  const identity = [
    t('finops.resource'),
    t('subscriptions.label'),
    t('finops.resourceGroup'),
    'ID',
  ];
  const resource = (row) => [row.name, row.subscriptionName, row.resourceGroup, row.id];
  if (view === 'changes') {
    const from = data.runs.find((run) => run.id === data.from)?.date;
    const to = data.runs.find((run) => run.id === data.to)?.date;
    return [
      [...identity, ...titles('from', 'to', 'kind', 'field', 'before', 'after')],
      ...rows.flatMap((item) => {
        const prefix = [...resource(item), from, to, t(`insights.${item.kind}`)];
        if (!item.changes.length) return [[...prefix, '', '', '']];
        return item.changes.map((change) => [
          ...prefix,
          columnLabel(change.field, t),
          fieldText(change.before, t),
          fieldText(change.after, t),
        ]);
      }),
    ];
  }
  if (view === 'savings')
    return [
      [...identity, ...titles('reason', 'action', 'costMonth', 'monthly', 'yearly', 'currency')],
      ...rows.map((item) => [
        ...resource(item),
        t(`insights.${item.reason}`),
        recommendation(item, data.rules, t),
        savings.month,
        ...amounts(item.monthly),
        savings.currency,
      ]),
    ];
  return [
    [...identity, ...titles('rule', 'action')],
    ...rows.map((item) => [
      ...resource(item),
      t(`insights.${item.rule}`),
      recommendation(item, data.rules, t),
    ]),
  ];
}

export function insightsCsv(view, data, savings, rows, t) {
  return (
    '\uFEFF' +
    table(view, data, savings, rows, t)
      .map((row) => row.map(cell).join(','))
      .join('\r\n')
  );
}

export function downloadInsights(view, data, savings, rows, t) {
  const blob = new Blob([insightsCsv(view, data, savings, rows, t)], {
    type: 'text/csv;charset=utf-8;',
  });
  const link = document.createElement('a');
  link.download = `goliat-${data.demo ? 'demo-' : ''}${view}-${data.trend.at(-1).date.slice(0, 10)}.csv`;
  link.href = URL.createObjectURL(blob);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

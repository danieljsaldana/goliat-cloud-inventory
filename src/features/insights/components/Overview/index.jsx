import { Boxes, GitCompareArrows, PiggyBank, ShieldCheck } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n.js';
import { insightsPath, recentChanges } from '../../presentation.js';
import Metrics from '../Metrics/index.jsx';
import ScoreChart from '../ScoreChart/index.jsx';
import SavingsChart from '../SavingsChart/index.jsx';
import InsightTable from '../InsightTable/index.jsx';

export default function Overview({ data, savings, onHistory }) {
  const { t, format, localeTag } = useI18n();
  const { score, passed, failed } = data.governance;
  const from = data.runs.find((run) => run.id === data.from);
  const since =
    from &&
    new Intl.DateTimeFormat(localeTag, { day: 'numeric', month: 'long' }).format(
      new Date(from.date),
    );
  const byKind = (kind) => data.changes.filter((row) => row.kind === kind).length;
  const metrics = [
    {
      key: 'resources',
      icon: Boxes,
      tone: 'blue',
      value: format(data.resources),
      note: t('insights.checks', { count: format(passed + failed) }),
      to: '/inventario/resources',
    },
    {
      key: 'changesDetected',
      icon: GitCompareArrows,
      tone: 'violet',
      value: data.comparable ? format(data.changes.length) : '—',
      note: data.comparable
        ? t('insights.since', { date: since, count: byKind('added') })
        : t('insights.noComparison'),
      to: '/insights/changes',
    },
    {
      key: 'monthly',
      icon: PiggyBank,
      tone: 'teal',
      value: savings.loading ? '…' : savings.money(savings.monthly),
      note: savings.loading
        ? t('finops.loading')
        : t('insights.priced', { priced: savings.priced, count: savings.entries.length }),
      to: insightsPath('savings', savings),
    },
    {
      key: 'score',
      icon: ShieldCheck,
      tone: 'indigo',
      value: score ?? '—',
      unit: '/100',
      note: t('insights.failedChecks', { count: format(failed) }),
      to: '/insights/governance',
    },
  ];
  return (
    <>
      <Metrics items={metrics} />
      {data.excluded > 0 && (
        <p className="insights-hint">{t('insights.excluded', { count: data.excluded })}</p>
      )}
      <div className="insights-charts">
        <ScoreChart trend={data.trend} />
        <SavingsChart savings={savings} />
      </div>
      <InsightTable
        view="overview"
        entries={recentChanges(data.changes)}
        data={data}
        onHistory={onHistory}
      />
    </>
  );
}

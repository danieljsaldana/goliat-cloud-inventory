import {
  CalendarRange,
  HardDrive,
  Info,
  Layers,
  MonitorPause,
  PiggyBank,
  ScanSearch,
} from 'lucide-react';
import { useI18n } from '@/i18n/useI18n.js';
import { Card } from '@/components/ui/primitives/card.js';
import { Button } from '@/components/ui/primitives/button.js';
import CostAvailability from '@/features/finops/components/CostAvailability/index.jsx';
import { reasons } from '../../presentation.js';
import Metrics from '../Metrics/index.jsx';

const icons = { vm: MonitorPause, disk: HardDrive, plan: Layers };

export default function Savings({ savings, demo, filter, onFilter }) {
  const { t, format, localeTag } = useI18n();
  const { monthly, money, entries, priced, loading, month } = savings;
  const period = new Intl.DateTimeFormat(localeTag, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));
  const metrics = [
    {
      key: 'monthly',
      icon: PiggyBank,
      tone: 'teal',
      value: loading ? '…' : money(monthly),
      note: t('insights.basedOn', { period }),
    },
    {
      key: 'yearly',
      icon: CalendarRange,
      tone: 'blue',
      value: loading ? '…' : money(monthly === null ? null : monthly * 12),
      note: t('insights.projection'),
    },
    {
      key: 'candidates',
      icon: ScanSearch,
      tone: 'violet',
      value: format(entries.length),
      note: t('insights.priced', { priced, count: entries.length }),
    },
  ];
  return (
    <>
      <Metrics items={metrics} />
      <Card as="section" className="insights-card insights-savings">
        <header className="insights-card-header">
          <div>
            <h2>{t('insights.opportunityTypes')}</h2>
            <p>{t(demo ? 'insights.demoPrices' : 'insights.savingsSource')}</p>
          </div>
        </header>
        <div className="insights-types">
          {reasons.map((key) => {
            const Icon = icons[key];
            const group = entries.filter((row) => row.reason === key);
            const amount = group.some((row) => row.monthly !== null)
              ? group.reduce((sum, item) => sum + (item.monthly ?? 0), 0)
              : null;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => onFilter(key)}
                className={`category-${key}`}
              >
                <Icon size={21} aria-hidden="true" />
                <span>
                  {t(`insights.${key}`)}
                  <small>{t('insights.resourceCount', { count: group.length })}</small>
                </span>
                <strong>{money(amount)}</strong>
              </button>
            );
          })}
        </div>
        <div className="insights-note">
          <Info size={16} aria-hidden="true" />
          <p>{t('insights.savingsNote')}</p>
        </div>
        {loading && (
          <p role="status" className="insights-caption">
            {t('finops.loading')}
          </p>
        )}
        <CostAvailability subscriptions={savings.subscriptions} />
        {!loading && priced < entries.length && (
          <p className="insights-hint" role="status">
            {savings.outsidePeriod && <span>{t('insights.outsidePeriod')}</span>}
            {savings.unconfigured && <span>{t('finops.notConfigured')}</span>}
            {savings.error && <span>{t('finops.error')}</span>}
            {t('insights.noPrices')}
            {savings.error && (
              <Button variant="link" size="sm" onClick={savings.reload}>
                {t('common.retry')}
              </Button>
            )}
          </p>
        )}
      </Card>
    </>
  );
}

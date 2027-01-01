import { CheckCheck, CircleHelp, ListChecks, ShieldCheck } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n.js';
import { Card } from '@/components/ui/primitives/card.js';
import Metrics from '../Metrics/index.jsx';
import ScoreChart from '../ScoreChart/index.jsx';

export default function Governance({ data, filter, onFilter }) {
  const { t, format, localeTag } = useI18n();
  const { score, rules, passed, failed, unknown, findings } = data.governance;
  const delta = score !== null && data.previousScore !== null ? score - data.previousScore : null;
  const signed = new Intl.NumberFormat(localeTag, { signDisplay: 'always' });
  const metrics = [
    {
      key: 'score',
      icon: ShieldCheck,
      tone: 'indigo',
      value: score ?? '—',
      unit: '/100',
      note:
        delta === null
          ? t('insights.noComparison')
          : t('insights.scoreDelta', { value: signed.format(delta) }),
    },
    {
      key: 'passed',
      icon: CheckCheck,
      tone: 'teal',
      value: format(passed),
      note: t('insights.checks', { count: format(passed + failed) }),
    },
    {
      key: 'failed',
      icon: ListChecks,
      tone: 'orange',
      value: format(failed),
      note: t('insights.affected', { count: format(new Set(findings.map(({ id }) => id)).size) }),
    },
    {
      key: 'unknown',
      icon: CircleHelp,
      tone: 'blue',
      value: format(unknown),
      note: t('insights.notScored'),
    },
  ];
  return (
    <>
      <Metrics items={metrics} />
      <div className="insights-charts">
        <ScoreChart trend={data.trend} />
        <Card as="section" className="insights-card insights-compliance">
          <header className="insights-card-header">
            <div>
              <h2>{t('insights.byRule')}</h2>
              <p>{t('insights.ruleHelp')}</p>
            </div>
          </header>
          <div className="insights-bars">
            {rules.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onFilter(item.id)}
                aria-pressed={filter === item.id}
              >
                <span>{t(`insights.${item.id}`)}</span>
                <small>
                  {format(item.passed)} / {format(item.passed + item.failed)}
                </small>
                <i>
                  <i style={{ width: `${item.score || 0}%` }} />
                </i>
                <strong>{item.score === null ? '—' : `${item.score}%`}</strong>
              </button>
            ))}
            {!rules.length && <p className="insights-blank">{t('insights.noRules')}</p>}
          </div>
        </Card>
      </div>
      <p className="insights-caption">{t('insights.calculation')}</p>
    </>
  );
}

import { PieChart, Pie } from 'recharts';
import { useRouter } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n.js';
import AppLink from '@/app/routing/AppLink/index.jsx';
import { Card } from '@/components/ui/primitives/card.js';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/primitives/chart.js';
import { insightsPath, reasons } from '../../presentation.js';

const colors = { vm: '#0078d4', plan: '#14a38b', disk: '#8261d5' };

export default function SavingsChart({ savings }) {
  const { t, format, locale } = useI18n();
  const router = useRouter();
  const destination = (reason) => insightsPath('savings', savings, reason);
  const byCost = savings.monthly > 0;
  const groups = reasons
    .map((reason) => {
      const rows = savings.entries.filter((entry) => entry.reason === reason);
      const priced = rows.filter((entry) => entry.monthly !== null);
      const monthly = priced.reduce((total, entry) => total + entry.monthly, 0);
      return {
        reason,
        label: t(`insights.category.${reason}`),
        fill: colors[reason],
        count: rows.length,
        value: byCost ? monthly : rows.length,
        monthly: priced.length ? monthly : null,
      };
    })
    .filter((group) => group.count);
  return (
    <Card as="section" className="insights-card insights-graph">
      <header className="insights-card-header">
        <div>
          <h2>{t(byCost ? 'insights.byCategory' : 'insights.candidates')}</h2>
          <p>{t(byCost ? 'insights.distribution' : 'insights.byCount')}</p>
        </div>
      </header>
      {!groups.length && <p className="insights-blank">{t('insights.noOpportunities')}</p>}
      {groups.length > 0 && (
        <div className="insights-split">
          <div className="insights-pie-wrap">
            <ChartContainer
              className="insights-pie"
              config={{ value: { label: t('insights.savings') } }}
              role="group"
              aria-label={t(byCost ? 'insights.byCategory' : 'insights.byCount')}
            >
              <PieChart accessibilityLayer>
                <Pie
                  data={groups}
                  dataKey="value"
                  nameKey="label"
                  innerRadius="69%"
                  outerRadius="96%"
                  startAngle={90}
                  endAngle={-270}
                  paddingAngle={groups.length > 1 ? 2 : 0}
                  cursor="pointer"
                  onClick={(_, index) =>
                    router.push(`/${locale}${destination(groups[index].reason)}`)
                  }
                  isAnimationActive={false}
                  stroke="none"
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      hideLabel
                      valueFormatter={byCost ? savings.money : format}
                    />
                  }
                />
              </PieChart>
            </ChartContainer>
            <div className="insights-pie-total" aria-hidden="true">
              <strong>{format(savings.entries.length)}</strong>
              <small>{t('insights.candidates')}</small>
            </div>
          </div>
          <div className="insights-legend">
            {groups.map((item) => (
              <AppLink key={item.reason} to={destination(item.reason)}>
                <i style={{ backgroundColor: item.fill }} />
                <span>
                  {item.label}
                  <small>{t('insights.resourceCount', { count: item.count })}</small>
                </span>
                <strong>{savings.money(item.monthly)}</strong>
                <ChevronRight size={15} aria-hidden="true" />
              </AppLink>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

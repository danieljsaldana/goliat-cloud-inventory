import { useId } from 'react';
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { TrendingDown, TrendingUp } from 'lucide-react';
import { Card } from '@/components/ui/primitives/card.js';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/primitives/chart.js';
import { useI18n } from '@/i18n/useI18n.js';
import { snapshotLabel } from '../../presentation.js';

export default function ScoreChart({ trend }) {
  const { t, localeTag } = useI18n();
  const gradient = useId().replace(/[^a-zA-Z0-9-]/g, '');
  const available = trend.filter((point) => point.score !== null);
  const mixedCoverage = trend.some(
    (point) => point.coveredSubscriptions !== trend.at(-1).coveredSubscriptions,
  );
  const delta =
    !mixedCoverage && trend[0].score !== null && trend.at(-1).score !== null
      ? trend.at(-1).score - trend[0].score
      : 0;
  const Trend = delta < 0 ? TrendingDown : TrendingUp;
  const day = new Intl.DateTimeFormat(localeTag, { day: 'numeric', month: 'short' });
  const time = new Intl.DateTimeFormat(localeTag, { hour: '2-digit', minute: '2-digit' });
  const withinDay = day.format(new Date(trend[0].date)) === day.format(new Date(trend.at(-1).date));
  const date = withinDay ? time : day;
  const minimum = Math.max(
    0,
    Math.min(90, ...available.map((entry) => Math.floor((entry.score - 2) / 10) * 10)),
  );
  return (
    <Card as="section" className="insights-card insights-graph">
      <header className="insights-card-header">
        <div>
          <h2>{t('insights.evolution')}</h2>
          <p>{t('insights.period', { count: trend.length })}</p>
        </div>
        {Boolean(delta) && (
          <span className={`insights-delta ${delta < 0 ? 'negative' : ''}`}>
            <Trend size={16} aria-hidden="true" />
            {t('insights.delta', {
              value: new Intl.NumberFormat(localeTag, { signDisplay: 'always' }).format(delta),
            })}
          </span>
        )}
      </header>
      {!available.length ? (
        <p className="insights-blank">{t('insights.noChecks')}</p>
      ) : (
        <ChartContainer
          className="insights-area"
          config={{ score: { label: t('insights.score'), color: 'var(--brand)' } }}
          role="group"
          aria-label={t('insights.evolution')}
        >
          <AreaChart
            accessibilityLayer
            data={trend}
            margin={{ left: 0, right: 20, top: 10, bottom: 4 }}
          >
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--brand)" stopOpacity={0.19} />
                <stop offset="100%" stopColor="var(--brand)" stopOpacity={0.015} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="4 4" />
            <XAxis
              dataKey="date"
              tickLine={false}
              axisLine={false}
              tickMargin={10}
              minTickGap={25}
              tickFormatter={(value) => date.format(new Date(value))}
            />
            <YAxis
              domain={[minimum, 100]}
              allowDecimals={false}
              tickLine={false}
              axisLine={false}
              width={36}
              tickMargin={8}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={(value) => snapshotLabel(value, localeTag)}
                  valueFormatter={(value) => `${value}/100`}
                />
              }
            />
            <Area
              type="monotone"
              dataKey="score"
              stroke="var(--brand)"
              fill={`url(#${gradient})`}
              strokeWidth={2.75}
              dot={{ r: 3.5, strokeWidth: 2, fill: 'var(--card)' }}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
              connectNulls={false}
            />
          </AreaChart>
        </ChartContainer>
      )}
      {mixedCoverage && <p className="insights-caption">{t('insights.mixedCoverage')}</p>}
      <ul className="sr-only">
        {trend.map(({ date, score }, index) => (
          <li key={`${date}-${index}`}>
            {snapshotLabel(date, localeTag)}: {score ?? '—'}
          </li>
        ))}
      </ul>
    </Card>
  );
}

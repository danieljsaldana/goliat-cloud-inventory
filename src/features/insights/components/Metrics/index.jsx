import { ArrowUpRight } from 'lucide-react';
import { Card } from '@/components/ui/primitives/card.js';
import AppLink from '@/app/routing/AppLink/index.jsx';
import { useI18n } from '@/i18n/useI18n.js';

export default function Metrics({ items }) {
  const { t } = useI18n();
  return (
    <div className="insights-metrics">
      {items.map(({ key, icon: Icon, tone, value, note, to, unit }) => (
        <Card
          key={key}
          as={to ? AppLink : 'div'}
          {...(to ? { to } : {})}
          className={`insights-metric tone-${tone}`}
        >
          <div className="insights-metric-label">
            <span className="insights-icon">
              <Icon size={18} aria-hidden="true" />
            </span>
            <span>{t(`insights.${key}`)}</span>
            {to && <ArrowUpRight size={16} aria-hidden="true" />}
          </div>
          <strong data-wide={String(value).length > 11 || undefined}>
            {value}
            {unit && <span>{unit}</span>}
          </strong>
          <small>{note}</small>
        </Card>
      ))}
    </div>
  );
}

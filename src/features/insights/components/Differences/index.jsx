import { ArrowRight } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n.js';
import { changeLabel, fieldText } from '../../presentation.js';

export default function Differences({ changes }) {
  const { t } = useI18n();
  return (
    <dl className="insights-diff">
      {changes.map((change) => (
        <div
          key={JSON.stringify([change.pool, change.child?.kind, change.child?.name, change.field])}
        >
          <dt>{changeLabel(change, t)}</dt>
          <dd>
            <span>
              <span className="sr-only">{t('insights.before')}: </span>
              {fieldText(change.before, t)}
            </span>
            <ArrowRight size={14} aria-hidden="true" />
            <span>
              <span className="sr-only">{t('insights.after')}: </span>
              {fieldText(change.after, t)}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

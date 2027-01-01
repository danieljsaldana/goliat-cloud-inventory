import { ArrowRight } from 'lucide-react';
import { columnLabel } from '@/core/table/index.js';
import { useI18n } from '@/i18n/useI18n.js';
import { fieldText } from '../../presentation.js';

export default function Differences({ changes }) {
  const { t } = useI18n();
  return (
    <dl className="insights-diff">
      {changes.map(({ field, before, after }) => (
        <div key={field}>
          <dt>{columnLabel(field, t)}</dt>
          <dd>
            <span>
              <span className="sr-only">{t('insights.before')}: </span>
              {fieldText(before, t)}
            </span>
            <ArrowRight size={14} aria-hidden="true" />
            <span>
              <span className="sr-only">{t('insights.after')}: </span>
              {fieldText(after, t)}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

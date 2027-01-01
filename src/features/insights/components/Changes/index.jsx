import { ArrowRight, History, Minus, Pencil, Plus } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n.js';
import { Button } from '@/components/ui/primitives/button.js';
import { Card } from '@/components/ui/primitives/card.js';
import Select from '@/components/ui/Select/index.jsx';
import { changeKinds, snapshotLabel } from '../../presentation.js';

const icons = { added: Plus, modified: Pencil, removed: Minus };

export default function Changes({ data, loading, setDates, filter, onFilter, onHistory }) {
  const { t, format, localeTag } = useI18n();
  const labels = data.runs.map(({ date }) => snapshotLabel(date, localeTag));
  const options = data.runs.map(({ id }, index) => {
    const label = labels[index];
    const duplicate = labels.indexOf(label) !== labels.lastIndexOf(label);
    return { value: id, label: duplicate ? `${label} · ${id.slice(0, 8)}` : label };
  });
  const end = options.findIndex((option) => option.value === data.to);
  const dates = options.slice(end + 1);
  function chooseEnd(to) {
    const position = options.findIndex((option) => option.value === to);
    const from =
      options.findIndex((option) => option.value === data.from) > position ? data.from : '';
    setDates({ from, to });
  }
  return (
    <Card as="section" className="insights-card insights-compare">
      <header className="insights-card-header">
        <div>
          <h2>{t('insights.compare')}</h2>
          <p>{t('insights.compareHelp')}</p>
        </div>
        <Button variant="outline" onClick={() => onHistory({})}>
          <History aria-hidden="true" />
          {t('insights.history')}
        </Button>
      </header>
      <div className="insights-compare-row">
        <div className="insights-dates">
          <label>
            {t('insights.from')}
            <Select
              value={data.from || ''}
              disabled={loading || !dates.length}
              aria-label={t('insights.from')}
              onValueChange={(from) => setDates({ from, to: data.to })}
              options={dates.length ? dates : [{ value: '', label: '—' }]}
            />
          </label>
          <ArrowRight size={17} aria-hidden="true" />
          <label>
            {t('insights.to')}
            <Select
              value={data.to}
              disabled={loading || options.length < 2}
              options={options.length > 1 ? options.slice(0, -1) : options}
              aria-label={t('insights.to')}
              onValueChange={chooseEnd}
            />
          </label>
        </div>
        <div className="insights-toggles">
          {changeKinds.map((key) => {
            const Icon = icons[key];
            const count = data.changes.filter((row) => row.kind === key).length;
            return (
              <button
                key={key}
                type="button"
                className={`status-${key}`}
                aria-pressed={filter === key}
                onClick={() => onFilter(key)}
                disabled={!data.comparable}
              >
                <Icon size={16} aria-hidden="true" />
                <strong>{data.comparable ? format(count) : '—'}</strong>
                <span>{t(`insights.${key}Plural`)}</span>
              </button>
            );
          })}
        </div>
      </div>
      {data.excluded > 0 && (
        <p className="insights-hint">{t('insights.excluded', { count: data.excluded })}</p>
      )}
    </Card>
  );
}

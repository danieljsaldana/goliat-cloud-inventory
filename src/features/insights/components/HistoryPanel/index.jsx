import { useCallback, useMemo, useState } from 'react';
import { ArrowUpRight, History } from 'lucide-react';
import AppLink from '@/app/routing/AppLink/index.jsx';
import PaginatedSelect from '@/components/ui/Select/PaginatedSelect/index.jsx';
import { Button } from '@/components/ui/primitives/button.js';
import { useAsyncResource } from '@/hooks/useAsyncResource.js';
import { useI18n } from '@/i18n/useI18n.js';
import { records } from '@/core/table/index.js';
import { loadHistory } from '../../api/insights.js';
import { snapshotLabel } from '../../presentation.js';
import Differences from '../Differences/index.jsx';
import InsightSheet from '../InsightSheet/index.jsx';

export default function HistoryPanel({
  initial,
  inventory,
  subscriptions,
  scope,
  setSubscription,
  onClose,
}) {
  const { t, localeTag } = useI18n();
  const [id, setId] = useState(initial.id || '');
  const load = useCallback((signal) => loadHistory(id, signal), [id]);
  const { data, error, loading, reload } = useAsyncResource(load, { enabled: Boolean(id) });
  const choices = useMemo(() => {
    const allowed = new Set(
      subscriptions
        .filter(
          (item) => item.available && (!scope || item.id.toLowerCase() === scope.toLowerCase()),
        )
        .map((item) => item.id.toLowerCase()),
    );
    const resources = records(inventory.files.resources).filter(
      (row) => row.id && allowed.has(row.subscriptionId?.toLowerCase()),
    );
    return new Map(resources.map((item) => [item.id.toLowerCase(), item]));
  }, [inventory.files.resources, subscriptions, scope]);
  const active = choices.get(id.toLowerCase());
  const selected = active || initial;
  const options = useMemo(() => {
    const rows = [...choices.values()];
    if (initial.id && !choices.has(initial.id.toLowerCase())) rows.unshift(initial);
    return rows.map((row) => ({
      value: row.id,
      label: `${row.name} · ${row.resourceGroup} · ${row.subscriptionName}`,
    }));
  }, [choices, initial]);
  return (
    <InsightSheet
      icon={History}
      title={t('insights.history')}
      description={t('insights.historyHelp')}
      onClose={onClose}
    >
      <PaginatedSelect
        value={selected.id || ''}
        aria-label={t('finops.resource')}
        onValueChange={setId}
        options={options}
        disabled={!options.length}
      />
      {!options.length && <p className="insights-caption">{t('insights.noResources')}</p>}
      {id && (
        <div className="insights-history-id">
          <strong>{selected.name}</strong>
          <span className="mono">{id}</span>
          {active && (
            <AppLink
              to={`/inventario/resources/?q=${encodeURIComponent(active.id)}`}
              onClick={() => setSubscription(active.subscriptionId)}
            >
              {t('insights.openInventory')} <ArrowUpRight size={15} aria-hidden="true" />
            </AppLink>
          )}
        </div>
      )}
      {id && loading && <p role="status">{t('common.loading')}</p>}
      {error && (
        <div className="insights-hint">
          {t('insights.unavailable')}
          <Button size="sm" variant="link" onClick={reload}>
            {t('common.retry')}
          </Button>
        </div>
      )}
      {data && (
        <>
          <p className="insights-caption">
            {t('insights.historyCount', { count: data.snapshots })}
          </p>
          <ol className="insights-events">
            {data.events.map((event, index) => (
              <li key={`${event.date}-${index}`} className={`status-${event.kind}`}>
                <div>
                  <time dateTime={event.date}>{snapshotLabel(event.date, localeTag)}</time>
                  <span className="insights-kind">{t(`insights.${event.kind}`)}</span>
                </div>
                <Differences changes={event.changes} />
              </li>
            ))}
          </ol>
        </>
      )}
    </InsightSheet>
  );
}

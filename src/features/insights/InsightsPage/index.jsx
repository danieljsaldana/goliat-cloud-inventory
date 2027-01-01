import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  CalendarDays,
  ChartNoAxesCombined,
  CloudOff,
  Download,
  History,
  LayoutGrid,
  PiggyBank,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { useI18n } from '@/i18n/useI18n.js';
import AppLink from '@/app/routing/AppLink/index.jsx';
import { Button } from '@/components/ui/primitives/button.js';
import { Spinner } from '@/components/ui/primitives/spinner.js';
import Select from '@/components/ui/Select/index.jsx';
import EmptyState from '@/components/ui/EmptyState/index.jsx';
import { useInsights } from '../hooks/useInsights.js';
import { useSavings } from '../hooks/useSavings.js';
import { downloadInsights } from '../export.js';
import {
  reasons,
  changeKinds,
  insightsPath,
  snapshotLabel,
  visibleEntries,
} from '../presentation.js';
import Overview from '../components/Overview/index.jsx';
import Changes from '../components/Changes/index.jsx';
import Savings from '../components/Savings/index.jsx';
import Governance from '../components/Governance/index.jsx';
import RulesPanel from '../components/RulesPanel/index.jsx';
import HistoryPanel from '../components/HistoryPanel/index.jsx';
import InsightTable from '../components/InsightTable/index.jsx';
import './InsightsPage.css';

const sections = [
  ['overview', LayoutGrid],
  ['changes', History],
  ['savings', PiggyBank],
  ['governance', ShieldCheck],
];

function updateParameter(key, value) {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

export default function InsightsPage({ view, inventory, access, subscription, setSubscription }) {
  const { t, localeTag } = useI18n();
  const params = useSearchParams();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(() => params.get('rules') === 'open');
  const [resource, setResource] = useState(null);
  const demo = access.demo && inventory.metadata?.source === 'demo-seed';
  const state = useInsights({
    view,
    scope: subscription,
    demo,
    loading: inventory.loading && !inventory.metadata,
  });
  const { error } = state;
  const loading = state.loading || inventory.loading;
  const data = state.data?.scope === subscription.toLowerCase() ? state.data : null;
  const savings = useSavings(
    data,
    ['overview', 'savings'].includes(view),
    localeTag,
    params.get('currency'),
  );
  const currency = savings.currencies.length > 1 ? savings.currency : '';
  const categories = {
    savings: reasons,
    changes: changeKinds,
    governance: data?.governance?.rules.map(({ id }) => id),
  };
  const requested = params.get('filter');
  const filter = categories[view]?.includes(requested) ? requested : '';
  const ready = Boolean(data?.to && !error);
  const canEdit = access.administrator || (demo && data?.demo);
  const list = {
    changes: data?.changes,
    savings: savings.entries,
    governance: data?.governance?.findings,
  };
  const entries = visibleEntries(list[view] || [], filter, query, t);
  const current = data?.runs.find((run) => run.id === data.to);
  const scopeOptions = (state.data?.subscriptions || [])
    .map(({ id, name, available }) => ({
      value: id,
      label: available ? name : t('insights.uncoveredSubscription', { name }),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, localeTag));
  if (subscription && !scopeOptions.some((item) => item.value === subscription))
    scopeOptions.push({
      value: subscription,
      label: loading ? t('subscriptions.loadingSaved') : subscription,
    });
  const options = [{ value: '', label: t('subscriptions.all') }, ...scopeOptions];
  function reload() {
    // Keep history choices and inventory links in sync with externally imported snapshots.
    void inventory.reloadImported();
    void state.reload();
    void savings.reload?.();
  }
  function setFilter(value) {
    updateParameter('filter', value);
  }
  function chooseFilter(value) {
    setFilter(value === filter ? '' : value);
  }
  function applyRules(rules) {
    if (view === 'governance' && filter) setFilter('');
    if (access.administrator) return state.reload();
    state.simulate(rules);
  }
  return (
    <main id="main" className="insights" tabIndex={-1}>
      <header className="insights-header">
        <div>
          <div className="insights-title">
            <h1>{t('insights.title')}</h1>
            {data?.demo && <span className="insights-demo">{t('insights.demo')}</span>}
          </div>
          <div className="insights-stamp">
            <CalendarDays size={15} aria-hidden="true" />
            {current
              ? t('insights.snapshotAt', { date: snapshotLabel(current.date, localeTag) })
              : t('insights.description')}
          </div>
        </div>
        <div className="insights-actions">
          <Select
            aria-label={t('subscriptions.label')}
            options={options}
            value={subscription}
            className="insights-scope"
            disabled={loading || !scopeOptions.length}
            onValueChange={setSubscription}
          />
          {currency && (
            <Select
              className="insights-currency"
              aria-label={t('finops.currency')}
              value={currency}
              onValueChange={(value) => updateParameter('currency', value)}
              options={savings.currencies.map((value) => ({ value, label: value }))}
            />
          )}
          <Button
            variant="outline"
            aria-label={t('insights.refresh')}
            title={t('insights.refresh')}
            size="icon"
            disabled={loading}
            onClick={reload}
          >
            <RefreshCw className={loading ? 'spinning' : ''} aria-hidden="true" />
          </Button>
          <Button
            className="insights-export"
            onClick={() => downloadInsights(view, data, savings, entries, t)}
            disabled={
              loading ||
              !ready ||
              !data.covered ||
              savings.loading ||
              (view !== 'overview' && !entries.length)
            }
          >
            <Download aria-hidden="true" />
            {t('insights.export')}
          </Button>
        </div>
      </header>
      <div className="insights-navigation">
        <nav aria-label={t('insights.title')}>
          {sections.map(([key, Icon]) => (
            <AppLink
              key={key}
              to={insightsPath(key, savings)}
              aria-current={key === view ? 'page' : undefined}
            >
              <Icon size={17} aria-hidden="true" />
              {t(`insights.${key}`)}
            </AppLink>
          ))}
        </nav>
        {canEdit && data && (
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)} disabled={loading}>
            <SlidersHorizontal aria-hidden="true" />
            {t('insights.rules')}
          </Button>
        )}
      </div>
      {loading && !data && (
        <div className="insights-loading" role="status">
          <Spinner />
          {t('common.loading')}
        </div>
      )}
      {error && (
        <EmptyState
          icon={CloudOff}
          title={t('insights.unavailable')}
          description={t('insights.errorHelp')}
        >
          <Button variant="outline" onClick={state.refetch}>
            {t('common.retry')}
          </Button>
          {state.hasDates && (
            <Button variant="outline" onClick={() => state.setDates({})}>
              {t('insights.latestDates')}
            </Button>
          )}
          {state.preview && (
            <Button variant="outline" onClick={() => applyRules(null)}>
              {t('insights.restore')}
            </Button>
          )}
          {subscription && (
            <Button variant="outline" onClick={() => setSubscription('')}>
              {t('subscriptions.all')}
            </Button>
          )}
        </EmptyState>
      )}
      {data && !error && !current && (
        <EmptyState
          icon={ChartNoAxesCombined}
          title={t('insights.noData')}
          description={t('insights.noDataHelp')}
        >
          <Button asChild variant="outline">
            <AppLink to="/inventario">{t('inventory.title')}</AppLink>
          </Button>
        </EmptyState>
      )}
      {current && ready && !data.covered && view !== 'changes' && (
        <EmptyState
          icon={CloudOff}
          title={t('insights.noCoverage')}
          description={t('insights.noCoverageHelp')}
        >
          {subscription && (
            <Button variant="outline" onClick={() => setSubscription('')}>
              {t('subscriptions.all')}
            </Button>
          )}
        </EmptyState>
      )}
      {current && ready && (data.covered || view === 'changes') && (
        <div className="insights-body" aria-busy={loading}>
          {state.preview && (
            <div className="insights-hint" role="status">
              {t('insights.simulation')}
              <Button variant="link" size="sm" onClick={() => applyRules(null)}>
                {t('insights.restore')}
              </Button>
            </div>
          )}
          {view === 'overview' && (
            <Overview data={data} savings={savings} onHistory={setResource} />
          )}
          {view === 'changes' && (
            <Changes
              data={data}
              setDates={state.setDates}
              loading={loading}
              filter={filter}
              onFilter={chooseFilter}
              onHistory={setResource}
            />
          )}
          {view === 'savings' && (
            <Savings savings={savings} demo={data.demo} filter={filter} onFilter={chooseFilter} />
          )}
          {view === 'governance' && (
            <Governance data={data} filter={filter} onFilter={chooseFilter} />
          )}
          {view !== 'overview' && (
            <InsightTable
              view={view}
              entries={entries}
              data={data}
              savings={savings}
              onHistory={setResource}
              query={query}
              setQuery={setQuery}
              filter={filter}
              setFilter={setFilter}
            />
          )}
        </div>
      )}
      {editing && canEdit && data && (
        <RulesPanel
          data={data}
          demo={!access.administrator}
          onClose={() => {
            setEditing(false);
            if (params.has('rules')) updateParameter('rules', '');
          }}
          onSave={applyRules}
        />
      )}
      {resource && ready && (
        <HistoryPanel
          initial={resource}
          inventory={inventory}
          subscriptions={data.subscriptions}
          scope={subscription}
          setSubscription={setSubscription}
          onClose={() => setResource(null)}
        />
      )}
    </main>
  );
}

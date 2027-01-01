import { ArrowRight, History, Search } from 'lucide-react';
import AppLink from '@/app/routing/AppLink/index.jsx';
import { useI18n } from '@/i18n/useI18n.js';
import { Input } from '@/components/ui/primitives/input.js';
import { Button } from '@/components/ui/primitives/button.js';
import { Card } from '@/components/ui/primitives/card.js';
import {
  Table,
  TableHead,
  TableHeader,
  TableRow,
  TableBody,
  TableCell,
} from '@/components/ui/primitives/table.js';
import Pagination from '@/components/ui/Pagination/index.jsx';
import { usePagination } from '@/components/ui/usePagination.js';
import Differences from '../Differences/index.jsx';
import { recommendation } from '../../presentation.js';

const columns = {
  changes: ['kind', 'difference'],
  savings: ['reason', 'action', 'monthly', 'yearly'],
  governance: ['rule', 'action'],
};

export default function InsightTable({
  view,
  data,
  entries,
  onHistory,
  query,
  setQuery,
  filter,
  setFilter,
  savings,
}) {
  const { t, format } = useI18n();
  const preview = view === 'overview';
  const type = preview ? 'changes' : view;
  const pagination = usePagination(
    entries,
    10,
    [query, filter, data.from, data.to, data.scope, savings?.currency].join(':'),
  );
  const selected = preview ? entries : pagination.items;
  const title = t(`insights.table.${view}`);
  const empty = (() => {
    if (type === 'changes' && !data.covered) return t('insights.noCoverage');
    if (type === 'changes' && !data.comparable) return t('insights.needTwo');
    if (filter || query) return t('table.noResultsHint');
    if (type === 'governance' && data.governance.score === null) return t('insights.noChecks');
    return t(`insights.empty.${type}`);
  })();
  return (
    <Card as="section" className="insights-card insights-results">
      <header className="insights-card-header">
        <div className="insights-table-heading">
          <h2>{title}</h2>
          {!preview && <span className="insights-size">{format(entries.length)}</span>}
          {filter && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setFilter('')}
              aria-label={t('insights.clearFilter', { filter: t(`insights.${filter}`) })}
            >
              {t(`insights.${filter}`)} <span aria-hidden="true">×</span>
            </Button>
          )}
        </div>
        {preview ? (
          <AppLink to="/insights/changes" className="insights-more">
            {t('insights.allChanges')}
            <ArrowRight size={16} aria-hidden="true" />
          </AppLink>
        ) : (
          <label className="insights-search">
            <Search size={16} aria-hidden="true" />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('insights.search')}
              aria-label={t('insights.search')}
            />
          </label>
        )}
      </header>
      {!selected.length && (
        <p role="status" className="insights-blank">
          {empty}
        </p>
      )}
      {selected.length > 0 && (
        <Table aria-label={title} className={`insights-table table-${type}`}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t('finops.resource')}</TableHead>
              <TableHead scope="col">{t('subscriptions.label')}</TableHead>
              {columns[type].map((key) => (
                <TableHead scope="col" key={key}>
                  {t(`insights.${key}`)}
                </TableHead>
              ))}
              <TableHead scope="col">
                <span className="sr-only">{t('insights.history')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {selected.map((item) => (
              <TableRow key={`${item.id}:${item.rule || ''}`}>
                <TableCell className="insights-resource">
                  <button type="button" onClick={() => onHistory(item)} title={item.id}>
                    {item.name}
                  </button>
                  <small>{item.resourceGroup}</small>
                </TableCell>
                <TableCell className="insights-account">{item.subscriptionName}</TableCell>
                <TableCell className="insights-category">
                  <span className={`insights-kind status-${item.kind || item.reason || item.rule}`}>
                    {t(`insights.${item.kind || item.reason || item.rule}`)}
                  </span>
                </TableCell>
                <TableCell className="insights-detail">
                  {type === 'changes' && item.changes.length > 0 && (
                    <Differences changes={item.changes} />
                  )}
                  {type === 'changes' && !item.changes.length && <span>{item.type}</span>}
                  {type !== 'changes' && recommendation(item, data.rules, t)}
                </TableCell>
                {type === 'savings' && (
                  <>
                    <TableCell className="insights-price" data-label={t('insights.monthly')}>
                      {savings.money(item.monthly)}
                    </TableCell>
                    <TableCell className="insights-price" data-label={t('insights.yearly')}>
                      {savings.money(item.monthly === null ? null : item.monthly * 12)}
                    </TableCell>
                  </>
                )}
                <TableCell className="insights-row-action">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    title={t('insights.history')}
                    aria-label={t('insights.historyOf', { name: item.name })}
                    onClick={() => onHistory(item)}
                  >
                    <History aria-hidden="true" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {!preview && selected.length > 0 && (
        <Pagination label={title} total={entries.length} pageSizes={[10, 25, 50]} {...pagination} />
      )}
    </Card>
  );
}

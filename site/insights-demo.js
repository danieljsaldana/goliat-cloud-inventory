import { button, icon, node, options, selectField } from './demo-dom.js';
import { demoAnalysis } from './insights-model.js';
import { DEFAULT_RULES, parseRules } from './assets/insights/core/insights/rules.js';
import { downloadInsights } from './assets/insights/features/insights/export.js';
import {
  changeKinds,
  changeLabel,
  fieldText,
  reasons,
  recentChanges,
  recommendation,
  visibleEntries,
} from './assets/insights/features/insights/presentation.js';

const views = ['overview', 'changes', 'savings', 'governance'];

function chart(title, description) {
  const element = node('div', '', 'panel');
  element.append(node('h3', title), node('p', description, 'panel-description'));
  return element;
}

function scoreChart(trend, label, date) {
  const panel = chart(label('evolution'), label('period', { count: trend.length }));
  if (!trend.some(({ score }) => score !== null)) {
    panel.append(node('p', label('noChecks'), 'insight-note'));
    return panel;
  }
  const readout = node('output', '', 'insight-sample');
  const plot = node('div', '', 'insight-trend');
  plot.setAttribute('role', 'group');
  plot.setAttribute('aria-label', label('evolution'));
  const controls = trend.map((entry, index) => {
    const text = `${date(entry.date)} · ${entry.score === null ? '—' : `${entry.score}/100`}`;
    function inspect() {
      readout.textContent = text;
      for (const item of plot.children) item.tabIndex = item === control ? 0 : -1;
    }
    const control = button('', inspect, 'insight-point');
    control.setAttribute('aria-label', text);
    control.style.setProperty('--score', `${entry.score ?? 0}%`);
    control.append(node('span', entry.score ?? '—'));
    control.addEventListener('focus', inspect);
    // Keyboard focus can scroll a different bar under a stationary pointer.
    control.addEventListener('pointermove', () => {
      if (readout.textContent !== text) readout.textContent = text;
    });
    control.addEventListener('keydown', (event) => {
      const target = {
        ArrowLeft: index - 1,
        ArrowRight: index + 1,
        Home: 0,
        End: trend.length - 1,
      }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      controls[target]?.focus();
    });
    return control;
  });
  plot.append(...controls);
  controls.at(-1).click();
  plot.addEventListener('pointerleave', () => {
    readout.textContent = plot.querySelector('[tabindex="0"]').getAttribute('aria-label');
  });
  const labels = node('div', '', 'axis');
  labels.append(node('span', date(trend[0].date)), node('span', date(trend.at(-1).date)));
  panel.append(readout, plot, labels);
  return panel;
}

function bar(label, value, share, action) {
  const element = button('', action, 'insight-bar');
  const track = node('span', '', 'bar-track');
  track.style.setProperty('--value', `${share}%`);
  track.append(node('i'));
  element.append(node('span', label), node('strong', value), icon('chevron'), track);
  return element;
}

export function createInsightsDemo(data, { state, shell, render, table, metric }) {
  const model = demoAnalysis(data, state.data.subscriptions);
  const selection = { from: 1, to: 0, rules: DEFAULT_RULES };
  const t = (key, values = {}) => {
    const labels = data.labels[state.language];
    const text = Object.hasOwn(labels, key) ? labels[key] : key;
    return text.replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match);
  };
  const label = (key, values) => t(`insights.${key}`, values);
  const locale = () => (state.language === 'es' ? 'es-ES' : 'en-US');
  const date = (value) =>
    new Date(value).toLocaleDateString(locale(), { dateStyle: 'medium', timeZone: 'UTC' });
  const money = (value) =>
    value === null ? '—' : value.toLocaleString(locale(), { style: 'currency', currency: 'EUR' });
  const panel = shell('insights');
  const dialog = node('dialog', '', 'demo-detail insight-dialog');
  dialog.setAttribute('aria-labelledby', 'insight-dialog-title');
  panel.container.append(dialog);
  const nav = node('div', '', 'insight-views');
  nav.setAttribute('role', 'group');
  nav.setAttribute('aria-label', 'Insights');
  const filters = selectField('insight-filter', (filter) => {
    state.insightFilter = filter;
    state.page = 0;
    render();
  });
  const from = selectField('from', (value) => {
    selection.from = Number(value);
    state.page = 0;
    render();
  });
  const to = selectField('to', (value) => {
    selection.to = Number(value);
    selection.from = Math.max(selection.to + 1, selection.from);
    state.page = 0;
    render();
  });
  const controls = node('div', '', 'insight-actions');
  const history = button('', () => showHistory());
  const rules = button('', edit);
  const restore = button('', () => apply(DEFAULT_RULES));
  const download = button(
    '',
    () => {
      const result = current();
      downloadInsights(state.insightView, result, result.savings, entries(result), t);
    },
    'demo-button demo-button-primary',
  );
  controls.append(history, rules, restore, download);
  panel.heading.append(controls);
  panel.controls.prepend(nav);
  panel.controls.append(from.label, to.label);
  panel.clear.before(filters.label);
  const tableTitle = node('h3');
  panel.resourcePanel.prepend(tableTitle);
  panel.table.classList.add('insight-table');
  const viewsByName = new Map(
    views.map((view) => {
      const item = button('', () => navigate(view), 'demo-button');
      item.dataset.insightView = view;
      nav.append(item);
      return [view, item];
    }),
  );
  function navigate(view, filter = '') {
    state.insightView = view;
    state.insightFilter = filter;
    state.query = '';
    state.page = 0;
    render();
    viewsByName.get(view).focus({ preventScroll: true });
    if (
      nav.getBoundingClientRect().top <
      document.querySelector('.site-header').getBoundingClientRect().bottom
    )
      nav.scrollIntoView({ block: 'start' });
  }
  function current() {
    const compare = state.insightView === 'changes';
    return model.read(
      state.scope,
      selection.rules,
      compare ? selection.from : 1,
      compare ? selection.to : 0,
    );
  }
  function entries(result) {
    const rows = {
      changes: result.changes,
      governance: result.governance.findings,
      savings: result.savings.entries,
    };
    return visibleEntries(rows[state.insightView] ?? [], state.insightFilter, state.query, t);
  }
  function changes(row) {
    const container = node('div', '', 'insight-diff');
    if (!row.changes.length) return '—';
    for (const change of row.changes) {
      container.append(
        node('strong', changeLabel(change, t)),
        node('span', `${fieldText(change.before, t)} → ${fieldText(change.after, t)}`),
      );
    }
    return container;
  }
  function openDialog(title) {
    const heading = node('div', '', 'demo-detail-heading');
    const name = node('h2', title);
    name.id = 'insight-dialog-title';
    heading.append(
      name,
      button(t('common.close'), () => dialog.close()),
    );
    dialog.replaceChildren(heading);
  }
  function showHistory(id) {
    openDialog(label('history'));
    const resources = [...current().resources]
      .map(([key, { info }]) => [key, info.name])
      .sort((a, b) => a[1].localeCompare(b[1]));
    const list = node('ol', '', 'insight-history');
    function update(key) {
      list.replaceChildren(
        ...model.history(key).map((event) => {
          const item = node('li');
          item.append(node('strong', `${date(event.date)} · ${label(event.kind)}`));
          if (event.changes.length) item.append(changes(event));
          return item;
        }),
      );
    }
    const select = selectField('history', update);
    const key = id?.toLowerCase() || resources[0][0];
    options(select, resources, key, t('finops.resource'));
    dialog.append(
      select.label,
      node('p', label('historyCount', { count: model.runs.length })),
      list,
    );
    update(key);
    dialog.showModal();
    select.select.focus();
  }
  function apply(config) {
    selection.rules = config;
    if (dialog.open) dialog.close();
    navigate('governance');
  }
  function edit() {
    openDialog(label('editRules'));
    const form = node('form', '', 'insight-editor');
    const field = (key, value) => {
      const container = node('label', '', 'demo-field');
      const input = node('input');
      input.name = key;
      input.value = value;
      container.append(node('span', label(key)), input);
      form.append(container);
      return input;
    };
    const config = selection.rules;
    const tags = field('tags', config.requiredTags.join(', '));
    form.append(node('p', label('tagsHelp')));
    const naming = selectField('naming', () => {
      prefix.parentElement.hidden = naming.select.value !== 'prefix';
    });
    options(
      naming,
      ['off', 'lowercase', 'hyphenated', 'prefix'].map((id) => [id, label(`option.${id}`)]),
      config.naming,
      label('naming'),
    );
    form.append(naming.label);
    const prefix = field('prefix', config.prefix);
    prefix.parentElement.hidden = config.naming !== 'prefix';
    const checks = ['httpsOnly', 'privateBlobs', 'tls'].map((key) => {
      const check = node('input');
      check.type = 'checkbox';
      check.name = key;
      check.checked = config[key];
      const container = node('label', '', 'demo-timer');
      container.append(check, label(key));
      form.append(container);
      return check;
    });
    const error = node('div');
    error.setAttribute('role', 'alert');
    const submit = node('button', label('simulate'), 'demo-button demo-button-primary');
    submit.type = 'submit';
    form.append(error, submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const next = parseRules({
        requiredTags: tags.value
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        naming: naming.select.value,
        prefix: prefix.value,
        ...Object.fromEntries(checks.map((check) => [check.name, check.checked])),
      });
      if (!next) {
        error.textContent = label('invalidRules');
        return;
      }
      apply(next);
    });
    dialog.append(node('p', label('demoRules')), form);
    dialog.showModal();
    tags.focus();
  }

  function savingsChart(savings) {
    const element = chart(label('byCategory'), label('distribution'));
    for (const reason of reasons) {
      const rows = savings.entries.filter((item) => item.reason === reason);
      if (!rows.length) continue;
      const amount = rows.reduce((sum, row) => sum + row.monthly, 0);
      element.append(
        bar(
          `${label(`category.${reason}`)} · ${rows.length}`,
          money(amount),
          savings.monthly ? (amount * 100) / savings.monthly : 0,
          () => navigate('savings', reason),
        ),
      );
    }
    if (!savings.entries.length)
      element.append(node('p', label('noOpportunities'), 'insight-note'));
    return element;
  }
  function ruleChart(governance) {
    const element = chart(label('byRule'), label('ruleHelp'));
    for (const rule of governance.rules) {
      const total = rule.passed + rule.failed;
      element.append(
        bar(label(rule.id), total ? `${rule.passed} / ${total}` : '—', rule.score ?? 0, () =>
          navigate('governance', rule.id),
        ),
      );
    }
    if (!governance.rules.length) element.append(node('p', label('noRules'), 'insight-note'));
    return element;
  }
  function resetDates() {
    selection.from = 1;
    selection.to = 0;
  }
  function recent(rows) {
    const list = node('div', '', 'panel insight-recent');
    const heading = node('div', '', 'demo-detail-heading');
    heading.append(
      node('h3', label('table.overview')),
      button(label('allChanges'), () => {
        resetDates();
        navigate('changes');
      }),
    );
    list.append(heading);
    for (const row of recentChanges(rows)) {
      const item = button('', () => showHistory(row.id), 'insight-event');
      item.append(
        node('strong', row.name),
        node('span', label(row.kind), 'tag'),
        node(
          'span',
          row.changes.map((change) => changeLabel(change, t)).join(', ') || row.resourceGroup,
        ),
        icon('chevron'),
      );
      list.append(item);
    }
    if (!rows.length) list.append(node('p', label('empty.changes'), 'insight-note'));
    return list;
  }
  function summary(result, view) {
    const { governance, savings, trend } = result;
    const metrics = node('div', '', 'metrics');
    const checks = governance.passed + governance.failed;
    const period = new Date(`${savings.month}-01T00:00:00Z`).toLocaleDateString(locale(), {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
    const score = metric(
      label('score'),
      governance.score === null ? '—' : `${governance.score}/100`,
      label('checks', { count: checks }),
      'score',
    );
    const monthly = metric(
      label('monthly'),
      money(savings.monthly),
      label('basedOn', { period }),
      'monthly',
      true,
    );
    const total = metric(
      label('changesDetected'),
      result.changes.length,
      `${date(result.runs[result.from].date)} → ${date(result.runs[result.to].date)}`,
      'changes',
      true,
    );
    const charts = node('div', '', 'charts');
    if (view === 'overview') {
      metrics.append(
        metric(
          label('resources'),
          trend.at(-1).resources,
          label('snapshotAt', { date: date(trend.at(-1).date) }),
          'resources',
        ),
        total,
        monthly,
        score,
      );
      charts.append(scoreChart(trend, label, date), savingsChart(savings));
    } else if (view === 'changes') {
      metrics.append(
        total,
        ...changeKinds.map((kind) =>
          metric(
            label(`${kind}Plural`),
            result.changes.filter((item) => item.kind === kind).length,
            '',
            kind,
          ),
        ),
      );
    } else if (view === 'savings') {
      metrics.classList.add('demo-cost-metrics');
      metrics.append(
        monthly,
        metric(
          label('yearly'),
          money(savings.monthly === null ? null : savings.monthly * 12),
          label('projection'),
          'yearly',
        ),
        metric(label('candidates'), savings.entries.length, label('demoPrices'), 'candidates'),
      );
      charts.append(
        savingsChart(savings),
        chart(label('costMonth'), `${label('basedOn', { period })}. ${label('savingsNote')}`),
      );
    } else {
      metrics.classList.add('demo-cost-metrics');
      metrics.append(
        score,
        metric(
          label('passed'),
          `${governance.passed} / ${checks}`,
          label('unknown') + `: ${governance.unknown}`,
          'passed',
        ),
        metric(
          label('failed'),
          governance.failed,
          label('affected', { count: new Set(governance.findings.map((item) => item.id)).size }),
          'failed',
        ),
      );
      charts.append(scoreChart(trend, label, date), ruleChart(governance));
    }
    panel.summary.replaceChildren(metrics);
    if (charts.childElementCount) panel.summary.append(charts);
    if (view === 'overview') panel.summary.append(recent(result.changes));
  }
  function renderTable(result, view) {
    const changesView = view === 'changes';
    const savingsView = view === 'savings';
    const [kind, categories] = {
      changes: ['kind', changeKinds],
      savings: ['reason', reasons],
      governance: ['rule', result.governance.rules.map((rule) => rule.id)],
    }[view];
    options(
      filters,
      [
        ['', state.language === 'es' ? 'Todos' : 'All'],
        ...categories.map((key) => [key, label(key)]),
      ],
      state.insightFilter,
      label(kind),
    );
    panel.clear.hidden = !state.query && !state.scope && !state.insightFilter;
    panel.search.placeholder = label('search');
    tableTitle.textContent = label(`table.${view}`);
    const columns = [
      {
        label: t('finops.resource'),
        cell: (row) => {
          const name = button(row.name, () => showHistory(row.id), 'demo-resource-name');
          name.setAttribute('aria-label', label('historyOf', { name: row.name }));
          const cell = node('div');
          cell.append(name, node('small', row.resourceGroup));
          return cell;
        },
      },
      { label: t('subscriptions.label'), cell: (row) => row.subscriptionName },
      { label: label(kind), cell: (row) => label(row[kind]) },
      changesView
        ? { label: label('difference'), cell: changes }
        : { label: label('action'), cell: (row) => recommendation(row, selection.rules, t) },
    ];
    if (savingsView) columns.push({ label: label('monthly'), cell: (row) => money(row.monthly) });
    const rows = entries(result);
    download.disabled = !rows.length;
    const empty =
      view === 'governance' && result.governance.score === null ? 'noChecks' : `empty.${view}`;
    table(panel, rows, columns, !state.query && !state.insightFilter ? label(empty) : undefined);
  }
  function update() {
    const view = state.insightView;
    const result = current();
    for (const [key, control] of viewsByName) {
      control.textContent = label(key);
      control.setAttribute('aria-pressed', String(key === view));
    }
    panel.title.textContent = `Insights · ${label(view)}`;
    panel.description.textContent = label(view === 'changes' ? 'compareHelp' : 'description');
    history.textContent = label('history');
    history.disabled = !result.resources.size;
    rules.textContent = label('rules');
    restore.textContent = label('restore');
    restore.hidden = selection.rules === DEFAULT_RULES;
    download.textContent = label('export');
    download.disabled = !result.comparable;
    panel.notice.hidden = restore.hidden;
    panel.notice.textContent = label('simulation');
    from.label.hidden = to.label.hidden = view !== 'changes';
    const dates = model.runs.map((run) => [String(run.id), date(run.date)]);
    options(to, dates.slice(0, -1), String(selection.to), label('to'));
    options(from, dates.slice(selection.to + 1), String(selection.from), label('from'));
    panel.resourcePanel.hidden = view === 'overview' || !result.comparable;
    if (!result.comparable) {
      panel.summary.replaceChildren(chart(label('noCoverage'), label('noCoverageHelp')));
      return;
    }
    summary(result, view);
    if (!panel.resourcePanel.hidden) renderTable(result, view);
  }
  return { panel, render: update, resetDates };
}

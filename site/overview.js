import { icon, node } from './demo-dom.js';
import { sumBy } from './assets/sumBy.js';

const palette = ['#38dcc1', '#52b7ff', '#b8a4ff', '#ffc56b', '#7594aa'];

// This overview and the detailed panels are fed by the same local dataset.
export function createOverview(root) {
  const tabs = [...root.querySelectorAll('[data-summary]')];
  const ring = root.querySelector('.ring');
  const metrics = root.querySelector('.overview-metrics');
  const groups = root.querySelector('.breakdown ul');
  const state = { selected: 0, language: document.documentElement.lang, records: null };

  function update() {
    const { selected, language, records } = state;
    if (!records) return;
    const es = language === 'es';
    const current = tabs[selected].dataset.summary;
    const finops = current === 'finops';
    const tags = current === 'tags';
    const count = new Intl.NumberFormat(language);
    const money = new Intl.NumberFormat(language, {
      style: 'currency',
      currency: 'EUR',
      maximumFractionDigits: 1,
      minimumFractionDigits: 1,
    });
    const format = (n) => (finops ? money.format(n / 100) : count.format(n));
    const tagged = records.filter((r) => r.tags && Object.keys(r.tags).length).length;
    const unknown = records.filter((r) => r.tags === null).length;
    const covered =
      records.length && !unknown ? Math.round((100 * tagged) / records.length) + '%' : '—';
    const entries = tags
      ? [
          [es ? 'Con etiquetas' : 'Tagged', tagged],
          [es ? 'Sin etiquetas' : 'Untagged', records.length - tagged - unknown],
          [es ? 'Sin datos' : 'Unknown', unknown],
        ].filter(([, n]) => n)
      : sumBy(
          records.map(({ provider, demoCostCents }) => ({
            provider,
            amount: finops ? demoCostCents : 1,
          })),
          'provider',
          'amount',
        );
    const total = entries.reduce((sum, [, n]) => sum + n, 0);
    const segments = entries.slice(0, 4);
    if (entries.length > 4)
      segments.push([es ? 'Otros' : 'Other', entries.slice(4).reduce((sum, [, n]) => sum + n, 0)]);

    tabs.forEach((tab, index) => tab.setAttribute('aria-pressed', String(index === selected)));
    const [label, title] = {
      inventory: es
        ? ['Recursos', 'Recursos por proveedor']
        : ['Resources', 'Resources by provider'],
      finops: es
        ? ['Coste de octubre', 'Coste por proveedor']
        : ['October cost', 'Cost by provider'],
      tags: es ? ['Cobertura', 'Recursos por etiquetado'] : ['Coverage', 'Resources by tag status'],
    }[current];
    ring.classList.toggle('money', finops);
    ring.replaceChildren(node('strong', tags ? covered : format(total)), node('span', label));
    root.querySelector('.breakdown h3').textContent = title;
    const slices = [];
    groups.replaceChildren();
    segments.reduce((start, [name, value], index) => {
      const share = total ? (value / total) * 100 : 0;
      const end = start + share;
      const gap = segments.length > 1 ? Math.min(0.55, share / 3) : 0;
      slices.push(
        palette[index] + ' ' + start + '% ' + (end - gap) + '%',
        'var(--ocean) ' + (end - gap) + '% ' + end + '%',
      );
      const line = node('li');
      line.style.setProperty('--tone', palette[index]);
      line.style.setProperty('--value', share + '%');
      const heading = node('div', '', 'group-line');
      heading.append(
        node(
          'span',
          name.replace(/^microsoft\./i, '').replace(/^./, (c) => c.toUpperCase()),
        ),
        node('strong', format(value)),
      );
      line.append(heading, node('div', '', 'group-scale'));
      groups.append(line);
      return end;
    }, 0);
    ring.style.setProperty(
      '--slices',
      slices.length ? 'conic-gradient(' + slices.join(',') + ')' : 'var(--edge)',
    );
    const distinct = (key) => count.format(new Set(records.map((r) => r[key])).size);
    const counters = [
      ['layers', distinct('subscriptionId'), es ? 'Suscripciones' : 'Subscriptions'],
      ['box', distinct('provider'), es ? 'Proveedores' : 'Providers'],
      ['tag', covered, es ? 'Etiquetados' : 'Tagged'],
    ];
    metrics.replaceChildren(
      ...counters.map(([symbol, value, title]) => {
        const metric = node('div');
        const heading = node('strong');
        heading.append(icon(symbol), value);
        metric.append(heading, node('small', title));
        return metric;
      }),
    );
  }
  function show(index) {
    state.selected = (index + tabs.length) % tabs.length;
    update();
  }
  tabs.forEach((button, index) => button.addEventListener('click', () => show(index)));
  root.querySelectorAll('.step-controls button').forEach((button, index) => {
    button.addEventListener('click', () => show(state.selected + (index ? 1 : -1)));
  });
  return {
    load(resources) {
      state.records = resources;
      update();
      for (const group of root.querySelectorAll(
        '.overview-options,.step-controls,.overview-metrics',
      ))
        group.hidden = false;
    },
    setLanguage(value) {
      state.language = value;
      update();
    },
    selected: () => tabs[state.selected].dataset.summary,
  };
}

export function setupNavigation() {
  const header = document.querySelector('.site-header');
  const links = [...header.querySelectorAll('.top-nav a')];
  const targets = links.map((link) => document.querySelector(link.hash));
  function highlight() {
    const active = Math.max(
      0,
      targets.findLastIndex((section) => section.getBoundingClientRect().top <= innerHeight * 0.32),
    );
    if (links[active].hasAttribute('aria-current')) return;
    for (const a of links) a.removeAttribute('aria-current');
    links[active].setAttribute('aria-current', 'location');
  }
  window.addEventListener('scroll', highlight, { passive: true });
  window.addEventListener('resize', highlight);
  highlight();
}

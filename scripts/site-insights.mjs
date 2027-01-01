import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { DEMO_DAYS, demoFrame } from './demo-history.mjs';
import { opportunities } from '../server/insights/opportunities.mjs';
import { changesBetween, resourceIndex } from '../src/core/insights/resources.js';
import { evaluateGovernance } from '../src/core/insights/governance.js';
import { DEFAULT_RULES } from '../src/core/insights/rules.js';
import { sampleCosts } from '../src/core/insights/savings.js';
import { records } from '../src/core/table/index.js';

// Keep the walkthrough reproducible after a new month or a Pages rebuild.
export const demoDate = new Date('2027-01-01T12:31:00.000Z');

export async function prepareInsights(assets, files, catalogs) {
  const folder = new URL('insights/', assets);
  for (const file of [
    'core/insights/resources.js',
    'core/insights/rules.js',
    'core/insights/governance.js',
    'core/insights/savings.js',
    'core/table/utils/columnLabel.js',
    'features/insights/export.js',
    'features/insights/presentation.js',
  ]) {
    const target = new URL(file, folder);
    await mkdir(new URL('.', target), { recursive: true });
    await copyFile(new URL(`../src/${file}`, import.meta.url), target);
  }
  const labels = {};
  for (const [locale, catalog] of Object.entries(catalogs)) {
    labels[locale] = Object.fromEntries(
      Object.entries(catalog).filter(([key]) =>
        /^(insights\.|table\.columns\.|table\.tagColumn$|subscriptions\.label$|finops\.resource(Group)?$|common\.close$)/.test(
          key,
        ),
      ),
    );
  }
  // Most rows are identical across days. Store each distinct header and row
  // once and keep only references in the twelve ordered, synthetic snapshots.
  const rows = [];
  const references = new Map();
  function reference(row) {
    const key = JSON.stringify(row);
    if (!references.has(key)) {
      references.set(key, rows.length);
      rows.push(row);
    }
    return references.get(key);
  }
  const current = resourceIndex(files);
  const subscriptions = records(files.subscriptions)
    .filter((row) => row.state === 'Enabled')
    .map(({ subscriptionId }) => ({ id: subscriptionId }));
  const scopes = new Set(subscriptions.map(({ id }) => id.toLowerCase()));
  const counts = { added: 0, modified: 0, removed: 0 };
  const runs = Array.from({ length: DEMO_DAYS }, (_, day) => {
    const snapshot = day
      ? demoFrame(day, demoDate)
      : { files, metadata: { generatedAt: demoDate.toISOString() } };
    if (day === 1) {
      for (const { kind } of changesBetween(resourceIndex(snapshot.files), current, scopes))
        counts[kind]++;
    }
    const reports = {};
    for (const [name, report] of Object.entries(snapshot.files)) {
      if (name !== 'aks-node-pools' && !report.headers.includes('id')) continue;
      reports[name] = { headers: reference(report.headers), rows: report.rows.map(reference) };
    }
    return { date: snapshot.metadata.generatedAt, reports };
  });
  const candidates = opportunities(current);
  const source = 'repository-demo-history';
  await writeFile(
    new URL('snapshots.json', folder),
    JSON.stringify({ source, labels, rows, runs, candidates }),
  );
  const costs = sampleCosts({ subscriptions, opportunities: candidates });
  return {
    cents: new Map(
      costs.rows.map(({ resourceId, amount }) => [resourceId, Math.round(amount * 100)]),
    ),
    summary: {
      counts,
      opportunities: candidates.length,
      score: evaluateGovernance(current, DEFAULT_RULES, false).score,
    },
  };
}

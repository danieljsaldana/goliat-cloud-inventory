import { buildDocument } from '../functions/src/inventory/build.mjs';
import { normalizeAzureSnapshot } from '../server/modules/azure/normalization/normalizeSnapshot.mjs';
import { createSeed } from '../server/seed/createSeed.mjs';
import { records } from '../src/core/table/utils/records.js';

// Keep the detailed service fixtures, but recompute their aggregates using the
// real collector contract. The original, single-snapshot seed stays unchanged.
const missingTags = [0, 7, 18, 14, 35, 40, 30, 52, 73, 68, 84, 100];
export const DEMO_DAYS = missingTags.length;

function recalculate(files, generatedAt) {
  const machines = new Map(records(files['virtual-machines']).map((vm) => [vm.id, vm]));
  const resources = records(files.resources).map((item) => {
    const vm = machines.get(item.id);
    return {
      ...item,
      tags: JSON.parse(item.tags_json),
      sku: { name: item.sku_name },
      properties: vm
        ? {
            hardwareProfile: { vmSize: vm.vmSize },
            storageProfile: { osDisk: { osType: vm.osType } },
            powerState: { code: vm.powerState },
          }
        : {},
    };
  });
  const groups = records(files['resource-groups']).map((row) => ({
    ...row,
    name: row.resourceGroup,
    tags: JSON.parse(row.tags_json),
  }));
  const keys = files.resources.headers
    .filter((key) => key.startsWith('tag_'))
    .map((key) => key.slice(4));
  const { snapshot } = buildDocument(
    { resources, groups, catalog: records(files.subscriptions) },
    keys,
    generatedAt,
  );
  const totals = normalizeAzureSnapshot(snapshot, generatedAt);
  for (const key of [
    'resource-totals',
    'resource-groups',
    'resource-types',
    'tags',
    'tags-by-subscription',
    'tag-keys',
    'tag-coverage',
    'resources-by-tag',
    'virtual-machine-summary',
  ])
    files[key] = totals.files[key];
}

export function demoFrame(daysAgo, now = new Date()) {
  const date = new Date(now.getTime() - daysAgo * 86400000).toISOString();
  const { files, metadata } = structuredClone(createSeed(date));
  const strip = new Set(
    records(files.resources)
      .filter((row) => row.tags_json.includes('"cost_center"'))
      .slice(0, missingTags[daysAgo])
      .map((row) => row.id),
  );
  for (const [report, file] of Object.entries(files)) {
    if (!file.headers.includes('id')) continue;
    const rows = records(file);
    for (const row of rows) {
      if (strip.has(row.id)) {
        const tags = JSON.parse(row.tags_json);
        delete tags.cost_center;
        row.tags_json = JSON.stringify(tags);
        row.tag_cost_center = '';
      }
      if (report === 'virtual-machines') {
        if (row.name === 'vm-demo-001') {
          row.vmSize = daysAgo ? 'Standard_D2s_v5' : 'Standard_D4s_v5';
          if (daysAgo > 4) row.vmSize = 'Standard_B2s';
        }
        if (row.name === 'vm-demo-004')
          row.powerState = daysAgo ? 'PowerState/running' : 'PowerState/stopped';
      }
      if (row.name === 'disk-demo' && daysAgo < 3) {
        row.diskState = 'Unattached';
        row.managedBy = '';
      }
      if (row.name === 'stexampledemo01' && daysAgo) {
        row.minimumTlsVersion = 'TLS1_2';
        row.allowBlobPublicAccess = 'false';
      }
    }
    function copy(template, name, properties) {
      const base = rows.find((item) => item.name === template);
      if (base)
        rows.push({ ...base, ...properties, name, id: base.id.slice(0, -template.length) + name });
    }
    copy('asp-demo-dev', 'asp-sandbox', { numberOfSites: '0' });
    if (daysAgo < 5)
      copy('disk-demo', 'disk-migration', {
        diskSizeGB: '256',
        diskState: 'Unattached',
        managedBy: '',
      });
    if (daysAgo === 0) {
      copy('vm-demo-001', 'vm-payments-api', { powerState: 'PowerState/running' });
      copy('vm-demo-002', 'vm-ingestion-dev', { powerState: 'PowerState/running' });
    } else {
      copy('vm-demo-003', 'vm-legacy-batch', { powerState: 'PowerState/deallocated' });
    }
    file.rows = rows.map((row) => file.headers.map((key) => row[key]));
  }
  recalculate(files, date);
  return {
    files,
    metadata: { ...metadata, resources: files.resources.rows.length, demoHistory: true },
  };
}

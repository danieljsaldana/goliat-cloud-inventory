import { records } from '../../src/core/table/utils/records.js';

const context = new Set([
  'id',
  'subscriptionId',
  'subscriptionName',
  'resourceGroup',
  'resourceProvider',
  'type',
  'name',
  'tags_json',
]);
const armLists = new Set(['networkInterfaces', 'subnetIds', 'privateLinkServiceIds']);
const armId = /^\/subscriptions\/[^/]+\//i;

function referenceList(value) {
  try {
    const items = JSON.parse(value);
    if (Array.isArray(items))
      return JSON.stringify(
        items.map((item) =>
          typeof item === 'string' && armId.test(item) ? item.toLowerCase() : item,
        ),
      );
  } catch {
    // Keep an unparseable legacy value visible in the comparison.
  }
  return value;
}

function readTags(value) {
  try {
    const tags = JSON.parse(value);
    if (!tags || typeof tags !== 'object' || Array.isArray(tags)) return null;
    return new Map(
      Object.entries(tags).map(([name, content]) => [
        name.toLowerCase(),
        { name, value: String(content ?? '') },
      ]),
    );
  } catch {
    return null;
  }
}

function addFields(fields, row) {
  for (const [column, value] of Object.entries(row)) {
    if (context.has(column) || column.startsWith('tag_')) continue;
    const key = column === 'sku_name' ? 'skuName' : column;
    if (!fields.get(key)) fields.set(key, String(value ?? ''));
  }
}

function addPools(index, file) {
  for (const { subscriptionId, resourceGroup, cluster, poolName, ...details } of records(file)) {
    if (!subscriptionId || !resourceGroup || !cluster || !poolName) continue;
    const id = `/subscriptions/${subscriptionId}/resourceGroups/${resourceGroup}/providers/Microsoft.ContainerService/managedClusters/${cluster}`;
    const resource = index.get(id.toLowerCase());
    if (!resource) continue;
    const fields = new Map();
    addFields(fields, details);
    fields.delete('location');
    resource.pools ??= new Map();
    resource.pools.set(poolName.toLowerCase(), { name: poolName, fields });
  }
}

// Resource Graph emits multiple reports per resource. Only the canonical catalogue
// determines membership; detail reports enrich it without creating extra resources.
export function resourceIndex(files) {
  const index = new Map();
  for (const row of records(files.resources)) {
    if (!row.id || !row.subscriptionId || !row.type) continue;
    const key = row.id.toLowerCase();
    const fields = new Map();
    addFields(fields, row);
    const { id, name, subscriptionId, subscriptionName, resourceGroup, type } = row;
    index.set(key, {
      info: { id, name, subscriptionId, subscriptionName, resourceGroup, type },
      fields,
      tags: readTags(row.tags_json),
    });
  }
  for (const [report, file] of Object.entries(files)) {
    if (report === 'resources' || !file.headers.includes('id')) continue;
    for (const row of records(file)) {
      const resource = index.get(row.id?.toLowerCase());
      if (resource) addFields(resource.fields, row);
    }
  }
  addPools(index, files['aks-node-pools']);
  return index;
}

function poolDifferences(before = new Map(), after = new Map()) {
  const changes = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const previous = before.get(key);
    const current = after.get(key);
    const pool = (current || previous).name;
    if (!previous || !current) {
      changes.push({
        pool,
        field: 'poolName',
        before: previous?.name ?? null,
        after: current?.name ?? null,
      });
      continue;
    }
    for (const [field, value] of current.fields) {
      const old = previous.fields.get(field);
      if (old !== undefined && old !== value)
        changes.push({ pool, field, before: old, after: value });
    }
  }
  return changes;
}

export function difference(before, after) {
  if (!before && !after) return null;
  if (!before || !after)
    return { ...(after || before).info, kind: after ? 'added' : 'removed', changes: [] };
  const changes = [];
  for (const [field, value] of after.fields) {
    const previous = before.fields.get(field);
    if (previous === undefined || previous === value) continue;
    // Azure can vary the casing of related ARM IDs (managedBy, subnetId, etc.).
    // Keep tag values and ordinary strings case-sensitive.
    if (armId.test(value) && previous.toLowerCase() === value.toLowerCase()) continue;
    if (armLists.has(field) && referenceList(previous) === referenceList(value)) continue;
    changes.push({ field, before: previous, after: value });
  }
  if (before.pools || after.pools) changes.push(...poolDifferences(before.pools, after.pools));
  if (before.tags && after.tags) {
    const keys = new Set([...before.tags.keys(), ...after.tags.keys()]);
    for (const key of keys) {
      const previous = before.tags.get(key);
      const current = after.tags.get(key);
      if (previous?.value !== current?.value)
        changes.push({
          field: `tag_${(current || previous).name}`,
          before: previous?.value ?? null,
          after: current?.value ?? null,
        });
    }
  }
  return changes.length ? { ...after.info, kind: 'modified', changes } : null;
}

export function changesBetween(before, after, commonScopes) {
  if (!before || !commonScopes.size) return [];
  const changes = [];
  for (const key of new Set([...after.keys(), ...before.keys()])) {
    const current = after.get(key);
    const previous = before.get(key);
    if (!commonScopes.has((current || previous).info.subscriptionId.toLowerCase())) continue;
    const change = difference(previous, current);
    if (change) changes.push(change);
  }
  return changes;
}

// Shared by the PostgreSQL analysis and the static, synthetic Pages demo.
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
const networkKinds = {
  subnets: 'subnet',
  securityrules: 'securityRule',
  defaultsecurityrules: 'defaultSecurityRule',
};
const networkParents = {
  subnets: 'microsoft.network/virtualnetworks',
  'network-security-rules': 'microsoft.network/networksecuritygroups',
};
const poolIdentity = ['subscriptionId', 'resourceGroup', 'cluster', 'poolName'];

// An identifiable report with zero matching rows is evidence of an empty
// collection. A missing report or identity column tells us nothing about it.
function childCoverage(files) {
  const covered = new Set();
  for (const [report, type] of Object.entries(networkParents)) {
    if (files[report]?.headers.includes('id')) covered.add(type);
  }
  const pools = files['aks-node-pools'];
  if (pools && poolIdentity.every((name) => pools.headers.includes(name)))
    covered.add('microsoft.containerservice/managedclusters');
  return covered;
}

function referenceList(value) {
  try {
    const items = JSON.parse(value);
    if (!Array.isArray(items)) return value;
    const isReference = (item) => typeof item === 'string' && armId.test(item);
    const normalized = items.map((item) => (isReference(item) ? item.toLowerCase() : item));
    // A case-sensitive sort at import can reorder the same ARM references.
    // Preserve duplicates and the positions of unknown values in legacy lists.
    if (items.every(isReference)) normalized.sort();
    return JSON.stringify(normalized);
  } catch {
    // Keep an unparseable legacy value visible in the comparison.
    return value;
  }
}

export function readTags(value) {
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

// Resolve columns once per report. At inventory scale, materializing a second
// copy of every row as an object just to discard its tag columns is expensive.
function layout(headers, omit = []) {
  const columns = Object.fromEntries(headers.map((name, index) => [name, index]));
  const fields = Object.entries(columns)
    .filter(([name]) => !context.has(name) && !name.startsWith('tag_') && !omit.includes(name))
    .map(([name, index]) => [name === 'sku_name' ? 'skuName' : name, index]);
  function addFields(target, row) {
    for (const [key, index] of fields) {
      if (!target.get(key)) target.set(key, String(row[index] ?? ''));
    }
  }
  return { columns, addFields };
}

function addPools(index, file) {
  if (!file) return;
  const { columns, addFields } = layout(file.headers, ['cluster', 'poolName', 'location']);
  for (const row of file.rows) {
    const subscriptionId = row[columns.subscriptionId];
    const resourceGroup = row[columns.resourceGroup];
    const cluster = row[columns.cluster];
    const poolName = row[columns.poolName];
    if (!subscriptionId || !resourceGroup || !cluster || !poolName) continue;
    const id = `/subscriptions/${subscriptionId}/resourceGroups/${resourceGroup}/providers/Microsoft.ContainerService/managedClusters/${cluster}`;
    const resource = index.get(id.toLowerCase());
    if (!resource?.children) continue;
    const fields = new Map();
    addFields(fields, row);
    resource.children.set(poolName.toLowerCase(), { kind: 'pool', name: poolName, fields });
  }
}

// Network child IDs include the full parent path. A name alone would merge
// identically named rules in different groups, or a default and a custom rule.
function addNetworkChildren(index, report, file) {
  const { columns, addFields } = layout(file.headers, [
    'location',
    'virtualNetwork',
    'networkSecurityGroup',
    'ruleType',
  ]);
  const subnet = report === 'subnets';
  const type = networkParents[report];
  for (const row of file.rows) {
    const id = row[columns.id];
    const match = /^(.*)\/(subnets|securityRules|defaultSecurityRules)\/([^/]+)$/i.exec(id);
    if (!match) continue;
    const path = match[2].toLowerCase();
    if (subnet !== (path === 'subnets')) continue;
    const parent = index.get(match[1].toLowerCase());
    if (!parent?.children || parent.info.type.toLowerCase() !== type) continue;
    const scope = row[columns.subscriptionId];
    if (scope && scope.toLowerCase() !== parent.info.subscriptionId.toLowerCase()) continue;
    const kind = networkKinds[path];
    const fields = new Map();
    addFields(fields, row);
    parent.children.set(id.toLowerCase(), { kind, name: row[columns.name] || match[3], fields });
  }
}

// Resource Graph emits multiple reports per resource. Only the canonical catalogue
// determines membership; detail reports enrich it without creating extra resources.
export function resourceIndex(files, { diskOwnershipCollected = true } = {}) {
  const index = new Map();
  if (!files.resources) return index;
  const covered = childCoverage(files);
  // An empty legacy managedBy cell meant "not queried". Leave the field
  // absent so differences only compare ownership when both dates cover it.
  const omit = diskOwnershipCollected ? [] : ['managedBy'];
  const { columns, addFields } = layout(files.resources.headers, omit);
  for (const row of files.resources.rows) {
    const id = row[columns.id];
    const subscriptionId = row[columns.subscriptionId];
    const type = row[columns.type];
    if (!id || !subscriptionId || !type) continue;
    const fields = new Map();
    addFields(fields, row);
    index.set(id.toLowerCase(), {
      info: {
        id,
        name: row[columns.name],
        subscriptionId,
        subscriptionName: row[columns.subscriptionName],
        resourceGroup: row[columns.resourceGroup],
        type,
      },
      fields,
      children: covered.size && covered.has(type.toLowerCase()) ? new Map() : undefined,
      // Keep the original text. Savings does not need tags, and the other
      // views can parse them one resource at a time instead of retaining a
      // second representation of every tag across two full inventories.
      tagsJson: row[columns.tags_json],
    });
  }
  for (const [report, file] of Object.entries(files)) {
    if (report === 'resources' || !file.headers.includes('id')) continue;
    if (report === 'subnets' || report === 'network-security-rules') {
      addNetworkChildren(index, report, file);
      continue;
    }
    const detail = layout(file.headers, omit);
    for (const row of file.rows) {
      const resource = index.get(row[detail.columns.id]?.toLowerCase());
      if (resource) detail.addFields(resource.fields, row);
    }
  }
  addPools(index, files['aks-node-pools']);
  return index;
}

function compareFields(changes, before, after, identity) {
  for (const [field, value] of after) {
    const previous = before.get(field);
    if (previous === undefined || previous === value) continue;
    // Azure can vary the casing of related ARM IDs (managedBy, subnetId, etc.).
    // Keep tag values and ordinary strings case-sensitive.
    if (armId.test(value) && previous.toLowerCase() === value.toLowerCase()) continue;
    if (armLists.has(field) && referenceList(previous) === referenceList(value)) continue;
    changes.push({ ...identity, field, before: previous, after: value });
  }
}

function compareChildren(changes, before, after) {
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const previous = before.get(key);
    const current = after.get(key);
    const { kind, name } = current || previous;
    const identity = kind === 'pool' ? { pool: name } : { child: { kind, name } };
    if (!previous || !current) {
      changes.push({
        ...identity,
        field: kind === 'pool' ? 'poolName' : 'name',
        before: previous?.name ?? null,
        after: current?.name ?? null,
      });
      continue;
    }
    compareFields(changes, previous.fields, current.fields, identity);
  }
}

export function difference(before, after) {
  if (!before && !after) return null;
  if (!before || !after)
    return { ...(after || before).info, kind: after ? 'added' : 'removed', changes: [] };
  const changes = [];
  compareFields(changes, before.fields, after.fields);
  if (before.children && after.children) compareChildren(changes, before.children, after.children);
  if (before.tagsJson !== after.tagsJson) {
    const oldTags = readTags(before.tagsJson);
    const newTags = readTags(after.tagsJson);
    if (oldTags && newTags) {
      for (const key of new Set([...oldTags.keys(), ...newTags.keys()])) {
        const previous = oldTags.get(key);
        const current = newTags.get(key);
        if (previous?.value !== current?.value)
          changes.push({
            field: `tag_${(current || previous).name}`,
            before: previous?.value ?? null,
            after: current?.value ?? null,
          });
      }
    }
  }
  return changes.length ? { ...after.info, kind: 'modified', changes } : null;
}

export function changesBetween(before, after, commonScopes) {
  if (!before || !commonScopes.size) return [];
  const changes = [];
  for (const [key, current] of after) {
    if (!commonScopes.has(current.info.subscriptionId.toLowerCase())) continue;
    const change = difference(before.get(key), current);
    if (change) changes.push(change);
  }
  for (const [key, previous] of before) {
    if (!after.has(key) && commonScopes.has(previous.info.subscriptionId.toLowerCase()))
      changes.push(difference(previous, null));
  }
  return changes;
}

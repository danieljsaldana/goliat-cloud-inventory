import { records } from '../../src/core/table/utils/records.js';
import { SEED_SOURCE } from '../seed/constants.mjs';
import { resourceIndex } from './resources.mjs';

const HISTORY_LIMIT = 90;

// Scope history to the active feed. Old demos, other storage accounts and subscriptions
// no longer in scope must not appear when the deployment is repointed.
export async function readCatalog(db) {
  const { rows } = await db.query(
    `WITH head AS (
       SELECT r.* FROM inventory_heads h JOIN inventory_runs r ON r.id = h.run_id
       WHERE h.provider = 'azure'
     ), recent AS (
       SELECT r.id, r.generated_at, r.created_at, r.metadata->>'source' AS source, r.id = h.id AS active
       FROM inventory_runs r CROSS JOIN head h
       WHERE r.provider = h.provider AND r.generated_at <= h.generated_at
         AND r.metadata->>'source' IS NOT DISTINCT FROM h.metadata->>'source'
         AND (r.metadata->'storage'->>'accountUrl') IS NOT DISTINCT FROM (h.metadata->'storage'->>'accountUrl')
         AND (r.metadata->'storage'->>'container') IS NOT DISTINCT FROM (h.metadata->'storage'->>'container')
         AND (r.metadata->'storage'->>'blob') IS NOT DISTINCT FROM (h.metadata->'storage'->>'blob')
         AND r.metadata->>'complete' = 'true'
         AND EXISTS (SELECT 1 FROM inventory_reports WHERE run_id = r.id AND report_id = 'resources')
       ORDER BY active DESC, r.generated_at DESC, r.created_at DESC, r.id DESC LIMIT $1
     )
     SELECT r.id, r.generated_at, r.active, r.source, p.headers, i.payload
     FROM recent r JOIN inventory_reports p ON p.run_id = r.id AND p.report_id = 'subscriptions'
     JOIN inventory_rows i ON i.run_id = p.run_id AND i.report_id = p.report_id
     ORDER BY r.active DESC, r.generated_at DESC, r.created_at DESC, r.id DESC, i.row_index`,
    [HISTORY_LIMIT],
  );
  if (!rows[0]?.active) return { runs: [], subscriptions: [], demo: false };
  const result = new Map();
  const subscriptions = [];
  const allowed = new Map();
  for (const row of rows) {
    const [item] = records({ headers: row.headers, rows: [row.payload] });
    if (!item.subscriptionId) continue;
    const scope = item.subscriptionId.toLowerCase();
    const tenant = item.tenantId?.toLowerCase() || '';
    // collectAzure only visits Enabled subscriptions. A catalogue entry for any
    // other state (including Warned and PastDue) is not an empty inventory.
    const available = item.state === 'Enabled';
    if (row.active) {
      subscriptions.push({
        id: item.subscriptionId,
        name: item.subscriptionName || item.subscriptionId,
        available,
      });
      if (available) allowed.set(scope, tenant);
    }
    // Never expose an older run (even its date) if its entire scope has left the feed.
    if (!row.active && (!tenant || allowed.get(scope) !== tenant)) continue;
    // Keep gaps in an authorized subscription's history, even if it is the only one.
    if (!result.has(row.id))
      result.set(row.id, { id: row.id, date: row.generated_at.toISOString(), scopes: new Map() });
    if (available) result.get(row.id).scopes.set(scope, item.subscriptionId);
  }
  return { runs: [...result.values()], subscriptions, demo: rows[0].source === SEED_SOURCE };
}

export async function readFrame(db, run, scope, full) {
  const scopes = scope ? [run.scopes.get(scope)].filter(Boolean) : [...run.scopes.values()];
  if (!scopes.length) return new Map();
  // Only the two comparison snapshots need all detail reports. Other points on the
  // trend use the catalogue plus the two services with security checks.
  const { rows } = await db.query(
    `SELECT r.report_id, p.headers, json_agg(r.payload ORDER BY r.row_index) AS items
     FROM inventory_rows r JOIN inventory_reports p USING (run_id,report_id)
     WHERE r.run_id = $1 AND r.scope_id = ANY ($2::varchar[])
       AND (p.headers ? 'id' OR r.report_id = 'aks-node-pools')
       AND ($3::boolean OR r.report_id IN ('resources','storage-accounts','web-apps'))
     GROUP BY r.report_id, p.headers ORDER BY r.report_id`,
    [run.id, scopes, full],
  );
  return resourceIndex(
    Object.fromEntries(
      rows.map((row) => [row.report_id, { headers: row.headers, rows: row.items }]),
    ),
  );
}

// The collector puts ARM IDs last, after any variable tag columns. Use the
// expression indexes built by db:init, keeping a fallback for older layouts.
export async function readResourceFrames(db, runs, scope, resourceId) {
  const valid = runs.filter((run) => run.scopes.has(scope));
  const cluster =
    /^\/subscriptions\/[^/]+\/resourcegroups\/([^/]+)\/providers\/microsoft\.containerservice\/managedclusters\/([^/]+)$/i.exec(
      resourceId,
    );
  const { rows } = await db.query(
    `WITH legacy AS MATERIALIZED (
       SELECT run_id, report_id, headers,
         array_position(ARRAY(SELECT jsonb_array_elements_text(headers)), 'id') - 1 AS col
       FROM inventory_reports
       WHERE run_id = ANY($1::uuid[]) AND headers ? 'id' AND headers->>-1 <> 'id'
     )
     SELECT r.run_id, r.report_id, p.headers, r.payload, r.row_index
     FROM inventory_rows r JOIN inventory_reports p USING (run_id, report_id)
     WHERE r.run_id = ANY($1::uuid[]) AND r.scope_id = ANY($2::varchar[])
       AND p.headers->>-1 = 'id' AND r.payload->>-1 ILIKE '/subscriptions/%'
       AND lower(r.payload->>-1) = lower($3)
     UNION ALL
     SELECT r.run_id, r.report_id, p.headers, r.payload, r.row_index
     FROM inventory_rows r JOIN inventory_reports p USING (run_id, report_id)
     WHERE r.run_id = ANY($1::uuid[]) AND r.scope_id = ANY($2::varchar[])
       AND r.report_id = 'aks-node-pools'
       AND lower(r.payload->>2) = lower($4) AND lower(r.payload->>3) = lower($5)
     UNION ALL
     SELECT p.run_id, p.report_id, p.headers, r.payload, r.row_index
     FROM legacy p CROSS JOIN LATERAL (
       SELECT payload, row_index FROM inventory_rows
       WHERE run_id = p.run_id AND report_id = p.report_id
         AND scope_id = ANY($2::varchar[]) AND lower(payload->>p.col) = lower($3)
       -- Keep the fallback scoped to each legacy report, even in a mixed database.
       OFFSET 0
     ) r
     ORDER BY report_id, row_index`,
    [
      valid.map((run) => run.id),
      [...new Set(valid.map((run) => run.scopes.get(scope)))],
      resourceId,
      cluster?.[1] ?? null,
      cluster?.[2] ?? null,
    ],
  );
  const files = new Map();
  for (const row of rows) {
    if (!files.has(row.run_id)) files.set(row.run_id, {});
    const reports = files.get(row.run_id);
    reports[row.report_id] ??= { headers: row.headers, rows: [] };
    reports[row.report_id].rows.push(row.payload);
  }
  const frames = new Map();
  for (const [id, reports] of files) {
    const resource = resourceIndex(reports).get(resourceId.toLowerCase());
    if (resource) frames.set(id, resource);
  }
  return frames;
}

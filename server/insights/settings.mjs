import { DEFAULT_RULES, parseRules } from '../../src/core/insights/rules.js';
import { getPool } from '../db.mjs';

export async function readRules(db = getPool()) {
  const {
    rows: [schema],
  } = await db.query("SELECT to_regclass('insight_rules') AS name");
  if (!schema.name) return { rules: DEFAULT_RULES, version: 0, configured: false };
  const {
    rows: [row],
  } = await db.query('SELECT rules, version FROM insight_rules WHERE singleton');
  const rules = row ? parseRules(row.rules) : DEFAULT_RULES;
  if (!rules) throw new Error('invalid_stored_rules');
  return { rules, version: row?.version ?? 0, configured: true };
}

export async function storeRules(rules, version, db = getPool()) {
  // The initial insert and subsequent version checks are atomic across replicas.
  const result =
    version === 0
      ? await db.query(
          `INSERT INTO insight_rules (version, rules) VALUES (1, $1)
         ON CONFLICT DO NOTHING RETURNING version`,
          [rules],
        )
      : await db.query(
          `UPDATE insight_rules SET rules = $1, version = version + 1, updated_at = CURRENT_TIMESTAMP
         WHERE singleton AND version = $2 RETURNING version`,
          [rules, version],
        );
  return result.rows[0] || null;
}

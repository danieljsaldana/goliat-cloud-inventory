CREATE TABLE IF NOT EXISTS insight_rules (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  version INTEGER NOT NULL CHECK (version > 0),
  rules JSONB NOT NULL CHECK (jsonb_typeof(rules) = 'object'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- PostgreSQL indexes existing and future rows without rewriting the inventory.
-- A hash index accepts long ARM IDs and rechecks equality on the original value.
CREATE INDEX IF NOT EXISTS inventory_rows_arm_id
  ON inventory_rows USING hash (lower(payload->>-1))
  WHERE payload->>-1 ILIKE '/subscriptions/%';

-- AKS pools have no ARM column: group and cluster occupy positions 2 and 3.
CREATE INDEX IF NOT EXISTS inventory_rows_aks_cluster
  ON inventory_rows (lower(payload->>2), lower(payload->>3), scope_id, run_id)
  WHERE report_id = 'aks-node-pools';

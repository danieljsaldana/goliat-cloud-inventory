CREATE TABLE IF NOT EXISTS insight_rules (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  version INTEGER NOT NULL CHECK (version > 0),
  rules JSONB NOT NULL CHECK (jsonb_typeof(rules) = 'object'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- initializeInsights holds the schema advisory lock. Even CREATE INDEX IF NOT
-- EXISTS takes a SHARE lock, so skip the statement entirely on repeated init.
DO $indexes$
DECLARE
  ns regnamespace := (SELECT relnamespace FROM pg_class WHERE oid = 'inventory_rows'::regclass);
BEGIN
  -- A hash index accepts long ARM IDs and rechecks equality on the original value.
  IF to_regclass(ns || '.inventory_rows_arm_id') IS NULL THEN
    CREATE INDEX inventory_rows_arm_id
      ON inventory_rows USING hash (lower(payload->>-1))
      WHERE payload->>-1 ILIKE '/subscriptions/%';
  END IF;

  -- AKS pools have no ARM column: group and cluster occupy positions 2 and 3.
  IF to_regclass(ns || '.inventory_rows_aks_cluster') IS NULL THEN
    CREATE INDEX inventory_rows_aks_cluster
      ON inventory_rows (lower(payload->>2), lower(payload->>3), scope_id, run_id)
      WHERE report_id = 'aks-node-pools';
  END IF;

  -- The last two ARM segments identify a subnet or a security rule.
  IF to_regclass(ns || '.inventory_rows_network_parent') IS NULL THEN
    CREATE INDEX inventory_rows_network_parent
      ON inventory_rows USING hash (lower(regexp_replace(payload->>-1, '/[^/]+/[^/]+$', '')))
      WHERE report_id IN ('subnets', 'network-security-rules');
  END IF;
END
$indexes$;

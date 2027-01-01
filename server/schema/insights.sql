CREATE TABLE IF NOT EXISTS insight_rules (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  version INTEGER NOT NULL CHECK (version > 0),
  rules JSONB NOT NULL CHECK (jsonb_typeof(rules) = 'object'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

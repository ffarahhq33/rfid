CREATE TABLE IF NOT EXISTS station2_scan_session (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  batch_id UUID REFERENCES station2_dispatch_batches(batch_id),
  state VARCHAR(12) NOT NULL DEFAULT 'IDLE'
    CHECK (state IN ('IDLE', 'ACTIVE', 'PAUSED')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (state = 'IDLE' AND batch_id IS NULL)
    OR
    (state IN ('ACTIVE', 'PAUSED') AND batch_id IS NOT NULL)
  )
);

INSERT INTO station2_scan_session (id, state)
VALUES (1, 'IDLE')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS station2_auto_events (
  id BIGSERIAL PRIMARY KEY,
  batch_id UUID,
  epc VARCHAR(64) NOT NULL,
  roll_id BIGINT,
  rssi INTEGER,
  result VARCHAR(32) NOT NULL,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_s2_auto_events_time
  ON station2_auto_events (created_at DESC);

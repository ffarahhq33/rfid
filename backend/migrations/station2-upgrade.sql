CREATE TABLE IF NOT EXISTS station2_scan_history (
  id BIGSERIAL PRIMARY KEY,
  epc VARCHAR(64) NOT NULL,
  rssi INTEGER,
  source VARCHAR(32) NOT NULL DEFAULT 'RFID_READER',
  http_status INTEGER NOT NULL,
  result VARCHAR(24) NOT NULL,
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_s2_scan_epc_time
  ON station2_scan_history (epc, scanned_at DESC);

CREATE INDEX IF NOT EXISTS idx_s2_scan_time
  ON station2_scan_history (scanned_at DESC);

CREATE TABLE IF NOT EXISTS station2_dispatch_batches (
  batch_id UUID PRIMARY KEY,
  destination VARCHAR(40) NOT NULL DEFAULT 'SDY',
  vehicle_no VARCHAR(80),
  expected_qty INTEGER NOT NULL CHECK (expected_qty > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'PREPARING'
    CHECK (status IN ('PREPARING', 'CANCELLED', 'DISPATCHED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  dispatched_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS station2_dispatch_batch_rolls (
  batch_id UUID NOT NULL
    REFERENCES station2_dispatch_batches(batch_id),
  roll_id BIGINT NOT NULL REFERENCES rolls(roll_id),
  epc VARCHAR(64) NOT NULL,
  rssi INTEGER NOT NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (batch_id, roll_id),
  UNIQUE (batch_id, epc)
);

CREATE TABLE IF NOT EXISTS station2_dispatch_movements (
  movement_id BIGSERIAL PRIMARY KEY,
  batch_id UUID NOT NULL
    REFERENCES station2_dispatch_batches(batch_id),
  roll_id BIGINT NOT NULL REFERENCES rolls(roll_id),
  epc VARCHAR(64) NOT NULL,
  from_station INTEGER NOT NULL DEFAULT 2,
  to_station INTEGER NOT NULL DEFAULT 3,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (batch_id, roll_id)
);

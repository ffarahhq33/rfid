-- STATION 2 - OPEN-ENDED LOADING
-- Existing fixed-quantity batches remain unchanged.

-- Allow batches without a predetermined roll quantity.
ALTER TABLE station2_dispatch_batches
  ALTER COLUMN expected_qty DROP NOT NULL;

-- NULL means open-ended.
-- Positive numbers retain fixed-quantity behavior.
-- Existing expected_qty > 0 CHECK remains in place.

-- Introduce READY for batches that have finished loading.
ALTER TABLE station2_dispatch_batches
  DROP CONSTRAINT station2_dispatch_batches_status_check;

ALTER TABLE station2_dispatch_batches
  ADD CONSTRAINT station2_dispatch_batches_status_check
  CHECK (
    status IN (
      'PREPARING',
      'READY',
      'CANCELLED',
      'DISPATCHED'
    )
  );

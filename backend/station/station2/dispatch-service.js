const crypto = require("crypto");

const ACTIVE_SHIPMENTS = [
  "PREPARING",
  "IN_TRANSIT",
  "PARTIALLY_RECEIVED"
];

async function dispatchStation2Batch(pool, batchId) {
  // Production dispatch is disabled by default.
  if (process.env.STATION2_DISPATCH_ENABLED !== "true") {
    throw new Error("STATION2_DISPATCH_LOCKED");
  }

  if (!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/.test(
    String(batchId || "").toLowerCase()
  )) {
    throw new Error("INVALID_BATCH_ID");
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    await client.query(
      "SET LOCAL lock_timeout = '5000ms'"
    );

    // Serialize dispatch against automatic RFID collection.
    // Lock the session first, matching collector lock order.
    const sessionLock = await client.query(`
      SELECT batch_id, state
      FROM station2_scan_session
      WHERE id = 1
      FOR UPDATE
    `);

    if (
      sessionLock.rows[0]?.batch_id === batchId &&
      sessionLock.rows[0]?.state !== "IDLE"
    ) {
      throw new Error("SCANNING_STILL_ACTIVE");
    }

    // Lock the preparation batch.
    const batchResult = await client.query(`
      SELECT batch_id, destination, vehicle_no,
             expected_qty, status
      FROM station2_dispatch_batches
      WHERE batch_id = $1
      FOR UPDATE
    `, [batchId]);

    if (batchResult.rowCount !== 1) {
      throw new Error("BATCH_NOT_FOUND");
    }

    const batch = batchResult.rows[0];

    if (batch.status !== "READY") {
      throw new Error("BATCH_ALREADY_PROCESSED");
    }

    if (batch.destination !== "SDY") {
      throw new Error("INVALID_DESTINATION");
    }

    // Do not dispatch while this batch is actively scanning.
    const session = await client.query(`
      SELECT state
      FROM station2_scan_session
      WHERE batch_id = $1 AND state = 'ACTIVE'
      LIMIT 1
    `, [batchId]);

    if (session.rowCount > 0) {
      throw new Error("SCANNING_STILL_ACTIVE");
    }

    // Lock rolls in a consistent order.
    const result = await client.query(`
      SELECT
        r.roll_id,
        r.roll_code,
        r.status,
        r.current_station,
        r.current_location_id,
        sl.site,
        sl.active,
        br.epc
      FROM station2_dispatch_batch_rolls br
      JOIN rolls r ON r.roll_id = br.roll_id
      LEFT JOIN storage_locations sl
        ON sl.location_id = r.current_location_id
      WHERE br.batch_id = $1
      ORDER BY r.roll_id
      FOR UPDATE OF r
    `, [batchId]);

    const rolls = result.rows;

    if (
      !rolls.length ||
      (batch.expected_qty != null && rolls.length !== batch.expected_qty)
    ) {
      throw new Error("BATCH_QUANTITY_MISMATCH");
    }

    // Validate eligibility and active shipment assignments.
    for (const roll of rolls) {
      if (
        roll.status !== "PK_STORED" ||
        Number(roll.current_station) !== 1 ||
        roll.site !== "PK" ||
        roll.active !== true
      ) {
        throw new Error(
          `ROLL_NOT_ELIGIBLE:${roll.roll_code}`
        );
      }

      const tag = await client.query(`
        SELECT 1
        FROM tag_assignments
        WHERE roll_id = $1
          AND epc = $2
          AND released_at IS NULL
        LIMIT 1
      `, [roll.roll_id, roll.epc]);

      if (!tag.rowCount) {
        throw new Error(
          `RFID_ASSIGNMENT_INVALID:${roll.roll_code}`
        );
      }

      const existing = await client.query(`
        SELECT s.shipment_id
        FROM shipment_rolls sr
        JOIN shipments s
          ON s.shipment_id = sr.shipment_id
        WHERE sr.roll_id = $1
          AND s.status = ANY($2::varchar[])
        LIMIT 1
      `, [roll.roll_id, ACTIVE_SHIPMENTS]);

      if (existing.rowCount > 0) {
        throw new Error(
          `ROLL_ALREADY_IN_SHIPMENT:${roll.roll_code}`
        );
      }
    }

    const shipmentCode =
      "RF-PK-" +
      crypto.randomUUID().replace(/-/g, "").toUpperCase();

    // Create shared shipment.
    const shipmentResult = await client.query(`
      INSERT INTO shipments (
        shipment_code,
        origin_site,
        destination_site,
        status,
        vehicle_no,
        dispatched_at
      )
      VALUES ($1, 'PK', 'SDY', 'IN_TRANSIT', $2, NOW())
      RETURNING shipment_id, shipment_code
    `, [shipmentCode, batch.vehicle_no]);

    const shipment = shipmentResult.rows[0];

    // Associate rolls with shipment.
    const shipmentRolls = await client.query(`
      INSERT INTO shipment_rolls (
        shipment_id, roll_id, scanned_out_at
      )
      SELECT $1, roll_id, NOW()
      FROM station2_dispatch_batch_rolls
      WHERE batch_id = $2
    `, [shipment.shipment_id, batchId]);

    if (shipmentRolls.rowCount !== rolls.length) {
      throw new Error("SHIPMENT_ROLL_COUNT_MISMATCH");
    }

    // Save immutable roll event history.
    await client.query(`
      INSERT INTO roll_events (
        roll_id,
        station_id,
        shipment_id,
        event_type,
        action_label,
        reference_code,
        site
      )
      SELECT
        roll_id,
        2,
        $1,
        'DISPATCHED',
        'Dispatched from PK to SDY',
        $2,
        'PK'
      FROM station2_dispatch_batch_rolls
      WHERE batch_id = $3
    `, [shipment.shipment_id, shipmentCode, batchId]);

    // Record station movement.
    await client.query(`
      INSERT INTO station2_dispatch_movements (
        batch_id,
        roll_id,
        epc,
        from_station,
        to_station
      )
      SELECT batch_id, roll_id, epc, 2, 3
      FROM station2_dispatch_batch_rolls
      WHERE batch_id = $1
    `, [batchId]);

    // Update roll status.
    const changed = await client.query(`
      UPDATE rolls
      SET
        status = 'IN_TRANSIT',
        current_station = 2,
        current_location_id = NULL,
        updated_at = NOW()
      WHERE roll_id = ANY($1::bigint[])
        AND status = 'PK_STORED'
      RETURNING roll_id
    `, [rolls.map(r => r.roll_id)]);

    if (changed.rowCount !== rolls.length) {
      throw new Error("ROLL_UPDATE_MISMATCH");
    }

    // Complete preparation batch.
    const completed = await client.query(`
      UPDATE station2_dispatch_batches
      SET
        status = 'DISPATCHED',
        dispatched_at = NOW()
      WHERE batch_id = $1
        AND status = 'READY'
      RETURNING batch_id
    `, [batchId]);

    if (completed.rowCount !== 1) {
      throw new Error("BATCH_UPDATE_FAILED");
    }

    await client.query("COMMIT");
    transactionStarted = false;

    return {
      success: true,
      shipmentId: shipment.shipment_id,
      shipmentCode: shipment.shipment_code,
      batchId,
      rollCount: rolls.length,
      status: "IN_TRANSIT"
    };

  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK").catch(() => {});
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { dispatchStation2Batch };

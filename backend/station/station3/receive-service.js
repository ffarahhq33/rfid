"use strict";

async function receiveRoll(pool, { epc }) {

  const tag = String(epc || "").trim().toUpperCase();

  if (!/^(?:[0-9A-F]{2}){2,64}$/.test(tag)) {
    throw new Error("INVALID_EPC");
  }

  if (process.env.STATION3_RECEIVING_ENABLED !== "true") {
    throw new Error("STATION3_RECEIVING_DISABLED");
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query(
      "SET LOCAL lock_timeout = '5000ms'"
    );

    // Prevent receiving into an unapproved database.
    const db = await client.query(
      "SELECT current_database() AS name"
    );

    if (
      !process.env.STATION3_ALLOWED_DATABASE ||
      db.rows[0].name !==
        process.env.STATION3_ALLOWED_DATABASE
    ) {
      throw new Error("DATABASE_NOT_APPROVED");
    }

    // Retrieve and lock the original roll.
    const found = await client.query(`
      SELECT
        r.roll_id,
        r.roll_code,
        r.model_code,
        r.lot_no,
        r.length_m,
        r.weight_kg,
        r.date_of_birth,
        r.registered_at,
        r.status,
        r.current_station
      FROM rolls r
      JOIN tag_assignments ta
        ON ta.roll_id = r.roll_id
      WHERE ta.epc = $1
        AND ta.released_at IS NULL
      FOR UPDATE OF r
    `, [tag]);

    if (found.rowCount !== 1) {
      throw new Error("RFID_ASSIGNMENT_INVALID");
    }

    const roll = found.rows[0];

    // Prevent duplicate receiving.
    if (
      (roll.status === "SDY_RECEIVED" && Number(roll.current_station) === 3) ||
      (roll.status === "At SDY Storage" && Number(roll.current_station) === 4)
    ) {
      await client.query("COMMIT");

      return {
        success: true,
        code: "ALREADY_RECEIVED",
        rollCode: roll.roll_code
      };
    }

    // Only accept rolls dispatched from Station 2.
    if (
      roll.status !== "IN_TRANSIT" ||
      Number(roll.current_station) !== 2
    ) {
      throw new Error("ROLL_NOT_IN_TRANSIT");
    }

    // Retrieve and lock the existing PK shipment.
    const shipmentResult = await client.query(`
      SELECT
        s.shipment_id,
        s.shipment_code,
        s.vehicle_no,
        sr.receiving_result,
        sr.received_at
      FROM shipment_rolls sr
      JOIN shipments s
        ON s.shipment_id = sr.shipment_id
      WHERE sr.roll_id = $1
        AND s.origin_site = 'PK'
        AND s.destination_site = 'SDY'
        AND s.status IN (
          'IN_TRANSIT',
          'PARTIALLY_RECEIVED'
        )
        AND s.dispatched_at IS NOT NULL
        AND sr.scanned_out_at IS NOT NULL
      FOR UPDATE OF s, sr
    `, [roll.roll_id]);

    if (shipmentResult.rowCount !== 1) {
      throw new Error("VALID_SHIPMENT_NOT_FOUND");
    }

    const shipment = shipmentResult.rows[0];

    if (
      shipment.receiving_result !== "PENDING" ||
      shipment.received_at !== null
    ) {
      throw new Error("INVALID_RECEIVING_STATE");
    }

    // Update movement only.
    // Original roll information remains unchanged.
    await client.query(`
      UPDATE rolls
      SET
        status = 'SDY_RECEIVED',
        current_station = 3,
        current_location_id = NULL,
        updated_at = NOW()
      WHERE roll_id = $1
    `, [roll.roll_id]);

    // Record roll arrival.
    await client.query(`
      UPDATE shipment_rolls
      SET
        receiving_result = 'MATCHED',
        received_at = NOW()
      WHERE shipment_id = $1
        AND roll_id = $2
    `, [
      shipment.shipment_id,
      roll.roll_id
    ]);

    // Record movement history.
    await client.query(`
      INSERT INTO roll_events (
        roll_id,
        station_id,
        shipment_id,
        event_type,
        action_label,
        reference_code,
        site,
        notes
      )
      VALUES (
        $1,
        3,
        $2,
        'SDY_RECEIVED',
        'Roll received at SDY',
        $3,
        'SDY',
        $4
      )
    `, [
      roll.roll_id,
      shipment.shipment_id,
      shipment.shipment_code,
      `Received by Station 3 RFID: ${tag}`
    ]);

    // Check remaining rolls in the same shipment.
    const progress = await client.query(`
      SELECT
        COUNT(*)::int AS expected,
        COUNT(*) FILTER (
          WHERE receiving_result = 'MATCHED'
            AND received_at IS NOT NULL
        )::int AS received
      FROM shipment_rolls
      WHERE shipment_id = $1
    `, [shipment.shipment_id]);

    const { expected, received } = progress.rows[0];

    const shipmentStatus =
      expected === received
        ? "RECEIVED"
        : "PARTIALLY_RECEIVED";

    // Update shipment progress.
    await client.query(`
      UPDATE shipments
      SET
        status = $2::varchar,
        received_at = CASE
          WHEN $2::varchar = 'RECEIVED' THEN NOW()
          ELSE NULL
        END
      WHERE shipment_id = $1
    `, [
      shipment.shipment_id,
      shipmentStatus
    ]);

    await client.query("COMMIT");

    return {
      success: true,
      code: "RECEIVED",
      epc: tag,
      ...roll,
      status: "SDY_RECEIVED",
      current_station: 3,
      shipmentCode: shipment.shipment_code,
      shipmentStatus,
      expected,
      received
    };

  } catch (error) {

    await client.query("ROLLBACK").catch(() => {});

    throw error;

  } finally {

    client.release();

  }
}

module.exports = { receiveRoll };

"use strict";

// Station 1 receiving service.
// Not exposed as an API until separately authorized and tested.

const EPC_PATTERN = /^[0-9A-F]+$/;

async function receiveRoll(pool, { epc, locationCode }) {
  const normalizedEpc = String(epc || "").trim().toUpperCase();
  const normalizedLocation = String(locationCode || "").trim().toUpperCase();

  if (
    !EPC_PATTERN.test(normalizedEpc) ||
    normalizedEpc.length < 4 ||
    normalizedEpc.length % 2 !== 0
  ) {
    return { success: false, code: "INVALID_EPC" };
  }

  if (!normalizedLocation) {
    return { success: false, code: "LOCATION_REQUIRED" };
  }

  const client = await pool.connect();
  let inTransaction = false;

  try {
    await client.query("BEGIN");
    inTransaction = true;

    // Lock the roll to prevent simultaneous storage movements.
    const found = await client.query(`
      SELECT
        r.roll_id,
        r.roll_code,
        r.status,
        r.current_station,
        r.current_location_id
      FROM rolls r
      JOIN tag_assignments ta
        ON ta.roll_id = r.roll_id
      WHERE ta.epc = $1
        AND ta.released_at IS NULL
      FOR UPDATE OF r
    `, [normalizedEpc]);

    if (found.rowCount === 0) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return { success: false, code: "ROLL_NOT_FOUND" };
    }

    const roll = found.rows[0];

    const locationResult = await client.query(`
      SELECT location_id, location_code
      FROM storage_locations
      WHERE location_code = $1
        AND site = 'PK'
        AND active = TRUE
    `, [normalizedLocation]);

    if (locationResult.rowCount !== 1) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return { success: false, code: "INVALID_PK_LOCATION" };
    }

    const location = locationResult.rows[0];

    // Repeated reads must not generate duplicate movements.
    if (
      roll.status === "PK_STORED" &&
      Number(roll.current_station) === 1 &&
      Number(roll.current_location_id) === Number(location.location_id)
    ) {
      await client.query("COMMIT");
      inTransaction = false;

      return {
        success: true,
        code: "ALREADY_STORED",
        rollCode: roll.roll_code,
        locationCode: location.location_code
      };
    }

    if (
      roll.status !== "REGISTERED" ||
      Number(roll.current_station) !== 0
    ) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return {
        success: false,
        code: "INVALID_ROLL_STATE",
        status: roll.status,
        currentStation: roll.current_station
      };
    }

    await client.query(`
      UPDATE rolls
      SET
        status = 'PK_STORED',
        current_station = 1,
        current_location_id = $2,
        updated_at = NOW()
      WHERE roll_id = $1
    `, [roll.roll_id, location.location_id]);

    await client.query(`
      INSERT INTO roll_events (
        roll_id,
        station_id,
        event_type,
        action_label,
        site,
        notes
      )
      VALUES (
        $1,
        1,
        'PK_STORAGE_RECEIVED',
        'Roll received into PK storage',
        'PK',
        $2
      )
    `, [
      roll.roll_id,
      `RFID received at ${location.location_code}`
    ]);

    await client.query("COMMIT");
    inTransaction = false;

    return {
      success: true,
      code: "STORED",
      rollCode: roll.roll_code,
      locationCode: location.location_code,
      status: "PK_STORED",
      station: 1
    };

  } finally {
    if (inTransaction) {
      await client.query("ROLLBACK").catch(() => {});
    }

    client.release();
  }
}

module.exports = { receiveRoll };

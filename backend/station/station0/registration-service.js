"use strict";

class RegistrationError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function malaysiaDate(instant = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(instant);
  const date = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${date.year}-${date.month}-${date.day}`;
}

function validateInput(data = {}) {
  const epc = String(data.epc || "").trim().toUpperCase();
  if (!/^[A-F0-9]{8,64}$/.test(epc) || epc.length % 2 !== 0) {
    throw new RegistrationError("INVALID_EPC", "Invalid RFID EPC");
  }
  return { epc, ...validateRollDetails(data) };
}

function validateRollDetails(data = {}) {
  const model = String(data.model_name || "").trim();
  const lot = String(data.lot_no || "").trim();
  const locationCode = String(data.location_code || "PK-ROLL")
    .trim().toUpperCase();
  const length = Number(data.length_m);
  const dob = String(data.date_of_birth || "").trim();

  if (!model || model.length > 100) {
    throw new RegistrationError("INVALID_MODEL", "Valid model name is required");
  }

  if (lot.length > 100) {
    throw new RegistrationError("INVALID_LOT", "Lot number is too long");
  }

  if (!["PK-ROLL", "PK-A01", "PK-A02", "PK-A03"].includes(locationCode)) {
    throw new RegistrationError("INVALID_LOCATION", "Invalid PK storage location");
  }

  if (
    data.length_m == null ||
    data.length_m === "" ||
    !Number.isFinite(length) ||
    length <= 0 ||
    length >= 1e10 ||
    Math.round(length * 100) / 100 !== length
  ) {
    throw new RegistrationError("INVALID_LENGTH", "Valid roll length is required");
  }

  if (dob) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
      throw new RegistrationError("INVALID_DOB", "DOB must use YYYY-MM-DD");
    }

    const parsed = new Date(dob + "T00:00:00Z");

    if (
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== dob
    ) {
      throw new RegistrationError("INVALID_DOB", "Invalid date of birth");
    }
  }

  return {
    model, lot, locationCode, length,
    dob: dob || null
  };
}

const correctionPath = /^\/api\/station0\/registrations\/[A-Za-z0-9-]{1,80}$/;

function validateCorrection(input) {
  const fields = ["model_name", "lot_no", "length_m", "location_code", "revision"];
  if (!input || Object.keys(input).some((key) => !fields.includes(key)) ||
      fields.some((key) => !Object.hasOwn(input, key)) ||
      typeof input.revision !== "string" || !/^\d{1,10}$/.test(input.revision)) {
    throw new RegistrationError("INVALID_CORRECTION", "Provide only the editable roll details.");
  }
  return validateRollDetails(input);
}

async function correctStoredRoll(pool, rollCode, input) {
  const { model, lot, locationCode, length } = validateCorrection(input);
  const result = await pool.query(`
    UPDATE rolls AS r
    SET model_code = $1, lot_no = $2, length_m = $3,
        current_location_id = location.location_id
    FROM storage_locations AS location
    WHERE r.roll_code = $4
      AND r.xmin::text = $5
      AND r.current_station = 1 AND r.status = 'PK_STORED'
      AND location.location_code = $6 AND location.site = 'PK' AND location.active = TRUE
    RETURNING r.roll_code
  `, [model, lot || null, length, rollCode, input.revision, locationCode]);
  if (result.rowCount !== 1) {
    throw new RegistrationError("CORRECTION_CONFLICT",
      "This roll changed, left PK Storage, or the selected location is unavailable. Refresh the list and try again.", 409);
  }
}

async function registerAndStore(pool, input) {
  const { epc, model, lot, locationCode, length, dob } = validateInput(input);

  const client = await pool.connect();
  let committed = false;

  try {
    await client.query("BEGIN");

    // Confirm registration uses the correct PK storage location.
    const locationResult = await client.query(`
      SELECT location_id
      FROM storage_locations
      WHERE location_code = $1
        AND site = 'PK'
        AND active = TRUE
    `, [locationCode]);

    if (locationResult.rowCount !== 1) {
      throw new RegistrationError(
        "PK_LOCATION_UNAVAILABLE",
        "Selected PK storage location is unavailable",
        409
      );
    }

    const locationId = locationResult.rows[0].location_id;

    // Register the EPC if it does not already exist.
    await client.query(`
      INSERT INTO rfid_tags (epc, tag_status)
      VALUES ($1, 'AVAILABLE')
      ON CONFLICT (epc) DO NOTHING
    `, [epc]);

    // Lock this EPC to serialize simultaneous registrations.
    const tagResult = await client.query(`
      SELECT epc, tag_status
      FROM rfid_tags
      WHERE epc = $1
      FOR UPDATE
    `, [epc]);

    if (
      tagResult.rowCount !== 1 ||
      tagResult.rows[0].tag_status !== "AVAILABLE"
    ) {
      throw new RegistrationError(
        "TAG_UNAVAILABLE",
        "RFID tag is not available",
        409
      );
    }

    const assigned = await client.query(`
      SELECT roll_id
      FROM tag_assignments
      WHERE epc = $1
        AND released_at IS NULL
    `, [epc]);

    if (assigned.rowCount > 0) {
      throw new RegistrationError(
        "DUPLICATE_EPC",
        "RFID tag is already assigned to a roll",
        409
      );
    }

    // Atomic daily Roll ID sequence, using Malaysia local date.
    const counter = await client.query(`
      INSERT INTO roll_id_counters (
        plant, roll_date, last_number
      )
      VALUES (
        'PK',
        (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')::date,
        1
      )
      ON CONFLICT (plant, roll_date)
      DO UPDATE SET
        last_number = roll_id_counters.last_number + 1
      RETURNING
        to_char(roll_date, 'YYYYMMDD') AS date_code,
        last_number
    `);

    const { date_code, last_number } = counter.rows[0];

    const rollCode =
      `RF-PK-${date_code}-${String(last_number).padStart(4, "0")}`;

    // Create the roll directly in Station 1 storage.
    const created = await client.query(`
      INSERT INTO rolls (
        roll_code,
        model_code,
        lot_no,
        length_m,
        date_of_birth,
        status,
        current_station,
        current_location_id
      )
      VALUES (
        $1, $2, $3, $4, COALESCE($5::date, (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')::date),
        'PK_STORED', 1, $6
      )
      RETURNING
        roll_id,
        roll_code,
        model_code,
        lot_no,
        length_m,
        date_of_birth,
        current_station,
        status,
        registered_at
    `, [rollCode, model, lot || null, length, dob, locationId]);

    const roll = created.rows[0];

    // Assign the RFID EPC to the newly created roll.
    await client.query(`
      INSERT INTO tag_assignments (epc, roll_id)
      VALUES ($1, $2)
    `, [epc, roll.roll_id]);

    await client.query(`
      UPDATE rfid_tags
      SET tag_status = 'ASSIGNED'
      WHERE epc = $1
    `, [epc]);

    // Preserve both logical steps in the event history.
    await client.query(`
      INSERT INTO roll_events (
        roll_id,
        station_id,
        event_type,
        action_label,
        site,
        notes
      )
      VALUES
        ($1, 0, 'REGISTERED',
         'Roll registered at Station 0', 'PK',
         'RFID EPC assigned'),

        ($1, 1, 'PK_STORAGE_AUTO_ASSIGNED',
         'Roll automatically assigned to PK storage', 'PK',
         $2)
    `, [roll.roll_id, `Storage location: ${locationCode}`]);

    await client.query("COMMIT");
    committed = true;

    return {
      success: true,
      message: "Roll registered and automatically assigned to PK storage",
      roll: {
        ...roll,
        epc,
        storage_location: locationCode
      }
    };

  } catch (error) {
    if (!committed) {
      await client.query("ROLLBACK").catch(err => {
        console.error("[STATION 0 ROLLBACK]", err);
      });
    }

    throw error;

  } finally {
    client.release();
  }
}

module.exports = {
  malaysiaDate,
  correctionPath,
  validateCorrection,
  correctStoredRoll,
  validateInput,
  registerAndStore,
  RegistrationError
};

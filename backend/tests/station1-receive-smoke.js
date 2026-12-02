"use strict";

const { Pool } = require("pg");
const crypto = require("crypto");
const { receiveRoll } = require("../station/station1/receive-service");

// Explicitly use the isolated test database, never production.
const pool = new Pool({
  host: "/var/run/postgresql",
  user: "postgres",
  database: "rfid_station2_test",
  max: 5
});

const suffix = crypto.randomBytes(6).toString("hex").toUpperCase();
const epc = "E200" + suffix;
const rollCode = "TEST-S1-" + suffix;

let rollId = null;
let tagCreated = false;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  console.log("PASS:", message);
}

async function main() {
  const db = await pool.query("SELECT current_database() AS name");

  if (db.rows[0].name !== "rfid_station2_test") {
    throw new Error("STOP: Not connected to the isolated test database");
  }

  console.log("Database:", db.rows[0].name);

  const locations = await pool.query(`
    SELECT location_id, location_code
    FROM storage_locations
    WHERE site = 'PK' AND active = TRUE
    ORDER BY location_id
    LIMIT 1
  `);

  if (!locations.rowCount) {
    throw new Error("No active PK test location found");
  }

  const locationCode = locations.rows[0].location_code;

  await pool.query(
    `INSERT INTO rfid_tags (epc, tag_status)
     VALUES ($1, 'ASSIGNED')`,
    [epc]
  );
  tagCreated = true;

  const inserted = await pool.query(`
    INSERT INTO rolls
      (roll_code, model_code, lot_no, length_m, status, current_station)
    VALUES
      ($1, 'D27A', 'TEST-STATION1', 100, 'REGISTERED', 0)
    RETURNING roll_id
  `, [rollCode]);

  rollId = inserted.rows[0].roll_id;

  await pool.query(`
    INSERT INTO tag_assignments (epc, roll_id)
    VALUES ($1, $2)
  `, [epc, rollId]);

  console.log("Temporary test roll:", rollCode);

  const invalid = await receiveRoll(pool, {
    epc,
    locationCode: "INVALID-LOCATION"
  });

  assert(
    invalid.code === "INVALID_PK_LOCATION",
    "Invalid PK location rejected"
  );

  const received = await receiveRoll(pool, {
    epc,
    locationCode
  });

  assert(
    received.success && received.code === "STORED",
    "Registered roll received into PK storage"
  );

  const duplicate = await receiveRoll(pool, {
    epc,
    locationCode
  });

  assert(
    duplicate.success && duplicate.code === "ALREADY_STORED",
    "Duplicate RFID scan handled safely"
  );

  const verification = await pool.query(`
    SELECT status, current_station, current_location_id
    FROM rolls
    WHERE roll_id = $1
  `, [rollId]);

  const roll = verification.rows[0];

  assert(
    roll.status === "PK_STORED" &&
    Number(roll.current_station) === 1,
    "PostgreSQL roll status and station updated"
  );

  const events = await pool.query(`
    SELECT COUNT(*)::int AS total
    FROM roll_events
    WHERE roll_id = $1
      AND event_type = 'PK_STORAGE_RECEIVED'
  `, [rollId]);

  assert(
    events.rows[0].total === 1,
    "Exactly one movement event recorded"
  );

  console.log("SUCCESS: Station 1 receiving tests passed.");
}

async function cleanup() {
  // Delete only the randomly named fixture created by this test.
  if (rollId !== null) {
    await pool.query(
      "DELETE FROM roll_events WHERE roll_id = $1",
      [rollId]
    );
    await pool.query(
      "DELETE FROM tag_assignments WHERE roll_id = $1",
      [rollId]
    );
    await pool.query(
      "DELETE FROM rolls WHERE roll_id = $1",
      [rollId]
    );
  }

  if (tagCreated) {
    await pool.query(
      "DELETE FROM rfid_tags WHERE epc = $1",
      [epc]
    );
  }

  console.log("Temporary test records cleaned up.");
}

(async () => {
  let failed = false;

  try {
    await main();
  } catch (error) {
    failed = true;
    console.error("TEST FAILED:", error.message);
  }

  try {
    await cleanup();
  } catch (error) {
    failed = true;
    console.error("CLEANUP FAILED:", error.message);
    console.error("Test EPC:", epc);
    console.error("Test Roll ID:", rollId);
  } finally {
    await pool.end();
  }

  if (failed) process.exitCode = 1;
})();

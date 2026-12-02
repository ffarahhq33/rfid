"use strict";

const { Pool } = require("pg");
const crypto = require("crypto");
const { receiveRoll } = require("../station/station1/receive-service");

const pool = new Pool({
  host: "/var/run/postgresql",
  user: "postgres",
  database: "rfid_station2_test"
});

const suffix = crypto.randomBytes(6).toString("hex").toUpperCase();
const epc = "E200" + suffix;
const rollCode = "TEST-S1S2-" + suffix;

let rollId = null;
let tagCreated = false;

function assert(ok, message) {
  if (!ok) throw new Error(message);
  console.log("PASS:", message);
}

async function main() {
  const db = await pool.query(
    "SELECT current_database() AS name"
  );

  if (db.rows[0].name !== "rfid_station2_test") {
    throw new Error("STOP: Wrong database");
  }

  const location = await pool.query(`
    SELECT location_code
    FROM storage_locations
    WHERE location_code = 'PK-A01'
      AND site = 'PK'
      AND active = TRUE
  `);

  if (!location.rowCount) {
    throw new Error("PK-A01 unavailable in test database");
  }

  await pool.query(`
    INSERT INTO rfid_tags (epc, tag_status)
    VALUES ($1, 'ASSIGNED')
  `, [epc]);

  tagCreated = true;

  const created = await pool.query(`
    INSERT INTO rolls (
      roll_code, model_code, lot_no,
      length_m, status, current_station
    )
    VALUES (
      $1, 'D27A', 'TEST-INTEGRATION',
      100, 'REGISTERED', 0
    )
    RETURNING roll_id
  `, [rollCode]);

  rollId = created.rows[0].roll_id;

  await pool.query(`
    INSERT INTO tag_assignments (epc, roll_id)
    VALUES ($1, $2)
  `, [epc, rollId]);

  // Before Station 1 receiving, Station 2 must reject it.
  const before = await pool.query(`
    SELECT r.roll_id
    FROM rolls r
    JOIN storage_locations l
      ON l.location_id = r.current_location_id
    WHERE r.roll_id = $1
      AND r.current_station = 1
      AND l.site = 'PK'
      AND l.active = TRUE
      AND r.status = 'PK_STORED'
  `, [rollId]);

  assert(before.rowCount === 0,
    "Registered roll is not yet eligible for Station 2");

  const received = await receiveRoll(pool, {
    epc,
    locationCode: "PK-A01"
  });

  assert(
    received.success && received.code === "STORED",
    "Station 1 receives roll at PK-A01"
  );

  // Mirror the storage eligibility conditions in Station 2.
  const after = await pool.query(`
    SELECT r.roll_id, r.roll_code, r.status,
           r.current_station, l.location_code
    FROM rolls r
    JOIN storage_locations l
      ON l.location_id = r.current_location_id
    WHERE r.roll_id = $1
      AND r.current_station = 1
      AND l.site = 'PK'
      AND l.active = TRUE
      AND r.status = 'PK_STORED'
  `, [rollId]);

  assert(after.rowCount === 1,
    "Stored roll satisfies Station 2 location and status rules");

  assert(
    after.rows[0].location_code === "PK-A01",
    "Storage location preserved correctly"
  );

  console.log("SUCCESS: Station 1 to Station 2 eligibility test passed.");
}

async function cleanup() {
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
  } catch (err) {
    failed = true;
    console.error("FAILED:", err.message);
  }

  try {
    await cleanup();
  } catch (err) {
    failed = true;
    console.error("CLEANUP FAILED:", err.message);
    console.error("Test EPC:", epc);
    console.error("Test Roll ID:", rollId);
  } finally {
    await pool.end();
  }

  if (failed) process.exitCode = 1;
})();

"use strict";

const crypto = require("crypto");
const { Pool } = require("pg");
const { registerAndStore } = require("../station/station0/registration-service");

const pool = new Pool({
  host: "/var/run/postgresql",
  user: "postgres",
  database: "rfid_station2_test"
});

const epc = "E200" + crypto.randomBytes(8).toString("hex").toUpperCase();

async function main() {
  const db = await pool.query("SELECT current_database() AS db");
  if (db.rows[0].db !== "rfid_station2_test") {
    throw new Error("Wrong database");
  }

  const result = await registerAndStore(pool, {
    epc,
    model_name: "D27A",
    lot_no: "LOT-FORM-TEST",
    length_m: 250,
    location_code: "PK-A01"
    // No Date of Birth supplied
  });

  const roll = result.roll;

  const saved = await pool.query(`
    SELECT r.lot_no, r.date_of_birth, r.status,
           r.current_station, sl.location_code
    FROM rolls r
    JOIN storage_locations sl
      ON sl.location_id = r.current_location_id
    WHERE r.roll_id = $1
  `, [roll.roll_id]);

  const r = saved.rows[0];

  if (
    r.lot_no !== "LOT-FORM-TEST" ||
    r.date_of_birth !== null ||
    r.status !== "PK_STORED" ||
    Number(r.current_station) !== 1 ||
    r.location_code !== "PK-A01"
  ) {
    throw new Error("Saved registration fields do not match");
  }

  console.log("PASS: Lot Number saved");
  console.log("PASS: Date of Birth optional");
  console.log("PASS: Selected location PK-A01 saved");
  console.log("PASS: Automatic Station 1 assignment");
  console.log("SUCCESS: New registration fields verified");
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const found = await client.query(
      "SELECT roll_id FROM tag_assignments WHERE epc = $1",
      [epc]
    );

    for (const { roll_id } of found.rows) {
      await client.query("DELETE FROM roll_events WHERE roll_id = $1", [roll_id]);
      await client.query("DELETE FROM tag_assignments WHERE roll_id = $1", [roll_id]);
      await client.query("DELETE FROM rolls WHERE roll_id = $1", [roll_id]);
    }

    await client.query("DELETE FROM rfid_tags WHERE epc = $1", [epc]);
    await client.query("COMMIT");
    console.log("Temporary test data cleaned up");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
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
  }

  await pool.end();
  if (failed) process.exitCode = 1;
})();

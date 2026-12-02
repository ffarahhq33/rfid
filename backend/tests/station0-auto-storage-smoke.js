"use strict";

const { Pool } = require("pg");
const crypto = require("crypto");
const {
  registerAndStore
} = require("../station/station0/registration-service");

const pool = new Pool({
  host: "/var/run/postgresql",
  user: "postgres",
  database: "rfid_station2_test",
  max: 5
});

const prefix = crypto.randomBytes(5).toString("hex").toUpperCase();

const epcs = [
  "E200" + prefix + "01",
  "E200" + prefix + "02",
  "E200" + prefix + "03"
];

const createdRollIds = [];

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log("PASS:", message);
}

function input(epc) {
  return {
    epc,
    model_name: "D27A",
    length_m: 120,
    date_of_birth: "2026-11-13"
  };
}

async function main() {
  const db = await pool.query(
    "SELECT current_database() AS name"
  );

  if (db.rows[0].name !== "rfid_station2_test") {
    throw new Error("STOP: Incorrect test database");
  }

  console.log("Database:", db.rows[0].name);

  // Test 1: Automatic Station 0 -> Station 1
  const first = await registerAndStore(pool, input(epcs[0]));
  createdRollIds.push(first.roll.roll_id);

  check(first.success, "RFID registration succeeded");

  check(
    first.roll.status === "PK_STORED" &&
    Number(first.roll.current_station) === 1,
    "Roll automatically assigned to Station 1"
  );

  check(
    /^RF-PK-\d{8}-\d{4,}$/.test(first.roll.roll_code),
    "Readable Roll ID generated"
  );

  // Verify the actual database record.
  const stored = await pool.query(`
    SELECT r.status, r.current_station,
           l.location_code, ta.epc
    FROM rolls r
    JOIN storage_locations l
      ON l.location_id = r.current_location_id
    JOIN tag_assignments ta
      ON ta.roll_id = r.roll_id
     AND ta.released_at IS NULL
    WHERE r.roll_id = $1
  `, [first.roll.roll_id]);

  check(
    stored.rowCount === 1 &&
    stored.rows[0].location_code === "PK-ROLL" &&
    stored.rows[0].epc === epcs[0],
    "PostgreSQL storage location and EPC assignment correct"
  );

  const history = await pool.query(`
    SELECT event_type
    FROM roll_events
    WHERE roll_id = $1
  `, [first.roll.roll_id]);

  check(
    history.rowCount === 2 &&
    history.rows.some(r => r.event_type === "REGISTERED") &&
    history.rows.some(r => r.event_type === "PK_STORAGE_AUTO_ASSIGNED"),
    "Registration and automatic storage events recorded"
  );

  // Test 2: Duplicate EPC must be rejected.
  let duplicateRejected = false;

  try {
    await registerAndStore(pool, input(epcs[0]));
  } catch (error) {
    duplicateRejected =
      error.code === "TAG_UNAVAILABLE" ||
      error.code === "DUPLICATE_EPC";
  }

  check(duplicateRejected, "Duplicate EPC registration rejected");

  // Test 3: Concurrent registrations.
  const parallel = await Promise.allSettled([
    registerAndStore(pool, input(epcs[1])),
    registerAndStore(pool, input(epcs[2]))
  ]);

  for (const result of parallel) {
    if (result.status === "fulfilled") {
      createdRollIds.push(result.value.roll.roll_id);
    }
  }

  check(
    parallel.every(r => r.status === "fulfilled"),
    "Two simultaneous registrations succeeded"
  );

  const ids = parallel.map(r => r.value.roll.roll_code);

  check(
    new Set(ids).size === 2,
    "Concurrent registrations received unique Roll IDs"
  );

  // Test 4: Invalid registration must not create a roll.
  let invalidRejected = false;

  try {
    await registerAndStore(pool, {
      ...input("E200" + prefix + "04"),
      date_of_birth: "2026-02-30"
    });
  } catch (error) {
    invalidRejected = error.code === "INVALID_DOB";
  }

  check(invalidRejected, "Invalid registration date rejected");

  console.log("SUCCESS: Station 0 automatic storage tests passed.");
}

async function cleanup() {
  const ids = createdRollIds;

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    if (ids.length) {
      await client.query(
        "DELETE FROM roll_events WHERE roll_id = ANY($1::bigint[])",
        [ids]
      );

      await client.query(
        "DELETE FROM tag_assignments WHERE roll_id = ANY($1::bigint[])",
        [ids]
      );

      await client.query(
        "DELETE FROM rolls WHERE roll_id = ANY($1::bigint[])",
        [ids]
      );
    }

    await client.query(
      "DELETE FROM rfid_tags WHERE epc = ANY($1::varchar[])",
      [epcs]
    );

    await client.query("COMMIT");
    console.log("Temporary test records cleaned up.");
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
    console.error("Test prefix:", prefix);
    console.error("Created Roll IDs:", createdRollIds);
  } finally {
    await pool.end();
  }

  if (failed) process.exitCode = 1;
})();

"use strict";

const { Pool } = require("pg");
const crypto = require("crypto");
const { registerAndStore } = require("../station/station0/registration-service");

const pool = new Pool({
  host: "/var/run/postgresql",
  user: "postgres",
  database: "rfid_station2_test",
  max: 2
});

const epc = "E200" + crypto.randomBytes(8).toString("hex").toUpperCase();

async function main() {
  const db = await pool.query("SELECT current_database() AS name");

  if (db.rows[0].name !== "rfid_station2_test") {
    throw new Error("STOP: Incorrect database");
  }

  // Capture counter state before the attempted registration.
  const before = await pool.query(`
    SELECT last_number
    FROM roll_id_counters
    WHERE plant = 'PK'
      AND roll_date = (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
  `);

  // Inject an error when the service tries to write movement history.
  const faultPool = {
    connect: async () => {
      const client = await pool.connect();
      const originalQuery = client.query.bind(client);

      return {
        query: (sql, ...params) => {
          if (
            typeof sql === "string" &&
            /INSERT\s+INTO\s+roll_events/i.test(sql)
          ) {
            throw new Error("SIMULATED_EVENT_FAILURE");
          }
          return originalQuery(sql, ...params);
        },
        release: () => client.release()
      };
    }
  };

  let failedAsExpected = false;

  try {
    await registerAndStore(faultPool, {
      epc,
      model_name: "D27A",
      length_m: 120,
      date_of_birth: "2026-11-13"
    });
  } catch (error) {
    failedAsExpected = error.message === "SIMULATED_EVENT_FAILURE";
  }

  if (!failedAsExpected) {
    throw new Error("Registration did not fail as expected");
  }

  console.log("PASS: Simulated movement history failure detected");

  const tags = await pool.query(
    "SELECT epc FROM rfid_tags WHERE epc = $1",
    [epc]
  );

  const assignments = await pool.query(
    "SELECT assignment_id FROM tag_assignments WHERE epc = $1",
    [epc]
  );

  if (tags.rowCount !== 0 || assignments.rowCount !== 0) {
    throw new Error("Rollback failed: EPC records remain");
  }

  console.log("PASS: RFID tag and assignment rolled back");

  const after = await pool.query(`
    SELECT last_number
    FROM roll_id_counters
    WHERE plant = 'PK'
      AND roll_date = (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
  `);

  if (
    (before.rows[0]?.last_number ?? null) !==
    (after.rows[0]?.last_number ?? null)
  ) {
    throw new Error("Rollback failed: Roll ID counter changed");
  }

  console.log("PASS: Daily Roll ID counter rolled back");
  console.log("SUCCESS: Station 0 transaction rollback test passed");
}

main()
  .catch(error => {
    console.error("TEST FAILED:", error.message);
    console.error("Test EPC:", epc);
    process.exitCode = 1;
  })
  .finally(() => pool.end());

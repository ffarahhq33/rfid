"use strict";

const express = require("express");
const crypto = require("crypto");
const { Pool } = require("pg");
const {
  createRegistrationHandler
} = require("../station/station0/registration-api");

const pool = new Pool({
  host: "/var/run/postgresql",
  user: "postgres",
  database: "rfid_station2_test"
});

const epc = "E200" + crypto.randomBytes(8)
  .toString("hex").toUpperCase();

let server;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  console.log("PASS:", message);
}

async function main() {
  const db = await pool.query(
    "SELECT current_database() AS name"
  );

  assert(
    db.rows[0].name === "rfid_station2_test",
    "Connected to isolated test database"
  );

  const app = express();
  app.use(express.json());

  const testToken = crypto.randomBytes(24).toString("hex");

  app.post("/api/station0/register", (req, res, next) => {
    if (req.get("x-station0-token") !== testToken) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized"
      });
    }

    next();
  }, createRegistrationHandler(pool));

  server = app.listen(0, "127.0.0.1");

  await new Promise(resolve =>
    server.once("listening", resolve)
  );

  const url = `http://127.0.0.1:${server.address().port}/api/station0/register`;

  async function request(body, authenticated = true) {
    const headers = {
      "Content-Type": "application/json"
    };

    if (authenticated) {
      headers["x-station0-token"] = testToken;
    }

    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body)
    });

    return {
      status: response.status,
      data: await response.json()
    };
  }

  const input = {
    epc,
    model_name: "D27A",
    length_m: 120,
    date_of_birth: "2026-11-13"
  };

  const unauthorized = await request(input, false);

  assert(
    unauthorized.status === 401,
    "Unauthorized registration rejected"
  );

  const invalid = await request({
    ...input,
    date_of_birth: "2026-02-30"
  });

  assert(
    invalid.status === 400 &&
    invalid.data.code === "INVALID_DOB",
    "Invalid registration rejected"
  );

  const created = await request(input);

  assert(
    created.status === 201 &&
    created.data.success === true,
    "HTTP registration successful"
  );

  assert(
    created.data.roll.status === "PK_STORED" &&
    Number(created.data.roll.current_station) === 1,
    "HTTP registration automatically assigned Station 1"
  );

  const duplicate = await request(input);

  assert(
    duplicate.status === 409,
    "Duplicate RFID EPC rejected"
  );

  const history = await pool.query(`
    SELECT COUNT(*)::int AS total
    FROM roll_events
    WHERE roll_id = $1
  `, [created.data.roll.roll_id]);

  assert(
    history.rows[0].total === 2,
    "Both movement events recorded"
  );

  console.log("SUCCESS: Station 0 HTTP integration passed");
}

async function cleanup() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Only delete this test's randomly generated EPC and roll.
    const found = await client.query(`
      SELECT roll_id
      FROM tag_assignments
      WHERE epc = $1
    `, [epc]);

    for (const row of found.rows) {
      await client.query(
        "DELETE FROM roll_events WHERE roll_id = $1",
        [row.roll_id]
      );

      await client.query(
        "DELETE FROM tag_assignments WHERE roll_id = $1",
        [row.roll_id]
      );

      await client.query(
        "DELETE FROM rolls WHERE roll_id = $1",
        [row.roll_id]
      );
    }

    await client.query(
      "DELETE FROM rfid_tags WHERE epc = $1",
      [epc]
    );

    await client.query("COMMIT");
    console.log("Temporary test records cleaned up");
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

  if (server) {
    await new Promise(resolve => server.close(resolve));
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

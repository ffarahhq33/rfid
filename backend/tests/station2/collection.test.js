const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

// SAFETY: Require the test database explicitly.
require("dotenv").config();

process.env.DB_NAME = "rfid_station2_test";
process.env.RFID_INGEST_TOKEN = "station2-local-test-reader";
process.env.STATION2_ADMIN_TOKEN = "station2-local-test-admin";
process.env.STATION2_RSSI_MIN = "-70";

const express = require("express");
const pool = require("../../config/db");
const station2 = require("../../station/station2/routes");

const headers = {
  "Content-Type": "application/json",
  "x-station2-admin-token":
    process.env.STATION2_ADMIN_TOKEN
};

async function request(base, path, method, body, extra = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { ...headers, ...extra },
    body: body ? JSON.stringify(body) : undefined
  });

  const data = await response.json();
  return { status: response.status, data };
}

test("Registered PK roll enters active batch automatically",
  { timeout: 15000 },
  async () => {
    const db = await pool.query(
      "SELECT current_database() AS name"
    );

    assert.equal(db.rows[0].name, "rfid_station2_test");

    const prefix = crypto.randomUUID()
      .replaceAll("-", "")
      .slice(0, 12)
      .toUpperCase();

    const epc = "E200" + prefix;
    const rollCode = "TEST-S2-" + prefix;
    const batchId = crypto.randomUUID();

    let server;

    try {
      // Create test-only RFID tag.
      await pool.query(
        `INSERT INTO rfid_tags (epc, tag_status)
         VALUES ($1, 'ASSIGNED')`,
        [epc]
      );

      // Create test-only roll at PK Store.
      const rollResult = await pool.query(
        `INSERT INTO rolls
          (roll_code, model_code, length_m, status,
           current_station, current_location_id)
         VALUES
          ($1, 'D27A', 100, 'PK_STORED', 1, 3)
         RETURNING roll_id`,
        [rollCode]
      );

      const rollId = rollResult.rows[0].roll_id;

      await pool.query(
        `INSERT INTO tag_assignments (epc, roll_id)
         VALUES ($1, $2)`,
        [epc, rollId]
      );

      await pool.query(
        `INSERT INTO station2_dispatch_batches
          (batch_id, destination, vehicle_no,
           expected_qty, status)
         VALUES ($1, 'SDY', 'TEST-ONLY', 2, 'PREPARING')`,
        [batchId]
      );

      await pool.query(
        `UPDATE station2_scan_session
         SET batch_id = NULL, state = 'IDLE',
             updated_at = NOW()
         WHERE id = 1`
      );

      const app = express();
      app.use(express.json());
      app.use("/api/station2", station2);

      server = await new Promise(resolve => {
        const s = app.listen(0, "127.0.0.1", () => {
          resolve(s);
        });
      });

      const base =
        "http://127.0.0.1:" + server.address().port +
        "/api/station2";

      // Activate collection.
      const activation = await request(
        base, "/ops/session/activate", "POST",
        { batchId }
      );

      assert.equal(activation.status, 200);
      assert.equal(activation.data.state, "ACTIVE");

      // Simulate authenticated physical reader request.
      const scan = await request(
        base, "/scan/reader", "POST",
        { epc, rssi: -60, plant: "PK" },
        {
          "x-rfid-token":
            process.env.RFID_INGEST_TOKEN
        }
      );

      assert.equal(
        scan.status, 200,
        JSON.stringify(scan.data)
      );

      // Collection finishes asynchronously.
      let collected = 0;

      for (let attempt = 0; attempt < 30; attempt++) {
        const result = await pool.query(
          `SELECT COUNT(*)::int AS qty
           FROM station2_dispatch_batch_rolls
           WHERE batch_id = $1`,
          [batchId]
        );

        collected = result.rows[0].qty;

        if (collected === 1) break;

        await new Promise(resolve =>
          setTimeout(resolve, 100)
        );
      }

      assert.equal(
        collected, 1,
        "Eligible roll was not automatically collected"
      );

      console.log("PASS: Eligible RFID added to batch");

      // Scan same EPC again: should not add another.
      await request(
        base, "/scan/reader", "POST",
        { epc, rssi: -60, plant: "PK" },
        {
          "x-rfid-token":
            process.env.RFID_INGEST_TOKEN
        }
      );

      const duplicate = await pool.query(
        `SELECT COUNT(*)::int AS qty
         FROM station2_dispatch_batch_rolls
         WHERE batch_id = $1`,
        [batchId]
      );

      assert.equal(duplicate.rows[0].qty, 1);

      console.log("PASS: Duplicate roll not counted twice");

    } finally {
      // Leave the test session inactive.
      await pool.query(
        `UPDATE station2_scan_session
         SET batch_id = NULL, state = 'IDLE',
             updated_at = NOW()
         WHERE id = 1`
      ).catch(() => {});

      if (server) {
        await new Promise(resolve =>
          server.close(resolve)
        );
      }

      await pool.end();
    }
  }
);

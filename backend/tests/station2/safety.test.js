const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

require("dotenv").config();

process.env.DB_NAME = "rfid_station2_test";
process.env.RFID_INGEST_TOKEN = "s2-test-reader";
process.env.STATION2_ADMIN_TOKEN = "s2-test-admin";
process.env.STATION2_RSSI_MIN = "-70";

const express = require("express");
const pool = require("../../config/db");
const router = require("../../station/station2/routes");

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

async function api(base, path, body, reader = false) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [reader ? "x-rfid-token" : "x-station2-admin-token"]:
        reader ? "s2-test-reader" : "s2-test-admin"
    },
    body: JSON.stringify(body)
  });

  return {
    status: response.status,
    data: await response.json()
  };
}

test("Station 2 rejects wrong locations and weak RSSI",
  { timeout: 20000 },
  async () => {
    const db = await pool.query(
      "SELECT current_database() AS name"
    );

    assert.equal(db.rows[0].name, "rfid_station2_test");

    const app = express();
    app.use(express.json());
    app.use("/api/station2", router);

    const server = await new Promise(resolve => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });

    const base =
      `http://127.0.0.1:${server.address().port}/api/station2`;

    async function scenario(name, locationId, rssi, expected, stationId = 1) {
      const id = crypto.randomUUID()
        .replaceAll("-", "")
        .slice(0, 12)
        .toUpperCase();

      const epc = "E200" + id;
      const batchId = crypto.randomUUID();

      await pool.query(
        `INSERT INTO rfid_tags (epc, tag_status)
         VALUES ($1, 'ASSIGNED')`,
        [epc]
      );

      const roll = await pool.query(
        `INSERT INTO rolls
           (roll_code, model_code, length_m, status,
            current_station, current_location_id)
         VALUES ($1, 'D27A', 100, 'PK_STORED', $3, $2)
         RETURNING roll_id`,
        [`SAFETY-${id}`, locationId, stationId]
      );

      await pool.query(
        `INSERT INTO tag_assignments (epc, roll_id)
         VALUES ($1, $2)`,
        [epc, roll.rows[0].roll_id]
      );

      await pool.query(
        `INSERT INTO station2_dispatch_batches
           (batch_id, expected_qty, status)
         VALUES ($1, 1, 'PREPARING')`,
        [batchId]
      );

      const activated = await api(
        base, "/ops/session/activate", { batchId }
      );

      assert.equal(activated.status, 200);

      const scan = await api(
        base,
        "/scan/reader",
        { epc, plant: "PK", rssi },
        true
      );

      assert.equal(scan.status, 200);

      let event;

      for (let i = 0; i < 40; i++) {
        const result = await pool.query(
          `SELECT result FROM station2_auto_events
           WHERE epc = $1
           ORDER BY id DESC LIMIT 1`,
          [epc]
        );

        event = result.rows[0]?.result;
        if (event) break;
        await sleep(100);
      }

      assert.equal(event, expected);

      const count = await pool.query(
        `SELECT COUNT(*)::int AS qty
         FROM station2_dispatch_batch_rolls
         WHERE batch_id = $1`,
        [batchId]
      );

      assert.equal(count.rows[0].qty, 0);

      console.log(`PASS: ${name} -> ${event}`);

      await api(base, "/ops/session/stop", {});
    }

    try {
      // Location 6 = SDY-B01, not valid PK storage.
      await scenario(
        "Wrong storage location", 6, -60, "WRONG_LOCATION"
      );

      // Station 0 cannot enter Station 2 even with a PK location.
      await scenario(
        "Wrong station", 3, -60, "WRONG_LOCATION", 0
      );

      // Location 3 = PK-A01, but RSSI is too weak.
      await scenario(
        "Weak RFID signal", 3, -80, "WEAK_SIGNAL"
      );
    } finally {
      await api(base, "/ops/session/stop", {})
        .catch(() => {});

      await new Promise(resolve => server.close(resolve));
      await pool.end();
    }
  }
);

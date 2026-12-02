const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

require("dotenv").config();

// Always use the isolated test database.
process.env.DB_NAME = "rfid_station2_test";
process.env.RFID_INGEST_TOKEN = "auto-test-reader";
process.env.STATION2_AUTO_DISPATCH_ENABLED = "true";
process.env.STATION2_DISPATCH_ENABLED = "false";
process.env.STATION2_AUTO_RSSI_MIN = "-70";

const express = require("express");
const pool = require("../../config/db");
const station2 = require("../../station/station2/routes");

test("Automatic RFID dispatch creates exactly one shipment",
  { timeout: 30000 },
  async () => {
    let server;

    try {
      const db = await pool.query(
        "SELECT current_database() AS name"
      );

      assert.equal(
        db.rows[0].name,
        "rfid_station2_test",
        "Refusing production database"
      );

      const session = await pool.query(`
        SELECT state, batch_id
        FROM station2_scan_session
        WHERE id = 1
      `);

      assert.equal(session.rows[0]?.state, "IDLE");
      assert.equal(session.rows[0]?.batch_id, null);

      const suffix = crypto.randomUUID()
        .replaceAll("-", "")
        .slice(0, 12)
        .toUpperCase();

      const epc = "E200" + suffix;

      await pool.query(`
        INSERT INTO rfid_tags (epc, tag_status)
        VALUES ($1, 'ASSIGNED')
      `, [epc]);

      const rollResult = await pool.query(`
        INSERT INTO rolls (
          roll_code, model_code, length_m,
          status, current_station, current_location_id
        )
        VALUES (
          $1, 'D27A', 100,
          'PK_STORED', 1, 3
        )
        RETURNING roll_id
      `, ["AUTO-TEST-" + suffix]);

      const rollId = rollResult.rows[0].roll_id;

      await pool.query(`
        INSERT INTO tag_assignments (epc, roll_id)
        VALUES ($1, $2)
      `, [epc, rollId]);

      const app = express();
      app.use(express.json());
      app.use("/api/station2", station2);

      server = await new Promise(resolve => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });

      const base =
        `http://127.0.0.1:${server.address().port}`;

      async function scan(rssi = -55) {
        const response = await fetch(
          base + "/api/station2/scan/reader",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-rfid-token":
                process.env.RFID_INGEST_TOKEN
            },
            body: JSON.stringify({
              epc, plant: "PK", rssi
            })
          }
        );

        return {
          status: response.status,
          data: await response.json()
        };
      }

      // Both safety switches must be enabled.
      let response = await scan();
      assert.equal(response.status, 423);

      console.log("PASS: Dispatch safety lock");

      process.env.STATION2_DISPATCH_ENABLED = "true";

      // Weak signals must not dispatch.
      response = await scan(-90);
      assert.equal(response.status, 422);

      console.log("PASS: Weak RSSI rejected");

      // First valid scan creates the shipment.
      response = await scan();
      assert.equal(
        response.status, 200,
        JSON.stringify(response.data)
      );
      assert.equal(response.data.autoDispatched, true);

      console.log("PASS: Automatic shipment created");

      // Repeating the EPC must not create another shipment.
      response = await scan();
      assert.equal(response.status, 409);

      console.log("PASS: Duplicate scan blocked");

      const result = await pool.query(`
        SELECT
          r.status AS roll_status,
          r.current_station,
          s.status AS shipment_status,
          s.dispatched_at,
          s.shipment_id
        FROM rolls r
        JOIN shipment_rolls sr
          ON sr.roll_id = r.roll_id
        JOIN shipments s
          ON s.shipment_id = sr.shipment_id
        WHERE r.roll_id = $1
      `, [rollId]);

      assert.equal(result.rowCount, 1);
      assert.equal(result.rows[0].roll_status, "IN_TRANSIT");
      assert.equal(result.rows[0].current_station, 2);
      assert.equal(result.rows[0].shipment_status, "IN_TRANSIT");
      assert.ok(result.rows[0].dispatched_at);

      const history = await pool.query(`
        SELECT COUNT(*)::int AS qty
        FROM roll_events
        WHERE roll_id = $1
          AND event_type = 'DISPATCHED'
      `, [rollId]);

      assert.equal(history.rows[0].qty, 1);

      const queueResponse = await fetch(
        base + "/api/station2/queue"
      );

      assert.equal(queueResponse.status, 200);

      const queueData = await queueResponse.json();

      assert.ok(
        queueData.queue.dispatched.some(
          roll => roll.id === "AUTO-TEST-" + suffix
        )
      );

      assert.ok(
        !queueData.queue.waiting.some(
          roll => roll.id === "AUTO-TEST-" + suffix
        )
      );

      console.log("PASS: Roll moved to Dispatched");
      console.log("PASS: PostgreSQL history verified");
      console.log("SUCCESS: AUTOMATIC DISPATCH TEST COMPLETE");

    } finally {
      process.env.STATION2_AUTO_DISPATCH_ENABLED = "false";
      process.env.STATION2_DISPATCH_ENABLED = "false";

      if (server) {
        await new Promise(resolve => server.close(resolve));
      }

      await pool.end();
    }
  }
);

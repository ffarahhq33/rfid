const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

require("dotenv").config();

process.env.DB_NAME = "rfid_station2_test";
process.env.RFID_INGEST_TOKEN = "s2-test-reader";
process.env.STATION2_ADMIN_TOKEN = "s2-test-admin";
process.env.STATION2_RSSI_MIN = "-70";
process.env.STATION2_DISPATCH_ENABLED = "false";

const express = require("express");
const pool = require("../../config/db");
const station2 = require("../../station/station2/routes");

const admin = {
  "Content-Type": "application/json",
  "x-station2-admin-token": process.env.STATION2_ADMIN_TOKEN
};

async function request(base, path, method, body, headers = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { ...admin, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  const data = await response.json();
  return { status: response.status, data };
}

test("Open-ended loading through confirmed PK dispatch",
  { timeout: 30000 },
  async () => {
    let server;
    let batchId;

    try {
      const db = await pool.query(
        "SELECT current_database() AS name"
      );

      assert.equal(
        db.rows[0].name,
        "rfid_station2_test",
        "Refusing to test against production database"
      );

      const prefix = crypto.randomUUID()
        .replaceAll("-", "")
        .slice(0, 12)
        .toUpperCase();

      const epc = "E200" + prefix;
      const rollCode = "DISPATCH-TEST-" + prefix;

      batchId = crypto.randomUUID();

      await pool.query(`
        INSERT INTO rfid_tags (epc, tag_status)
        VALUES ($1, 'ASSIGNED')
      `, [epc]);

      const rollResult = await pool.query(`
        INSERT INTO rolls (
          roll_code,
          model_code,
          length_m,
          status,
          current_station,
          current_location_id
        )
        VALUES (
          $1, 'D27A', 100,
          'PK_STORED', 1, 3
        )
        RETURNING roll_id
      `, [rollCode]);

      const rollId = rollResult.rows[0].roll_id;

      await pool.query(`
        INSERT INTO tag_assignments (epc, roll_id)
        VALUES ($1, $2)
      `, [epc, rollId]);

      await pool.query(`
        INSERT INTO station2_dispatch_batches (
          batch_id,
          destination,
          vehicle_no,
          expected_qty,
          status
        )
        VALUES (
          $1, 'SDY', 'TEST-VEHICLE',
          NULL, 'PREPARING'
        )
      `, [batchId]);

      await pool.query(`
        UPDATE station2_scan_session
        SET batch_id = NULL,
            state = 'IDLE',
            updated_at = NOW()
        WHERE id = 1
      `);

      const app = express();
      app.use(express.json());
      app.use("/api/station2", station2);

      server = await new Promise(resolve => {
        const s = app.listen(0, "127.0.0.1", () => {
          resolve(s);
        });
      });

      const base =
        `http://127.0.0.1:${server.address().port}/api/station2`;

      // 1. Activate loading.
      const activate = await request(
        base,
        "/ops/session/activate",
        "POST",
        { batchId }
      );

      assert.equal(
        activate.status, 200,
        JSON.stringify(activate.data)
      );

      console.log("PASS: Open-ended loading activated");

      // 2. Scan an eligible registered RFID tag.
      const scan = await request(
        base,
        "/scan/reader",
        "POST",
        {
          epc,
          rssi: -55,
          plant: "PK"
        },
        {
          "x-rfid-token": process.env.RFID_INGEST_TOKEN
        }
      );

      assert.equal(
        scan.status, 200,
        JSON.stringify(scan.data)
      );

      let collected = 0;

      for (let attempt = 0; attempt < 40; attempt++) {
        const result = await pool.query(`
          SELECT COUNT(*)::int AS qty
          FROM station2_dispatch_batch_rolls
          WHERE batch_id = $1
        `, [batchId]);

        collected = result.rows[0].qty;

        if (collected === 1) break;

        await new Promise(resolve =>
          setTimeout(resolve, 100)
        );
      }

      assert.equal(collected, 1);

      console.log("PASS: RFID collected one roll");

      // 3. Finish loading.
      const finish = await request(
        base,
        "/ops/session/finish",
        "POST",
        {}
      );

      assert.equal(
        finish.status, 200,
        JSON.stringify(finish.data)
      );

      const ready = await pool.query(`
        SELECT status, expected_qty
        FROM station2_dispatch_batches
        WHERE batch_id = $1
      `, [batchId]);

      assert.equal(ready.rows[0].status, "READY");
      assert.equal(ready.rows[0].expected_qty, null);

      console.log("PASS: Batch finished as READY");

      // 4. Confirm locked dispatch cannot proceed.
      const locked = await request(
        base,
        `/ops/batches/${batchId}/dispatch`,
        "POST",
        {}
      );

      assert.equal(
        locked.status, 423,
        JSON.stringify(locked.data)
      );

      console.log("PASS: Dispatch safety lock works");

      // 5. Enable dispatch for this isolated test process.
      process.env.STATION2_DISPATCH_ENABLED = "true";

      const dispatched = await request(
        base,
        `/ops/batches/${batchId}/dispatch`,
        "POST",
        {}
      );

      assert.equal(
        dispatched.status, 200,
        JSON.stringify(dispatched.data)
      );

      assert.equal(dispatched.data.rollCount, 1);
      assert.equal(dispatched.data.status, "IN_TRANSIT");

      // 6. Verify persisted database changes.
      const result = await pool.query(`
        SELECT
          b.status AS batch_status,
          r.status AS roll_status,
          r.current_station,
          s.status AS shipment_status,
          s.dispatched_at,
          s.shipment_code
        FROM station2_dispatch_batches b
        JOIN station2_dispatch_batch_rolls br
          ON br.batch_id = b.batch_id
        JOIN rolls r
          ON r.roll_id = br.roll_id
        JOIN shipment_rolls sr
          ON sr.roll_id = r.roll_id
        JOIN shipments s
          ON s.shipment_id = sr.shipment_id
        WHERE b.batch_id = $1
      `, [batchId]);

      assert.equal(result.rowCount, 1);

      const row = result.rows[0];

      assert.equal(row.batch_status, "DISPATCHED");
      assert.equal(row.roll_status, "IN_TRANSIT");
      assert.equal(row.current_station, 2);
      assert.equal(row.shipment_status, "IN_TRANSIT");
      assert.ok(row.dispatched_at);
      assert.ok(row.shipment_code);

      const history = await pool.query(`
        SELECT COUNT(*)::int AS qty
        FROM roll_events
        WHERE shipment_id = $1
          AND event_type = 'DISPATCHED'
      `, [dispatched.data.shipmentId]);

      assert.equal(history.rows[0].qty, 1);

      const movement = await pool.query(`
        SELECT COUNT(*)::int AS qty
        FROM station2_dispatch_movements
        WHERE batch_id = $1
      `, [batchId]);

      assert.equal(movement.rows[0].qty, 1);

      console.log("PASS: Shipment created");
      console.log("PASS: Roll status IN_TRANSIT");
      console.log("PASS: Movement history recorded");
      console.log("PASS: Batch status DISPATCHED");

      // 7. Verify duplicate dispatch is rejected.
      const again = await request(
        base,
        `/ops/batches/${batchId}/dispatch`,
        "POST",
        {}
      );

      assert.notEqual(again.status, 200);

      console.log("PASS: Duplicate dispatch rejected");
      console.log("SUCCESS: COMPLETE DISPATCH WORKFLOW");

    } finally {
      process.env.STATION2_DISPATCH_ENABLED = "false";

      await pool.query(`
        UPDATE station2_scan_session
        SET batch_id = NULL,
            state = 'IDLE',
            updated_at = NOW()
        WHERE id = 1
      `).catch(() => {});

      if (server) {
        await new Promise(resolve =>
          server.close(resolve)
        );
      }

      await pool.end();
    }
  }
);

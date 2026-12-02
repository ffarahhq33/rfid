const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

require("dotenv").config();

process.env.DB_NAME = "rfid_station2_test";
process.env.RFID_INGEST_TOKEN = "capacity-test-reader";
process.env.STATION2_ADMIN_TOKEN = "capacity-test-admin";
process.env.STATION2_RSSI_MIN = "-70";

const express = require("express");
const pool = require("../../config/db");
const router = require("../../station/station2/routes");

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

test("Full batch pauses and rejects additional rolls",
  { timeout: 15000 },
  async () => {

    const check = await pool.query(
      "SELECT current_database() AS db"
    );

    assert.equal(check.rows[0].db, "rfid_station2_test");

    const batchId = crypto.randomUUID();
    const epcs = [];
    let server;

    async function addTestRoll() {
      const id = crypto.randomUUID()
        .replaceAll("-", "")
        .slice(0, 12)
        .toUpperCase();

      const epc = "E200" + id;

      await pool.query(
        `INSERT INTO rfid_tags (epc, tag_status)
         VALUES ($1, 'ASSIGNED')`, [epc]
      );

      const roll = await pool.query(
        `INSERT INTO rolls
          (roll_code, model_code, length_m, status,
           current_station, current_location_id)
         VALUES ($1, 'D27A', 100, 'PK_STORED', 1, 3)
         RETURNING roll_id`,
        ["CAPACITY-" + id]
      );

      await pool.query(
        `INSERT INTO tag_assignments (epc, roll_id)
         VALUES ($1, $2)`,
        [epc, roll.rows[0].roll_id]
      );

      return epc;
    }

    try {
      epcs.push(await addTestRoll());
      epcs.push(await addTestRoll());

      await pool.query(
        `INSERT INTO station2_dispatch_batches
          (batch_id, expected_qty, status)
         VALUES ($1, 1, 'PREPARING')`,
        [batchId]
      );

      await pool.query(
        `UPDATE station2_scan_session
         SET state='IDLE', batch_id=NULL
         WHERE id=1`
      );

      const app = express();
      app.use(express.json());
      app.use("/api/station2", router);

      server = await new Promise(resolve => {
        const s = app.listen(0, "127.0.0.1",
          () => resolve(s));
      });

      const base =
        `http://127.0.0.1:${server.address().port}/api/station2`;

      async function post(path, body, reader=false) {
        const response = await fetch(base + path, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [reader ? "x-rfid-token" :
              "x-station2-admin-token"]:
              reader ? "capacity-test-reader" :
                "capacity-test-admin"
          },
          body: JSON.stringify(body)
        });

        return response;
      }

      const activated = await post(
        "/ops/session/activate", { batchId }
      );

      assert.equal(activated.status, 200);

      async function scan(epc) {
        const res = await post(
          "/scan/reader",
          { epc, plant: "PK", rssi: -60 },
          true
        );
        assert.equal(res.status, 200);
      }

      await scan(epcs[0]);

      let state;
      for (let i = 0; i < 40; i++) {
        const result = await pool.query(
          `SELECT state FROM station2_scan_session
           WHERE id=1`
        );
        state = result.rows[0].state;
        if (state === "PAUSED") break;
        await sleep(100);
      }

      assert.equal(state, "PAUSED");
      console.log("PASS: Batch automatically paused");

      await scan(epcs[1]);
      await sleep(200);

      const count = await pool.query(
        `SELECT COUNT(*)::int AS qty
         FROM station2_dispatch_batch_rolls
         WHERE batch_id=$1`,
        [batchId]
      );

      assert.equal(count.rows[0].qty, 1);
      console.log("PASS: Batch capacity remains 1/1");

    } finally {
      await pool.query(
        `UPDATE station2_scan_session
         SET state='IDLE', batch_id=NULL
         WHERE id=1`
      ).catch(() => {});

      if (server) {
        await new Promise(resolve =>
          server.close(resolve));
      }

      await pool.end();
    }
  }
);

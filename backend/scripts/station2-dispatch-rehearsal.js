const { Pool } = require("pg");
const crypto = require("crypto");

const DATABASE = "rfid_station2_test";
const BATCH_ID = "387a06fa-8a6b-4006-82da-da81c4c563fe";

const pool = new Pool({
  host: "/var/run/postgresql",
  user: "postgres",
  database: DATABASE,
  max: 2
});

async function rehearseDispatch(injectFailure = false) {
  const client = await pool.connect();
  let started = false;
  let shipmentCode = null;

  try {
    const db = await client.query("SELECT current_database() AS name");

    if (db.rows[0].name !== DATABASE) {
      throw new Error("SAFETY STOP: Wrong database");
    }

    await client.query("BEGIN");
    started = true;
    await client.query("SET LOCAL lock_timeout = '3000ms'");

    const batchResult = await client.query(`
      SELECT batch_id, expected_qty, destination, vehicle_no
      FROM station2_dispatch_batches
      WHERE batch_id = $1 AND status = 'PREPARING'
      FOR UPDATE
    `, [BATCH_ID]);

    if (batchResult.rowCount !== 1) {
      throw new Error("Batch not found or already dispatched");
    }

    const batch = batchResult.rows[0];

    if (batch.destination !== "SDY") {
      throw new Error("Invalid destination");
    }

    const rolls = await client.query(`
      SELECT r.roll_id, r.roll_code, r.status,
             r.current_station, r.current_location_id, br.epc
      FROM station2_dispatch_batch_rolls br
      JOIN rolls r ON r.roll_id = br.roll_id
      WHERE br.batch_id = $1
      ORDER BY r.roll_id
      FOR UPDATE OF r
    `, [BATCH_ID]);

    if (rolls.rowCount !== batch.expected_qty) {
      throw new Error("Batch quantity mismatch");
    }

    for (const roll of rolls.rows) {
      if (roll.status !== "PK_STORED" ||
          Number(roll.current_station) !== 1) {
        throw new Error(`Ineligible roll: ${roll.roll_code}`);
      }

      const active = await client.query(`
        SELECT 1
        FROM shipment_rolls sr
        JOIN shipments s ON s.shipment_id = sr.shipment_id
        WHERE sr.roll_id = $1
          AND s.status IN (
            'PREPARING', 'IN_TRANSIT', 'PARTIALLY_RECEIVED'
          )
        LIMIT 1
      `, [roll.roll_id]);

      if (active.rowCount > 0) {
        throw new Error(`Already assigned: ${roll.roll_code}`);
      }
    }

    console.log(`PASS: ${rolls.rowCount} eligible roll(s)`);

    shipmentCode = "TEST-S2-" +
      crypto.randomUUID().replace(/-/g, "").slice(0, 20);

    const shipment = await client.query(`
      INSERT INTO shipments (
        shipment_code, origin_site, destination_site,
        status, vehicle_no, dispatched_at
      )
      VALUES ($1, 'PK', 'SDY', 'IN_TRANSIT', $2, NOW())
      RETURNING shipment_id
    `, [shipmentCode, batch.vehicle_no || "TEST-PK-001"]);

    const shipmentId = shipment.rows[0].shipment_id;

    if (injectFailure) {
      throw new Error("INJECTED_FAILURE_AFTER_SHIPMENT");
    }

    await client.query(`
      INSERT INTO shipment_rolls (
        shipment_id, roll_id, scanned_out_at
      )
      SELECT $1, roll_id, NOW()
      FROM station2_dispatch_batch_rolls
      WHERE batch_id = $2
    `, [shipmentId, BATCH_ID]);

    await client.query(`
      INSERT INTO roll_events (
        roll_id, station_id, shipment_id,
        event_type, action_label, reference_code, site
      )
      SELECT roll_id, 2, $1,
             'DISPATCHED', 'Dispatched PK to SDY', $2, 'PK'
      FROM station2_dispatch_batch_rolls
      WHERE batch_id = $3
    `, [shipmentId, shipmentCode, BATCH_ID]);

    await client.query(`
      INSERT INTO station2_dispatch_movements (
        batch_id, roll_id, epc, from_station, to_station
      )
      SELECT batch_id, roll_id, epc, 2, 3
      FROM station2_dispatch_batch_rolls
      WHERE batch_id = $1
    `, [BATCH_ID]);

    const updated = await client.query(`
      UPDATE rolls
      SET status = 'IN_TRANSIT',
          current_station = 2,
          current_location_id = NULL,
          updated_at = NOW()
      WHERE roll_id IN (
        SELECT roll_id
        FROM station2_dispatch_batch_rolls
        WHERE batch_id = $1
      )
      RETURNING roll_id
    `, [BATCH_ID]);

    if (updated.rowCount !== rolls.rowCount) {
      throw new Error("Roll update count mismatch");
    }

    const batchUpdate = await client.query(`
      UPDATE station2_dispatch_batches
      SET status = 'DISPATCHED', dispatched_at = NOW()
      WHERE batch_id = $1 AND status = 'PREPARING'
      RETURNING batch_id
    `, [BATCH_ID]);

    if (batchUpdate.rowCount !== 1) {
      throw new Error("Batch update failed");
    }

    console.log(`PASS: Shipment created: ${shipmentCode}`);
    console.log("PASS: Shipment rolls and movement history inserted");
    console.log("PASS: Roll and batch statuses updated");

  } finally {
    if (started) {
      await client.query("ROLLBACK");
      console.log("ROLLBACK: All rehearsal changes reverted");
    }

    client.release();
  }

  return shipmentCode;
}

async function main() {
  try {
    console.log("\nTEST 1: Successful dispatch rehearsal");

    const code = await rehearseDispatch();

    console.log("\nTEST 2: Simulated failure after shipment creation");

    try {
      await rehearseDispatch(true);
      throw new Error("Failure injection was not triggered");
    } catch (error) {
      if (error.message !== "INJECTED_FAILURE_AFTER_SHIPMENT") {
        throw error;
      }
      console.log("PASS: Injected failure handled");
    }

    const result = await pool.query(`
      SELECT
        (SELECT status
         FROM station2_dispatch_batches
         WHERE batch_id = $1) AS batch_status,
        (SELECT COUNT(*)::int
         FROM shipments
         WHERE shipment_code = $2) AS saved_shipments,
        (SELECT COUNT(*)::int
         FROM station2_dispatch_batch_rolls br
         JOIN rolls r ON r.roll_id = br.roll_id
         WHERE br.batch_id = $1 AND r.status <> 'PK_STORED'
        ) AS changed_rolls
    `, [BATCH_ID, code]);

    const state = result.rows[0];

    if (state.batch_status !== "PREPARING" ||
        state.saved_shipments !== 0 ||
        state.changed_rolls !== 0) {
      throw new Error("FAIL: Test database state unexpected");
    }

    console.log("\nPASS: Batch remains PREPARING");
    console.log("PASS: No rehearsal shipment saved");
    console.log("PASS: No rolls left in an incorrect status");
    console.log("\nSTATION 2 REHEARSAL PASSED");
  } catch (error) {
    console.error("\nTEST FAILED:", error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();

const crypto = require("crypto");

function attachAutomaticDispatch(router, pool) {
  const enabled = () =>
    process.env.STATION2_AUTO_DISPATCH_ENABLED === "true";

  function tokenMatches(supplied) {
    const expected = process.env.RFID_INGEST_TOKEN || "";
    if (!expected || !supplied) return false;

    const a = Buffer.from(expected);
    const b = Buffer.from(supplied);

    return a.length === b.length &&
      crypto.timingSafeEqual(a, b);
  }

  router.post("/scan/reader", async (req, res, next) => {
    // Preserve existing RFID behavior until explicitly enabled.
    if (!enabled()) return next();

    if (process.env.STATION2_DISPATCH_ENABLED !== "true") {
      return res.status(423).json({
        success: false,
        message: "Automatic dispatch is locked"
      });
    }

    if (!tokenMatches(req.get("x-rfid-token") || "")) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized RFID reader"
      });
    }

    if (req.body?.plant !== "PK") {
      return res.status(400).json({
        success: false,
        message: "Invalid plant"
      });
    }

    const epc = String(req.body?.epc || "")
      .trim()
      .toUpperCase();

    // Rehearsal safety: dispatch only the explicitly
    // authorized test EPC while this filter is configured.
    const testEpc = String(
      process.env.STATION2_AUTO_TEST_EPC || ""
    ).trim().toUpperCase();

    if (testEpc && epc !== testEpc) {
      return res.status(409).json({
        success: false,
        message: "RFID not authorized for rehearsal"
      });
    }

    const rssi = req.body?.rssi;
    const minRssi = Number(
      process.env.STATION2_AUTO_RSSI_MIN ?? -50
    );

    if (!/^(?:[A-F0-9]{2}){4,32}$/.test(epc)) {
      return res.status(400).json({
        success: false,
        message: "Invalid EPC"
      });
    }

    if (
      !Number.isInteger(rssi) ||
      rssi < -128 ||
      rssi > 127 ||
      !Number.isFinite(minRssi) ||
      rssi < minRssi
    ) {
      return res.status(422).json({
        success: false,
        message: "RFID signal below dispatch threshold"
      });
    }

    let client;

    try {
      client = await pool.connect();
      await client.query("BEGIN");
      await client.query(
        "SET LOCAL lock_timeout = '5000ms'"
      );

      // Serialize with the existing loading workflow.
      const session = await client.query(`
        SELECT batch_id, state
        FROM station2_scan_session
        WHERE id = 1
        FOR UPDATE
      `);

      if (
        session.rowCount !== 1 ||
        session.rows[0].state !== "IDLE" ||
        session.rows[0].batch_id !== null
      ) {
        const error = new Error(
          "Existing loading session must be IDLE"
        );
        error.httpStatus = 409;
        throw error;
      }

      const result = await client.query(`
        SELECT
          r.roll_id,
          r.roll_code,
          r.status,
          r.current_station,
          sl.site,
          sl.active
        FROM tag_assignments ta
        JOIN rfid_tags rt
          ON rt.epc = ta.epc
        JOIN rolls r
          ON r.roll_id = ta.roll_id
        LEFT JOIN storage_locations sl
          ON sl.location_id = r.current_location_id
        WHERE ta.epc = $1
          AND ta.released_at IS NULL
        FOR UPDATE OF r
      `, [epc]);

      if (result.rowCount !== 1) {
        const error = new Error(
          "RFID not registered or assignment invalid"
        );
        error.httpStatus = 404;
        throw error;
      }

      const roll = result.rows[0];

      if (
        roll.status !== "PK_STORED" ||
        Number(roll.current_station) !== 1 ||
        roll.site !== "PK" ||
        roll.active !== true
      ) {
        const error = new Error(
          "Roll not eligible for dispatch"
        );
        error.httpStatus = 409;
        throw error;
      }

      // Prevent dispatching a roll belonging to a
      // pending or completed loading batch.
      const assigned = await client.query(`
        SELECT 1
        FROM station2_dispatch_batch_rolls br
        JOIN station2_dispatch_batches b
          ON b.batch_id = br.batch_id
        WHERE br.roll_id = $1
          AND b.status IN (
            'PREPARING', 'READY', 'DISPATCHED'
          )
        LIMIT 1
      `, [roll.roll_id]);

      if (assigned.rowCount) {
        const error = new Error(
          "Roll already belongs to a dispatch batch"
        );
        error.httpStatus = 409;
        throw error;
      }

      // Do not create another shipment for an already
      // shipped roll, even if an old status was restored.
      const previouslyShipped = await client.query(`
        SELECT 1
        FROM shipment_rolls
        WHERE roll_id = $1
        LIMIT 1
      `, [roll.roll_id]);

      if (previouslyShipped.rowCount) {
        const error = new Error(
          "Roll already has a shipment"
        );
        error.httpStatus = 409;
        throw error;
      }

      const shipmentCode =
        "RF-PK-AUTO-" +
        crypto.randomUUID()
          .replace(/-/g, "")
          .toUpperCase();

      const shipmentResult = await client.query(`
        INSERT INTO shipments (
          shipment_code,
          origin_site,
          destination_site,
          status,
          dispatched_at
        )
        VALUES (
          $1, 'PK', 'SDY', 'IN_TRANSIT', NOW()
        )
        RETURNING shipment_id, shipment_code
      `, [shipmentCode]);

      const shipment = shipmentResult.rows[0];

      await client.query(`
        INSERT INTO shipment_rolls (
          shipment_id, roll_id, scanned_out_at
        )
        VALUES ($1, $2, NOW())
      `, [shipment.shipment_id, roll.roll_id]);

      await client.query(`
        INSERT INTO roll_events (
          roll_id,
          station_id,
          shipment_id,
          event_type,
          action_label,
          reference_code,
          site
        )
        VALUES (
          $1, 2, $2,
          'DISPATCHED',
          'Automatically dispatched from PK to SDY',
          $3, 'PK'
        )
      `, [
        roll.roll_id,
        shipment.shipment_id,
        shipment.shipment_code
      ]);

      const changed = await client.query(`
        UPDATE rolls
        SET status = 'IN_TRANSIT',
            current_station = 2,
            current_location_id = NULL,
            updated_at = NOW()
        WHERE roll_id = $1
          AND status = 'PK_STORED'
        RETURNING roll_id
      `, [roll.roll_id]);

      if (changed.rowCount !== 1) {
        throw new Error("Roll status update failed");
      }

      await client.query("COMMIT");

      console.log(
        "[STATION 2 AUTO DISPATCH]",
        roll.roll_code,
        shipment.shipment_code
      );

      return res.json({
        success: true,
        duplicate: false,
        autoDispatched: true,
        status: "IN_TRANSIT",
        rollId: roll.roll_code,
        shipmentId: shipment.shipment_id,
        shipmentCode: shipment.shipment_code
      });

    } catch (error) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }

      const status = error.httpStatus || 500;

      if (status === 500) {
        console.error(
          "[AUTO DISPATCH ERROR]",
          error.message
        );
      }

      return res.status(status).json({
        success: false,
        message: status === 500
          ? "Automatic dispatch failed"
          : error.message
      });

    } finally {
      if (client) client.release();
    }
  });
}

module.exports = { attachAutomaticDispatch };

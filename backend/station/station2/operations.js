const crypto = require("crypto");

function attachStation2Operations(router, pool) {
  const RSSI_MIN = Number(
    process.env.STATION2_RSSI_MIN ?? -50
  );

  const SCAN_WINDOW = Number(
    process.env.STATION2_SCAN_WINDOW_SECONDS ?? 300
  );

  function equalSecret(expected, supplied) {
    if (!expected || !supplied) return false;

    const a = Buffer.from(expected);
    const b = Buffer.from(supplied);

    return a.length === b.length &&
      crypto.timingSafeEqual(a, b);
  }

  function readerAuthorized(req) {
    return equalSecret(
      process.env.RFID_INGEST_TOKEN,
      req.get("x-rfid-token") || ""
    );
  }

  function requireAdmin(req, res, next) {
    if (!equalSecret(
      process.env.STATION2_ADMIN_TOKEN,
      req.get("x-station2-admin-token") || ""
    )) {
      return res.status(401).json({
        success: false,
        message: "Station 2 authorization required"
      });
    }

    next();
  }

  function normalizeEpc(value) {
    const epc = String(value || "").trim().toUpperCase();

    return /^(?:[A-F0-9]{2}){4,32}$/.test(epc)
      ? epc
      : null;
  }

  function validRssi(value) {
    return Number.isInteger(value) &&
      value >= -128 &&
      value <= 127;
  }

  function classify(status, rssi) {
    if (status === 404) return "UNKNOWN";
    if (status === 409) return "INELIGIBLE";
    if (status >= 500) return "ERROR";
    if (status !== 200) return "REJECTED";
    if (!validRssi(rssi)) return "NO_RSSI";
    if (rssi < RSSI_MIN) return "WEAK_SIGNAL";
    return "ACCEPTED";
  }

  // Observe authorized physical scans.
  // The original scan handler still processes the request.
  router.post("/scan/reader", (req, res, next) => {
    if (!readerAuthorized(req) || req.body?.plant !== "PK") {
      return next();
    }

    const epc = normalizeEpc(req.body?.epc);
    if (!epc) return next();

    const rssi = validRssi(req.body?.rssi)
      ? req.body.rssi
      : null;

    res.once("finish", () => {
      const result = classify(res.statusCode, rssi);

      pool.query(
        `INSERT INTO station2_scan_history
           (epc, rssi, source, http_status, result)
         VALUES ($1, $2, 'RFID_READER', $3, $4)`,
        [epc, rssi, res.statusCode, result]
      ).catch(error => {
        console.error(
          "[STATION 2 HISTORY ERROR]",
          error.message
        );
      });
    });

    next();
  });

  // All operations endpoints require a private token.
  router.use("/ops", requireAdmin);

  router.get("/ops/config", (req, res) => {
    res.json({
      station: 2,
      name: "PK Dispatch",
      rssiThreshold: RSSI_MIN,
      recentScanSeconds: SCAN_WINDOW,
      dispatchEnabled: false,
      frontendChanged: false
    });
  });

  router.get("/ops/history", async (req, res) => {
    try {
      const result = await pool.query(`
        SELECT *
        FROM station2_scan_history
        ORDER BY scanned_at DESC, id DESC
        LIMIT 100
      `);

      res.json({
        total: result.rowCount,
        scans: result.rows
      });
    } catch (error) {
      console.error("[STATION 2 HISTORY]", error);
      res.status(500).json({
        success: false,
        message: "Cannot load scan history"
      });
    }
  });

  router.post("/ops/batches", async (req, res) => {
    const rawQty = req.body?.expectedQty;
    const expectedQty =
      rawQty == null || rawQty === ""
        ? null
        : Number(rawQty);

    if (
      expectedQty !== null && !Number.isSafeInteger(expectedQty) ||
      expectedQty !== null && expectedQty < 1 ||
      expectedQty !== null && expectedQty > 500
    ) {
      return res.status(400).json({
        success: false,
        message: "expectedQty must be between 1 and 500"
      });
    }

    const vehicleNo = String(
      req.body?.vehicleNo || ""
    ).trim().slice(0, 80);

    const id = crypto.randomUUID();

    try {
      const result = await pool.query(
        `INSERT INTO station2_dispatch_batches
           (batch_id, destination, vehicle_no, expected_qty)
         VALUES ($1, 'SDY', $2, $3)
         RETURNING *`,
        [id, vehicleNo || null, expectedQty]
      );

      res.status(201).json({
        success: true,
        batch: result.rows[0]
      });
    } catch (error) {
      console.error("[STATION 2 CREATE BATCH]", error);
      res.status(500).json({
        success: false,
        message: "Cannot create batch"
      });
    }
  });

  router.get("/ops/batches/:id", async (req, res) => {
    try {
      const batchResult = await pool.query(
        `SELECT *
         FROM station2_dispatch_batches
         WHERE batch_id = $1`,
        [req.params.id]
      );

      if (!batchResult.rowCount) {
        return res.status(404).json({
          success: false,
          message: "Batch not found"
        });
      }

      const rollsResult = await pool.query(
        `SELECT
           br.roll_id,
           r.roll_code,
           r.model_code,
           r.lot_no,
           r.status AS roll_status,
           br.epc,
           br.rssi,
           br.added_at
         FROM station2_dispatch_batch_rolls br
         JOIN rolls r ON r.roll_id = br.roll_id
         WHERE br.batch_id = $1
         ORDER BY br.added_at`,
        [req.params.id]
      );

      const batch = batchResult.rows[0];
      const actualQty = rollsResult.rowCount;

      res.json({
        batch,
        actualQty,
        remainingQty: Math.max(
          batch.expected_qty == null ? null : batch.expected_qty - actualQty,
          0
        ),
        quantityMatched: batch.expected_qty == null ? null : actualQty === batch.expected_qty,
        rolls: rollsResult.rows,
        dispatchEnabled: false
      });
    } catch (error) {
      res.status(error.code === "22P02" ? 400 : 500).json({
        success: false,
        message: "Cannot load batch"
      });
    }
  });

  router.post("/ops/batches/:id/rolls", async (req, res) => {
    const epc = normalizeEpc(req.body?.epc);

    if (!epc) {
      return res.status(400).json({
        success: false,
        message: "Invalid EPC"
      });
    }

    const client = await pool.connect().catch(() => null);

    if (!client) {
      return res.status(503).json({
        success: false,
        message: "Database unavailable"
      });
    }

    try {
      await client.query("BEGIN");

      const batchResult = await client.query(
        `SELECT *
         FROM station2_dispatch_batches
         WHERE batch_id = $1
         FOR UPDATE`,
        [req.params.id]
      );

      if (!batchResult.rowCount) {
        throw { status: 404, message: "Batch not found" };
      }

      const batch = batchResult.rows[0];

      if (batch.status !== "PREPARING") {
        throw { status: 409, message: "Batch is not open" };
      }

      const rollResult = await client.query(
        `SELECT
           r.roll_id,
           r.roll_code,
           r.status,
           r.model_code,
           ta.epc,
           EXISTS (
             SELECT 1
             FROM shipment_rolls sr
             JOIN shipments s
               ON s.shipment_id = sr.shipment_id
             WHERE sr.roll_id = r.roll_id
               AND s.status IN ('IN_TRANSIT', 'PARTIALLY_RECEIVED')
           ) AS already_out
         FROM tag_assignments ta
         JOIN rfid_tags t ON t.epc = ta.epc
         JOIN rolls r ON r.roll_id = ta.roll_id
         WHERE ta.epc = $1
           AND ta.released_at IS NULL
         ORDER BY ta.assigned_at DESC
         LIMIT 1
         FOR UPDATE OF r`,
        [epc]
      );

      const roll = rollResult.rows[0];

      if (!roll) {
        throw { status: 404, message: "EPC not registered" };
      }


      const locationCheck = await client.query(
        `SELECT r.roll_id
         FROM rolls r
         JOIN storage_locations l
           ON l.location_id = r.current_location_id
         WHERE r.roll_id = $1
           AND r.current_station = 1
           AND l.site = 'PK'
           AND l.active = TRUE`,
        [roll.roll_id]
      );

      if (!locationCheck.rowCount) {
        throw {
          status: 409,
          message: "Roll must be at Station 1 in active PK storage"
        };
      }

      if (roll.status !== "PK_STORED" || roll.already_out) {
        throw {
          status: 409,
          message: "Roll is not eligible for dispatch"
        };
      }

      const scanResult = await client.query(
        `SELECT rssi, scanned_at
         FROM station2_scan_history
         WHERE epc = $1
           AND source = 'RFID_READER'
           AND result = 'ACCEPTED'
           AND scanned_at >= NOW() - ($2::int * INTERVAL '1 second')
         ORDER BY scanned_at DESC, id DESC
         LIMIT 1`,
        [epc, SCAN_WINDOW]
      );

      if (!scanResult.rowCount) {
        throw {
          status: 409,
          message:
            "No recent accepted physical scan meeting RSSI threshold"
        };
      }

      const existingMovement = await client.query(
        `SELECT movement_id
         FROM station2_dispatch_movements
         WHERE roll_id = $1
         LIMIT 1`,
        [roll.roll_id]
      );

      if (existingMovement.rowCount) {
        throw {
          status: 409,
          message: "Roll has an existing Station 2 movement"
        };
      }

      const otherBatch = await client.query(
        `SELECT br.batch_id
         FROM station2_dispatch_batch_rolls br
         JOIN station2_dispatch_batches b
           ON b.batch_id = br.batch_id
         WHERE br.roll_id = $1
           AND b.status IN ('PREPARING', 'READY')
           AND br.batch_id <> $2
         LIMIT 1`,
        [roll.roll_id, batch.batch_id]
      );

      if (otherBatch.rowCount) {
        throw {
          status: 409,
          message: "Roll is already in another open batch"
        };
      }

      const countResult = await client.query(
        `SELECT COUNT(*)::int AS total
         FROM station2_dispatch_batch_rolls
         WHERE batch_id = $1`,
        [batch.batch_id]
      );

      const existsResult = await client.query(
        `SELECT 1
         FROM station2_dispatch_batch_rolls
         WHERE batch_id = $1 AND roll_id = $2`,
        [batch.batch_id, roll.roll_id]
      );

      if (!existsResult.rowCount &&
          batch.expected_qty != null && countResult.rows[0].total >= batch.expected_qty) {
        throw {
          status: 409,
          message: "Expected batch quantity already reached"
        };
      }

      const insert = await client.query(
        `INSERT INTO station2_dispatch_batch_rolls
           (batch_id, roll_id, epc, rssi)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (batch_id, roll_id)
         DO NOTHING
         RETURNING roll_id`,
        [
          batch.batch_id,
          roll.roll_id,
          epc,
          scanResult.rows[0].rssi
        ]
      );

      await client.query("COMMIT");

      res.json({
        success: true,
        duplicate: insert.rowCount === 0,
        rollCode: roll.roll_code,
        epc,
        rssi: scanResult.rows[0].rssi,
        batchId: batch.batch_id,
        message: "Roll prepared for dispatch; not dispatched"
      });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});

      console.error(
        "[STATION 2 PREPARE]",
        error.message
      );

      res.status(error.status ||
        (error.code === "22P02" ? 400 : 500)).json({
        success: false,
        message: error.status
          ? error.message
          : "Could not prepare roll"
      });
    } finally {
      client.release();
    }
  });

  // Dispatch requires administrator authorization.
  // The dispatch service retains its own safety lock.
  router.post(
    "/ops/batches/:id/dispatch",
    requireAdmin,
    async (req, res) => {
      try {
        const { dispatchStation2Batch } =
          require("./dispatch-service");

        const result = await dispatchStation2Batch(
          pool,
          req.params.id
        );

        return res.json(result);

      } catch (error) {
        if (error.message === "STATION2_DISPATCH_LOCKED") {
          return res.status(423).json({
            success: false,
            dispatchEnabled: false,
            message:
              "Dispatch locked until Station 3 integration is validated"
          });
        }

        const knownErrors = [
          "INVALID_BATCH_ID",
          "BATCH_NOT_FOUND",
          "BATCH_ALREADY_PROCESSED",
          "INVALID_DESTINATION",
          "SCANNING_STILL_ACTIVE",
          "BATCH_QUANTITY_MISMATCH",
          "ROLL_UPDATE_MISMATCH",
          "SHIPMENT_ROLL_COUNT_MISMATCH",
          "BATCH_UPDATE_FAILED"
        ];

        const status = error.message === "BATCH_NOT_FOUND"
          ? 404
          : error.message === "INVALID_BATCH_ID"
          ? 400
          : knownErrors.includes(error.message)
          ? 409
          : error.message.startsWith("ROLL_NOT_ELIGIBLE:") ||
            error.message.startsWith("RFID_ASSIGNMENT_INVALID:") ||
            error.message.startsWith("ROLL_ALREADY_IN_SHIPMENT:")
          ? 409
          : 500;

        if (status === 500) {
          console.error(
            "[STATION 2 DISPATCH]",
            error
          );
        }

        return res.status(status).json({
          success: false,
          message: status === 500
            ? "Dispatch failed"
            : error.message
        });
      }
    }
  );
}

module.exports = { attachStation2Operations };

const crypto = require("crypto");

function attachAutoCollection(router, pool) {
  const threshold = Number(
    process.env.STATION2_RSSI_MIN ?? -70
  );

  function authorized(req, envName, headerName) {
    const secret = process.env[envName] || "";
    const supplied = req.get(headerName) || "";

    if (!secret || !supplied) return false;

    const a = Buffer.from(secret);
    const b = Buffer.from(supplied);

    return a.length === b.length &&
      crypto.timingSafeEqual(a, b);
  }

  function admin(req, res, next) {
    if (!authorized(
      req,
      "STATION2_ADMIN_TOKEN",
      "x-station2-admin-token"
    )) {
      return res.status(401).json({
        success: false,
        message: "Station 2 authorization required"
      });
    }

    next();
  }

  async function collect(epc, rssi) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // Lock the session row to serialize concurrent reads.
      const sessionResult = await client.query(`
        SELECT batch_id, state
        FROM station2_scan_session
        WHERE id = 1
        FOR UPDATE
      `);

      const session = sessionResult.rows[0];

      if (!session || session.state !== "ACTIVE") {
        await client.query("COMMIT");
        return;
      }

      const batchId = session.batch_id;

      async function audit(result, detail, rollId = null) {
        await client.query(
          `INSERT INTO station2_auto_events
             (batch_id, epc, roll_id, rssi, result, detail)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [batchId, epc, rollId, rssi, result, detail]
        );
      }

      if (!Number.isInteger(rssi) || rssi < threshold) {
        await audit("WEAK_SIGNAL", "RSSI below threshold");
        await client.query("COMMIT");
        return;
      }

      const batchResult = await client.query(
        `SELECT batch_id, expected_qty, status
         FROM station2_dispatch_batches
         WHERE batch_id = $1
         FOR UPDATE`,
        [batchId]
      );

      const batch = batchResult.rows[0];

      if (!batch || batch.status !== "PREPARING") {
        await audit("BATCH_CLOSED", "Batch not preparing");
        await client.query(
          `UPDATE station2_scan_session
           SET state = 'PAUSED', updated_at = NOW()
           WHERE id = 1`
        );
        await client.query("COMMIT");
        return;
      }

      const rollResult = await client.query(
        `SELECT
           r.roll_id,
           r.roll_code,
           r.status,
           r.current_station,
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
        await audit("UNKNOWN", "No active EPC assignment");
        await client.query("COMMIT");
        return;
      }


      // Only collect rolls physically assigned to PK Store.
      const locationResult = await client.query(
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

      if (!locationResult.rowCount) {
        await audit(
          "WRONG_LOCATION",
          "Roll must be in active PK storage at Station 1",
          roll.roll_id
        );
        await client.query("COMMIT");
        return;
      }

      if (roll.status !== "PK_STORED" || roll.already_out) {
        await audit(
          "INELIGIBLE",
          "Roll not eligible",
          roll.roll_id
        );
        await client.query("COMMIT");
        return;
      }

      const duplicateResult = await client.query(
        `SELECT 1
         FROM station2_dispatch_batch_rolls
         WHERE batch_id = $1 AND roll_id = $2`,
        [batchId, roll.roll_id]
      );

      if (duplicateResult.rowCount) {
        await audit(
          "DUPLICATE",
          "Already in active batch",
          roll.roll_id
        );
        await client.query("COMMIT");
        return;
      }

      const otherBatch = await client.query(
        `SELECT 1
         FROM station2_dispatch_batch_rolls br
         JOIN station2_dispatch_batches b
           ON b.batch_id = br.batch_id
         WHERE br.roll_id = $1
           AND br.batch_id <> $2
           AND b.status IN ('PREPARING', 'READY')
         LIMIT 1`,
        [roll.roll_id, batchId]
      );

      if (otherBatch.rowCount) {
        await audit(
          "OTHER_BATCH",
          "Roll already in another open batch",
          roll.roll_id
        );
        await client.query("COMMIT");
        return;
      }

      const movementResult = await client.query(
        `SELECT 1
         FROM station2_dispatch_movements
         WHERE roll_id = $1
         LIMIT 1`,
        [roll.roll_id]
      );

      if (movementResult.rowCount) {
        await audit(
          "ALREADY_MOVED",
          "Existing Station 2 movement",
          roll.roll_id
        );
        await client.query("COMMIT");
        return;
      }

      const countResult = await client.query(
        `SELECT COUNT(*)::int AS total
         FROM station2_dispatch_batch_rolls
         WHERE batch_id = $1`,
        [batchId]
      );

      const currentQty = countResult.rows[0].total;

      if (batch.expected_qty != null && currentQty >= batch.expected_qty) {
        await audit(
          "BATCH_FULL",
          "Expected quantity reached",
          roll.roll_id
        );

        await client.query(
          `UPDATE station2_scan_session
           SET state = 'PAUSED', updated_at = NOW()
           WHERE id = 1`
        );

        await client.query("COMMIT");
        return;
      }

      await client.query(
        `INSERT INTO station2_dispatch_batch_rolls
           (batch_id, roll_id, epc, rssi)
         VALUES ($1, $2, $3, $4)`,
        [batchId, roll.roll_id, epc, rssi]
      );

      await audit(
        "ADDED",
        "Automatically added after physical scan",
        roll.roll_id
      );

      // Automatically pause at the required quantity.
      if (batch.expected_qty != null && currentQty + 1 >= batch.expected_qty) {
        await client.query(
          `UPDATE station2_scan_session
           SET state = 'PAUSED', updated_at = NOW()
           WHERE id = 1`
        );
      }

      await client.query("COMMIT");

      console.log(
        "[STATION 2 AUTO ADDED]",
        roll.roll_code,
        batchId
      );
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("[STATION 2 AUTO ERROR]", error);
    } finally {
      client.release();
    }
  }

  // Observe successful, authenticated physical scans.
  // Does not replace /scan/reader.
  router.post("/scan/reader", (req, res, next) => {
    if (!authorized(
      req,
      "RFID_INGEST_TOKEN",
      "x-rfid-token"
    )) {
      return next();
    }

    if (req.body?.plant !== "PK") return next();

    const epc = String(req.body?.epc || "")
      .trim()
      .toUpperCase();

    if (!/^(?:[A-F0-9]{2}){4,32}$/.test(epc)) {
      return next();
    }

    const rssi = req.body?.rssi;

    res.once("finish", () => {
      // Only a successful backend scan can collect a roll.
      if (res.statusCode === 200) {
        collect(epc, rssi);
      }
    });

    next();
  });

  router.get("/ops/session", admin, async (req, res) => {
    try {
      const result = await pool.query(`
        SELECT
          s.batch_id,
          s.state,
          s.updated_at,
          b.expected_qty,
          b.vehicle_no,
          (
            SELECT COUNT(*)::int
            FROM station2_dispatch_batch_rolls br
            WHERE br.batch_id = s.batch_id
          ) AS collected_qty
        FROM station2_scan_session s
        LEFT JOIN station2_dispatch_batches b
          ON b.batch_id = s.batch_id
        WHERE s.id = 1
      `);

      res.json({
        success: true,
        session: result.rows[0] || null,
        rssiThreshold: threshold,
        dispatchEnabled: false
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: "Cannot load session"
      });
    }
  });

  router.post("/ops/session/activate", admin, async (req, res) => {
    const batchId = req.body?.batchId;

    if (typeof batchId !== "string") {
      return res.status(400).json({
        success: false,
        message: "batchId is required"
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

      const sessionResult = await client.query(`
        SELECT batch_id, state
        FROM station2_scan_session
        WHERE id = 1
        FOR UPDATE
      `);

      const session = sessionResult.rows[0];

      if (session?.state !== "IDLE" &&
          session?.batch_id !== batchId) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          success: false,
          message: "Stop the existing session first"
        });
      }

      const result = await client.query(
        `SELECT batch_id, expected_qty
         FROM station2_dispatch_batches
         WHERE batch_id = $1 AND status = 'PREPARING'
         FOR UPDATE`,
        [batchId]
      );

      if (!result.rowCount) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          message: "Preparing batch not found"
        });
      }

      const quantity = await client.query(
        `SELECT COUNT(*)::int AS total
         FROM station2_dispatch_batch_rolls
         WHERE batch_id = $1`,
        [batchId]
      );

      if (result.rows[0].expected_qty != null &&
          quantity.rows[0].total >= result.rows[0].expected_qty) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          success: false,
          message: "Batch already has expected quantity"
        });
      }

      await client.query(
        `UPDATE station2_scan_session
         SET batch_id = $1,
             state = 'ACTIVE',
             updated_at = NOW()
         WHERE id = 1`,
        [batchId]
      );

      await client.query("COMMIT");

      res.json({
        success: true,
        state: "ACTIVE",
        batchId
      });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      res.status(error.code === "22P02" ? 400 : 500).json({
        success: false,
        message: "Cannot activate session"
      });
    } finally {
      client.release();
    }
  });


  // Finish loading without dispatching any rolls.
  router.post("/ops/session/finish", admin, async (req, res) => {
    const client = await pool.connect().catch(() => null);

    if (!client) {
      return res.status(503).json({
        success: false,
        message: "Database unavailable"
      });
    }

    try {
      await client.query("BEGIN");

      // Same lock order as automatic RFID collection.
      const sessionResult = await client.query(`
        SELECT batch_id, state
        FROM station2_scan_session
        WHERE id = 1
        FOR UPDATE
      `);

      const session = sessionResult.rows[0];

      if (
        !session?.batch_id ||
        !["ACTIVE", "PAUSED"].includes(session.state)
      ) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          success: false,
          message: "No loading session to finish"
        });
      }

      const batchResult = await client.query(`
        SELECT batch_id, status
        FROM station2_dispatch_batches
        WHERE batch_id = $1
        FOR UPDATE
      `, [session.batch_id]);

      if (
        !batchResult.rowCount ||
        batchResult.rows[0].status !== "PREPARING"
      ) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          success: false,
          message: "Batch is not preparing"
        });
      }

      const countResult = await client.query(`
        SELECT COUNT(*)::int AS total
        FROM station2_dispatch_batch_rolls
        WHERE batch_id = $1
      `, [session.batch_id]);

      const collectedQty = countResult.rows[0].total;

      if (collectedQty === 0) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          success: false,
          message: "Cannot finish an empty batch"
        });
      }

      await client.query(`
        UPDATE station2_dispatch_batches
        SET status = 'READY'
        WHERE batch_id = $1
      `, [session.batch_id]);

      await client.query(`
        UPDATE station2_scan_session
        SET batch_id = NULL,
            state = 'IDLE',
            updated_at = NOW()
        WHERE id = 1
      `);

      await client.query("COMMIT");

      return res.json({
        success: true,
        message: "Loading finished; dispatch remains locked",
        batchId: session.batch_id,
        collectedQty,
        state: "READY",
        dispatchEnabled: false
      });

    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("[STATION 2 FINISH]", error);

      return res.status(500).json({
        success: false,
        message: "Cannot finish loading"
      });
    } finally {
      client.release();
    }
  });

  async function changeSession(req, res, action) {
    try {
      const result = await pool.query(
        `UPDATE station2_scan_session
         SET state = $1, updated_at = NOW()
         WHERE id = 1 AND state = $2
         RETURNING batch_id, state`,
        [
          action === "pause" ? "PAUSED" : "IDLE",
          action === "pause" ? "ACTIVE" : "PAUSED"
        ]
      );

      if (!result.rowCount) {
        return res.status(409).json({
          success: false,
          message: "Session is not in the required state"
        });
      }

      res.json({
        success: true,
        session: result.rows[0]
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: "Cannot change session"
      });
    }
  }

  router.post("/ops/session/pause", admin, (req, res) => {
    changeSession(req, res, "pause");
  });

  router.post("/ops/session/stop", admin, async (req, res) => {
    try {
      await pool.query(
        `UPDATE station2_scan_session
         SET batch_id = NULL,
             state = 'IDLE',
             updated_at = NOW()
         WHERE id = 1`
      );

      res.json({ success: true, state: "IDLE" });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: "Cannot stop session"
      });
    }
  });

  router.get("/ops/auto-events", admin, async (req, res) => {
    try {
      const result = await pool.query(`
        SELECT *
        FROM station2_auto_events
        ORDER BY created_at DESC, id DESC
        LIMIT 100
      `);

      res.json({
        total: result.rowCount,
        events: result.rows
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: "Cannot load automatic collection events"
      });
    }
  });
}

module.exports = { attachAutoCollection };

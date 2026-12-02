const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

let resetting = false;
let blockedUntil = 0;
let activeWrites = 0;
let failures = 0;
let failureWindow = 0;

const resetHooks = [];

function onReset(fn) {
  resetHooks.push(fn);
}

function enabled() {
  return (
    process.env.ROLLFLOW_TRIAL_RESET_ENABLED === "true" &&
    process.env.ROLLFLOW_TRIAL_RESET_DATABASE === "rfid" &&
    Boolean(process.env.ROLLFLOW_RESET_PASSWORD_HASH)
  );
}

// Block station write requests while resetting.
function guard(req, res, next) {
  const station = /^\/api\/station[0-5](\/|$)/.test(req.path);
  const write = !["GET", "HEAD", "OPTIONS"].includes(req.method);

  if (!station || !write) return next();

  if (resetting || Date.now() < blockedUntil) {
    return res.status(423).json({
      success: false,
      code: "TRIAL_RESET_IN_PROGRESS"
    });
  }

  activeWrites++;

  let finished = false;

  function release() {
    if (!finished) {
      finished = true;
      activeWrites--;
    }
  }

  res.once("finish", release);
  res.once("close", release);

  next();
}

function passwordMatches(password) {
  try {
    const [salt, hash] =
      process.env.ROLLFLOW_RESET_PASSWORD_HASH.split(":");

    const expected = Buffer.from(hash, "hex");
    const supplied = crypto.scryptSync(password, salt, 32);

    return expected.length === supplied.length &&
      crypto.timingSafeEqual(expected, supplied);
  } catch {
    return false;
  }
}

const tables = [
  "rfid_scans",
  "rfid_tags",
  "roll_events",
  "roll_id_counters",
  "rolls",
  "shipment_rolls",
  "shipments",
  "station2_auto_events",
  "station2_dispatch_batch_rolls",
  "station2_dispatch_batches",
  "station2_dispatch_movements",
  "station2_scan_history",
  "station2_scan_session",
  "tag_assignments"
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

function router(pool) {
  const api = express.Router();

  // Accept requests only through the local server proxy.
  api.use((req, res, next) => {
    const local = [
      "127.0.0.1",
      "::1",
      "::ffff:127.0.0.1"
    ].includes(req.socket.remoteAddress);

    if (!local) {
      return res.status(403).json({
        success: false,
        message: "Local proxy required"
      });
    }

    next();
  });

  api.get("/status", async (req, res) => {
    try {
      const db = await pool.query(
        "SELECT current_database() AS name"
      );

      const allowed =
        enabled() && db.rows[0].name === "rfid";

      if (!allowed) {
        return res.json({
          success: true,
          enabled: false
        });
      }

      const count = await pool.query(
        "SELECT COUNT(*)::int AS total FROM public.rolls"
      );

      res.set("Cache-Control", "no-store");

      res.json({
        success: true,
        enabled: true,
        database: db.rows[0].name,
        rolls: count.rows[0].total,
        resetting
      });

    } catch (error) {
      res.status(500).json({
        success: false,
        message: "Reset status unavailable"
      });
    }
  });

  api.post("/execute", async (req, res) => {
    if (!enabled()) {
      return res.status(403).json({
        success: false,
        message: "Trial reset disabled"
      });
    }

    if (
      req.body?.confirmation !== "RESET" ||
      typeof req.body?.password !== "string" ||
      req.body.password.length > 256 ||
      !Number.isInteger(req.body?.expectedRolls)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid confirmation"
      });
    }

    if (Date.now() - failureWindow > 60000) {
      failures = 0;
      failureWindow = Date.now();
    }

    if (failures >= 5) {
      return res.status(429).json({
        success: false,
        message: "Too many attempts. Try again in one minute."
      });
    }

    if (!passwordMatches(req.body.password)) {
      failures++;

      return res.status(401).json({
        success: false,
        message: "Incorrect reset password"
      });
    }

    failures = 0;

    if (resetting || Date.now() < blockedUntil) {
      return res.status(409).json({
        success: false,
        message: "Reset already in progress"
      });
    }

    resetting = true;

    let client;

    try {
      // Allow current station requests to finish.
      const deadline = Date.now() + 10000;

      while (activeWrites > 0 && Date.now() < deadline) {
        await sleep(100);
      }

      if (activeWrites > 0) {
        throw new Error("Station requests are still active");
      }

      client = await pool.connect();

      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout = '5000ms'");

      const db = await client.query(
        "SELECT current_database() AS name"
      );

      if (db.rows[0].name !== "rfid") {
        throw new Error("Database not authorized for reset");
      }

      // Prevent concurrent changes during backup and deletion.
      await client.query(
        "LOCK TABLE " +
        tables.map(t => "public." + t).join(", ") +
        " IN ACCESS EXCLUSIVE MODE"
      );

      const before = await client.query(
        "SELECT COUNT(*)::int AS total FROM public.rolls"
      );

      const total = before.rows[0].total;

      if (total !== req.body.expectedRolls) {
        throw new Error(
          "Roll count changed. Reopen the reset popup."
        );
      }

      // Create a protected snapshot before deleting anything.
      const timestamp = new Date().toISOString()
        .replace(/[:.]/g, "-");

      const filename = `trial-reset-${timestamp}.json`;

      const backupPath = path.join(
        "/var/lib/rollflow-trial-backups",
        filename
      );

      const snapshot = [];

      for (const table of tables) {
        const result = await client.query(
          `SELECT COALESCE(json_agg(t)::text, '[]') AS data
           FROM public.${table} t`
        );

        snapshot.push(
          JSON.stringify(table) + ":" + result.rows[0].data
        );
      }

      const fd = fs.openSync(backupPath, "wx", 0o600);

      try {
        fs.writeFileSync(
          fd,
          '{"database":"rfid","tables":{' +
          snapshot.join(",") + "}}\n"
        );

        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }

      // Reset the singleton loading session first.
      await client.query(`
        INSERT INTO public.station2_scan_session
          (id, batch_id, state, updated_at)
        VALUES (1, NULL, 'IDLE', NOW())
        ON CONFLICT (id) DO UPDATE SET
          batch_id = NULL,
          state = 'IDLE',
          updated_at = NOW()
      `);

      // Remove dependent records before parent records.
      const deleteOrder = [
        "station2_auto_events",
        "station2_dispatch_movements",
        "station2_dispatch_batch_rolls",
        "station2_dispatch_batches",
        "station2_scan_history",
        "rfid_scans",
        "roll_events",
        "shipment_rolls",
        "shipments",
        "tag_assignments",
        "rolls"
      ];

      for (const table of deleteOrder) {
        await client.query("DELETE FROM public." + table);
      }

      const tags = await client.query(`
        UPDATE public.rfid_tags
        SET tag_status = 'AVAILABLE'
        WHERE tag_status = 'ASSIGNED'
      `);

      for (const table of deleteOrder) {
        const check = await client.query(
          "SELECT COUNT(*)::int AS total FROM public." + table
        );

        if (check.rows[0].total !== 0) {
          throw new Error("Reset verification failed: " + table);
        }
      }

      await client.query("COMMIT");

      // Clear temporary in-memory scan information.
      for (const hook of resetHooks) {
        try {
          hook();
        } catch (error) {
          console.error("[RESET CACHE]", error.message);
        }
      }

      console.log("[TRIAL RESET]", {
        rollsDeleted: total,
        tagsReleased: tags.rowCount,
        backup: filename
      });

      res.json({
        success: true,
        rollsDeleted: total,
        tagsReleased: tags.rowCount,
        backup: filename
      });

    } catch (error) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }

      console.error("[TRIAL RESET]", error.message);

      res.status(500).json({
        success: false,
        message: "Reset failed. Check server journal."
      });

    } finally {
      if (client) client.release();

      blockedUntil = Date.now() + 15000;
      resetting = false;
    }
  });

  return api;
}

module.exports = { router, guard, onReset };

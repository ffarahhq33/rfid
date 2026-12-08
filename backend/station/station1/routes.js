"use strict";

const express = require("express");
const crypto = require("crypto");
const pool = require("../../config/db");
const router = express.Router();

// Read-only Station 1 API. Reuses the current server-side dashboard credential.
function requireDashboardToken(req, res, next) {
  const expected = process.env.STATION0_API_TOKEN || "";
  const received = req.get("x-station0-token") || "";
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ success: false, message: "Unauthorized inventory request" });
  }
  next();
}

router.get("/inventory", requireDashboardToken, async (_req, res) => {
  try {
    const [result, otherStations] = await Promise.all([pool.query(`
      SELECT
          r.roll_id,
          r.roll_code,
          ta.epc,
          r.model_code,
          r.lot_no,
          r.length_m,
          r.date_of_birth::text AS date_of_birth,
          r.xmin::text AS revision,
          sl.location_code AS storage_location,
          r.current_station,
          r.status,
          r.registered_at,
          COALESCE(sl.site = 'PK' AND sl.active, FALSE)
            AND NOT EXISTS (
              SELECT 1 FROM station2_dispatch_batch_rolls br
              JOIN station2_dispatch_batches b ON b.batch_id = br.batch_id
              WHERE br.roll_id = r.roll_id AND b.status IN ('PREPARING', 'READY')
            )
            AND NOT EXISTS (
              SELECT 1 FROM shipment_rolls sr
              JOIN shipments s ON s.shipment_id = sr.shipment_id
              WHERE sr.roll_id = r.roll_id AND s.status IN ('IN_TRANSIT', 'PARTIALLY_RECEIVED')
            ) AS available
      FROM rolls r
      LEFT JOIN tag_assignments ta
        ON ta.roll_id = r.roll_id
       AND ta.released_at IS NULL
      LEFT JOIN storage_locations sl
        ON sl.location_id = r.current_location_id
      WHERE r.current_station = 1
        AND r.status = 'PK_STORED'
      ORDER BY r.registered_at DESC NULLS LAST, r.roll_id DESC
    `), pool.query(`
      SELECT r.roll_code, r.current_station, r.model_code, r.lot_no,
             r.length_m, r.date_of_birth::text AS date_of_birth, r.status,
             sl.location_code AS storage_location
      FROM rolls r
      LEFT JOIN storage_locations sl ON sl.location_id = r.current_location_id
      WHERE (r.current_station = 2 AND r.status = 'IN_TRANSIT')
         OR (r.current_station = 3 AND r.status = 'SDY_RECEIVED')
      ORDER BY r.roll_code
    `)]);
    return res.json({ success: true, rolls: result.rows, total: result.rowCount, stationRolls: otherStations.rows });
  } catch (error) {
    console.error('[STATION 1 INVENTORY]', error);
    return res.status(500).json({ success: false, message: 'Could not load PK storage inventory' });
  }
});

require("./receive-routes")
  .registerReceiveRoutes(router, pool);

module.exports = router;

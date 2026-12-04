const express = require("express");
const pool = require("../../config/db");

const router = express.Router();

router.get("/inventory", async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT r.roll_id, r.roll_code, ta.epc,
             r.model_code, r.lot_no, r.length_m,
             r.date_of_birth::text AS date_of_birth,
             r.status, r.current_station, r.registered_at,
             r.updated_at,
             sl.location_code AS storage_location
      FROM rolls r
      LEFT JOIN tag_assignments ta
        ON ta.roll_id = r.roll_id
        AND ta.released_at IS NULL
      LEFT JOIN public.storage_locations sl
        ON sl.location_id = r.current_location_id
      WHERE r.current_station = 4
        AND r.status = 'SDY_STORED'
      ORDER BY r.updated_at DESC, r.roll_id
    `);
    res.set("Cache-Control", "no-store");
    res.json({
      success: true,
      rolls: rows,
      total: rows.length
    });
  } catch (error) {
    console.error("[STATION 4 INVENTORY]", error.message);
    res.status(500).json({ success: false, message: "Failed to load SDY storage" });
  }
});

module.exports = router;

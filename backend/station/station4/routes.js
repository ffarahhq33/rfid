const express = require("express");
const pool = require("../../config/db");

const router = express.Router();

router.get("/inventory", async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT r.roll_id, r.roll_code, ta.epc,
             r.model_code, r.lot_no, r.length_m,
             r.date_of_birth::text AS date_of_birth, sl.location_code AS storage_location,
             r.status, r.current_station, r.registered_at
      FROM rolls r
      LEFT JOIN storage_locations sl ON sl.location_id = r.current_location_id
      LEFT JOIN tag_assignments ta
        ON ta.roll_id = r.roll_id
        AND ta.released_at IS NULL
      WHERE r.current_station = 4
        AND r.status = 'SDY_STORED'
      ORDER BY r.updated_at DESC, r.roll_id
    `);
    res.json({ success: true, rolls: rows });
  } catch (error) {
    console.error("[STATION 4 INVENTORY]", error.message);
    res.status(500).json({ success: false, message: "Failed to load SDY storage" });
  }
});

module.exports = router;

const express = require("express");
const pool = require("../../config/db");

const router = express.Router();

router.get("/inventory", async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT roll_id, roll_code, epc, model_code, lot_no, length_m,
             status, current_station, registered_at
      FROM rolls
      WHERE current_station::text = '4' AND status = 'At SDY Storage'
      ORDER BY updated_at DESC, roll_id
    `);
    res.json({ success: true, rolls: rows });
  } catch (error) {
    console.error("[STATION 4 INVENTORY]", error.message);
    res.status(500).json({ success: false, message: "Failed to load SDY storage" });
  }
});

module.exports = router;

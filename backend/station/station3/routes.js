"use strict";

const express = require("express");
const crypto = require("crypto");
const pool = require("../../config/db");
const { receiveRoll } = require("./receive-service");

const router = express.Router();

// ========================================
// STATION 3 STATUS
// ========================================

router.get("/status", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT current_database() AS database"
    );

    res.json({
      success: true,
      station: 3,
      name: "SDY Receiving",
      status: "ONLINE",
      database: result.rows[0].database,
      receivingEnabled:
        process.env.STATION3_RECEIVING_ENABLED === "true" &&
        process.env.STATION3_ALLOWED_DATABASE ===
          result.rows[0].database &&
        Boolean(process.env.STATION3_READER_TOKEN)
    });

  } catch (error) {
    console.error("[STATION 3 STATUS]", error.message);

    res.status(500).json({
      success: false,
      code: "DATABASE_ERROR"
    });
  }
});

// ========================================
// SHIPMENTS FROM STATION 2
// ========================================

router.get("/shipments", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        s.shipment_id,
        s.shipment_code,
        s.vehicle_no,
        s.status,
        s.dispatched_at,
        s.received_at,
        p.expected_rolls::int,
        p.matched_rolls::int,
        p.outstanding_rolls::int,
        p.exception_rolls::int
      FROM shipments s
      JOIN shipment_progress p
        ON p.shipment_id = s.shipment_id
      WHERE s.origin_site = 'PK'
        AND s.destination_site = 'SDY'
        AND s.dispatched_at IS NOT NULL
        AND s.status IN (
          'IN_TRANSIT',
          'PARTIALLY_RECEIVED',
          'RECEIVED'
        )
      ORDER BY s.dispatched_at DESC
    `);

    res.json({
      success: true,
      shipments: result.rows
    });

  } catch (error) {
    console.error("[STATION 3 SHIPMENTS]", error.message);

    res.status(500).json({
      success: false,
      code: "DATABASE_ERROR"
    });
  }
});

// ========================================
// ORIGINAL ROLL INFORMATION
// ========================================

router.get("/rolls", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        r.roll_id,
        r.roll_code,
        ta.epc,
        r.lot_no,
        r.model_code,
        r.length_m,
        r.weight_kg,
        r.date_of_birth::text AS date_of_birth,
        r.registered_at,
        r.current_station,
        r.status,
        s.shipment_id,
        s.shipment_code,
        s.vehicle_no,
        s.dispatched_at,
        sr.received_at,
        sr.receiving_result,
        CASE
          WHEN sr.receiving_result = 'MATCHED'
            THEN 'RECEIVED'
          WHEN sr.receiving_result = 'EXCEPTION'
            THEN 'EXCEPTION'
          ELSE 'WAITING'
        END AS receiving_status
      FROM shipment_rolls sr
      JOIN rolls r
        ON r.roll_id = sr.roll_id
      JOIN shipments s
        ON s.shipment_id = sr.shipment_id
      LEFT JOIN tag_assignments ta
        ON ta.roll_id = r.roll_id
        AND ta.released_at IS NULL
      WHERE s.origin_site = 'PK'
        AND s.destination_site = 'SDY'
        AND s.dispatched_at IS NOT NULL
        AND sr.scanned_out_at IS NOT NULL
        AND s.status IN (
          'IN_TRANSIT',
          'PARTIALLY_RECEIVED',
          'RECEIVED'
        )
      ORDER BY s.dispatched_at DESC, r.roll_code
    `);

    res.json({
      success: true,
      rolls: result.rows
    });

  } catch (error) {
    console.error("[STATION 3 ROLLS]", error.message);

    res.status(500).json({
      success: false,
      code: "DATABASE_ERROR"
    });
  }
});

// ========================================
// REAL RFID READER INGEST
// ========================================

router.post("/scan", async (req, res) => {

  const expected = process.env.STATION3_READER_TOKEN;
  const supplied = req.get("x-reader-token") || "";

  if (!expected) {
    return res.status(503).json({
      success: false,
      code: "READER_NOT_CONFIGURED"
    });
  }

  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);

  if (
    a.length !== b.length ||
    !crypto.timingSafeEqual(a, b)
  ) {
    return res.status(401).json({
      success: false,
      code: "UNAUTHORIZED_READER"
    });
  }

  try {
    const result = await receiveRoll(pool, {
      epc: req.body?.epc
    });

    res.json(result);

  } catch (error) {

    const codes = {
      INVALID_EPC: 400,
      RFID_ASSIGNMENT_INVALID: 404,
      ROLL_NOT_IN_TRANSIT: 409,
      VALID_SHIPMENT_NOT_FOUND: 409,
      INVALID_RECEIVING_STATE: 409,
      STATION3_RECEIVING_DISABLED: 503,
      DATABASE_NOT_APPROVED: 503
    };

    const status = codes[error.message] || 500;

    console.error("[STATION 3 SCAN]", error.message);

    res.status(status).json({
      success: false,
      code: status === 500
        ? "INTERNAL_ERROR"
        : error.message
    });
  }
});

module.exports = router;

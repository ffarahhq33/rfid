
const express = require("express");
const crypto = require("crypto");
const pool = require("../../config/db");
const { registerReaderRoutes } = require("./reader-routes");
const router = express.Router();
registerReaderRoutes(router);
// ========================================
// REGISTRATION AUTHENTICATION
// ========================================
function verifyToken(req, res, next) {
  const expected = process.env.STATION0_API_TOKEN || "";
  const received = req.get("x-station0-token") || "";

  const a = Buffer.from(expected);
  const b = Buffer.from(received);

  if (
    !expected ||
    a.length !== b.length ||
    !crypto.timingSafeEqual(a, b)
  ) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized registration request"
    });
  }

  next();
}

// ========================================
// STATION 0 STATUS
// ========================================
router.get("/status", (req, res) => {
  res.json({
    station: "Station 0",
    name: "RFID Registration",
    location: "Port Klang",
    status: "ONLINE",
    database: "PostgreSQL"
  });
});

// ========================================
// REGISTER NEW RFID ROLL
// ========================================
// Registration and automatic Station 1 storage.
const { createRegistrationHandler } =
  require("./registration-api");

router.post(
  "/register",
  verifyToken,
  createRegistrationHandler(pool)
);

require("./registration-history-routes")
  .registerHistoryRoutes(router, pool, verifyToken);

module.exports = router;

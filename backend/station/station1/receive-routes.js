"use strict";

const crypto = require("crypto");
const { receiveRoll } = require("./receive-service");

function registerReceiveRoutes(router, pool) {

  router.post("/receive", async (req, res) => {

    // Default safety lock.
    if (process.env.STATION1_RECEIVE_ENABLED !== "true") {
      return res.status(423).json({
        success: false,
        code: "STATION1_RECEIVE_LOCKED",
        message: "Station 1 receiving is not enabled"
      });
    }

    // Separate credential for the Station 1 RFID scanner.
    const expected = process.env.STATION1_READER_TOKEN || "";
    const received = req.get("x-station1-token") || "";

    const a = Buffer.from(expected);
    const b = Buffer.from(received);

    if (
      !expected ||
      a.length !== b.length ||
      !crypto.timingSafeEqual(a, b)
    ) {
      return res.status(401).json({
        success: false,
        code: "UNAUTHORIZED"
      });
    }

    const { epc, locationCode } = req.body || {};

    try {
      const result = await receiveRoll(pool, {
        epc,
        locationCode
      });

      if (!result.success) {
        const badInput = [
          "INVALID_EPC",
          "LOCATION_REQUIRED",
          "INVALID_PK_LOCATION"
        ].includes(result.code);

        return res.status(badInput ? 400 : 409).json(result);
      }

      return res.json(result);

    } catch (error) {
      console.error("[STATION 1 RECEIVE]", error);

      return res.status(500).json({
        success: false,
        code: "RECEIVE_FAILED"
      });
    }
  });
}

module.exports = { registerReceiveRoutes };

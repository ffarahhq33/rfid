"use strict";

const {
  registerAndStore,
  RegistrationError
} = require("./registration-service");

function createRegistrationHandler(pool) {
  return async (req, res) => {
    try {
      const result = await registerAndStore(pool, req.body);

      return res.status(201).json(result);
    } catch (error) {
      if (error instanceof RegistrationError) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          message: error.message
        });
      }

      if (error.code === "23505") {
        return res.status(409).json({
          success: false,
          code: "DUPLICATE",
          message: "RFID EPC or Roll ID already exists"
        });
      }

      console.error("[STATION 0 REGISTRATION]", error);

      return res.status(500).json({
        success: false,
        code: "REGISTRATION_FAILED",
        message: "Registration failed"
      });
    }
  };
}

module.exports = { createRegistrationHandler };


const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, ".env") });

const express = require("express");
const { installAuth } = require("./auth");
const pool = require("./config/db");
const { startStorageWorker } = require("./station/station4/storage");

const app = express();
const PORT = process.env.PORT || 3101;
const frontend = path.join(__dirname, "../sugihara-rollflow/dist");
if (!fs.existsSync(path.join(frontend, "index.html"))) {
  throw new Error("Build the React app before starting the live server.");
}

// ========================================
// MIDDLEWARE
// ========================================
app.use(express.json());
installAuth(app, false);

const deviceHealth = require("./device-health");
const { startFaultMonitor } = require("./device-fault-monitor");

app.use("/api/device-health", deviceHealth);

const trialReset = require("./trial-reset");

app.use(trialReset.guard);
app.use("/api/trial-reset", trialReset.router(pool));

// ========================================
// STATION ROUTES
// ========================================

// Station 0 - RFID Registration
const station0Routes = require("./station/station0/routes");
app.use("/api/station0", station0Routes);

//station 1- storage
const station1Routes = require("./station/station1/routes");
app.use("/api/station1", station1Routes);
// Station 2 - RFID Dispatch
const station2Routes = require("./station/station2/routes");
app.use("/api/station2", station2Routes);
// Station 3 - SDY Receiving
const station3Routes = require("./station/station3/routes");
app.use("/api/station3", station3Routes);
app.use("/api/station4", require("./station/station4/routes"));

// Station 5: read-only RFID tag return dashboard.
app.use(
  "/api/station5",
  require("./station/station5/dashboard-routes")(pool)
);



// ========================================
// MAIN BACKEND STATUS
// ========================================
app.get("/api/status", (req, res) => {
  res.json({
    system: "SUGIHARA RollFlow",
    status: "ONLINE",
    backend: "Node.js + Express",
    database: "PostgreSQL"
  });
});

// ========================================
// POSTGRESQL CONNECTION TEST
// ========================================
app.get("/api/database/test", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        NOW() AS server_time,
        current_database() AS database_name
    `);

    res.json({
      status: "CONNECTED",
      database: result.rows[0].database_name,
      server_time: result.rows[0].server_time
    });

  } catch (error) {
    console.error("[DATABASE ERROR]", error.message);

    res.status(500).json({
      status: "DISCONNECTED",
      message: "Database connection failed"
    });
  }
});

app.use("/api", (_req, res) => res.status(404).json({ message: "API route not found." }));
app.use(express.static(frontend));

// ========================================
// START MAIN BACKEND
// ========================================
app.listen(PORT, () => {
  startStorageWorker();
  startFaultMonitor(deviceHealth.getDeviceStatus);
  console.log("================================");
  console.log("SUGIHARA ROLLFLOW BACKEND");
  console.log(`Server: http://localhost:${PORT}`);
  console.log("Station 0: RFID Registration");
  console.log("Station 2: RFID Dispatch");
  console.log("Station 4: SDY Storage");
  console.log("Database: PostgreSQL");
  console.log("================================");
});

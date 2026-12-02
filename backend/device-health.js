const express = require("express");
const crypto = require("crypto");
const { execFile } = require("child_process");

const router = express.Router();
const heartbeats = new Map();

const devices = [
  { station: 0, name: "Registration", ip: "172.19.4.159" },
  { station: 2, name: "PK Dispatch", ip: "172.19.3.66" },
  { station: 3, name: "SDY Receiving", ip: "172.19.4.120" },
  { station: 5, name: "Tag Reset", planned: true }
];

function ping(ip) {
  return new Promise(resolve => {
    execFile(
      "ping",
      ["-n", "-c", "1", "-W", "1", ip],
      { timeout: 2500 },
      error => {
        if (!error) return resolve(true);
        resolve(error.code === 1 ? false : null);
      }
    );
  });
}

function authenticate(station, supplied) {
  const expected =
    process.env[`ROLLFLOW_HEALTH_TOKEN_${station}`] || "";

  const a = Buffer.from(expected);
  const b = Buffer.from(supplied || "");

  return Boolean(expected) &&
    a.length === b.length &&
    crypto.timingSafeEqual(a, b);
}

router.post("/heartbeat", (req, res) => {
  const station = req.body?.station;

  const device = devices.find(
    d => d.station === station && !d.planned
  );

  if (!device || !authenticate(
    station,
    req.get("x-health-token")
  )) {
    return res.status(401).json({
      success: false
    });
  }

  const service = req.body?.service;

  const allowedStates = [
    "active", "inactive", "failed",
    "activating", "deactivating",
    "reloading", "unknown"
  ];

  if (!allowedStates.includes(service)) {
    return res.status(400).json({
      success: false
    });
  }

  heartbeats.set(station, {
    service,
    timestamp: Date.now()
  });

  res.json({ success: true });
});

router.get("/status", async (req, res) => {
  const local = [
    "127.0.0.1",
    "::1",
    "::ffff:127.0.0.1"
  ].includes(req.socket.remoteAddress);

  if (!local) {
    return res.status(403).json({
      success: false
    });
  }

  const results = await Promise.all(
    devices.map(async device => {
      if (device.planned) {
        return {
          station: device.station,
          name: device.name,
          piStatus: "PLANNED",
          apiStatus: "NOT_CONFIGURED",
          serviceStatus: "NOT_CONFIGURED",
          lastHeartbeat: null
        };
      }

      const reachable = await ping(device.ip);

      const heartbeat = heartbeats.get(device.station);

      const age = heartbeat
        ? Math.floor(
            (Date.now() - heartbeat.timestamp) / 1000
          )
        : null;

      const connected = age !== null && age < 30;

      return {
        station: device.station,
        name: device.name,

        piStatus: connected || reachable === true
          ? "ONLINE"
          : reachable === false
          ? "UNREACHABLE"
          : "UNKNOWN",

        apiStatus: connected
          ? "CONNECTED"
          : "NOT_CONNECTED",

        serviceStatus: connected
          ? heartbeat.service.toUpperCase()
          : "UNKNOWN",

        lastHeartbeat: heartbeat
          ? new Date(heartbeat.timestamp).toISOString()
          : null,

        secondsAgo: age
      };
    })
  );

  res.set("Cache-Control", "no-store");

  res.json({
    success: true,
    server: "ONLINE",
    devices: results
  });
});

module.exports = router;

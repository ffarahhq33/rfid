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

function validateTelemetry(data) {
  if (!data || typeof data !== "object") {
    return null;
  }

  if (data.schema_version !== 1) {
    return null;
  }

  const number = (value, min = 0, max = Infinity) =>
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min && value <= max
      ? value
      : null;

  const string = value =>
    typeof value === "string"
      ? value.slice(0, 250)
      : null;

  const boolean = value =>
    typeof value === "boolean" ? value : null;

  const h = data.hardware || {};
  const r = data.rfid || {};

  const sampled = typeof data.sampled_at === "string"
    ? Date.parse(data.sampled_at)
    : NaN;

  return {
    schema_version: 1,

    sampled_at: Number.isFinite(sampled)
      ? new Date(sampled).toISOString()
      : null,

    hostname: string(data.hostname),
    model: string(data.model),

    ip_addresses: Array.isArray(data.ip_addresses)
      ? data.ip_addresses
          .filter(v => typeof v === "string")
          .slice(0, 10)
          .map(v => v.slice(0, 100))
      : null,

    hardware: {
      cpu_percent: number(h.cpu_percent, 0, 100),

      ram_percent: number(h.ram_percent, 0, 100),

      ram_total_mib: number(h.ram_total_mib),

      ram_available_mib: number(h.ram_available_mib),

      disk_percent: number(h.disk_percent, 0, 100),

      disk_total_gib: number(h.disk_total_gib),

      disk_free_gib: number(h.disk_free_gib),

      temperature_c: number(
        h.temperature_c, -40, 125
      ),

      power_flags: string(h.power_flags),

      uptime_seconds: number(h.uptime_seconds)
    },

    rfid: {
      service_name: string(r.service_name),
      service_state: string(r.service_state),
      service_substate: string(r.service_substate),
      autorun: string(r.autorun),
      restart_count: number(r.restart_count),
      serial_port: string(r.serial_port),

      serial_port_available: boolean(
        r.serial_port_available
      ),

      reader_communication: null
    }
  };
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

  const telemetry = validateTelemetry(
    req.body?.telemetry
  );

  heartbeats.set(station, {
    service,
    timestamp: Date.now(),
    telemetry
  });

  res.json({ success: true });
});

async function getDeviceStatus() {
  return await Promise.all(
    devices.map(async device => {
      if (device.planned) {
        return {
          station: device.station,
          name: device.name,
          piStatus: "PLANNED",
          apiStatus: "NOT_CONFIGURED",
          serviceStatus: "NOT_CONFIGURED",
          lastHeartbeat: null,
          secondsAgo: null,
          telemetryStatus: "NOT_CONFIGURED",
          telemetry: null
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

        secondsAgo: age,

        configuredIp: device.ip,

        telemetryStatus: !heartbeat?.telemetry
          ? "NOT_AVAILABLE"
          : connected
          ? "LIVE"
          : "STALE",

        telemetry: heartbeat?.telemetry || null
      };
    })
  );

}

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

  const results = await getDeviceStatus();

  res.set("Cache-Control", "no-store");

  res.json({
    success: true,
    server: "ONLINE",
    devices: results
  });
});

router.get("/fault-history", async (req, res) => {
  const local = [
    "127.0.0.1",
    "::1",
    "::ffff:127.0.0.1"
  ].includes(req.socket.remoteAddress);

  if (!local) {
    return res.status(403).json({ success: false });
  }

  try {
    const pool = require("./config/db");

    const result = await pool.query(`
      SELECT
        id, station, fault_code, severity,
        message, recommended_action,
        first_detected_at, last_detected_at,
        resolved_at,
        EXTRACT(EPOCH FROM (
          COALESCE(resolved_at, NOW()) -
          first_detected_at
        ))::int AS duration_seconds
      FROM public.device_fault_events
      ORDER BY first_detected_at DESC, id DESC
      LIMIT 10
    `);

    res.set("Cache-Control", "no-store");

    res.json({
      success: true,
      events: result.rows
    });

  } catch (error) {
    console.error("[FAULT HISTORY]", error.message);

    res.status(503).json({
      success: false,
      message: "Fault history unavailable"
    });
  }
});

router.getDeviceStatus = getDeviceStatus;

module.exports = router;

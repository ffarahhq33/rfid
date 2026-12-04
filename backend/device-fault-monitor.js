const pool = require("./config/db");

const INTERVAL_MS = 10000;
const TIMEOUT_SECONDS = 30;
const STARTUP_GRACE_MS = 60000;

function evaluateDevice(d) {
  const results = [];

  function add(code, state, severity, message, action, details = {}) {
    results.push({
      station: d.station,
      code,
      state,
      severity,
      message,
      action,
      details
    });
  }

  if (d.piStatus === "PLANNED") return results;

  const connected =
    d.apiStatus === "CONNECTED" &&
    Number.isFinite(d.secondsAgo) &&
    d.secondsAgo < TIMEOUT_SECONDS;

  add(
    "PI_UNREACHABLE",
    d.piStatus === "UNREACHABLE" ? "fault" :
    d.piStatus === "ONLINE" ? "normal" : "unknown",
    "critical",
    "Raspberry Pi unreachable",
    "Check Pi power and network connection."
  );

  add(
    "HEARTBEAT_LOST",
    connected ? "normal" : "fault",
    "critical",
    "Heartbeat disconnected",
    "Check network and rollflow-health.service."
  );

  add(
    "RFID_SERVICE_STOPPED",
    !connected ? "unknown" :
    ["FAILED", "INACTIVE"].includes(d.serviceStatus) ? "fault" :
    d.serviceStatus === "ACTIVE" ? "normal" : "unknown",
    "critical",
    "RFID service stopped",
    "Check RFID service and journal logs."
  );

  add(
    "RFID_SERVICE_UNKNOWN",
    !connected ? "unknown" :
    d.serviceStatus === "ACTIVE" ||
    ["FAILED", "INACTIVE"].includes(d.serviceStatus)
      ? "normal" : "fault",
    "warning",
    "RFID service not confirmed active",
    "Check actual RFID service status."
  );

  const t = d.telemetry;
  const sampled = Date.parse(t?.sampled_at);
  const received = Date.parse(d.lastHeartbeat);

  const delay = (received - sampled) / 1000;

  const live =
    connected &&
    d.telemetryStatus === "LIVE" &&
    Number.isFinite(sampled) &&
    Number.isFinite(received) &&
    delay >= -5 &&
    d.secondsAgo + Math.max(0, delay) < TIMEOUT_SECONDS;

  add(
    "TELEMETRY_UNAVAILABLE",
    !connected ? "unknown" : live ? "normal" : "fault",
    "warning",
    "Hardware telemetry unavailable or stale",
    "Check monitoring script and clock synchronization."
  );

  const h = t?.hardware || {};
  const r = t?.rfid || {};

  function threshold(code, label, value, warning, critical, unit, action) {
    const valid = live && Number.isFinite(value);

    add(
      `${code}_UNAVAILABLE`,
      !live ? "unknown" : valid ? "normal" : "fault",
      "warning",
      `${label} measurement unavailable`,
      "Check hardware telemetry collection."
    );

    add(
      code,
      !valid ? "unknown" :
      value >= warning ? "fault" : "normal",
      valid && value >= critical ? "critical" : "warning",
      `${label}: ${valid ? value + unit : "Unknown"}`,
      action,
      { value: valid ? value : null, warning, critical, unit }
    );
  }

  threshold(
    "CPU_HIGH", "High CPU usage",
    h.cpu_percent, 75, 90, "%",
    "Check running processes and CPU load."
  );

  threshold(
    "RAM_HIGH", "High RAM usage",
    h.ram_percent, 75, 90, "%",
    "Check application memory consumption."
  );

  threshold(
    "STORAGE_HIGH", "High storage usage",
    h.disk_percent, 75, 90, "%",
    "Check available storage and application logs."
  );

  threshold(
    "TEMPERATURE_HIGH", "High CPU temperature",
    h.temperature_c, 65, 80, "°C",
    "Check cooling and ventilation."
  );

  add(
    "SERIAL_UNAVAILABLE",
    !live ? "unknown" :
    r.serial_port_available === false ? "fault" :
    r.serial_port_available === true ? "normal" : "unknown",
    "critical",
    "RFID serial adapter unavailable",
    "Check USB adapter and cable connection."
  );

  add(
    "SERIAL_UNKNOWN",
    !live ? "unknown" :
    typeof r.serial_port_available === "boolean"
      ? "normal" : "fault",
    "warning",
    "RFID serial availability unknown",
    "Check configured serial device path."
  );

  add(
    "AUTORUN_DISABLED",
    !live ? "unknown" :
    ["disabled", "masked"].includes(r.autorun) ? "fault" :
    r.autorun === "enabled" ? "normal" : "unknown",
    "warning",
    "RFID autorun disabled",
    "Check RFID service boot configuration."
  );

  const power = live && typeof h.power_flags === "string"
    ? h.power_flags.match(/^throttled=0x([0-9a-f]+)$/i)
    : null;

  const flags = power ? parseInt(power[1], 16) : null;

  add(
    "POWER_UNKNOWN",
    !live ? "unknown" : power ? "normal" : "fault",
    "warning",
    "Power status unavailable",
    "Check power flag measurement."
  );

  add(
    "UNDERVOLTAGE",
    flags === null ? "unknown" :
    flags & 0x1 ? "fault" : "normal",
    "critical",
    "Power supply undervoltage",
    "Check Raspberry Pi power supply and cable.",
    { flags }
  );

  add(
    "THROTTLING",
    flags === null ? "unknown" :
    flags & 0xE ? "fault" : "normal",
    "warning",
    "Active performance throttling",
    "Check power supply and cooling.",
    { flags }
  );

  return results;
}

async function recordResult(client, f) {
  // Unknown readings must never resolve existing faults.
  if (f.state === "unknown") return;

  if (f.state === "fault") {
    await client.query(`
      INSERT INTO public.device_fault_events (
        station, fault_code, severity,
        message, recommended_action, details
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb)

      ON CONFLICT (station, fault_code)
      WHERE resolved_at IS NULL

      DO UPDATE SET
        severity = EXCLUDED.severity,
        message = EXCLUDED.message,
        recommended_action = EXCLUDED.recommended_action,
        details = EXCLUDED.details,
        last_detected_at = GREATEST(
          device_fault_events.last_detected_at,
          NOW()
        )
    `, [
      f.station,
      f.code,
      f.severity,
      f.message,
      f.action,
      JSON.stringify(f.details)
    ]);

    return;
  }

  await client.query(`
    UPDATE public.device_fault_events
    SET resolved_at = GREATEST(
      NOW(), last_detected_at
    )
    WHERE station = $1
      AND fault_code = $2
      AND resolved_at IS NULL
  `, [f.station, f.code]);
}

let started = false;

function startFaultMonitor(getDeviceStatus) {
  if (started) return;
  started = true;

  async function tick() {
    let client;

    try {
      const devices = await getDeviceStatus();

      const results = devices.flatMap(evaluateDevice);

      client = await pool.connect();

      await client.query("BEGIN");
      await client.query(
        "SET LOCAL statement_timeout = '3000ms'"
      );
      await client.query(
        "SET LOCAL lock_timeout = '1000ms'"
      );

      const lock = await client.query(
        "SELECT pg_try_advisory_xact_lock(7410256) AS acquired"
      );

      if (!lock.rows[0].acquired) {
        await client.query("ROLLBACK");
        return;
      }

      for (const result of results) {
        await recordResult(client, result);
      }

      await client.query("COMMIT");

    } catch (error) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }

      console.error(
        "[DEVICE FAULT MONITOR]",
        error.message
      );

    } finally {
      if (client) client.release();

      // Schedule only after the previous evaluation finishes.
      setTimeout(tick, INTERVAL_MS);
    }
  }

  console.log(
    "[DEVICE FAULT MONITOR] Startup grace: 60 seconds"
  );

  setTimeout(tick, STARTUP_GRACE_MS);
}

module.exports = {
  evaluateDevice,
  startFaultMonitor
};

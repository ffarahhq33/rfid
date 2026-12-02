import React, { useEffect, useState } from "react";

import {
  Cpu,
  MemoryStick,
  HardDrive,
  Thermometer,
  Activity,
  Wifi,
  Clock,
  Server,
  AlertTriangle
} from "lucide-react";

const API_URL = "/api/device-health/status";
const REFRESH_MS = 5000;
const STALE_SECONDS = 30;

function number(value, suffix = "") {
  return Number.isFinite(value)
    ? `${value}${suffix}`
    : "—";
}

function text(value) {
  return value == null || value === ""
    ? "—"
    : String(value);
}

function formatTime(value) {
  if (!value) return "—";

  const timestamp = Date.parse(value);

  if (!Number.isFinite(timestamp)) return "—";

  return new Date(timestamp).toLocaleString("en-GB", {
    timeZone: "Asia/Kuala_Lumpur"
  }) + " MYT";
}

function uptime(value) {
  if (!Number.isFinite(value) || value < 0) return "—";

  const days = Math.floor(value / 86400);
  const hours = Math.floor((value % 86400) / 3600);
  const minutes = Math.floor((value % 3600) / 60);

  return `${days}d ${hours}h ${minutes}m`;
}

function freshness(device, elapsed = 0) {
  if (device.piStatus === "PLANNED") {
    return "PLANNED";
  }

  if (!device.telemetry) {
    return "NOT_AVAILABLE";
  }

  if (
    device.apiStatus !== "CONNECTED" ||
    device.telemetryStatus !== "LIVE"
  ) {
    return "STALE";
  }

  const sampled = Date.parse(
    device.telemetry.sampled_at
  );

  const received = Date.parse(
    device.lastHeartbeat
  );

  if (
    !Number.isFinite(sampled) ||
    !Number.isFinite(received) ||
    !Number.isFinite(device.secondsAgo)
  ) {
    return "INVALID_TIMESTAMP";
  }

  const sampleDelay = (received - sampled) / 1000;

  if (sampleDelay < -5) {
    return "CLOCK_MISMATCH";
  }

  const heartbeatAge = device.secondsAgo + elapsed;

  const sampleAge =
    heartbeatAge + Math.max(0, sampleDelay);

  if (
    heartbeatAge >= STALE_SECONDS ||
    sampleAge >= STALE_SECONDS
  ) {
    return "STALE";
  }

  return "LIVE";
}

function Status({ value }) {
  const labels = {
    LIVE: "Live",
    ONLINE: "Online",
    CONNECTED: "Connected",
    ACTIVE: "Running",
    PLANNED: "Pending commissioning",
    STALE: "Stale data",
    NOT_AVAILABLE: "Data unavailable",
    NOT_CONNECTED: "Disconnected",
    UNREACHABLE: "Unreachable",
    FAILED: "Failed",
    INACTIVE: "Inactive",
    CLOCK_MISMATCH: "Clock mismatch",
    INVALID_TIMESTAMP: "Invalid timestamp",
    UNKNOWN: "Unknown"
  };

  const positive = [
    "LIVE", "ONLINE", "CONNECTED", "ACTIVE"
  ].includes(value);

  const negative = [
    "FAILED", "INACTIVE",
    "UNREACHABLE", "NOT_CONNECTED"
  ].includes(value);

  const warning = [
    "STALE", "CLOCK_MISMATCH",
    "INVALID_TIMESTAMP"
  ].includes(value);

  const tone = positive
    ? "good"
    : negative
    ? "danger"
    : warning
    ? "warning"
    : "neutral";

  return (
    <span className={`infra-status ${tone}`}>
      <span className="infra-status-dot" />
      {labels[value] || value || "Unknown"}
    </span>
  );
}

function Metric({
  label,
  value,
  suffix,
  icon: Icon,
  warning = 75,
  critical = 90,
  maximum = 100
}) {
  const valid = Number.isFinite(value);

  const tone = !valid
    ? "neutral"
    : value >= critical
    ? "danger"
    : value >= warning
    ? "warning"
    : "good";

  const width = valid
    ? Math.min(100, Math.max(0, value / maximum * 100))
    : 0;

  return (
    <div className="infra-metric">

      <div className="infra-metric-label">
        <Icon size={17} />
        <span>{label}</span>
      </div>

      <strong className={`infra-value ${tone}`}>
        {number(value, suffix)}
      </strong>

      <div className="infra-meter">
        <div
          className={`infra-meter-fill ${tone}`}
          style={{ width: `${width}%` }}
        />
      </div>

      <small>
        {!valid
          ? "Unavailable"
          : tone === "danger"
          ? "Critical"
          : tone === "warning"
          ? "Warning"
          : "Normal"}
      </small>
    </div>
  );
}

function Detail({ label, value }) {
  return (
    <div className="infra-detail">
      <span>{label}</span>
      <strong>{
        React.isValidElement(value)
          ? value
          : text(value)
      }</strong>
    </div>
  );
}

function DeviceCard({
  device,
  elapsed,
  onSelectStation
}) {
  const status = freshness(device, elapsed);

  const live = status === "LIVE";

  const planned = status === "PLANNED";

  // Never present stale measurements as current.
  const telemetry = live ? device.telemetry : null;

  const h = telemetry?.hardware || {};
  const r = telemetry?.rfid || {};

  const addresses = Array.isArray(
    telemetry?.ip_addresses
  )
    ? telemetry.ip_addresses.join(", ")
    : null;

  const heartbeatCurrent =
    device.apiStatus === "CONNECTED" &&
    Number.isFinite(device.secondsAgo) &&
    device.secondsAgo + elapsed < STALE_SECONDS;

  return (
    <article className="infra-device">

      <header className="infra-device-header">

        <div className="infra-device-icon">
          <Cpu size={26} />
        </div>

        <div className="infra-device-heading">
          <h3>
            Station {device.station} — {device.name}
          </h3>

          <p className="hint">
            {telemetry?.model || "Raspberry Pi"}
          </p>

          <p className="hint">
            Configured IP: {device.configuredIp || "—"}
          </p>
        </div>

        <Status value={status} />

      </header>

      {planned ? (
        <div className="infra-notice">
          <Clock size={20} />
          Hardware monitoring not commissioned.
        </div>
      ) : (
        <>
          {!live && (
            <div className="infra-notice">
              <AlertTriangle size={20} />
              Current hardware measurements unavailable.
            </div>
          )}

          <div className="infra-metrics">

            <Metric
              label="CPU usage"
              value={h.cpu_percent}
              suffix="%"
              icon={Cpu}
            />

            <Metric
              label="RAM usage"
              value={h.ram_percent}
              suffix="%"
              icon={MemoryStick}
            />

            <Metric
              label="Storage usage"
              value={h.disk_percent}
              suffix="%"
              icon={HardDrive}
            />

            <Metric
              label="CPU temperature"
              value={h.temperature_c}
              suffix="°C"
              icon={Thermometer}
              warning={65}
              critical={80}
              maximum={85}
            />

          </div>

          <div className="infra-connections">

            <Detail
              label="Pi reachability"
              value={<Status value={device.piStatus} />}
            />

            <Detail
              label="Heartbeat connection"
              value={
                <Status value={
                  heartbeatCurrent
                    ? "CONNECTED"
                    : "NOT_CONNECTED"
                } />
              }
            />

            <Detail
              label="RFID software service"
              value={
                <Status value={
                  heartbeatCurrent
                    ? device.serviceStatus
                    : "UNKNOWN"
                } />
              }
            />

          </div>

          <details className="infra-expand">

            <summary>Hardware and service details</summary>

            <div className="infra-detail-grid">

              <Detail
                label="Hostname"
                value={telemetry?.hostname}
              />

              <Detail
                label="Reported IP addresses"
                value={addresses}
              />

              <Detail
                label="Total RAM"
                value={number(h.ram_total_mib, " MiB")}
              />

              <Detail
                label="Available RAM"
                value={number(h.ram_available_mib, " MiB")}
              />

              <Detail
                label="Storage capacity"
                value={number(h.disk_total_gib, " GiB")}
              />

              <Detail
                label="Available storage"
                value={number(h.disk_free_gib, " GiB")}
              />

              <Detail
                label="System uptime"
                value={uptime(h.uptime_seconds)}
              />

              <Detail
                label="Power / throttling flags"
                value={h.power_flags}
              />

              <Detail
                label="RFID service name"
                value={r.service_name}
              />

              <Detail
                label="Service substate"
                value={r.service_substate}
              />

              <Detail
                label="Autorun"
                value={r.autorun}
              />

              <Detail
                label="Service restart count"
                value={number(r.restart_count)}
              />

              <Detail
                label="Configured serial port"
                value={r.serial_port}
              />

              <Detail
                label="Serial adapter"
                value={
                  r.serial_port_available === true
                    ? "Available"
                    : r.serial_port_available === false
                    ? "Unavailable"
                    : "Unknown"
                }
              />

              <Detail
                label="Physical reader response"
                value="Not measured"
              />

              <Detail
                label="Telemetry schema"
                value={telemetry?.schema_version}
              />

            </div>

          </details>

          <div className="infra-footer">

            <div>
              <p className="hint">
                Last sample: {
                  formatTime(device.telemetry?.sampled_at)
                }
              </p>

              <p className="hint">
                Last heartbeat: {
                  formatTime(device.lastHeartbeat)
                }
              </p>
            </div>

            <button
              type="button"
              className="infra-link"
              onClick={() =>
                onSelectStation?.(device.station)
              }
            >
              View diagnostics →
            </button>

          </div>
        </>
      )}

    </article>
  );
}

export default function InfrastructureMonitoring({
  onSelectStation
}) {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(performance.now());

  useEffect(() => {
    let active = true;
    let timer;
    let controller;

    const clock = setInterval(
      () => setNow(performance.now()), 1000
    );

    async function refresh() {
      controller = new AbortController();

      const started = performance.now();

      const timeout = setTimeout(
        () => controller.abort(), 8000
      );

      try {
        const response = await fetch(API_URL, {
          cache: "no-store",
          signal: controller.signal
        });

        if (!response.ok) {
          throw new Error("Monitoring API unavailable");
        }

        const data = await response.json();

        if (
          !data.success ||
          !Array.isArray(data.devices)
        ) {
          throw new Error("Invalid monitoring data");
        }

        if (active) {
          setSnapshot({
            devices: data.devices,
            receivedAt: performance.now(),
            requestSeconds:
              (performance.now() - started) / 1000
          });

          setNow(performance.now());
          setError("");
        }

      } catch (err) {
        if (active) {
          setSnapshot(null);
          setError(err.message);
        }
      } finally {
        clearTimeout(timeout);

        if (active) {
          timer = setTimeout(refresh, REFRESH_MS);
        }
      }
    }

    refresh();

    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(clock);
      controller?.abort();
    };

  }, []);

  const devices = snapshot?.devices || [];

  const elapsed = snapshot
    ? Math.max(
        0, (now - snapshot.receivedAt) / 1000
      ) + snapshot.requestSeconds
    : 0;

  const commissioned = devices.filter(
    d => d.piStatus !== "PLANNED"
  );

  const planned = devices.filter(
    d => d.piStatus === "PLANNED"
  );

  const live = commissioned.filter(
    d => freshness(d, elapsed) === "LIVE"
  );

  const online = commissioned.filter(
    d => d.piStatus === "ONLINE"
  );

  const summary = [
    ["Commissioned devices", commissioned.length, Cpu],
    ["Pi online", online.length, Wifi],
    ["Live telemetry", live.length, Activity],
    ["Planned devices", planned.length, Clock]
  ];

  return (
    <section className="infra-panel">

      <div className="infra-panel-header">

        <div>
          <h2>Device Infrastructure</h2>
          <p className="hint">
            Live Raspberry Pi hardware and service monitoring
          </p>
        </div>

        <Status value={
          error ? "NOT_AVAILABLE"
          : snapshot ? "CONNECTED"
          : "UNKNOWN"
        } />

      </div>

      <div className="infra-summary">
        {summary.map(([label, value, Icon]) => (
          <div key={label} className="infra-summary-card">
            <Icon size={22} />
            <span>{label}</span>
            <strong>{snapshot ? value : "—"}</strong>
          </div>
        ))}
      </div>

      {error && (
        <div className="infra-notice" role="alert">
          <AlertTriangle size={20} />
          {error}. Current measurements unavailable.
        </div>
      )}

      {!snapshot && !error && (
        <p className="hint">
          Loading actual device measurements...
        </p>
      )}

      {devices.map(device => (
        <DeviceCard
          key={device.station}
          device={device}
          elapsed={elapsed}
          onSelectStation={onSelectStation}
        />
      ))}

      <div className="infra-notice">
        <Server size={20} />
        <div>
          <strong>Central server monitoring</strong>
          <p className="hint">
            AI Atom hardware and PostgreSQL health
            monitoring are not configured yet.
          </p>
        </div>
      </div>

      <p className="hint">
        API polling: every 5 seconds.
        Telemetry timeout: 30 seconds.
        All measurements originate from the reported device.
      </p>

    </section>
  );
}

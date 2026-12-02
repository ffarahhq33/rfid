import React, { useEffect, useState } from "react";
import { Cpu, Warehouse } from "lucide-react";
import { freshness } from "./InfrastructureMonitoring";
import DeviceFaults, { detectFaults } from "./DeviceFaults";

const expectedDevices = [
  { station: 0, name: "Registration" },
  { station: 2, name: "PK Dispatch" },
  { station: 3, name: "SDY Receiving" },
  { station: 5, name: "Tag Reset" }
];

const labels = {
  ONLINE: "Online",
  LIVE: "Live",
  STALE: "Stale",
  CLOCK_MISMATCH: "Clock mismatch",
  INVALID_TIMESTAMP: "Invalid timestamp",
  NOT_AVAILABLE: "Unavailable",
  UNREACHABLE: "Unreachable",
  CONNECTED: "Connected",
  NOT_CONNECTED: "Not connected",
  ACTIVE: "Running",
  INACTIVE: "Inactive",
  FAILED: "Failed",
  UNKNOWN: "Unknown",
  PLANNED: "Planned",
  NOT_CONFIGURED: "Not configured"
};

function relativeHeartbeat(value) {
  const timestamp = Date.parse(value);

  if (!Number.isFinite(timestamp)) {
    return "Awaiting heartbeat";
  }

  const seconds = Math.max(
    0, Math.floor((Date.now() - timestamp) / 1000)
  );

  if (seconds < 5) return "Just now";
  if (seconds < 60) return `${seconds} seconds ago`;
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)} minutes ago`;
  }

  return `${Math.floor(seconds / 3600)} hours ago`;
}

function Status({ value }) {
  const positive = [
    "ONLINE", "CONNECTED", "ACTIVE", "LIVE"
  ].includes(value);

  const negative = [
    "UNREACHABLE", "NOT_CONNECTED",
    "INACTIVE", "FAILED"
  ].includes(value);

  return (
    <span style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 6,
      borderRadius: 20,
      padding: "5px 10px",
      fontSize: 12,
      fontWeight: 650,
      background: positive
        ? "#DCFCE7"
        : negative
        ? "#FEE2E2"
        : "#E2E8F0",
      color: positive
        ? "#166534"
        : negative
        ? "#B91C1C"
        : "#64748B"
    }}>
      <span style={{
        width: 7,
        height: 7,
        borderRadius: "50%",
        background: "currentColor"
      }} />
      {labels[value] || value || "Checking"}
    </span>
  );
}

export default function DeviceMonitoring({ onSelectStation }) {
  const [devices, setDevices] = useState([]);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [receivedAt, setReceivedAt] = useState(null);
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
        const response = await fetch(
          "/api/device-health/status",
          {
            cache: "no-store",
            signal: controller.signal
          }
        );

        if (!response.ok) {
          throw new Error("Monitoring API unavailable");
        }

        const data = await response.json();

        if (!data.success || !Array.isArray(data.devices)) {
          throw new Error("Invalid monitoring response");
        }

        if (active) {
          setDevices(data.devices);
          setReceivedAt(started);
          setNow(performance.now());
          setConnected(true);
          setError("");
        }
      } catch {
        if (active) {
          setConnected(false);
          setDevices([]);
          setReceivedAt(null);
          setError("Cannot connect to monitoring API");
        }
      } finally {
        clearTimeout(timeout);

        if (active) {
          timer = setTimeout(refresh, 5000);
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

  const elapsed = receivedAt === null
    ? 0
    : Math.max(0, (now - receivedAt) / 1000);

  const commissioned = devices.filter(
    d => d.piStatus !== "PLANNED"
  );

  const heartbeatCurrent = d =>
    d?.apiStatus === "CONNECTED" &&
    Number.isFinite(d.secondsAgo) &&
    d.secondsAgo + elapsed < 30;

  const online = commissioned.filter(
    d => d.piStatus === "ONLINE"
  ).length;

  const running = commissioned.filter(
    d => heartbeatCurrent(d) &&
      d.serviceStatus === "ACTIVE"
  ).length;

  const live = commissioned.filter(
    d => freshness(d, elapsed) === "LIVE"
  ).length;

  const faults = connected
    ? detectFaults(devices, elapsed)
    : [];

  const coverageComplete = connected &&
    expectedDevices.every(item =>
      devices.some(d => d.station === item.station)
    );

  const ratio = value =>
    coverageComplete
      ? `${value}/${commissioned.length}`
      : "—";

  const rowStyle = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
    margin: "12px 0",
    fontSize: 13
  };

  return (
    <section className="card" style={{
      padding: 22,
      marginBottom: 20
    }}>
      <div style={rowStyle}>
        <div>
          <h2>System Health Overview</h2>
          <p className="hint">
            Device connectivity and active fault monitoring
          </p>
        </div>

        <Status value={
          connected ? "CONNECTED" : "UNKNOWN"
        } />
      </div>

      <div style={{
        display: "grid",
        gridTemplateColumns:
          "repeat(auto-fit, minmax(130px, 1fr))",
        gap: 12,
        margin: "18px 0"
      }}>
        {[
          ["Pi online", ratio(online)],
          ["RFID services", ratio(running)],
          ["Live telemetry", ratio(live)],
          ["Active faults", coverageComplete ? faults.length : "—"]
        ].map(([label, value]) => (
          <div key={label} style={{
            background: "#F1F5F9",
            borderRadius: 12,
            padding: 16
          }}>
            <p style={{ color: "#64748B", fontSize: 12 }}>
              {label}
            </p>
            <strong style={{
              fontSize: 28,
              color: "#19344F"
            }}>{value}</strong>
          </div>
        ))}
      </div>

      <DeviceFaults
        faults={faults}
        connected={coverageComplete}
        onSelectStation={onSelectStation}
      />

      {error && (
        <p role="alert" style={{ color: "#B91C1C" }}>
          {error}
        </p>
      )}

      <div style={{
        display: "grid",
        gridTemplateColumns:
          "repeat(auto-fit, minmax(min(100%, 300px), 1fr))",
        gap: 14
      }}>
        {(connected ? devices : expectedDevices).map(item => {
          const d = devices.find(
            x => x.station === item.station
          );

          const planned = connected &&
            d?.piStatus === "PLANNED";

          return (
            <article key={item.station} style={{
              background: "#FFFFFF",
              border: "1px solid #DCE5EF",
              borderRadius: 14,
              padding: 18
            }}>
              <div style={{
                display: "flex",
                gap: 12,
                alignItems: "center"
              }}>
                <Cpu size={28} color="#7c3aed" />
                <div>
                  <strong>
                    Station {item.station}
                  </strong>
                  <p className="hint">{item.name}</p>
                </div>
              </div>

              <hr style={{
                border: 0,
                borderTop: "1px solid #E2E8F0",
                margin: "16px 0"
              }} />

              <div style={rowStyle}>
                <span>Raspberry Pi</span>
                <Status value={
                  planned ? "PLANNED"
                  : connected ? d?.piStatus
                  : "UNKNOWN"
                } />
              </div>

              <div style={rowStyle}>
                <span>API connection</span>
                <Status value={
                  planned ? "NOT_CONFIGURED"
                  : connected ? (heartbeatCurrent(d) ? "CONNECTED" : "NOT_CONNECTED")
                  : "UNKNOWN"
                } />
              </div>

              <div style={rowStyle}>
                <span>RFID service</span>
                <Status value={
                  planned ? "NOT_CONFIGURED"
                  : connected && heartbeatCurrent(d) ? d?.serviceStatus
                  : "UNKNOWN"
                } />
              </div>

              <div style={rowStyle}>
                <span>Telemetry</span>
                <Status value={
                  planned ? "NOT_CONFIGURED"
                  : connected && d
                  ? freshness(d, elapsed)
                  : "UNKNOWN"
                } />
              </div>

              <p className="hint" style={{
                fontSize: 12,
                marginTop: 18
              }}>
                {planned
                  ? "Awaiting hardware installation"
                  : connected && d?.lastHeartbeat
                  ? "Last heartbeat: " +
                    relativeHeartbeat(d.lastHeartbeat)
                  : "Awaiting heartbeat"}
              </p>
              <button
                type="button"
                className="control-device-link"
                onClick={() => onSelectStation?.(item.station)}
              >
                View diagnostics <span>→</span>
              </button>
            </article>
          );
        })}
      </div>

      <h3 className="control-storage-heading">
        Automatic storage stations
      </h3>

      <div className="control-storage-grid">
        {[
          {
            id: 1,
            name: "PK Storage",
            site: "Port Klang",
            status: "Backend managed"
          },
          {
            id: 4,
            name: "SDY Storage",
            site: "Sendayan",
            status: "Pending deployment"
          }
        ].map(item => (
          <article
            key={item.id}
            className="control-storage-card"
          >
            <div className="control-storage-title">
              <Warehouse size={25} color="#7c3aed" />
              <div>
                <strong>
                  Station {item.id} — {item.name}
                </strong>
                <p className="hint">{item.site}</p>
              </div>
            </div>

            <p className="hint">{item.status}</p>

            <button
              type="button"
              className="control-device-link"
              onClick={() => onSelectStation?.(item.id)}
            >
              View diagnostics <span>→</span>
            </button>
          </article>
        ))}
      </div>

      <p className="hint" style={{ marginTop: 16 }}>
        Auto refresh every 5 seconds.
        API heartbeat timeout: 30 seconds.
      </p>
    </section>
  );
}

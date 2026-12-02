import React from "react";
import {
  AlertTriangle,
  CheckCircle,
  XCircle
} from "lucide-react";

import { freshness } from "./InfrastructureMonitoring";
import FaultHistory from "./FaultHistory";

export function detectFaults(devices, elapsed = 0) {
  const faults = [];

  for (const d of devices) {
    if (d.piStatus === "PLANNED") continue;

    function add(severity, title, action) {
      faults.push({
        station: d.station,
        name: d.name,
        severity,
        title,
        action
      });
    }

    if (d.piStatus === "UNREACHABLE") {
      add(
        "critical",
        "Raspberry Pi unreachable",
        "Check Pi power and network connection."
      );
    }

    const heartbeatCurrent =
      d.apiStatus === "CONNECTED" &&
      Number.isFinite(d.secondsAgo) &&
      d.secondsAgo + elapsed < 30;

    if (!heartbeatCurrent) {
      add(
        "critical",
        "Heartbeat disconnected",
        "Check network and rollflow-health.service."
      );

      continue;
    }

    if (["FAILED", "INACTIVE"].includes(d.serviceStatus)) {
      add(
        "critical",
        "RFID service stopped",
        "Check the RFID systemd service and journal logs."
      );
    } else if (d.serviceStatus !== "ACTIVE") {
      add(
        "warning",
        "RFID service not confirmed active",
        "Check the actual RFID service status."
      );
    }

    const telemetryState = freshness(d, elapsed);

    if (telemetryState !== "LIVE") {
      add(
        "warning",
        `Telemetry ${telemetryState.toLowerCase().replaceAll("_", " ")}`,
        "Check hardware monitoring and device clock."
      );

      continue;
    }

    const h = d.telemetry?.hardware || {};
    const r = d.telemetry?.rfid || {};

    function threshold(
      label, value, warning, critical, unit, action
    ) {
      if (!Number.isFinite(value)) {
        add(
          "warning",
          `${label} unavailable`,
          "Check hardware telemetry collection."
        );
        return;
      }

      if (value >= critical) {
        add("critical", `${label}: ${value}${unit}`, action);
      } else if (value >= warning) {
        add("warning", `${label}: ${value}${unit}`, action);
      }
    }

    threshold(
      "High CPU usage",
      h.cpu_percent, 75, 90, "%",
      "Check running processes and CPU load."
    );

    threshold(
      "High RAM usage",
      h.ram_percent, 75, 90, "%",
      "Check application memory consumption."
    );

    threshold(
      "High storage usage",
      h.disk_percent, 75, 90, "%",
      "Check available storage and application logs."
    );

    threshold(
      "High CPU temperature",
      h.temperature_c, 65, 80, "°C",
      "Check cooling fan and ventilation."
    );

    if (r.serial_port_available === false) {
      add(
        "critical",
        "RFID serial adapter unavailable",
        "Check USB adapter and cable connection."
      );
    } else if (r.serial_port_available !== true) {
      add(
        "warning",
        "RFID serial availability unknown",
        "Check configured serial device path."
      );
    }

    if (r.autorun === "disabled" || r.autorun === "masked") {
      add(
        "warning",
        "RFID autorun disabled",
        "Check RFID service boot configuration."
      );
    }

    const power = typeof h.power_flags === "string"
      ? h.power_flags.match(/^throttled=0x([0-9a-f]+)$/i)
      : null;

    if (power) {
      const flags = parseInt(power[1], 16);

      if (flags & 0x1) {
        add(
          "critical",
          "Power supply undervoltage",
          "Check Raspberry Pi power supply and cable."
        );
      }

      if (flags & 0xE) {
        add(
          "warning",
          "Active performance throttling",
          "Check power supply and device cooling."
        );
      }
    } else {
      add(
        "warning",
        "Power status unavailable",
        "Check power flag measurement."
      );
    }
  }

  return faults.sort((a, b) =>
    Number(b.severity === "critical") -
    Number(a.severity === "critical") ||
    a.station - b.station
  );
}

export default function DeviceFaults({
  faults,
  connected,
  onSelectStation
}) {
  return (
    <section className="overview-fault-panel">

      <div className="overview-fault-heading">
        <h3>Active faults</h3>
        <span>
          {connected ? `${faults.length} detected` : "Unavailable"}
        </span>
      </div>

      {!connected ? (
        <div className="overview-fault-row warning">
          <AlertTriangle size={21} />
          <div>
            <strong>Monitoring data unavailable</strong>
            <p>Waiting for a valid monitoring API response.</p>
          </div>
        </div>
      ) : faults.length === 0 ? (
        <div className="overview-fault-row good">
          <CheckCircle size={21} />
          <div>
            <strong>No active faults detected</strong>
            <p>Based on currently monitored conditions.</p>
          </div>
        </div>
      ) : (
        faults.map((f, i) => {
          const Icon = f.severity === "critical"
            ? XCircle
            : AlertTriangle;

          return (
            <div
              key={`${f.station}-${f.title}-${i}`}
              className={`overview-fault-row ${f.severity}`}
            >
              <Icon size={21} />

              <div className="overview-fault-message">
                <strong>
                  Station {f.station} — {f.title}
                </strong>

                <p>{f.action}</p>
              </div>

              <button
                type="button"
                className="infra-link"
                onClick={() => onSelectStation?.(f.station)}
              >
                Details →
              </button>
            </div>
          );
        })
      )}

      <p className="hint">
        Current device faults only.
        Physical reader response and automatic storage
        process health are not monitored yet.
      </p>

      <FaultHistory />

    </section>
  );
}

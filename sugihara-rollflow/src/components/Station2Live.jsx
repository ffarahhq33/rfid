import React, { useEffect, useState } from "react";
import { Radio, Wifi, WifiOff, ScanLine, ChevronDown } from "lucide-react";
import Station2OpsSummary from "./Station2OpsSummary";
import "./Station2Live.css";

const API_BASE = (
  import.meta.env.VITE_API_BASE_URL || ""
).replace(/\/$/, "");



function localTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour12: false
  });
}

export default function Station2Live() {
  const [tags, setTags] = useState([]);
  const [acceptedRolls, setAcceptedRolls] = useState([]);
  const [health, setHealth] = useState(null);
  const [dispatchConfig, setDispatchConfig] = useState(null);
  const [apiOnline, setApiOnline] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let mounted = true;
    let busy = false;

    async function refresh() {
      if (busy) return;
      busy = true;

      try {
        const [d, s, h] = await Promise.all([
          fetch(`${API_BASE}/api/station2/detections`, {
            cache: "no-store"
          }),
          fetch(`${API_BASE}/api/station2/scans`, {
            cache: "no-store"
          }),
          fetch(`${API_BASE}/api/station2/reader/status`, {
            cache: "no-store"
          })
        ]);

        if (!d.ok || !s.ok || !h.ok) {
          throw new Error("Monitoring API unavailable");
        }

        const [detections, scans, reader] = await Promise.all([
          d.json(),
          s.json(),
          h.json()
        ]);

        if (!mounted) return;

        setTags(Array.isArray(detections.tags) ? detections.tags : []);
        setAcceptedRolls(Array.isArray(scans.rolls) ? scans.rolls : []);
        setHealth(reader);
        setDispatchConfig({
          dispatchEnabled: detections.dispatchEnabled,
          autoDispatchEnabled: detections.autoDispatchEnabled,
          rssiMin: detections.rssiMin
        });
        setApiOnline(true);
        setError("");
      } catch (err) {
        if (mounted) {
          setApiOnline(false);
          setError(err.message);
        }
      } finally {
        busy = false;
        if (mounted) setNow(Date.now());
      }
    }

    refresh();
    const poll = setInterval(refresh, 2000);
    const clock = setInterval(() => setNow(Date.now()), 1000);

    return () => {
      mounted = false;
      clearInterval(poll);
      clearInterval(clock);
    };
  }, []);

  const latest = tags.reduce((a, b) => {
    if (!a) return b;
    return Date.parse(b.lastSeen) > Date.parse(a.lastSeen) ? b : a;
  }, null);

  const age = latest ? now - Date.parse(latest.lastSeen) : Infinity;
  const activity = Number.isFinite(age) && age >= 0 && age < 30000
    ? "ACTIVE" : "IDLE";

  const online = apiOnline && health?.status === "ONLINE";
  const RSSI_MIN =
    apiOnline && Number.isFinite(dispatchConfig?.rssiMin)
      ? dispatchConfig.rssiMin
      : null;

  const dispatchKnown =
    apiOnline &&
    typeof dispatchConfig?.dispatchEnabled === "boolean" &&
    typeof dispatchConfig?.autoDispatchEnabled === "boolean";

  const autoDispatchEnabled =
    dispatchKnown &&
    dispatchConfig.dispatchEnabled &&
    dispatchConfig.autoDispatchEnabled;

  const unknown = tags.filter(t => t.status === "UNKNOWN").length;
  const weak = tags.filter(
    t => RSSI_MIN !== null &&
      typeof t.rssi === "number" && t.rssi < RSSI_MIN
  ).length;

  const metrics = [
    ["Detected", tags.length],
    ["Accepted", acceptedRolls.length],
    ["Unknown", unknown],
    ["Weak signal", RSSI_MIN === null ? "—" : weak]
  ];

  return (
    <section className="s2-monitor">
      <header className="s2-header">
        <div>
          <h2><Radio size={20} /> RFID Monitoring</h2>
          <p>Station 2 · Port Klang · Live reader activity</p>
        </div>

        <div className="s2-health">
          <span className={`s2-pill ${online ? "online" : "offline"}`}>
            {online ? <Wifi size={14} /> : <WifiOff size={14} />}
            {online ? "Pi Online" : "Pi Offline"}
          </span>
          <span className="s2-pill neutral">
            {apiOnline ? "API Connected" : "API Offline"}
          </span>
        </div>
      </header>

      <div className="s2-metrics">
        {metrics.map(([label, value]) => (
          <div className="s2-metric" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>

      <div className="s2-reader-strip">
        <div className="s2-reader-details">
          <span className={`s2-indicator ${activity === "ACTIVE" ? "active" : ""}`} />
          <strong>Reader {activity}</strong>
          <span>Service: {health?.readerServiceActive ? "Running" : "Not confirmed"}</span>
          <span>RSSI: {typeof latest?.rssi === "number"
            ? `${latest.rssi} dBm`
            : "No signal"}</span>
          <span>Threshold: {
            RSSI_MIN === null ? "Unknown" : `${RSSI_MIN} dBm`
          }</span>
        </div>
        <span className={`s2-locked ${autoDispatchEnabled ? "enabled" : ""}`}>
          {!dispatchKnown
            ? "Dispatch status unknown"
            : autoDispatchEnabled
              ? "Auto dispatch enabled"
              : "Auto dispatch disabled"}
        </span>
      </div>

      <div className="s2-table-heading">
        <div>
          <h3>Recent RFID detections</h3>
          <p>Latest scan: {localTime(latest?.lastSeen)}</p>
        </div>
        <span>{tags.length} unique EPCs</span>
      </div>

      {error && <p className="s2-error">{error}</p>}

      <div className="s2-table-scroll">
        <table className="s2-table">
          <thead>
            <tr>
              <th>RFID EPC</th>
              <th>Roll ID</th>
              <th>RSSI</th>
              <th>Last detected</th>
              <th>Reads</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {tags.length === 0 ? (
              <tr>
                <td colSpan={6}>
                  <div className="s2-empty">
                    <ScanLine size={24} />
                    <strong>No recent RFID detections</strong>
                    <span>Present a tag to the reader to begin monitoring.</span>
                  </div>
                </td>
              </tr>
            ) : tags.map(tag => (
              <tr key={tag.epc}>
                <td className="s2-epc">{tag.epc}</td>
                <td>{tag.roll_code || "Not registered"}</td>
                <td>
                  {typeof tag.rssi === "number"
                    ? `${tag.rssi} dBm`
                    : "—"}
                </td>
                <td>{localTime(tag.lastSeen)}</td>
                <td>{tag.reads ?? 0}</td>
                <td>
                  <span className={`s2-status ${tag.status?.toLowerCase() || "error"}`}>
                    {tag.status || "ERROR"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <details className="s2-advanced">
        <summary>
          <span>
            <ChevronDown size={17} />
            Advanced Operations
          </span>
          <small>Batch status · 24-hour alerts · PostgreSQL</small>
        </summary>
        <Station2OpsSummary />
      </details>
    </section>
  );
}

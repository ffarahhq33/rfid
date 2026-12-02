import React, { useEffect, useState } from "react";
import { Wifi, WifiOff } from "lucide-react";
import "./Station2CurrentTag.css";

const BASE = (
  import.meta.env.VITE_API_BASE_URL || ""
).replace(/\/$/, "");

const groups = (epc) =>
  String(epc || "").match(/.{1,4}/g) ?? [];

function formatTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour12: false,
  });
}

export default function Station2CurrentTag() {
  const [latest, setLatest] = useState(null);
  const [reader, setReader] = useState(null);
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
        const [d, h] = await Promise.all([
          fetch(`${BASE}/api/station2/detections`, {
            cache: "no-store",
          }),
          fetch(`${BASE}/api/station2/reader/status`, {
            cache: "no-store",
          }),
        ]);

        if (!d.ok || !h.ok) {
          throw new Error("Monitoring API unavailable");
        }

        const [detections, health] = await Promise.all([
          d.json(),
          h.json(),
        ]);

        if (!mounted) return;

        const tags = Array.isArray(detections.tags)
          ? detections.tags
          : [];

        const newest = tags.reduce((best, tag) => {
          if (!best) return tag;

          return Date.parse(tag.lastSeen) >
            Date.parse(best.lastSeen)
            ? tag
            : best;
        }, null);

        setLatest(newest);
        setReader(health);
        setApiOnline(true);
        setError("");
        setNow(Date.now());
      } catch (err) {
        if (mounted) {
          setApiOnline(false);
          setError(err.message);
          setNow(Date.now());
        }
      } finally {
        busy = false;
      }
    }

    refresh();
    const timer = setInterval(refresh, 2000);

    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, []);

  const piOnline =
    apiOnline && reader?.status === "ONLINE";

  const status = String(
    latest?.status || "DETECTED"
  ).toUpperCase();

  const statusLabel = {
    ACCEPTED: "Scan accepted",
    UNKNOWN: "Unknown EPC",
    INELIGIBLE: "Not eligible",
    ERROR: "Scan rejected",
    DETECTED: "Tag detected",
  }[status] || status.replaceAll("_", " ");

  const age = latest?.lastSeen
    ? now - Date.parse(latest.lastSeen)
    : Infinity;

  const fresh = latest &&
    Number.isFinite(age) &&
    age >= 0 &&
    age <= 30000;

  const panelState = !latest || !fresh
    ? "waiting"
    : status === "ACCEPTED"
      ? "ready"
      : ["INELIGIBLE", "UNKNOWN"].includes(status)
        ? "s2-ineligible"
        : status === "ERROR"
          ? "duplicate"
          : "checking";

  // Re-key the EPC display when the detection changes.
  // This lets Station 0's character animation play again.
  const animationKey = latest
    ? `${latest.epc}-${latest.lastSeen}`
    : "waiting";

  let charIndex = 0;

  return (
    <section
      className={`tag-reader s2-current-tag ${panelState}`}
      aria-label="Station 2 Current tag"
    >
      <div className="tag-reader-head s2-current-header">
        <h2>Current tag</h2>

        <div className="s2-current-badges">
          {latest && (
            <span className={`tag-status ${
              !fresh
                ? "info"
                : status === "ACCEPTED"
                  ? "ok"
                  : ["INELIGIBLE", "UNKNOWN", "ERROR"]
                      .includes(status)
                    ? "danger"
                    : "info"
            }`}>
              {!fresh ? "Last detected tag" : statusLabel}
            </span>
          )}

          <span className={
            "s2-current-health " +
            (piOnline ? "is-online" : "is-offline")
          }>
            {piOnline
              ? <Wifi size={13} />
              : <WifiOff size={13} />}

            {piOnline ? "Pi Online" : "Pi Offline"}
          </span>
        </div>
      </div>

      <div
        className="tag-number s2-tag-number"
        key={animationKey}
        aria-label={latest ? `Tag ${latest.epc}` : "No tag"}
      >
        {latest ? (
          groups(latest.epc).map((group, g) => (
            <span className="tag-group" key={g} aria-hidden="true">
              {[...group].map((char, c) => (
                <span
                  className="tag-char"
                  style={{ "--i": charIndex++ }}
                  key={c}
                >
                  {char}
                </span>
              ))}
            </span>
          ))
        ) : (
          <span className="tag-placeholder">
            Place a tag on the reader
          </span>
        )}
      </div>

      {latest && (
        <div className="s2-current-info-grid">
          <div>
            <small>Roll ID</small>
            <strong>
              {latest.roll_code || "Not identified"}
            </strong>
          </div>

          <div>
            <small>Signal strength</small>
            <strong>
              {typeof latest.rssi === "number"
                ? `${latest.rssi} dBm`
                : "—"}
            </strong>
          </div>

          <div>
            <small>Last detected (MYT)</small>
            <strong>{formatTime(latest.lastSeen)}</strong>
          </div>

          <div>
            <small>Total reads</small>
            <strong>{latest.reads ?? 1}</strong>
          </div>
        </div>
      )}

      <div className="tag-reader-foot s2-current-footer">
        <span className="subtle">
          {!latest
            ? "Waiting for RFID reader scan"
            : fresh
              ? `Received ${formatTime(latest.lastSeen)}`
              : `Previous detection: ${formatTime(latest.lastSeen)}`}
        </span>

        <span className="subtle">
          Station 2 · Automatic detection
        </span>
      </div>

      {error && (
        <p className="s2-current-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

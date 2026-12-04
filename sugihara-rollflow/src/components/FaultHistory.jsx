import React, { useEffect, useState } from "react";
import { History } from "lucide-react";

function formatTime(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) return "—";

  return date.toLocaleString("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });
}

function duration(value) {
  if (!Number.isFinite(value) || value < 0) {
    return "—";
  }

  const seconds = Math.floor(value);

  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remaining = seconds % 60;

  return [
    days ? `${days}d` : "",
    hours ? `${hours}h` : "",
    minutes ? `${minutes}m` : "",
    `${remaining}s`
  ].filter(Boolean).join(" ");
}

export default function FaultHistory() {
  const [events, setEvents] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let timer;
    let controller;

    async function refresh() {
      controller = new AbortController();

      const timeout = setTimeout(
        () => controller.abort(), 8000
      );

      try {
        const response = await fetch(
          "/api/device-health/fault-history",
          {
            cache: "no-store",
            signal: controller.signal
          }
        );

        if (!response.ok) {
          throw new Error("Fault history unavailable");
        }

        const data = await response.json();

        if (!data.success || !Array.isArray(data.events)) {
          throw new Error("Invalid fault history response");
        }

        if (active) {
          setEvents(data.events);
          setError("");
        }

      } catch {
        if (active) {
          setEvents(null);
          setError("Cannot connect to fault history API.");
        }

      } finally {
        clearTimeout(timeout);

        if (active) {
          timer = setTimeout(refresh, 10000);
        }
      }
    }

    refresh();

    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
    };
  }, []);

  return (
    <details className="fault-history">
      <summary>
        <History size={19} />

        <strong>Recent fault history</strong>

        <span className="fault-history-count">
          {error
            ? "Unavailable"
            : events === null
            ? "Loading"
            : `${events.length} recent`}
        </span>
      </summary>

      <div className="fault-history-content">

        {error ? (
          <p role="alert" className="fault-history-error">
            {error}
          </p>

        ) : events === null ? (
          <p className="hint">Loading fault history...</p>

        ) : events.length === 0 ? (
          <p className="hint">
            No recorded fault events.
          </p>

        ) : (
          events.map(event => {
            const resolved = Boolean(event.resolved_at);

            return (
              <article
                key={event.id}
                className="fault-history-event"
              >
                <div className="fault-history-event-header">
                  <div>
                    <strong>
                      Station {event.station} — {event.message}
                    </strong>

                    <p className="hint">
                      Event #{event.id} · {event.fault_code}
                    </p>
                  </div>

                  <div className="fault-history-badges">
                    <span className={
                      `fault-history-badge ${event.severity}`
                    }>
                      {event.severity === "critical"
                        ? "Critical"
                        : "Warning"}
                    </span>

                    <span className={
                      `fault-history-badge ${
                        resolved ? "resolved" : "unresolved"
                      }`
                    }>
                      {resolved ? "Resolved" : "Unresolved"}
                    </span>
                  </div>
                </div>

                <div className="fault-history-times">
                  <div>
                    <span>First detected</span>
                    <strong>
                      {formatTime(event.first_detected_at)}
                    </strong>
                  </div>

                  <div>
                    <span>Last detected</span>
                    <strong>
                      {formatTime(event.last_detected_at)}
                    </strong>
                  </div>

                  <div>
                    <span>Recovered</span>
                    <strong>
                      {resolved
                        ? formatTime(event.resolved_at)
                        : "Not confirmed"}
                    </strong>
                  </div>

                  <div>
                    <span>
                      {resolved ? "Duration" : "Time since detection"}
                    </span>

                    <strong>
                      {duration(event.duration_seconds)}
                    </strong>
                  </div>
                </div>

                {event.recommended_action && (
                  <p className="hint">
                    Recommended action: {event.recommended_action}
                  </p>
                )}
              </article>
            );
          })
        )}

        <p className="hint">
          Latest 10 recorded events · Malaysia time ·
          Auto refresh every 10 seconds.
        </p>

      </div>
    </details>
  );
}

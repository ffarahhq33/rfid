import React, { useEffect, useState } from "react";

const API_BASE = (
  import.meta.env.VITE_API_BASE_URL || ""
).replace(/\/$/, "");

export default function Station2OpsSummary() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let mounted = true;
    let busy = false;

    async function refresh() {
      if (busy) return;
      busy = true;

      try {
        const response = await fetch(
          `${API_BASE}/api/station2/monitor/summary`,
          { cache: "no-store" }
        );

        if (!response.ok) {
          throw new Error("Monitoring unavailable");
        }

        const result = await response.json();

        if (!result.success) {
          throw new Error("Invalid monitoring response");
        }

        if (mounted) {
          setData(result);
          setError(false);
        }
      } catch {
        if (mounted) {
          setError(true);
          setData(null);
        }
      } finally {
        busy = false;
      }
    }

    refresh();

    const timer = setInterval(refresh, 10000);

    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, []);

  const cards = [
    ["Scan session", data?.session?.state ?? "—"],
    ["Preparing batches", data?.batches?.preparing ?? "—"],
    ["Expected rolls", data?.batches?.expected_rolls ?? "—"],
    ["Unknown scans · 24h", data?.alerts?.UNKNOWN ?? 0],
    ["Weak signals · 24h", data?.alerts?.WEAK_SIGNAL ?? 0],
    ["Ineligible scans · 24h", data?.alerts?.INELIGIBLE ?? 0]
  ];

  return (
    <section style={{
      marginBottom: 20,
      borderRadius: 14,
      padding: 16,
      background: "rgba(139,92,246,0.04)",
      border: "1px solid rgba(139,92,246,0.18)"
    }}>
      <h3 style={{ margin: "0 0 6px" }}>
        Station 2 Operations
      </h3>

      <p className="subtle" style={{ fontSize: 12 }}>
        PostgreSQL batch status and RFID scan alerts
        {" · "}
        Refreshes every 10 seconds
      </p>

      {error && (
        <p style={{ color: "#dc2626" }}>
          Operations monitoring unavailable
        </p>
      )}

      <div style={{
        display: "grid",
        gridTemplateColumns:
          "repeat(auto-fit, minmax(135px, 1fr))",
        gap: 10,
        marginTop: 14
      }}>
        {cards.map(([label, value]) => (
          <div key={label} style={{
            padding: 13,
            borderRadius: 10,
            background: "rgba(139,92,246,0.07)",
            border: "1px solid rgba(139,92,246,0.12)"
          }}>
            <div className="subtle" style={{
              fontSize: 12,
              marginBottom: 8
            }}>
              {label}
            </div>

            <strong style={{ fontSize: 20 }}>
              {data ? value : "—"}
            </strong>
          </div>
        ))}
      </div>

      <p className="subtle" style={{
        fontSize: 12,
        marginTop: 12
      }}>
        Scan counts cover the last 24 hours.
        Dispatch remains disabled.
      </p>
    </section>
  );
}

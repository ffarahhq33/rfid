import React, { useEffect, useState } from "react";

const API_BASE = (
  import.meta.env.VITE_API_BASE_URL || ""
).replace(/\/$/, "");

export default function Station2BatchProgress() {
  const [batches, setBatches] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    let busy = false;

    async function refresh() {
      if (busy) return;
      busy = true;

      try {
        const response = await fetch(
          `${API_BASE}/api/station2/batches/overview`,
          { cache: "no-store" }
        );

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();

        if (!data.success || !Array.isArray(data.batches)) {
          throw new Error("Invalid batch response");
        }

        if (mounted) {
          setBatches(data.batches);
          setError("");
        }
      } catch (err) {
        if (mounted) {
          setError(`Batch information unavailable: ${err.message}`);
          setBatches([]);
        }
      } finally {
        busy = false;
        if (mounted) setLoading(false);
      }
    }

    refresh();
    const timer = setInterval(refresh, 5000);

    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, []);

  const panel = {
    background: "#ffffff",
    border: "1px solid #e3def2",
    borderRadius: 14,
    padding: 18,
    marginBottom: 18
  };

  return (
    <section style={panel}>
      <div style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 12,
        flexWrap: "wrap",
        marginBottom: 14
      }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 17 }}>
            Dispatch Batch Progress
          </h3>
          <p style={{
            color: "#79869b",
            fontSize: 12,
            margin: "5px 0 0"
          }}>
            Port Klang → Sendayan · Live PostgreSQL
          </p>
        </div>

        <span style={{
          background: "#f1ecff",
          color: "#6d28d9",
          borderRadius: 20,
          padding: "6px 11px",
          fontSize: 11,
          fontWeight: 700
        }}>
          READ ONLY
        </span>
      </div>

      {loading && (
        <p style={{ color: "#79869b" }}>Loading batches...</p>
      )}

      {error && (
        <p role="alert" style={{ color: "#b91c1c" }}>
          {error}
        </p>
      )}

      {!loading && !error && batches.length === 0 && (
        <p style={{ color: "#79869b", margin: 0 }}>
          No preparation batches available.
        </p>
      )}

      {batches.map(batch => {
        const hasTarget = batch.expected_qty != null;
        const expected = hasTarget
          ? Number(batch.expected_qty)
          : null;
        const collected = Number(batch.collected_qty) || 0;
        const remaining = hasTarget
          ? Math.max(expected - collected, 0)
          : null;
        const percent = hasTarget && expected > 0
          ? Math.min(100, Math.round(collected / expected * 100))
          : 0;

        return (
          <article key={batch.batch_id} style={{
            background: "#faf9ff",
            border: "1px solid #e9e2ff",
            borderRadius: 12,
            padding: 16,
            marginBottom: 10
          }}>
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap"
            }}>
              <div>
                <strong style={{ fontSize: 15 }}>
                  {batch.vehicle_no || "Vehicle not assigned"}
                </strong>
                <p style={{
                  fontSize: 12,
                  color: "#79869b",
                  margin: "5px 0"
                }}>
                  Destination: {batch.destination}
                </p>
              </div>

              <span style={{
                color: "#92400e",
                background: "#fef3c7",
                borderRadius: 20,
                padding: "6px 11px",
                fontSize: 11,
                fontWeight: 700,
                alignSelf: "flex-start"
              }}>
                {batch.status}
              </span>
            </div>

            <div style={{
              display: "flex",
              justifyContent: "space-between",
              gap: 12,
              marginTop: 14,
              fontSize: 13
            }}>
              <span>Loading progress</span>
              <strong>
                {hasTarget
                  ? `${collected} / ${expected} rolls`
                  : `${collected} rolls loaded`}
              </strong>
            </div>

            {hasTarget ? (
              <>
                <div
                  role="progressbar"
                  aria-valuenow={Math.min(collected, expected)}
                  aria-valuemin={0}
                  aria-valuemax={expected}
                  aria-label="Collected rolls"
                  style={{
                    height: 10,
                    borderRadius: 20,
                    background: "#e9e5f4",
                    overflow: "hidden",
                    marginTop: 9
                  }}
                >
                  <div style={{
                    width: `${percent}%`,
                    height: "100%",
                    background: "#8b5cf6",
                    borderRadius: 20,
                    transition: "width 0.3s ease"
                  }} />
                </div>
                <div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  marginTop: 9,
                  fontSize: 12,
                  color: "#79869b"
                }}>
                  <span>{remaining} remaining</span>
                  <span>{percent}% complete</span>
                </div>
              </>
            ) : (
              <p style={{
                marginTop: 10,
                fontSize: 12,
                color: "#79869b"
              }}>
                Open-ended loading · No quantity target
              </p>
            )}

            <p style={{
              fontSize: 10,
              color: "#98a1b0",
              marginBottom: 0,
              overflowWrap: "anywhere"
            }}>
              Batch ID: {batch.batch_id}
            </p>
          </article>
        );
      })}
    </section>
  );
}

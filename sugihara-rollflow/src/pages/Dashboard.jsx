import React, { useEffect, useMemo, useState } from "react";
import {
  Package,
  Truck,
  ArrowUpRight,
  ArrowRight,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import { Card, KPI, Count } from "../components/UI";

const API_BASE = (
  import.meta.env.VITE_API_BASE_URL || ""
).replace(/\/$/, "");

const REPORT_API = `${API_BASE}/api/station2/reports/live`;

const STAGES = [
  "PK Storage",
  "In Transit",
  "SDY Storage",
  "Production",
  "Completed",
];

function formatTime(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleTimeString("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function Dashboard({ navigate }) {
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let busy = false;

    async function refresh() {
      if (busy) return;
      busy = true;

      try {
        const response = await fetch(REPORT_API, {
          cache: "no-store",
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();

        if (!data.success || !Array.isArray(data.rolls)) {
          throw new Error("Invalid PostgreSQL report response");
        }

        if (active) {
          setReport(data);
          setError("");
        }
      } catch (err) {
        if (active) {
          setError(err.message);
        }
      } finally {
        busy = false;
        if (active) setLoading(false);
      }
    }

    refresh();

    const timer = setInterval(refresh, 10000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const data = useMemo(() => {
    if (!report) return null;

    const rolls = report.rolls || [];
    const summary = report.summary || {};

    const count = (...statuses) =>
      rolls.filter((roll) =>
        statuses.includes(roll.status)
      ).length;

    const pk = summary.pkStored ?? count("PK_STORED");
    const transit = summary.inTransit ?? count("IN_TRANSIT");

    const sdy =
      count("RECEIVED", "SDY_STORED");

    const production =
      count("ISSUED", "IN_PRODUCTION");

    const completed =
      count("COMPLETED", "CONSUMED", "RELEASED");

    const stages = [
      pk,
      transit,
      sdy,
      production,
      completed,
    ];

    const events = [...(report.events || [])]
      .sort((a, b) => {
        const aTime = Date.parse(a.event_time || "") || 0;
        const bTime = Date.parse(b.event_time || "") || 0;
        return bTime - aTime;
      })
      .slice(0, 5);

    return {
      total: summary.total ?? rolls.length,
      pk,
      transit,
      sdy,
      stages,
      events,
    };
  }, [report]);

  const pk = data?.pk ?? "—";
  const transit = data?.transit ?? "—";
  const sdy = data?.sdy ?? "—";

  return (
    <>
      {error && (
        <div className="card load-error" role="alert">
          <p>
            PostgreSQL dashboard:
            {" "}
            {error}
          </p>
          <small>
            {report
              ? "Displaying the last successfully loaded data."
              : "Live data is unavailable. Demo figures are not shown."}
          </small>
        </div>
      )}

      <div className="overview-banner">
        <div>
          <h2>
            Every roll. Every movement.
            <br />
            <span>One complete picture.</span>
          </h2>

          <p>
            Live material visibility across Port Klang
            and Sendayan.
          </p>

          <button
            className="secondary"
            onClick={() => navigate(7)}
          >
            Explore movement history
            <ArrowUpRight size={16} />
          </button>
        </div>

        <div className="route-visual">
          <div className="route-end">
            <div className="factory-icon">
              <Package size={28} />
            </div>

            <strong>Port Klang</strong>
            <small>Registration & dispatch</small>
          </div>

          <div className="route-line">
            <span>PK → SDY</span>

            <div>
              <i />
              <Truck size={24} />
              <i />
            </div>

            <small>
              {transit} rolls in transit
            </small>
          </div>

          <div className="route-end">
            <div className="factory-icon">
              <Package size={28} />
            </div>

            <strong>Sendayan</strong>
            <small>Receiving & production</small>
          </div>
        </div>
      </div>

      <div className="kpi-grid">
        <KPI
          label="PK available rolls"
          value={pk}
        />

        <KPI
          label="In transit"
          value={transit}
        />

        <KPI
          label="SDY available rolls"
          value={sdy}
        />

        <KPI
          label="Total registered rolls"
          value={data?.total ?? "—"}
          note="Current PostgreSQL inventory"
        />
      </div>

      <div className="dashboard-grid">
        <Card
          title="Roll movement"
          action={
            <span className="subtle">
              {data?.total ?? "—"} rolls
            </span>
          }
        >
          <div className="flow-stages">
            {STAGES.map((label, i) => (
              <div key={label}>
                <strong>
                  {data
                    ? <Count value={data.stages[i]} />
                    : "—"}
                </strong>

                <small>
                  <span
                    className={"stage-dot stage-" + i}
                  />
                  {label}
                </small>
              </div>
            ))}
          </div>

          <div
            className="segmented-bar"
            aria-hidden="true"
          >
            {(data?.stages || []).map((value, i) => (
              <div
                key={i}
                className={"segment segment-" + i}
                style={{ flex: value }}
              />
            ))}
          </div>

          <div className="panel-foot">
            <span>
              Live PostgreSQL roll movement
            </span>

            <button
              className="text-button"
              onClick={() => navigate(7)}
            >
              View history <ArrowRight size={14} />
            </button>
          </div>
        </Card>

        <Card title="Needs attention">
          {data && data.transit > 0 ? (
            <button
              className="alert-row"
              onClick={() => navigate(4)}
            >
              <span className="alert-icon">
                <Truck size={19} />
              </span>

              <div>
                <strong>Rolls awaiting SDY receipt</strong>
                <p>
                  {data.transit} rolls currently in transit
                </p>
              </div>

              <ArrowUpRight size={17} />
            </button>
          ) : (
            <div className="settings-row">
              <span>
                No rolls currently awaiting receipt
              </span>
            </div>
          )}

          <button
            className="alert-row"
            onClick={() => navigate(2)}
          >
            <span className="alert-icon purple">
              <AlertTriangle size={19} />
            </span>

            <div>
              <strong>PK Storage inventory</strong>
              <p>
                {pk} rolls currently available at PK
              </p>
            </div>

            <ArrowUpRight size={17} />
          </button>
        </Card>
      </div>

      <Card
        title="Recent activity"
        action={
          <button
            className="text-button"
            onClick={() => navigate(7)}
          >
            View all <ArrowUpRight size={15} />
          </button>
        }
      >
        <div className="activities">
          {data?.events.map((event, index) => (
            <div
              className="activity"
              key={`${event.roll_id}-${index}`}
            >
              <div>
                <strong>
                  {event.action_label ||
                    event.event_type ||
                    "Movement recorded"}
                </strong>

                <p className="mono">
                  {event.roll_id}
                </p>
              </div>

              <div className="activity-time">
                <span>
                  {formatTime(event.event_time)}
                </span>

                <small>
                  {event.site || "—"}
                </small>
              </div>
            </div>
          ))}

          {!loading && data?.events.length === 0 && (
            <p className="hint">
              No movement events recorded.
            </p>
          )}

          {loading && !data && (
            <p className="hint">
              Loading PostgreSQL activity...
            </p>
          )}
        </div>
      </Card>
    </>
  );
}

import RollJourney from "./RollJourney";
import React, { useEffect, useMemo, useState } from "react";
import { Download, RefreshCw, Search } from "lucide-react";
import { Card } from "./UI";

const API = "/api/station2/reports/live";

function formatTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour12: false
  });
}

function exportCSV(rows) {
  const columns = [
    ["Roll ID", "id"],
    ["EPC", "epc"],
    ["Model", "model"],
    ["Lot", "lot"],
    ["Length (m)", "length"],
    ["Status", "status"],
    ["Station", "station"],
    ["Location", "location"],
    ["Shipment", "shipment_code"],
    ["Dispatched At", "dispatched_at"]
  ];

  const csv = [
    columns.map(([label]) => label),
    ...rows.map(row =>
      columns.map(([, key]) => row[key] ?? "")
    )
  ]
    .map(row => row.map(
      value => '"' +
        String(value).replaceAll('"', '""') +
        '"'
    ).join(","))
    .join("\r\n");

  const blob = new Blob(
    ["\uFEFF" + csv],
    { type: "text/csv;charset=utf-8" }
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "rollflow-live-inventory.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export default function LiveReports() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [tab, setTab] = useState("inventory");
  const [selectedRollId, setSelectedRollId] = useState(null);

  async function refresh() {
    try {
      const response = await fetch(API, { cache: "no-store" });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const result = await response.json();

      if (!result.success) {
        throw new Error(result.message || "Report unavailable");
      }

      setData(result);
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => clearInterval(timer);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();

    return (data?.rolls || []).filter(roll => {
      const matchesStatus =
        statusFilter === "ALL" ||
        roll.status === statusFilter;

      const matchesQuery = [
        roll.id,
        roll.epc,
        roll.model,
        roll.lot,
        roll.shipment_code
      ].some(value =>
        String(value || "").toLowerCase().includes(q)
      );

      return matchesStatus && matchesQuery;
    });
  }, [data, query, statusFilter]);

  const summary = data?.summary || {};

  return (
    <div className="live-reports">
      <div className="report-metrics">
        {[
          ["Total rolls", summary.total ?? "—"],
          ["PK Storage", summary.pkStored ?? "—"],
          ["In Transit", summary.inTransit ?? "—"],
          ["SDY Received", summary.received ?? "—"]
        ].map(([name, value]) => (
          <div className="report-metric" key={name}>
            <span>{name}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>

      {error && (
        <p className="hint" role="alert">
          Reports API: {error}
        </p>
      )}

      <div className="report-tabs">
        <button
          className={tab === "inventory" ? "active" : "secondary"}
          onClick={() => setTab("inventory")}
        >
          Roll Inventory
        </button>

        <button
          className={tab === "history" ? "active" : "secondary"}
          onClick={() => setTab("history")}
        >
          Movement History
        </button>
      </div>

      {tab === "inventory" ? (
        <Card
          title="Live Roll Inventory"
          subtitle="Current records from PostgreSQL"
          action={
            <button
              className="secondary"
              disabled={!data}
              onClick={() => exportCSV(filtered)}
            >
              <Download size={15} />
              Export CSV
            </button>
          }
        >
          <div className="report-filters">
            <label>
              <Search size={16} />
              <input
                placeholder="Search Roll ID, EPC, model or shipment..."
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </label>

            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
            >
              <option value="ALL">All statuses</option>
              <option value="PK_STORED">PK Stored</option>
              <option value="IN_TRANSIT">In Transit</option>
              <option value="RECEIVED">Received</option>
              <option value="SDY_STORED">SDY Stored</option>
            </select>

            <button className="secondary" onClick={refresh}>
              <RefreshCw size={15} />
              Refresh
            </button>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Roll ID / EPC</th>
                  <th>Model / Lot</th>
                  <th>Length</th>
                  <th>Status</th>
                  <th>Location</th>
                  <th>Dispatched</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(roll => (
                  <tr key={roll.id}>
                    <td>
                      <button
                        type="button"
                        className="roll-journey-link mono"
                        onClick={() => setSelectedRollId(roll.id)}
                      >
                        {roll.id}
                      </button>
                      <div className="subtle">{roll.epc || "—"}</div>
                    </td>
                    <td>
                      {roll.model || "—"}
                      <div className="subtle">{roll.lot || "—"}</div>
                    </td>
                    <td>{roll.length ?? "—"} m</td>
                    <td>
                      <span className={
                        "report-status " +
                        (roll.status === "IN_TRANSIT"
                          ? "transit"
                          : roll.status === "PK_STORED"
                            ? "stored"
                            : "")
                      }>
                        {roll.status}
                      </span>
                    </td>
                    <td>
                      {roll.status === "IN_TRANSIT"
                        ? "PK → SDY"
                        : roll.location}
                    </td>
                    <td>{formatTime(roll.dispatched_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {!filtered.length && (
              <p className="hint">No matching rolls.</p>
            )}
          </div>
        </Card>
      ) : (
        <Card
          title="Movement History"
          subtitle="Actual roll events recorded in PostgreSQL"
        >
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Time (MYT)</th>
                  <th>Roll ID</th>
                  <th>Event</th>
                  <th>Site</th>
                  <th>Reference</th>
                </tr>
              </thead>
              <tbody>
                {(data?.events || []).map((event, index) => (
                  <tr key={`${event.roll_id}-${index}`}>
                    <td>{formatTime(event.event_time)}</td>
                    <td>
                      <button
                        type="button"
                        className="roll-journey-link mono"
                        onClick={() =>
                          setSelectedRollId(event.roll_id)
                        }
                      >
                        {event.roll_id}
                      </button>
                    </td>
                    <td>
                      {event.action_label ||
                        event.event_type ||
                        "—"}
                    </td>
                    <td>{event.site || "—"}</td>
                    <td>{event.reference_code || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {selectedRollId && (
        <div className="roll-journey-overlay">
          <div
            className="roll-journey-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`Roll journey ${selectedRollId}`}
          >
            <RollJourney
              rollId={selectedRollId}
              rolls={data?.rolls || []}
              events={data?.events || []}
              onClose={() => setSelectedRollId(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

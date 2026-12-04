import { downloadReportCSV } from "./reportExport";
import ShipmentReport from "./ShipmentReport";
import MovementHistory from "./MovementHistory";
import RollJourney from "./RollJourney";
import React, { useEffect, useState } from "react";
import { Download, RefreshCw, Search } from "lucide-react";
import { Card } from "./UI";

const API = "/api/station2/reports/inventory";
const PAGE_SIZE = 15;

const STATUS_LABELS = {
  REGISTERED: "Registered",
  PK_STORED: "PK Stored",
  IN_TRANSIT: "In Transit",
  SDY_RECEIVED: "SDY Received",
  SDY_STORED: "SDY Stored",
  ISSUED: "Issued",
  COMPLETED: "Completed"
};

function rollLocation(roll) {
  return roll.status === "IN_TRANSIT"
    ? "PK → SDY"
    : roll.location || "—";
}

function formatTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour12: false
  });
}

export default function LiveReports() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [error, setError] = useState("");

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  const [query, setQuery] = useState("");
  const [modelFilter, setModelFilter] = useState("ALL");
  const [locationFilter, setLocationFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [lastRefresh, setLastRefresh] = useState(null);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [tab, setTab] = useState("inventory");
  const [selectedRollId, setSelectedRollId] = useState(null);

  useEffect(() => {
    let active = true;
    let controller;

    setLoading(true);
    setError("");

    async function load() {
      controller?.abort();

      const current = new AbortController();
      controller = current;

      const params = new URLSearchParams({
        q: query.trim(),
        status: statusFilter,
        model: modelFilter,
        location: locationFilter,
        page: String(page),
        pageSize: String(PAGE_SIZE)
      });

      const timeout = setTimeout(
        () => current.abort(), 10000
      );

      try {
        const response = await fetch(
          `${API}?${params}`,
          {
            cache: "no-store",
            signal: current.signal
          }
        );

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const result = await response.json();

        if (
          !result.success ||
          !result.summary ||
          !result.pagination ||
          !result.options ||
          !Array.isArray(result.rolls)
        ) {
          throw new Error("Invalid inventory response");
        }

        if (active && controller === current) {
          setData(result);
          setLastRefresh(new Date().toISOString());
          setError("");
        }

      } catch (err) {
        if (active && controller === current) {
          setError(
            err.name === "AbortError"
              ? "Request timed out"
              : err.message
          );
        }

      } finally {
        clearTimeout(timeout);

        if (active && controller === current) {
          setLoading(false);
        }
      }
    }

    const debounce = setTimeout(load, 300);
    const timer = setInterval(load, 15000);

    return () => {
      active = false;
      clearTimeout(debounce);
      clearInterval(timer);
      controller?.abort();
    };

  }, [
    query,
    statusFilter,
    modelFilter,
    locationFilter,
    page,
    refreshKey
  ]);

  function refresh() {
    setRefreshKey(k => k + 1);
  }

  const models = data?.options?.models || [];
  const locations = data?.options?.locations || [];

  const pagination = data?.pagination;

  const matchingTotal = pagination?.total ?? 0;
  const pageCount = pagination?.totalPages ?? 1;
  const currentPage = pagination?.page ?? 1;

  const pageStart = (currentPage - 1) * PAGE_SIZE;

  const visibleRolls =
    loading ? [] : data?.rolls || [];

  const matchingLength = data?.matchingLength;

  function selectStatus(status) {
    setTab("inventory");
    setStatusFilter(status);
    setQuery("");
    setModelFilter("ALL");
    setLocationFilter("ALL");
    setPage(1);
  }

  function clearFilters() {
    selectStatus("ALL");
  }

  const summary = data?.summary || {};


  async function handleCSVExport() {
    if (exporting) return;

    setExporting(true);
    setExportError("");

    try {
      await downloadReportCSV(
        "inventory",
        {
          q: query.trim(),
        status: statusFilter,
        model: modelFilter,
        location: locationFilter
        }
      );

    } catch (err) {
      setExportError(err.message);

    } finally {
      setExporting(false);
    }
  }


  return (
    <div className="live-reports">
      <div className="report-metrics">
        {[
          ["Total rolls", summary.total, "ALL"],
          ["PK Storage", summary.pkStored, "PK_STORED"],
          ["In Transit", summary.inTransit, "IN_TRANSIT"],
          ["SDY Received", summary.received, "SDY_RECEIVED"],
          ["SDY Storage", summary.sdyStored, "SDY_STORED"],
          ["Completed", summary.completed, "COMPLETED"]
        ].map(([name, value, status]) => (
          <button
            type="button"
            key={status}
            className={
              "report-metric " +
              (tab === "inventory" &&
                statusFilter === status
                ? "selected" : "")
            }
            aria-pressed={
              tab === "inventory" &&
              statusFilter === status
            }
            disabled={!data || Boolean(error)}
            onClick={() => selectStatus(status)}
          >
            <span>{name}</span>
            <strong>
              {error ? "—" : value ?? "—"}
            </strong>
          </button>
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

        <button
          className={
            tab === "shipments" ? "active" : "secondary"
          }
          onClick={() => setTab("shipments")}
        >
          Shipment Report
        </button>
      </div>

      {tab === "inventory" ? (
        <Card
          title="Live Roll Inventory"
          subtitle="Current records from PostgreSQL"
          action={
            <button
              type="button"
              className="secondary"
              disabled={
                exporting ||
                loading ||
                !data ||
                Boolean(error) ||
                matchingTotal === 0
              }
              onClick={handleCSVExport}
            >
              <Download size={15} />
              {exporting ? "Exporting..." : "Export CSV"}
            </button>
          }
        >

          {exportError && (
            <p
              className="report-limit-notice"
              role="alert"
            >
              CSV Export: {exportError}
            </p>
          )}
<div className="report-filters">
            <label>
              <Search size={16} />
              <input
                placeholder="Search Roll ID, EPC, model, lot..."
                maxLength={200}
                value={query}
                onChange={e => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
              />
            </label>

            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={e => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
            >
              <option value="ALL">All statuses</option>
              {Object.entries(STATUS_LABELS).map(
                ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                )
              )}
            </select>

            <select
              aria-label="Filter by model"
              value={modelFilter}
              onChange={e => {
                  setModelFilter(e.target.value);
                  setPage(1);
                }}
            >
              <option value="ALL">All models</option>
              {models.map(model => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by location"
              value={locationFilter}
              onChange={e => {
                  setLocationFilter(e.target.value);
                  setPage(1);
                }}
            >
              <option value="ALL">All locations</option>
              {locations.map(location => (
                <option key={location} value={location}>
                  {location}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="secondary"
              onClick={clearFilters}
            >
              Clear
            </button>

            <button className="secondary" onClick={refresh}>
              <RefreshCw size={15} />
              Refresh
            </button>
          </div>

          <div className="report-result-info">
            <span>
              {loading
                ? "Loading inventory..."
                : error
                ? "Inventory refresh failed"
                : !data
                ? "Awaiting data"
                : `${matchingTotal} matching rolls · ${
                    Number(matchingLength || 0)
                      .toLocaleString("en-MY", {
                        maximumFractionDigits: 2
                      })
                  } m`}
            </span>
            <span>
              {lastRefresh
                ? `Last refresh: ${formatTime(lastRefresh)}`
                : "Awaiting data"}
            </span>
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
                  <th>Last Updated</th>
                </tr>
              </thead>
              <tbody>
                {visibleRolls.map(roll => (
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
                        "report-status status-" +
                        String(roll.status).toLowerCase()
                      }>
                        {STATUS_LABELS[roll.status] || roll.status}
                      </span>
                    </td>
                    <td>
                      {rollLocation(roll)}
                    </td>
                    <td>{formatTime(roll.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {data && !loading && !error && matchingTotal === 0 && (
              <p className="hint">No matching rolls.</p>
            )}
          </div>

          <div className="report-pagination">
            <span>
              {!loading && matchingTotal
                ? `Showing ${pageStart + 1}–${Math.min(
                    pageStart + PAGE_SIZE,
                    matchingTotal
                  )} of ${matchingTotal}`
                : "—"}
            </span>

            <div>
              <button
                className="secondary"
                disabled={loading || !pagination || currentPage <= 1}
                onClick={() => setPage(currentPage - 1)}
              >
                Previous
              </button>

              <span>{currentPage} / {pageCount}</span>

              <button
                className="secondary"
                disabled={loading || !pagination || currentPage >= pageCount}
                onClick={() => setPage(currentPage + 1)}
              >
                Next
              </button>
            </div>
          </div>
        </Card>
      ) : (
        tab === "history" ? (
          <MovementHistory
            onSelectRoll={setSelectedRollId}
          />
        ) : (
          <ShipmentReport
            onSelectRoll={setSelectedRollId}
          />
        )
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
              onClose={() => setSelectedRollId(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

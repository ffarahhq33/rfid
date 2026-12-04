import { downloadReportCSV } from "./reportExport";
import React, { useEffect, useState } from "react";
import { Search, RefreshCw, Download } from "lucide-react";
import { Card } from "./UI";

const API = "/api/station2/reports/shipments";

function formatTime(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) return "—";

  return date.toLocaleString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour12: false
  });
}

function formatLength(value) {
  if (value == null) return "—";

  const number = Number(value);

  return Number.isFinite(number)
    ? `${number.toLocaleString("en-MY", {
        maximumFractionDigits: 2
      })} m`
    : "—";
}

function formatDuration(value) {
  if (value == null) return "—";

  const minutes = Number(value);

  if (!Number.isFinite(minutes) || minutes < 0) {
    return "—";
  }

  if (minutes < 60) {
    return `${minutes.toFixed(0)} min`;
  }

  return `${Math.floor(minutes / 60)}h ${
    Math.floor(minutes % 60)
  }m`;
}

export default function ShipmentReport({ onSelectRoll }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("ALL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  const invalidDate = Boolean(
    startDate && endDate && startDate > endDate
  );

  useEffect(() => {
    let active = true;
    let controller;

    setData(null);
    setError("");
    setLoading(true);

    if (invalidDate) {
      setLoading(false);
      return;
    }

    async function load() {
      controller?.abort();

      const current = new AbortController();
      controller = current;

      const params = new URLSearchParams({
        q: query.trim(),
        status,
        startDate,
        endDate,
        page: String(page),
        pageSize: String(pageSize)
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
          !Array.isArray(result.shipments)
        ) {
          throw new Error("Invalid shipment response");
        }

        if (active && controller === current) {
          setData(result);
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
    status,
    startDate,
    endDate,
    page,
    pageSize,
    refreshKey,
    invalidDate
  ]);

  function selectStatus(value) {
    setStatus(value);
    setPage(1);
  }

  function clearFilters() {
    setQuery("");
    setStatus("ALL");
    setStartDate("");
    setEndDate("");
    setPage(1);
  }

  const summary = data?.summary || {};
  const shipments = data?.shipments || [];
  const pagination = data?.pagination;

  const total = pagination?.total || 0;
  const currentPage = pagination?.page || 1;
  const totalPages = pagination?.totalPages || 1;

  const metrics = [
    {
      label: "Dispatched rolls",
      value: summary.dispatched,
      detail: formatLength(summary.dispatchedLength),
      filter: "ALL",
      tone: "neutral"
    },
    {
      label: "Received rolls",
      value: summary.received,
      detail: formatLength(summary.receivedLength),
      filter: "RECEIVED",
      tone: "received"
    },
    {
      label: "Outstanding rolls",
      value: summary.outstanding,
      detail: formatLength(summary.outstandingLength),
      filter: "IN_TRANSIT",
      tone: "outstanding"
    },
    {
      label: "Receiving rate",
      value: summary.receivingRate == null
        ? "—"
        : `${summary.receivingRate}%`,
      detail: summary.dispatched == null
        ? "—"
        : `${summary.received} of ${summary.dispatched} received`,
      filter: null,
      tone: "rate"
    }
  ];


  async function handleCSVExport() {
    if (exporting) return;

    setExporting(true);
    setExportError("");

    try {
      await downloadReportCSV(
        "shipments",
        {
          q: query.trim(),
        status,
        startDate,
        endDate
        }
      );

    } catch (err) {
      setExportError(err.message);

    } finally {
      setExporting(false);
    }
  }


  return (
    <Card
      title="Shipment Reconciliation"
      subtitle="Port Klang → Sendayan"
      action={
        <button
          type="button"
          className="secondary"
          disabled={
            exporting ||
            loading ||
            !data ||
            Boolean(error) ||
            invalidDate ||
            total === 0
          }
          onClick={handleCSVExport}
        >
          <Download size={15} />
          {exporting ? "Exporting..." : "Export CSV"}
        </button>
      }
    >
      <div className="shipment-report">
          {exportError && (
            <p
              className="report-limit-notice"
              role="alert"
            >
              CSV Export: {exportError}
            </p>
          )}


        <div className="shipment-metrics">
          {metrics.map(metric => (
            metric.filter === null ? (
              <div
                key={metric.label}
                className={
                  "shipment-metric " + metric.tone
                }
              >
                <span>{metric.label}</span>
                <strong>
                  {error ? "—" : metric.value ?? "—"}
                </strong>
                <small>
                  {error ? "—" : metric.detail}
                </small>
              </div>
            ) : (
              <button
                type="button"
                key={metric.label}
                className={
                  "shipment-metric " +
                  metric.tone +
                  (status === metric.filter
                    ? " selected" : "")
                }
                aria-pressed={status === metric.filter}
                disabled={!data || Boolean(error)}
                onClick={() =>
                  selectStatus(metric.filter)
                }
              >
                <span>{metric.label}</span>
                <strong>
                  {error ? "—" : metric.value ?? "—"}
                </strong>
                <small>
                  {error ? "—" : metric.detail}
                </small>
              </button>
            )
          ))}
        </div>

        <div className="report-filters shipment-filters">

          <label>
            <Search size={16} />

            <input
              aria-label="Search shipments"
              placeholder="Search roll, model, shipment..."
              maxLength={200}
              value={query}
              onChange={e => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
          </label>

          <select
            aria-label="Shipment status"
            value={status}
            onChange={e =>
              selectStatus(e.target.value)
            }
          >
            <option value="ALL">All statuses</option>
            <option value="IN_TRANSIT">
              Outstanding
            </option>
            <option value="RECEIVED">Received</option>
            <option value="EXCEPTION">
              Exceptions
            </option>
          </select>

          <button
            className="secondary"
            onClick={clearFilters}
          >
            Clear
          </button>

          <button
            className="secondary"
            onClick={() => setRefreshKey(k => k + 1)}
          >
            <RefreshCw size={15} />
            Refresh
          </button>

        </div>

        <div className="movement-date-filters">

          <div>
            <span>Dispatch from</span>

            <input
              type="date"
              aria-label="Dispatch start date"
              value={startDate}
              max={endDate || undefined}
              onChange={e => {
                setStartDate(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div>
            <span>Dispatch to</span>

            <input
              type="date"
              aria-label="Dispatch end date"
              value={endDate}
              min={startDate || undefined}
              onChange={e => {
                setEndDate(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <small>Malaysia time (MYT)</small>

        </div>

        {invalidDate && (
          <p className="report-limit-notice">
            Start date cannot be later than end date.
          </p>
        )}

        {error && (
          <p className="report-limit-notice" role="alert">
            Shipment Report API: {error}
            {data && " — showing last available records."}
          </p>
        )}

        {!error && summary.exceptions > 0 && (
          <button
            className="secondary shipment-exception"
            onClick={() => selectStatus("EXCEPTION")}
          >
            {summary.exceptions} receiving exceptions
          </button>
        )}

        <div className="report-result-info">

          <span>
            {loading
              ? "Loading shipment records..."
              : pagination
                ? `${total} matching dispatch records`
                : "—"}
          </span>

          <div className="movement-page-size">
            <span>Rows per page</span>

            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={e => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
            >
              <option value={15}>15</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </div>

        </div>

        <div className="table-scroll">
          <table>

            <thead>
              <tr>
                <th>Roll ID / Model</th>
                <th>Length</th>
                <th>Dispatched (MYT)</th>
                <th>Received (MYT)</th>
                <th>Transit Duration</th>
                <th>Status</th>
              </tr>
            </thead>

            <tbody>
              {shipments.map(row => (
                <tr key={
                  `${row.shipment_id}-${row.roll_id}`
                }>

                  <td>
                    <button
                      type="button"
                      className="roll-journey-link mono"
                      onClick={() =>
                        onSelectRoll?.(row.roll_id)
                      }
                    >
                      {row.roll_id}
                    </button>

                    <div className="subtle">
                      {row.model || "—"}
                      {" · "}
                      {row.lot || "—"}
                    </div>
                  </td>

                  <td>{formatLength(row.length)}</td>

                  <td>
                    {formatTime(row.dispatched_at)}
                  </td>

                  <td>
                    {formatTime(row.received_at)}
                  </td>

                  <td>
                    {formatDuration(row.transit_minutes)}
                  </td>

                  <td>
                    <span className={
                      "report-status " +
                      (
                        row.reconciliation_status === "RECEIVED"
                          ? "stored"
                          : "transit"
                      )
                    }>
                      {row.reconciliation_status === "RECEIVED"
                        ? "Received"
                        : "In Transit"}
                    </span>

                    {row.receiving_result === "EXCEPTION" && (
                      <div className="shipment-exception-label">
                        Receiving exception
                      </div>
                    )}
                  </td>

                </tr>
              ))}
            </tbody>

          </table>

          {!loading &&
            !error &&
            !invalidDate &&
            shipments.length === 0 && (
              <p className="hint">
                No matching shipment records.
              </p>
          )}

        </div>

        <div className="report-pagination">

          <span>
            {total
              ? `Showing ${
                  (currentPage - 1) * pageSize + 1
                }–${Math.min(
                  currentPage * pageSize,
                  total
                )} of ${total}`
              : "—"}
          </span>

          <div>

            <button
              className="secondary"
              disabled={
                loading ||
                !pagination ||
                currentPage <= 1
              }
              onClick={() =>
                setPage(currentPage - 1)
              }
            >
              Previous
            </button>

            <span>
              {currentPage} / {totalPages}
            </span>

            <button
              className="secondary"
              disabled={
                loading ||
                !pagination ||
                currentPage >= totalPages
              }
              onClick={() =>
                setPage(currentPage + 1)
              }
            >
              Next
            </button>

          </div>

        </div>

        <p className="hint shipment-footnote">
          Reconciliation counts dispatched roll records,
          excluding cancelled shipments. Date filters
          apply to dispatch dates. Receiving exceptions
          are tracked separately.
        </p>

      </div>
    </Card>
  );
}

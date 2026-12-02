import { downloadReportCSV } from "./reportExport";
import React, { useEffect, useState } from "react";
import { Search, RefreshCw, Download } from "lucide-react";
import { Card } from "./UI";

const API = "/api/station2/reports/history";

const STATIONS = {
  0: "Registration",
  1: "PK Storage",
  2: "PK Dispatch",
  3: "SDY Receiving",
  4: "SDY Storage",
  5: "RFID Reset"
};

function formatTime(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) return "—";

  return date.toLocaleString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour12: false
  });
}

export default function MovementHistory({ onSelectRoll }) {
  const [query, setQuery] = useState("");
  const [station, setStation] = useState("ALL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  const [refreshKey, setRefreshKey] = useState(0);

  const invalidDate =
    startDate && endDate && startDate > endDate;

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
        station,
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
          !Array.isArray(result.events) ||
          !result.pagination
        ) {
          throw new Error("Invalid movement history response");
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
    station,
    startDate,
    endDate,
    page,
    pageSize,
    refreshKey,
    invalidDate
  ]);

  function clearFilters() {
    setQuery("");
    setStation("ALL");
    setStartDate("");
    setEndDate("");
    setPage(1);
  }

  const events = data?.events || [];
  const pagination = data?.pagination;

  const currentPage = pagination?.page || page;
  const totalPages = pagination?.totalPages || 1;
  const total = pagination?.total || 0;


  async function handleCSVExport() {
    if (exporting) return;

    setExporting(true);
    setExportError("");

    try {
      await downloadReportCSV(
        "history",
        {
          q: query.trim(),
        station,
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
      title="Movement History"
      subtitle="Recorded roll movements from PostgreSQL"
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
      <div className="movement-history">
          {exportError && (
            <p
              className="report-limit-notice"
              role="alert"
            >
              CSV Export: {exportError}
            </p>
          )}


        <div className="report-filters movement-filters">

          <label>
            <Search size={16} />

            <input
              aria-label="Search movements"
              placeholder="Search roll, model, event..."
              maxLength={200}
              value={query}
              onChange={e => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
          </label>

          <select
            aria-label="Filter by station"
            value={station}
            onChange={e => {
              setStation(e.target.value);
              setPage(1);
            }}
          >
            <option value="ALL">All stations</option>

            {Object.entries(STATIONS).map(
              ([id, name]) => (
                <option key={id} value={id}>
                  S{id} — {name}
                </option>
              )
            )}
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
            <span>From date</span>

            <input
              type="date"
              aria-label="Start date"
              value={startDate}
              max={endDate || undefined}
              onChange={e => {
                setStartDate(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div>
            <span>To date</span>

            <input
              type="date"
              aria-label="End date"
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
            Movement History API: {error}
            {data && " — showing last available records."}
          </p>
        )}

        <div className="report-result-info">

          <span>
            {loading
              ? "Loading movement records..."
              : pagination
                ? `${total} matching events`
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
                <th>Time (MYT)</th>
                <th>Roll ID / Model</th>
                <th>Station</th>
                <th>Movement</th>
                <th>Site</th>
                <th>Reference</th>
              </tr>
            </thead>

            <tbody>
              {events.map(event => (
                <tr key={event.event_id}>

                  <td>
                    {formatTime(event.event_time)}
                  </td>

                  <td>
                    <button
                      type="button"
                      className="roll-journey-link mono"
                      onClick={() =>
                        onSelectRoll?.(event.roll_id)
                      }
                    >
                      {event.roll_id}
                    </button>

                    <div className="subtle">
                      {event.model || "—"}
                    </div>
                  </td>

                  <td>
                    {event.station_id != null
                      ? `S${event.station_id}`
                      : "—"}

                    <div className="subtle">
                      {STATIONS[event.station_id] || ""}
                    </div>
                  </td>

                  <td>
                    {event.action_label ||
                      event.event_type ||
                      "—"}
                  </td>

                  <td>{event.site || "—"}</td>

                  <td className="movement-reference">
                    {event.reference_code || "—"}
                  </td>

                </tr>
              ))}
            </tbody>
          </table>

          {!loading && !error &&
            !invalidDate && events.length === 0 && (
              <p className="hint">
                No matching movement records.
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
              onClick={() => setPage(currentPage - 1)}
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
              onClick={() => setPage(currentPage + 1)}
            >
              Next
            </button>
          </div>

        </div>

      </div>
    </Card>
  );
}

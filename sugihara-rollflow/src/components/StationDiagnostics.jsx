import React, { useEffect, useState } from "react";
import {
  Radio, Warehouse, Truck, ScanLine,
  RefreshCw, Activity, Construction
} from "lucide-react";

import Station2Live from "./Station2Live";
import Station2BatchProgress from "./Station2BatchProgress";

import {
  loadStation0LatestScan,
  loadStation0Registrations,
  loadStation1Inventory
} from "../data/api";

const stations = [
  { id: 0, name: "Registration", icon: Radio },
  { id: 1, name: "PK Store", icon: Warehouse },
  { id: 2, name: "PK Dispatch", icon: Truck },
  { id: 3, name: "SDY Receiving", icon: ScanLine },
  { id: 4, name: "SDY Store", icon: Warehouse },
  { id: 5, name: "Tag Reset", icon: RefreshCw }
];

function formatTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour12: false
  });
}

async function getJSON(url) {
  const response = await fetch(url, {
    cache: "no-store"
  });

  if (!response.ok) {
    throw new Error(`API unavailable: HTTP ${response.status}`);
  }

  const data = await response.json();

  if (data.success === false) {
    throw new Error(data.message || "Request failed");
  }

  return data;
}

function Metric({ label, value }) {
  return (
    <div className="diag-metric">
      <span>{label}</span>
      <strong>{value ?? "—"}</strong>
    </div>
  );
}

function DataTable({ columns, rows }) {
  return (
    <div className="diag-table-scroll">
      <table className="diag-table">
        <thead>
          <tr>
            {columns.map(([key, label]) => (
              <th key={key}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length}>
                No records available
              </td>
            </tr>
          ) : rows.map((row, index) => (
            <tr key={row.id || index}>
              {columns.map(([key]) => (
                <td key={key}>{row[key] ?? "—"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StationData({ station }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let timer;

    async function refresh() {
      try {
        let result;

        if (station === 0) {
          const [scan, rolls] = await Promise.all([
            loadStation0LatestScan(),
            loadStation0Registrations()
          ]);

          result = { scan, rolls };
        }

        if (station === 1) {
          result = {
            rolls: (await loadStation1Inventory()).rolls
          };
        }

        if (station === 3) {
          const [status, response] = await Promise.all([
            getJSON("/api/station3/status"),
            getJSON("/api/station3/rolls")
          ]);

          result = {
            status,
            rolls: response.rolls || []
          };
        }

        if (active) {
          setData(result);
          setError("");
        }
      } catch (err) {
        if (active) {
          setError(err.message);
        }
      } finally {
        if (active) {
          timer = setTimeout(refresh, 3000);
        }
      }
    }

    refresh();

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [station]);

  if (error) {
    return (
      <div className="card diag-panel">
        <p role="alert" className="diag-error">
          {error}
        </p>
        <p className="hint">
          Retrying automatically...
        </p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="card diag-panel">
        Loading station information...
      </div>
    );
  }

  const rolls = data.rolls || [];

  return (
    <section className="card diag-panel">

      {station === 0 && (
        <>
          <h3>RFID Registration Monitoring</h3>

          <div className="diag-metrics">
            <Metric
              label="Registration records"
              value={rolls.length}
            />
            <Metric
              label="Latest reader scan"
              value={formatTime(data.scan?.at)}
            />
          </div>

          <div className="diag-current-tag">
            <Radio size={22} />
            <div>
              <span>Latest RFID EPC</span>
              <strong>
                {data.scan?.epc || "No recent scan"}
              </strong>
            </div>
          </div>

          <h3>Registration records</h3>

          <DataTable
            columns={[
              ["id", "Roll ID"],
              ["epc", "RFID EPC"],
              ["model", "Model"],
              ["length", "Length (m)"],
              ["status", "Status"]
            ]}
            rows={rolls}
          />
        </>
      )}

      {station === 1 && (
        <>
          <h3>PK Storage Monitoring</h3>

          <div className="diag-metrics">
            <Metric
              label="Available rolls"
              value={rolls.length}
            />
            <Metric
              label="Total length (m)"
              value={rolls.reduce(
                (sum, r) => sum + (Number(r.length) || 0),
                0
              ).toLocaleString("en-MY")}
            />
            <Metric
              label="Models available"
              value={new Set(
                rolls.map(r => r.model).filter(Boolean)
              ).size}
            />
          </div>

          <h3>Current PK inventory</h3>

          <DataTable
            columns={[
              ["id", "Roll ID"],
              ["model", "Model"],
              ["length", "Length (m)"],
              ["location", "Location"],
              ["status", "Status"]
            ]}
            rows={rolls}
          />
        </>
      )}

      {station === 3 && (
        <>
          <h3>SDY Receiving Monitoring</h3>

          <div className="diag-metrics">
            <Metric
              label="Waiting"
              value={rolls.filter(
                r => r.receiving_status === "WAITING"
              ).length}
            />
            <Metric
              label="Received"
              value={rolls.filter(
                r => r.receiving_status === "RECEIVED"
              ).length}
            />
            <Metric
              label="Exceptions"
              value={rolls.filter(
                r => r.receiving_status === "EXCEPTION"
              ).length}
            />
          </div>

          <div className="diag-current-tag">
            <Activity size={22} />
            <div>
              <span>Receiving configuration</span>
              <strong>
                {data.status?.receivingEnabled === true
                  ? "Receiving enabled"
                  : data.status?.receivingEnabled === false
                  ? "Receiving disabled"
                  : "Status unknown"}
              </strong>
            </div>
          </div>

          <h3>Shipment receiving records</h3>

          <DataTable
            columns={[
              ["roll_code", "Roll ID"],
              ["epc", "RFID EPC"],
              ["model_code", "Model"],
              ["receiving_status", "Receiving status"],
              ["received_at", "Received at"]
            ]}
            rows={rolls.map(r => ({
              ...r,
              received_at: formatTime(r.received_at)
            }))}
          />
        </>
      )}

      <p className="hint">
        Read-only monitoring · Auto refresh every 3 seconds
      </p>
    </section>
  );
}

export default function StationDiagnostics({
  selected, setSelected
}) {
  const station = stations.find(s => s.id === selected);

  return (
    <div className="station-diagnostics">

      <div className="control-section-heading">
        <h3>Station Diagnostics</h3>
        <p>Select a station to monitor its operations</p>
      </div>

      {[
        {
          title: "RFID device stations",
          description: "Raspberry Pi and RFID reader",
          type: "rfid",
          ids: [0, 2, 3, 5]
        },
        {
          title: "Automatic process stations",
          description: "Backend managed — no dedicated Pi",
          type: "automatic",
          ids: [1, 4]
        }
      ].map(group => (
        <section
          key={group.type}
          className="diag-group"
        >
          <div className="diag-group-heading">
            <h4>{group.title}</h4>
            <p className="hint">{group.description}</p>
          </div>

          <div className={
            `diag-station-grid diag-${group.type}-grid`
          }>
            {stations
              .filter(s => group.ids.includes(s.id))
              .map(({ id, name, icon: Icon }) => (
                <button
                  type="button"
                  key={id}
                  className={`diag-station-button ${
                    selected === id ? "active" : ""
                  }`}
                  aria-pressed={selected === id}
                  onClick={() => setSelected(id)}
                >
                  <Icon size={23} />
                  <div>
                    <strong>Station {id}</strong>
                    <span>{name}</span>
                  </div>
                </button>
              ))}
          </div>
        </section>
      ))}

      <div className="control-section-heading">
        <h3>Station {selected} — {station.name}</h3>
      </div>

      {selected === 2 ? (
        <>
          <Station2Live />

          <details className="control-advanced">
            <summary>Dispatch Batch Progress</summary>
            <Station2BatchProgress />
          </details>
        </>
      ) : selected === 4 || selected === 5 ? (
        <div className="card diag-pending">
          <Construction size={32} />
          <h3>
            {selected === 4
              ? "Pending deployment"
              : "Under development"}
          </h3>
          <p>
            Diagnostics will be available after
            station integration is completed.
          </p>
        </div>
      ) : (
        <StationData key={selected} station={selected} />
      )}
    </div>
  );
}

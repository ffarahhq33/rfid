import React, { useEffect, useState } from "react";
import {
  RefreshCw,
  Radio,
  Truck,
  Clock
} from "lucide-react";

const STATUS_LABELS = {
  REGISTERED: "Registered",
  PK_STORED: "PK Stored",
  IN_TRANSIT: "In Transit",
  SDY_RECEIVED: "SDY Received",
  SDY_STORED: "SDY Stored",
  ISSUED: "Issued",
  COMPLETED: "Completed"
};

const STATIONS = {
  0: "Registration",
  1: "PK Storage",
  2: "PK Dispatch",
  3: "SDY Receiving",
  4: "SDY Storage",
  5: "Tag Reset"
};

const NEXT_STEP = {
  REGISTERED: "Awaiting PK storage assignment",
  PK_STORED: "Awaiting Station 2 dispatch",
  IN_TRANSIT: "Awaiting Station 3 SDY receiving",
  SDY_RECEIVED: "Awaiting SDY storage assignment",
  SDY_STORED: "Awaiting material issuance",
  ISSUED: "Awaiting lifecycle completion"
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

function formatDate(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) return "—";

  return date.toLocaleDateString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur"
  });
}

function quantity(value, unit) {
  if (value == null || value === "") return "—";

  const number = Number(value);

  return Number.isFinite(number)
    ? `${number.toFixed(2)} ${unit}`
    : "—";
}

function Detail({ label, value }) {
  return (
    <div className="journey-detail">
      <span>{label}</span>
      <strong>{value ?? "—"}</strong>
    </div>
  );
}

export default function RollJourney({
  rollId,
  onClose
}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;

    const controller = new AbortController();

    const timeout = setTimeout(
      () => controller.abort(), 10000
    );

    setData(null);
    setError("");
    setLoading(true);

    async function load() {
      try {
        const response = await fetch(
          `/api/station2/reports/roll/${encodeURIComponent(rollId)}`,
          {
            cache: "no-store",
            signal: controller.signal
          }
        );

        if (!response.ok) {
          throw new Error(
            response.status === 404
              ? "Roll not found"
              : `Unable to load roll history (HTTP ${response.status})`
          );
        }

        const result = await response.json();

        if (
          !result.success ||
          !result.roll ||
          !Array.isArray(result.events) ||
          !Array.isArray(result.assignments) ||
          !Array.isArray(result.shipments)
        ) {
          throw new Error("Invalid roll history response");
        }

        if (active) setData(result);

      } catch (err) {
        if (active) {
          setError(
            err.name === "AbortError"
              ? "Roll history request timed out"
              : err.message
          );
        }

      } finally {
        clearTimeout(timeout);

        if (active) setLoading(false);
      }
    }

    load();

    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [rollId, refreshKey]);

  useEffect(() => {
    function handleKey(event) {
      if (event.key === "Escape") onClose?.();
    }

    document.addEventListener("keydown", handleKey);

    return () => {
      document.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  const roll = data?.roll;
  const status = roll?.status;

  return (
    <section className="roll-journey">

      <div className="roll-journey-heading">
        <div>
          <span className="roll-journey-eyebrow">
            ROLL TRACEABILITY
          </span>

          <h3>{rollId}</h3>

          {roll && (
            <span className={
              "roll-journey-status status-" +
              status.toLowerCase()
            }>
              {STATUS_LABELS[status] || status}
            </span>
          )}
        </div>

        <div className="journey-actions">
          <button
            type="button"
            className="secondary"
            aria-label="Refresh roll history"
            disabled={loading}
            onClick={() => setRefreshKey(k => k + 1)}
          >
            <RefreshCw size={15} />
          </button>

          <button
            type="button"
            className="secondary"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>

      {loading ? (
        <p className="hint">
          Loading complete roll history...
        </p>
      ) : error ? (
        <div className="journey-error" role="alert">
          <p>{error}</p>
          <button
            className="secondary"
            onClick={() => setRefreshKey(k => k + 1)}
          >
            Retry
          </button>
        </div>
      ) : roll && (
        <>
          <div className="journey-details-grid">

            <Detail label="Model" value={roll.model} />
            <Detail label="Lot" value={roll.lot} />

            <Detail
              label="Length"
              value={quantity(roll.length, "m")}
            />

            <Detail
              label="Weight"
              value={quantity(roll.weight, "kg")}
            />

            <Detail
              label="Current location"
              value={
                status === "IN_TRANSIT"
                  ? "PK → SDY"
                  : roll.location
              }
            />

            <Detail
              label="Date of birth"
              value={formatDate(roll.date_of_birth)}
            />

            <div className="journey-detail full">
              <span>Current RFID EPC</span>
              <strong className="mono">
                {roll.epc || "No active assignment"}
              </strong>
            </div>

          </div>

          <div className="journey-section-heading">
            <h4>Movement timeline</h4>
            <span>{data.events.length} recorded events</span>
          </div>

          {data.events.length === 0 ? (
            <p className="hint">
              No movement events recorded for this roll.
            </p>
          ) : (
            <ol className="roll-journey-timeline">
              {data.events.map(event => (
                <li key={event.event_id}>
                  <div className="roll-journey-dot" />

                  <div className="roll-journey-event">

                    <strong>
                      {event.station_id != null
                        ? `Station ${event.station_id} — ${
                            STATIONS[event.station_id] || "Movement"
                          }`
                        : event.event_type}
                    </strong>

                    <span>
                      {event.action_label ||
                        event.event_type}
                    </span>

                    <small>
                      {formatTime(event.event_time)} MYT
                      {" · "}
                      {event.site || "—"}
                    </small>

                    {event.reference_code && (
                      <small className="journey-reference">
                        Ref: {event.reference_code}
                      </small>
                    )}

                    {event.notes && (
                      <small>{event.notes}</small>
                    )}

                  </div>
                </li>
              ))}
            </ol>
          )}

          {NEXT_STEP[status] && (
            <div className="roll-journey-pending">
              <Clock size={17} />
              <div>
                <strong>Expected next step</strong>
                <span>{NEXT_STEP[status]}</span>
              </div>
            </div>
          )}

          <details className="journey-expandable">
            <summary>
              <Radio size={17} />
              RFID assignment history
              <span>{data.assignments.length}</span>
            </summary>

            {data.assignments.length === 0 ? (
              <p className="hint">No assignments recorded.</p>
            ) : data.assignments.map(a => (
              <div
                className="journey-record"
                key={a.assignment_id}
              >
                <strong className="mono">
                  {a.epc}
                </strong>

                <div className="journey-details-grid">
                  <Detail
                    label="Status"
                    value={a.released_at ? "Released" : "Active"}
                  />

                  <Detail
                    label="Assigned"
                    value={formatTime(a.assigned_at)}
                  />

                  <Detail
                    label="Released"
                    value={formatTime(a.released_at)}
                  />
                </div>
              </div>
            ))}
          </details>

          <details className="journey-expandable">
            <summary>
              <Truck size={17} />
              Shipment information
              <span>{data.shipments.length}</span>
            </summary>

            {data.shipments.length === 0 ? (
              <p className="hint">No shipment records.</p>
            ) : data.shipments.map(s => (
              <div
                className="journey-record"
                key={s.shipment_code}
              >
                <strong className="journey-reference">
                  {s.shipment_code}
                </strong>

                <div className="journey-details-grid">

                  <Detail
                    label="Route"
                    value={`${s.origin_site} → ${s.destination_site}`}
                  />

                  <Detail
                    label="Shipment status"
                    value={s.status?.replaceAll("_", " ")}
                  />

                  <Detail
                    label="Vehicle"
                    value={s.vehicle_no}
                  />

                  <Detail
                    label="Dispatched"
                    value={formatTime(s.scanned_out_at)}
                  />

                  <Detail
                    label="Received"
                    value={formatTime(s.received_at)}
                  />

                  <Detail
                    label="Receiving result"
                    value={s.receiving_result}
                  />

                </div>
              </div>
            ))}
          </details>

          <p className="hint">
            Complete recorded history from PostgreSQL.
            All timestamps shown in Malaysia time.
          </p>
        </>
      )}

    </section>
  );
}

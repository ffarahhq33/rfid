import React from "react";

function formatTime(value) {
  if (!value) return "Time unavailable";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return date.toLocaleString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour12: false
  });
}

export default function RollJourney({
  rollId,
  rolls = [],
  events = [],
  onClose
}) {
  const roll = rolls.find(r => r.id === rollId);

  // Factory process order for events with identical timestamps.
  function stationOrder(event) {
    const label = String(
      event.action_label || event.event_type || ""
    ).toLowerCase();

    if (/register/.test(label)) return 0;
    if (/pk storage|assigned to pk|stored at pk/.test(label))
      return 1;
    if (/dispatch|in.transit/.test(label)) return 2;
    if (/receiv|arrival/.test(label)) return 3;
    if (/sdy storage|stored at sdy/.test(label)) return 4;
    if (/production|consum/.test(label)) return 5;
    if (/reset|releas/.test(label)) return 6;

    return 99;
  }

  const history = events
    .filter(e => e.roll_id === rollId)
    .sort((a, b) => {
      const ta = Date.parse(a.event_time);
      const tb = Date.parse(b.event_time);

      const aValid = Number.isFinite(ta);
      const bValid = Number.isFinite(tb);

      if (aValid && bValid && ta !== tb) return ta - tb;
      if (aValid !== bValid) return aValid ? -1 : 1;

      return stationOrder(a) - stationOrder(b);
    });

  const status = String(roll?.status || "UNKNOWN");

  const statusLabel = {
    REGISTERED: "Registered",
    PK_STORED: "PK Stored",
    IN_TRANSIT: "In Transit",
    RECEIVED: "Received",
    SDY_STORED: "SDY Stored",
    COMPLETED: "Completed"
  }[status] || status.replaceAll("_", " ");

  const pendingMessage = {
    REGISTERED: "Awaiting PK storage assignment",
    PK_STORED: "Awaiting Station 2 dispatch",
    IN_TRANSIT: "Awaiting Station 3 SDY receiving scan",
    RECEIVED: "Awaiting SDY storage assignment"
  }[status];

  return (
    <section className="roll-journey">
      <div className="roll-journey-heading">
        <div>
          <span className="roll-journey-eyebrow">
            ROLL TRACEABILITY
          </span>

          <h3>{rollId}</h3>

          <span className={
            "roll-journey-status status-" +
            status.toLowerCase()
          }>
            {statusLabel}
          </span>

          <p>
            {roll?.model || "Unknown model"}
            {" · "}
            {roll?.length ?? "—"} m
            {" · "}
            {roll?.status || "Status unavailable"}
          </p>
        </div>

        <button
          type="button"
          className="secondary"
          onClick={onClose}
        >
          Close
        </button>
      </div>

      {history.length === 0 ? (
        <p className="hint">
          No movement events found in the loaded history.
        </p>
      ) : (
        <ol className="roll-journey-timeline">
          {history.map((event, index) => (
            <li key={`${event.roll_id}-${index}`}>
              <div className="roll-journey-dot" />

              <div className="roll-journey-event">
                <strong>
                  {event.action_label ||
                    event.event_type ||
                    "Movement recorded"}
                </strong>

                <span>
                  {formatTime(event.event_time)}
                </span>

                <small>
                  Site: {event.site || "—"}
                </small>

                {event.reference_code && (
                  <small>
                    Reference: {event.reference_code}
                  </small>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      {pendingMessage && (
        <div className="roll-journey-pending">
          <strong>Next step</strong>
          <span>{pendingMessage}</span>
        </div>
      )}

      <p className="hint">
        Showing events returned by the live PostgreSQL
        reports API.
      </p>
    </section>
  );
}

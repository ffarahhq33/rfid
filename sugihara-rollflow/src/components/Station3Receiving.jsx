import React, { useEffect, useState } from "react";
import { Clock3, PackageCheck, Maximize2, Minimize2 } from "lucide-react";

const formatTime = (value) =>
  value
    ? new Date(value).toLocaleString("en-GB", {
        timeZone: "Asia/Kuala_Lumpur"
      })
    : "-";

export default function Station3Receiving() {
  const [rolls, setRolls] = useState([]);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [lastUpdate, setLastUpdate] = useState(null);

  const [currentTime, setCurrentTime] = useState(new Date());
  const [displayMode, setDisplayMode] = useState(false);

  useEffect(() => {
    const timer = setInterval(
      () => setCurrentTime(new Date()), 1000
    );

    const syncFullscreen = () => {
      setDisplayMode(
        document.fullscreenElement?.id ===
        "station3-receiving-board"
      );
    };

    document.addEventListener(
      "fullscreenchange", syncFullscreen
    );

    return () => {
      clearInterval(timer);
      document.removeEventListener(
        "fullscreenchange", syncFullscreen
      );
    };
  }, []);

  async function toggleDisplayMode() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.getElementById(
          "station3-receiving-board"
        ).requestFullscreen();
      }
    } catch {
      window.alert("Display mode is unavailable.");
    }
  }

  // Factory TV: scroll overflowing receiving lists automatically.
  useEffect(() => {
    if (!displayMode) return;

    const board = document.getElementById(
      "station3-receiving-board"
    );

    if (!board) return;

    const states = new Map();

    const timer = setInterval(() => {
      const lists = board.querySelectorAll(".queue-rolls");

      lists.forEach(list => {
        const max = Math.max(
          0,
          list.scrollHeight - list.clientHeight
        );

        if (max <= 2) {
          list.scrollTop = 0;
          states.delete(list);
          return;
        }

        let state = states.get(list);

        if (!state) {
          state = {
            pauseUntil: Date.now() + 5000,
            atBottom: false
          };

          states.set(list, state);
        }

        if (Date.now() < state.pauseUntil) return;

        if (state.atBottom) {
          list.scrollTop = 0;
          state.atBottom = false;
          state.pauseUntil = Date.now() + 5000;
          return;
        }

        list.scrollTop = Math.min(
          max,
          list.scrollTop + 1
        );

        if (list.scrollTop >= max - 1) {
          state.atBottom = true;
          state.pauseUntil = Date.now() + 5000;
        }
      });

    }, 40);

    return () => {
      clearInterval(timer);

      board.querySelectorAll(".queue-rolls")
        .forEach(list => {
          list.scrollTop = 0;
        });

      states.clear();
    };

  }, [displayMode]);

  const malaysiaTime = currentTime.toLocaleTimeString(
    "en-GB",
    {
      timeZone: "Asia/Kuala_Lumpur",
      hour12: false
    }
  );


  useEffect(() => {
    let active = true;
    let timer;
    let controller;

    async function refresh() {
      controller = new AbortController();

      const timeout = setTimeout(
        () => controller.abort(), 10000
      );

      try {
        const responses = await Promise.all([
          fetch("/api/station3/rolls", {
            cache: "no-store",
            signal: controller.signal
          }),
          fetch("/api/station3/status", {
            cache: "no-store",
            signal: controller.signal
          })
        ]);

        const [data, health] = await Promise.all(
          responses.map(r => r.json())
        );

        if (
          responses.some(r => !r.ok) ||
          !data.success ||
          !health.success ||
          !Array.isArray(data.rolls)
        ) {
          throw new Error("Station 3 API unavailable");
        }

        if (!active) return;

        setRolls(data.rolls);
        setStatus(health);
        setLastUpdate(new Date());
        setError("");

      } catch (err) {
        if (active) setError(err.message);

      } finally {
        clearTimeout(timeout);

        if (active) {
          setLoading(false);
          timer = setTimeout(refresh, 2000);
        }
      }
    }

    refresh();

    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
    };
  }, []);

  const waiting = rolls.filter(
    r => r.receiving_status === "WAITING"
  );

  const received = rolls.filter(
    r => r.receiving_status === "RECEIVED"
  );

  const exceptions = rolls.filter(
    r => r.receiving_status === "EXCEPTION"
  );

  const columns = [
    {
      title: "Waiting",
      key: "waiting",
      note: "(Dispatched from Port Klang)",
      icon: Clock3,
      items: waiting
    },
    {
      title: "Received",
      key: "dispatched",
      note: "Arrived at Sendayan",
      icon: PackageCheck,
      items: received
    }
  ];

  return (
    <section id="station3-receiving-board" className="dispatch-queue station3-compact">

      <header className="queue-heading station3-new-heading">
        <div>
          <span className="queue-eyebrow">
            SENDAYAN - STATION 3
          </span>
          <h2>Receiving operations</h2>
        </div>

        <div className="station3-top-tools">
          <div className="station3-clock-box">
            <strong>{malaysiaTime}</strong>
            <span>Malaysia time</span>
          </div>

          <button
            type="button"
            className="station3-display-btn"
            onClick={toggleDisplayMode}
          >
            {displayMode
              ? <Minimize2 size={17} />
              : <Maximize2 size={17} />}
            {displayMode ? "Exit display" : "Display mode"}
          </button>
        </div>
      </header>

      <div className="queue-summary">
        <div>
          <strong>
            {lastUpdate ? waiting.length : "-"}
          </strong>
          <span>Waiting</span>
        </div>

        <div>
          <strong>
            {lastUpdate ? received.length : "-"}
          </strong>
          <span>Received</span>
        </div>
      </div>

      <div className="station3-health-warning" role="status">
        {loading
          ? "Connecting to backend..."
          : error
          ? "Connection unavailable - data may be outdated"
          : !status?.receivingEnabled
          ? "Automatic receiving disabled"
          : null}
      </div>

      {error && (
        <p role="alert" style={{ color: "#dc2626" }}>
          {error}
        </p>
      )}

      {exceptions.length > 0 && (
        <div role="alert">
          <strong>Exceptions: {exceptions.length}</strong>
          {exceptions.map(roll => (
            <p key={`${roll.shipment_id}-${roll.roll_id}`}>
              {roll.roll_code} - {roll.shipment_code}
            </p>
          ))}
        </div>
      )}

      <div className="queue-workflow-heading">
        <strong>RECEIVING WORKFLOW</strong>
        <span>PostgreSQL - MYT</span>
      </div>

      <div
        className="queue-columns"
        style={{
          gridTemplateColumns:
            "repeat(auto-fit, minmax(min(100%, 320px), 1fr))"
        }}
      >
        {columns.map(({ title, key, note, icon: Icon, items }) => (
          <section
            key={key}
            className={`queue-column queue-${key}`}
          >
            <header>
              <span className="queue-column-icon">
                <Icon size={20} />
              </span>

              <div>
                <h3>{title}</h3>

              </div>

              <span className="queue-count">
                {items.length}
              </span>
            </header>

            <div className="queue-rolls">

              {items.map(roll => (
                <article
                  className="queue-ticket station3-ticket"
                  key={`${roll.shipment_id}-${roll.roll_id}`}
                >
                  <div className="queue-ticket-top">
                    <strong className="queue-full-id">
                      {roll.roll_code}
                    </strong>
                    <span className="queue-model">
                      {roll.model_code}
                    </span>
                  </div>

                  <div className="queue-ticket-details">
                    <span>{Number(roll.length_m)} m</span>
                    <span>Lot: {roll.lot_no || "-"}</span>
                  </div>

                  <div className="queue-ticket-meta">
                    <span>DOB: {roll.date_of_birth || "-"}</span>
                    <span>
                      {key === "waiting"
                        ? `Dispatched: ${formatTime(roll.dispatched_at)}`
                        : `Received: ${formatTime(roll.received_at)}`}
                    </span>
                  </div>

                  <div className="queue-ticket-meta station3-extra">
                    <span>EPC: {roll.epc || "-"}</span>
                    <span>Vehicle: {roll.vehicle_no || "-"}</span>
                  </div>
                </article>
              ))}

              {items.length === 0 && (
                <div className="queue-empty">
                  <Icon size={26} />
                  <strong>
                    {loading
                      ? "Loading rolls..."
                      : error
                      ? "Data unavailable"
                      : key === "waiting"
                      ? "No pending rolls"
                      : "No received rolls"}
                  </strong>
                </div>
              )}

            </div>
          </section>
        ))}
      </div>

      <footer className="queue-footer">
        <span>
          Database: {status?.database || "Not connected"}
        </span>

        <span>
          Last updated: {formatTime(lastUpdate)}
        </span>
      </footer>

    </section>
  );
}

import React, { useEffect, useRef, useState } from "react";
import {
  Clock3,
  RotateCcw,
  ScanLine,
  WifiOff,
  Maximize2,
  Minimize2,
  Package
} from "lucide-react";

import "./Station5Reset.css";

export default function Station5Reset() {
  const board = useRef(null);

  const [now, setNow] = useState(new Date());
  const [displayMode, setDisplayMode] = useState(false);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = setInterval(
      () => setNow(new Date()),
      1000
    );

    const syncFullscreen = () => {
      setDisplayMode(
        document.fullscreenElement === board.current
      );
    };

    document.addEventListener(
      "fullscreenchange",
      syncFullscreen
    );

    return () => {
      clearInterval(timer);

      document.removeEventListener(
        "fullscreenchange",
        syncFullscreen
      );
    };
  }, []);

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
        const response = await fetch(
          "/api/station5/dashboard-readonly",
          {
            cache: "no-store",
            signal: controller.signal
          }
        );

        const payload = await response.json();

        if (
          !response.ok ||
          !payload.success ||
          !Array.isArray(payload.pending) ||
          !Array.isArray(payload.released) ||
          !Number.isInteger(payload.active_sdy_tags) ||
          !Number.isInteger(payload.released_today) ||
          !Number.isInteger(payload.released_not_reused)
        ) {
          throw new Error("Station 5 data unavailable");
        }

        if (!active) return;

        setData(payload);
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

  // Station 5 automatic TV scrolling
  useEffect(() => {
    if (!displayMode || !board.current) return;

    const element = board.current;
    const states = new Map();

    const timer = setInterval(() => {
      element.querySelectorAll(".s5-list").forEach(list => {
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

      element.querySelectorAll(".s5-list")
        .forEach(list => {
          list.scrollTop = 0;
        });

      states.clear();
    };
  }, [displayMode]);

  async function toggleDisplayMode() {
    try {
      if (document.fullscreenElement === board.current) {
        await document.exitFullscreen();
      } else if (!document.fullscreenElement) {
        await board.current.requestFullscreen();
      }
    } catch {
      window.alert("Display mode is unavailable.");
    }
  }

  const malaysiaTime = now.toLocaleTimeString(
    "en-GB",
    {
      timeZone: "Asia/Kuala_Lumpur",
      hour12: false
    }
  );

  const pending = data?.pending ?? [];
  const released = data?.released ?? [];

  const metrics = [
    ["Active tags at SDY", data?.active_sdy_tags ?? "—"],
    ["Released today", data?.released_today ?? "—"],
    ["Released · Not reused", data?.released_not_reused ?? "—"]
  ];

  const formatTime = value =>
    value
      ? new Date(value).toLocaleString("en-GB", {
          timeZone: "Asia/Kuala_Lumpur"
        })
      : "-";

  const formatStatus = value => ({
    SDY_RECEIVED: "SDY Received",
    SDY_STORED: "SDY Stored",
    ISSUED: "Issued"
  })[value] ?? value;

  return (
    <section
      ref={board}
      id="station5-reset-board"
      className="s5-board"
      aria-label="Station 5 tag return and reset"
    >
      <header className="s5-heading">

        <div>
          <span className="s5-eyebrow">
            SENDAYAN → PORT KLANG
          </span>

          <h2>Tag return &amp; reset</h2>
        </div>

        <div className="s5-heading-tools">
          <div className="s5-clock">
            <strong>{malaysiaTime}</strong>
            <small>Malaysia time</small>
          </div>

          <button
            type="button"
            className="secondary s5-display-btn"
            onClick={toggleDisplayMode}
            aria-pressed={displayMode}
          >
            {displayMode
              ? <Minimize2 size={17} />
              : <Maximize2 size={17} />}

            {displayMode
              ? "Exit display"
              : "Display mode"}
          </button>
        </div>

      </header>

      {error && (
        <div className="s5-warning" role="alert">
          Connection unavailable — displayed data may be outdated.
        </div>
      )}

      {loading && (
        <div className="s5-warning" role="status">
          Connecting to backend...
        </div>
      )}

      <div className="s5-metrics">
        {metrics.map(([label, value]) => (
          <div className="s5-metric" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>

      <section className="s5-current-tag">

        <header>
          <h3>Current tag</h3>

          <span className="s5-reader-status">
            <WifiOff size={14} />
            Reader not integrated
          </span>
        </header>

        <div className="s5-tag-message">
          <ScanLine size={32} />
          <strong>Awaiting RFID reader integration</strong>
        </div>

      </section>

      <div className="s5-columns">

        <section className="s5-column s5-pending">

          <header>
            <Clock3 size={20} />
            <h3>Pending return</h3>
            <strong className="s5-count">{data?.active_sdy_tags ?? "—"}</strong>
          </header>

          <div className="s5-list">

            {pending.map(tag => (
              <article
                className="s5-ticket"
                key={tag.assignment_id}
              >
                <div className="s5-ticket-top">
                  <strong>{tag.roll_code}</strong>
                  <span>{tag.model_code}</span>
                </div>

                <div className="s5-ticket-details">
                  <span>{Number(tag.length_m)} m</span>
                  <span>Lot: {tag.lot_no || "-"}</span>
                </div>

                <div className="s5-ticket-epc">
                  EPC: {tag.epc}
                </div>

                <div className="s5-ticket-meta">
                  <span>{formatStatus(tag.status)}</span>
                  <span>DOB: {tag.date_of_birth || "-"}</span>
                </div>
              </article>
            ))}

            {pending.length === 0 && (
              <div className="s5-empty">
                <Package size={30} />
                <strong>
                  {!data
                    ? loading
                      ? "Loading tags..."
                      : "Data unavailable"
                    : "No pending tags"}
                </strong>
              </div>
            )}

          </div>

        </section>

        <section className="s5-column s5-reset">

          <header>
            <RotateCcw size={20} />
            <h3>Released today</h3>
            <strong className="s5-count">{data?.released_today ?? "—"}</strong>
          </header>

          <div className="s5-list">

            {released.map(tag => (
              <article
                className="s5-ticket"
                key={tag.assignment_id}
              >
                <div className="s5-ticket-top">
                  <strong>{tag.roll_code}</strong>
                  <span>{tag.model_code}</span>
                </div>

                <div className="s5-ticket-details">
                  <span>{Number(tag.length_m)} m</span>
                  <span>Lot: {tag.lot_no || "-"}</span>
                </div>

                <div className="s5-ticket-epc">
                  EPC: {tag.epc}
                </div>

                <div className="s5-ticket-meta">
                  <span>Assignment released</span>
                  <span>{formatTime(tag.released_at)}</span>
                </div>
              </article>
            ))}

            {released.length === 0 && (
              <div className="s5-empty">
                <RotateCcw size={30} />
                <strong>
                  {!data
                    ? loading
                      ? "Loading tags..."
                      : "Data unavailable"
                    : "No released tags today"}
                </strong>
              </div>
            )}

          </div>

        </section>

      </div>

    </section>
  );
}

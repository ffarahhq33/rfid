import Station3Receiving from "./components/Station3Receiving";
import Station2CurrentTag from "./components/Station2CurrentTag";

import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Clock3,
  Maximize2,
  Minimize2,
  LayoutDashboard,
  ScanLine,
  Package,
  Truck,
  PackageCheck,
  Boxes,
  RotateCcw,
  ChartNoAxesCombined,
  Settings,
  ChevronRight,
  Menu,
  X,
  Radio,
  Check,
  AlertTriangle,
} from "lucide-react";

import Dashboard from "./pages/Dashboard";
import Stations from "./pages/Stations";
import { Dialog, Badge, reducedMotion } from "./components/UI";
import { initialRolls, pageInfo } from "./data/mock";
import { loadRolls } from "./data/api";
import { loadStation2Queue } from "./data/station2Queue";
import { PageSkeleton } from "./components/Skeleton";

import "./design/tokens.css";
import "./styles.css";
import "./motion.css";

const icons = [
  LayoutDashboard,
  ScanLine,
  Package,
  Truck,
  PackageCheck,
  Boxes,
  RotateCcw,
  ChartNoAxesCombined,
  Settings,
];

const groups = [
  "",
  "Port Klang",
  "Port Klang",
  "Port Klang",
  "Sendayan",
  "Sendayan",
  "Sendayan",
  "Management",
  "Management",
];

const stamp = () =>
  new Date().toLocaleTimeString("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "2-digit",
    minute: "2-digit",
  });

let eventKey = 0;

export default function App({ session, signOut, signingOut, sessionError }) {
  const operator = session.role === "operator";
  const storageLabel = operator ? "Storage" : null;
  const homePage = operator ? 1 : 0;
  const [page, setPage] = useState(() => {
    const requested = Number.parseInt(location.hash.slice(1), 10);
    if (operator) return requested === 2 ? 2 : homePage;
    return Math.max(0, Math.min(8, requested || 0));
  });

  useEffect(() => {
    if (!operator) return;
    const syncStation = () => {
      const station = location.hash === "#2" ? 2 : 1;
      if (location.hash !== `#${station}`) history.replaceState(null, "", `#${station}`);
      setPage(station);
    };
    syncStation();
    window.addEventListener("hashchange", syncStation);
    return () => window.removeEventListener("hashchange", syncStation);
  }, [operator]);

  const [rolls, setRolls] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [menu, setMenu] = useState(false);
  const [toast, setToast] = useState(null);
  const [pulse, setPulse] = useState(() => new Set());
  const [detail, setDetail] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [threshold, setThreshold] = useState(2);
  const [scrolled, setScrolled] = useState(false);

  // NEW: rolls called for loading on the dispatch queue.
  const [queueSelected, setQueueSelected] = useState([]);
  const [dispatchQueue, setDispatchQueue] = useState(null);
  const [queueError, setQueueError] = useState(false);

  const [events, setEvents] = useState([
    {
      action: "Roll registered",
      k: "seed-14:32",
      id: initialRolls[0].id,
      time: "14:32",
      site: "PK",
    },
    {
      action: "Shipment dispatched",
      k: "seed-13:45",
      id: "DSP-PK-0008",
      time: "13:45",
      site: "PK",
    },
    {
      action: "Roll received at SDY",
      k: "seed-12:15",
      id: initialRolls[13].id,
      time: "12:15",
      site: "SDY",
    },
    {
      action: "Consumption completed",
      k: "seed-11:48",
      id: initialRolls[17].id,
      time: "11:48",
      site: "SDY",
    },
  ]);

  const rollsRef = useRef(rolls);
  const eventsRef = useRef(events);
  const toastTimer = useRef();
  const pulseTimer = useRef();

  rollsRef.current = rolls;
  eventsRef.current = events;

  const navigate = (n) => {
    if (operator && n !== 1 && n !== 2) return;
    setPage(n);
    location.hash = n;
    setMenu(false);
    window.scrollTo(0, 0);
  };

  useEffect(() => {
    if (rolls || loadFailed) return;

    let live = true;

    loadRolls().then(
      (data) => live && setRolls(data),
      () => live && setLoadFailed(true),
    );

    return () => {
      live = false;
    };
  }, [rolls, loadFailed]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);

    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(
    () => () => {
      clearTimeout(toastTimer.current);
      clearTimeout(pulseTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (page !== 3) {
      setQueueSelected([]);
    }
  }, [page]);

  useEffect(() => {
    if (page !== 3) return;

    let active = true;
    let busy = false;

    const refreshQueue = async () => {
      if (busy) return;
      busy = true;

      try {
        const queue = await loadStation2Queue();
        if (active) {
          setDispatchQueue(queue);
          setQueueError(false);
        }
      } catch (error) {
        console.error("[Station 2 Queue]", error);
        if (active) {
          setDispatchQueue(null);
          setQueueError(true);
        }
      } finally {
        busy = false;
      }
    };

    refreshQueue();
    const timer = setInterval(refreshQueue, 5000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [page]);

  const dismiss = () => {
    clearTimeout(toastTimer.current);

    if (reducedMotion()) {
      return setToast(null);
    }

    setToast((current) => current && { ...current, leaving: true });

    toastTimer.current = setTimeout(() => setToast(null), 200);
  };

  const notify = (text, type = "info") => {
    clearTimeout(toastTimer.current);

    setToast({
      text,
      type,
      n: ++eventKey,
    });

    toastTimer.current = setTimeout(dismiss, 6000);
  };

  const flash = (ids) => {
    clearTimeout(pulseTimer.current);
    setPulse(new Set(ids));

    pulseTimer.current = setTimeout(
      () => setPulse(new Set()),
      1800,
    );
  };

  const commit = async ({
    apply,
    entries = [],
    persist,
    success,
    ids = [],
  }) => {
    const before = {
      rolls: rollsRef.current,
      events: eventsRef.current,
    };

    const time = stamp();

    setRolls(apply);

    setEvents((previous) => [
      ...[...entries].reverse().map((entry) => ({
        ...entry,
        time,
        k: ++eventKey,
      })),
      ...previous,
    ]);

    flash(ids);
    notify(success, "success");

    try {
      await persist?.();
      return true;
    } catch {
      setRolls(before.rolls);
      setEvents(before.events);
      setPulse(new Set());

      notify("Could not save. The change was reverted.", "error");
      return false;
    }
  };

  const confirm = (title, text, action) =>
    setDialog({ title, text, action });

  // NEW: call an available PK roll for loading.
  const callQueueRoll = (id) => {
    const roll = rolls?.find((item) => item.id === id);

    if (
      !roll ||
      roll.status !== "Available" ||
      !roll.location.startsWith("PK")
    ) {
      return;
    }

    setQueueSelected((previous) =>
      previous.includes(id)
        ? previous
        : [...previous, id],
    );

    notify(`Roll ${id} called for loading`);
  };

  // NEW: return a called roll to the waiting column.
  const removeQueueRoll = (id) => {
    setQueueSelected((previous) =>
      previous.filter((item) => item !== id),
    );
  };

  // NEW: confirm dispatch using frontend state only.
  const confirmQueueDispatch = () => {
    const ids = (rollsRef.current ?? [])
      .filter(
        (roll) =>
          queueSelected.includes(roll.id) &&
          roll.status === "Available" &&
          roll.location.startsWith("PK"),
      )
      .map((roll) => roll.id);

    if (!ids.length) {
      notify("Call a waiting roll for loading first.");
      return;
    }

    confirm(
      "Confirm dispatch",
      `${ids.length} roll(s) will move to In Transit. Demo data only.`,
      async () => {
        const saved = await commit({
          apply: (previous) =>
            previous.map((roll) =>
              ids.includes(roll.id)
                ? {
                    ...roll,
                    status: "In Transit",
                    location: "In transit",
                  }
                : roll,
            ),
          entries: ids.map((id) => ({
            action: "Roll dispatched",
            id,
            site: "PK",
          })),
          ids,
          success: `${ids.length} roll(s) dispatched`,

          // No persist callback: queue changes are frontend-only.
        });

        if (saved) {
          setQueueSelected([]);
        }
      },
    );
  };

  return (
    <div className="app">
      <aside className={`sidebar${menu ? " open" : ""}${session.role === "full" ? " management-sidebar" : ""}`}>
        <a
          className="brand"
          href={`#${homePage}`}
          onClick={() => navigate(homePage)}
        >
          <img
            className="brand-logo"
            src="/sugihara-logo.png"
            alt=""
            width="44"
            height="44"
          />

          <b>
            SUGIHARA<span>RollFlow</span>
          </b>
        </a>

        <nav aria-label="Main navigation">
          {pageInfo.map(([name], i) => {
            if (operator && i !== 1 && i !== 2) return null;
            const Icon = icons[i];

            return (
              <React.Fragment key={name}>
                {[1, 4, 7].includes(i) && (
                  <div className="nav-label">
                    {groups[i]}
                  </div>
                )}

                <button
                  className={
                    "nav-item " + (page === i ? "selected" : "")
                  }
                  onClick={() => navigate(i)}
                >
                  <Icon size={18} />
                  <span>{i === 2 && storageLabel ? storageLabel : name}</span>

                  {i >= 1 && i <= 6 && (
                    <small className="nav-number">
                      {i - 1}
                    </small>
                  )}
                </button>
              </React.Fragment>
            );
          })}
        </nav>


      </aside>

      {menu && (
        <div
          className="nav-scrim"
          onClick={() => setMenu(false)}
        />
      )}

      <div className={session.role === "full" && page === 0 ? "main management-dashboard" : "main"}>
        <header
          className={"topbar" + (scrolled ? " scrolled" : "")}
        >
          <button
            className="mobile-menu icon-button"
            aria-label="Toggle navigation"
            onClick={() => setMenu(!menu)}
          >
            <Menu />
          </button>

          <div className="breadcrumb">
            {groups[page] && (
              <>
                {groups[page]}
                <ChevronRight size={14} />
              </>
            )}

            <strong>{page === 2 && storageLabel ? storageLabel : pageInfo[page]?.[0]}</strong>
          </div>
          <div className="session-controls">
            <span>{session.environment === "testing" ? "Testing" : "Live"}</span>
            <span className="session-user">{session.user}</span>
            {sessionError && <span role="alert">{sessionError}</span>}
            <button type="button" onClick={signOut} disabled={signingOut}>Sign out</button>
          </div>
        </header>

        <main>
          <div className="page-view" key={page}>
            <div className="page-heading">
              <div>
                <h1>{page === 2 && storageLabel ? storageLabel : pageInfo[page]?.[1]}</h1>
                <p>{pageInfo[page]?.[2]}</p>
              </div>

              {page === 0 && (
                <div style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  flexWrap: "wrap"
                }}>
                  <button onClick={() => navigate(1)}>
                    <ScanLine size={17} />
                    Register roll
                  </button>
                </div>
              )}
            </div>

            {page === 4 ? (
              <Station3Receiving />
            ) : loadFailed ? (
              <div
                className="card load-error"
                role="alert"
              >
                <p>Could not load the roll records.</p>

                <button
                  className="secondary"
                  onClick={() => setLoadFailed(false)}
                >
                  Try again
                </button>
              </div>
            ) : !rolls ? (
              <PageSkeleton page={page} />
            ) : page === 0 ? (
              <Dashboard
                rolls={rolls}
                events={events}
                navigate={navigate}
              />
            ) : (
              <>
                {/* NEW: queue board appears on PK Dispatch only. */}
                {page === 3 && (
                  <DispatchQueue
                    rolls={rolls}
                    selectedIds={queueSelected}
                    queueData={dispatchQueue ?? {
                      waiting: [],
                      loading: [],
                      dispatched: [],
                    }}
                    queueError={queueError}
                    queueLoading={!dispatchQueue && !queueError}
                    readOnly={true}
                    onCall={callQueueRoll}
                    onRemove={removeQueueRoll}
                    onConfirm={confirmQueueDispatch}
                  />
                )}



                <Stations
                  key={page}
                  operator={operator}
                  canManageAccounts={session.user === "admin" && session.role === "full"}
                  page={page}
                  rolls={rolls}
                  commit={commit}
                  pulse={pulse}
                  notify={notify}
                  select={setDetail}
                  threshold={threshold}
                  setThreshold={setThreshold}
                  events={events}
                  confirm={confirm}
                />
              </>
            )}
          </div>
        </main>
      </div>

      {toast && (
        <div
          role="status"
          key={toast.n}
          className={`toast ${toast.type}${
            toast.leaving ? " leaving" : ""
          }`}
        >
          {toast.type === "success" && (
            <span className="toast-icon">
              <Check size={14} strokeWidth={3} />
            </span>
          )}

          {toast.type === "error" && (
            <span className="toast-icon">
              <AlertTriangle size={14} />
            </span>
          )}

          <span>{toast.text}</span>

          <button
            aria-label="Dismiss notification"
            onClick={dismiss}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {detail && (
        <Dialog
          title="Roll details"
          onClose={() => setDetail(null)}
        >
          <Badge>{detail.status}</Badge>
          <h3 className="mono">{detail.id}</h3>

          <dl>
            {Object.entries(detail).map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{value || "Released"}</dd>
              </div>
            ))}
          </dl>

          <h3>Recorded events</h3>

          {events
            .filter((event) => event.id === detail.id)
            .map((event, i) => (
              <p key={event.k ?? i}>
                {event.time} · {event.action}
              </p>
            ))}

          <p className="hint">
            Permanent roll identity is retained when its tag is released.
          </p>
        </Dialog>
      )}

      {dialog && (
        <Dialog
          title={dialog.title}
          onClose={() => setDialog(null)}
        >
          {(close) => (
            <>
              <p>{dialog.text}</p>

              <div className="dialog-actions">
                <button
                  className="secondary"
                  onClick={close}
                >
                  Cancel
                </button>

                <button
                  onClick={() => {
                    dialog.action();
                    close();
                  }}
                >
                  Confirm demo action
                </button>
              </div>
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}

/*
 * Queue component.
 * It stays in App.jsx and does not have another default export.
 */
function DispatchQueue({
  rolls,
  selectedIds,
  onCall,
  onRemove,
  onConfirm,
  queueData,
  queueError,
  queueLoading,
  readOnly,
}) {
  const [displayMode, setDisplayMode] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const displayButton = useRef(null);
  const displayBoard = useRef(null);

  async function toggleDisplayMode() {
    if (displayMode) {
      if (
        document.fullscreenElement === displayBoard.current
      ) {
        await document.exitFullscreen().catch(() => {});
      }

      setDisplayMode(false);
      return;
    }

    setDisplayMode(true);

    try {
      if (
        !document.fullscreenElement &&
        displayBoard.current?.requestFullscreen
      ) {
        await displayBoard.current.requestFullscreen();
      }
    } catch (error) {
      console.warn(
        "Fullscreen unavailable. Using display overlay.",
        error
      );
    }
  }

  useEffect(() => {
    function syncFullscreen() {
      setDisplayMode(
        document.fullscreenElement === displayBoard.current
      );
    }

    document.addEventListener(
      "fullscreenchange",
      syncFullscreen
    );

    return () => {
      document.removeEventListener(
        "fullscreenchange",
        syncFullscreen
      );
    };
  }, []);

  const selected = new Set(selectedIds);

  const available = rolls.filter(
    (roll) =>
      roll.status === "Available" &&
      roll.location.startsWith("PK"),
  );

  const queue = queueData ?? {
    waiting: available.filter(
      (roll) => !selected.has(roll.id),
    ),
    loading: available.filter(
      (roll) => selected.has(roll.id),
    ),
    dispatched: rolls.filter(
      (roll) => roll.status === "In Transit",
    ),
  };

  useEffect(() => {
    const timer = setInterval(
      () => setNow(new Date()),
      1000,
    );

    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!displayMode) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKey = (event) => {
      if (event.key === "Escape") {
        if (
          document.fullscreenElement === displayBoard.current
        ) {
          document.exitFullscreen().catch(() => {});
        }

        setDisplayMode(false);
      }

      if (event.key === "Tab") {
        event.preventDefault();
        displayButton.current?.focus();
      }
    };

    document.addEventListener("keydown", handleKey);
    displayButton.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKey);
      displayButton.current?.focus();
    };
  }, [displayMode]);

  // Factory TV: automatically scroll overflowing roll lists.
  useEffect(() => {
    if (!displayMode) return;

    const states = new Map();

    const timer = setInterval(() => {
      const lists =
        displayBoard.current?.querySelectorAll(".queue-rolls");

      if (!lists) return;

      lists.forEach((list) => {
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

      displayBoard.current
        ?.querySelectorAll(".queue-rolls")
        .forEach(list => {
          list.scrollTop = 0;
        });

      states.clear();
    };
  }, [displayMode]);

  const columns = [
    {
      key: "waiting",
      title: "Waiting",
      note: "Available at Port Klang",
      icon: Clock3,
    },
    {
      key: "loading",
      title: "Now loading",
      note: "Called for dispatch",
      icon: Package,
    },
    {
      key: "dispatched",
      title: "Dispatched",
      note: "In transit to Sendayan",
      icon: Truck,
    },
  ];

  return (
    <section
      ref={displayBoard}
      className={`dispatch-queue ${
        displayMode ? "queue-display-mode" : ""
      }`}
      role={displayMode ? "dialog" : "region"}
      aria-modal={displayMode || undefined}
      aria-label="PK dispatch queue"
    >
      <header className="queue-heading">
        <div>
          <span className="queue-eyebrow">
            PORT KLANG → SENDAYAN
          </span>

          <h2>Dispatch operations</h2>

        </div>

        <div className="queue-heading-actions">
          <time dateTime={now.toISOString()}>
            {now.toLocaleTimeString("en-GB", {
              timeZone: "Asia/Kuala_Lumpur",
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            })}

            <small>Malaysia time</small>
          </time>

          <button
            ref={displayButton}
            className="secondary"
            onClick={toggleDisplayMode}
            aria-pressed={displayMode}
          >
            {displayMode ? (
              <Minimize2 size={16} />
            ) : (
              <Maximize2 size={16} />
            )}

            {displayMode ? "Exit display" : "Display mode"}
          </button>
        </div>
      </header>

      <Station2CurrentTag />

      <div className="queue-summary">
        <div><strong>{queue.waiting.length.toString().padStart(2, "0")}</strong><span>Waiting</span></div>

        <div><strong>{queue.dispatched.length.toString().padStart(2, "0")}</strong><span>Dispatched</span></div>
      </div>

      <div className="queue-workflow-heading">
        <strong>DISPATCH WORKFLOW</strong>
        <span>Live PostgreSQL queue · Times in MYT</span>
      </div>

      <div className="queue-columns">
        {columns.filter(({ key }) => key !== "loading").map(({ key, title, note, icon: Icon }) => (
          <section
            key={key}
            className={`queue-column queue-${key}`}
            aria-label={title}
          >
            <header>
              <span className="queue-column-icon">
                <Icon size={20} />
              </span>

              <div>
                <h3>{title}</h3>
                <p>{note}</p>
              </div>

              <span className="queue-count">
                {queue[key].length}
              </span>
            </header>

            <div className="queue-rolls">
              {queue[key].map((roll) => (
                <article
                  className="queue-ticket"
                  key={roll.id}
                >
                  <div className="queue-ticket-top">
                    <strong className="queue-full-id">
                      {roll.id}
                    </strong>
                    <span className="queue-model">
                      {roll.model}
                    </span>
                  </div>

                  <div className="queue-ticket-details">
                    <span>{roll.length} m</span>

                    <span>
                      {key === "dispatched"
                        ? "PK → SDY"
                        : roll.location}
                    </span>
                  </div>

                  <div className="queue-ticket-meta">
                    <span>
                      DOB: {roll.dob || "-"}
                    </span>

                    <span>
                      {key === "dispatched"
                        ? `Dispatched: ${roll.dispatchedAt || "-"}`
                        : roll.registeredAt || "-"}
                    </span>
                  </div>

                  {!readOnly && !displayMode && key === "waiting" && (
                    <button
                      className="queue-call"
                      onClick={() => onCall(roll.id)}
                    >
                      Call for loading
                      <ArrowRight size={14} />
                    </button>
                  )}

                  {!readOnly && !displayMode && key === "loading" && (
                    <button
                      className="queue-return"
                      onClick={() => onRemove(roll.id)}
                    >
                      <X size={13} />
                      Return to waiting
                    </button>
                  )}
                </article>
              ))}

              {queue[key].length === 0 && (
                <div className="queue-empty">
                  <Icon size={26} />

                  <strong>
                    {key === "waiting"
                      ? "Queue is clear"
                      : key === "loading"
                        ? "Ready for the next roll"
                        : "No rolls in transit"}
                  </strong>


                </div>
              )}
            </div>
          </section>
        ))}
      </div>

      <footer className="queue-footer">
        <span>
          {queueError
            ? "PostgreSQL queue unavailable"
            : queueLoading
              ? "Loading PostgreSQL queue..."
              : "Live PostgreSQL queue · read-only"}
        </span>

        {!displayMode && !readOnly ? (
          <div>
            <button
              className="secondary"
              disabled={!queue.waiting.length}
              onClick={() => onCall(queue.waiting[0].id)}
            >
              Call next roll
              <ArrowRight size={15} />
            </button>

            <button
              disabled={!queue.loading.length}
              onClick={onConfirm}
            >
              <Truck size={16} />
              Confirm dispatch ({queue.loading.length})
            </button>
          </div>
        ) : (
          <span>
            {displayMode
              ? "Read-only display · Esc to exit"
              : "Dispatch actions disabled"}
          </span>
        )}
      </footer>
    </section>
  );
}

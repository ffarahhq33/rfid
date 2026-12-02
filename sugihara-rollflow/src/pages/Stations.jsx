import React, { useEffect, useRef, useState } from "react";
import LiveReports from "../components/LiveReports";
import Station2Live from "../components/Station2Live";
import DeviceMonitoring from "../components/DeviceMonitoring";
import Station2BatchProgress from "../components/Station2BatchProgress";
import { Download, Plus } from "lucide-react";
import {
  Card,
  KPI,
  Badge,
  Scanner,
  Table,
  SearchBox,
  Count,
  shake,
} from "../components/UI";
import TagReader, { useCurrentTag } from "../components/TagReader";
import { saveRollChanges, saveNewRoll, loadStation0Registrations, loadStation1Inventory, loadStation4Inventory } from "../data/api";
export default function Stations({
  page,
  rolls,
  commit,
  pulse,
  notify,
  select,
  threshold,
  setThreshold,
  events,
  confirm,
}) {
  const [query, setQuery] = useState(""),
    [epc, setEpc] = useState(""),
    [selected, setSelected] = useState([]),
    [model, setModel] = useState("All models"),
    [tab, setTab] = useState("Inventory"),
    [location, setLocation] = useState("SDY-B01"),
    [scanFx, setScanFx] = useState(null),
    [epcValue, setEpcValue] = useState(""),
    [epcInvalid, setEpcInvalid] = useState(false),
    epcField = useRef(null);
  // A tag read by the reader fills the form straight away.
  const { tag, setTag, clear } = useCurrentTag(rolls, {
    enabled: page === 1,
    onRead: (epc) => {
      setEpcValue(epc);
      setEpcInvalid(false);
    },
  });
  // Station 0 history is read from PostgreSQL; other pages retain team demo data.
  const [registering, setRegistering] = useState(false);
  const [historyRolls, setHistoryRolls] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");

  async function refreshHistory() {
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const records = await loadStation0Registrations();
      setHistoryRolls(records);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : String(error));
    } finally {
      setHistoryLoading(false);
    }
  }

  useEffect(() => {
    if (page === 1) {
      refreshHistory();
    }
  }, [page]);

  // Station 1 is reader-free: pull inventory from PostgreSQL.
  const [pkStorageRolls, setPkStorageRolls] = useState([]);
  const [pkStorageLoading, setPkStorageLoading] = useState(false);
  const [pkStorageError, setPkStorageError] = useState("");

  async function refreshPkStorage() {
    setPkStorageLoading(true);
    setPkStorageError("");
    try {
      setPkStorageRolls(await loadStation1Inventory());
    } catch (error) {
      setPkStorageError(error instanceof Error ? error.message : String(error));
    } finally {
      setPkStorageLoading(false);
    }
  }

  useEffect(() => {
    if (page !== 2) return;
    refreshPkStorage();
    const timer = setInterval(refreshPkStorage, 10000);
    return () => clearInterval(timer);
  }, [page]);

  const filteredPkStorage = pkStorageRolls.filter((r) =>
    [r.id, r.epc, r.model, r.lot].join(" ").toLowerCase().includes(query.toLowerCase()) &&
    (model === "All models" || r.model === model),
  );

  const [sdyInventory, setSdyInventory] = useState(null);
  const [sdyInventoryError, setSdyInventoryError] = useState("");

  useEffect(() => {
    if (page !== 5 || tab !== "Inventory") return;
    let active = true;
    let timer;
    async function refreshSdyInventory() {
      try {
        const inventory = await loadStation4Inventory();
        if (!active) return;
        setSdyInventory(inventory);
        setSdyInventoryError("");
      } catch (error) {
        if (active) setSdyInventoryError(error.message);
      } finally {
        if (active) timer = setTimeout(refreshSdyInventory, 3000);
      }
    }
    refreshSdyInventory();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [page, tab]);

  const filteredHistory = historyRolls.filter((r) =>
    [r.id, r.epc, r.model, r.lot]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase()) &&
    (model === "All models" || r.model === model),
  );

  const filtered = rolls.filter(
    (r) =>
      [r.id, r.epc, r.model, r.lot]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()) &&
      (model === "All models" || r.model === model),
  );
  const update = (ids, patch, action) => {
    const site = page === 3 ? "PK" : "SDY";
    commit({
      apply: (prev) =>
        prev.map((r) => (ids.includes(r.id) ? { ...r, ...patch } : r)),
      entries: ids.map((id) => ({
        action:
          action +
          (action === "RFID tag released"
            ? " · EPC " + rolls.find((r) => r.id === id).epc
            : ""),
        id,
        site,
      })),
      persist: () => saveRollChanges(ids, patch),
      success: action + " · demo records updated",
      ids,
    });
    setSelected([]);
    setEpc("");
  };
  const reject = (message) => {
    setScanFx((fx) => ({ type: "error", n: (fx?.n ?? 0) + 1 }));
    notify(message, "error");
  };
  function scan(status) {
    const r = rolls.find(
      (r) => r.epc?.toUpperCase() === epc.trim().toUpperCase(),
    );
    if (!r) return reject("Unknown EPC. No matching roll in demo records.");
    if (!status.includes(r.status))
      return reject("This roll is not eligible for this operation.");
    if (selected.includes(r.id))
      return reject("Duplicate scan: roll is already selected.");
    setSelected([...selected, r.id]);
    setScanFx((fx) => ({ type: "ok", n: (fx?.n ?? 0) + 1, id: r.id }));
    setEpc("");
  }
  const controls = (
    <div className="filters">
      <SearchBox value={query} onChange={setQuery} />
      <select
        aria-label="Filter model"
        value={model}
        onChange={(e) => setModel(e.target.value)}
      >
        {["All models", "D27A", "D38L", "P15B", "D42N"].map((m) => (
          <option key={m}>{m}</option>
        ))}
      </select>
      <span className="subtle">{filtered.length} matching rolls</span>
    </div>
  );
  const batch = (title, description, button, action, eligible) => (
    <>
      <Scanner
        value={epc}
        onChange={setEpc}
        onScan={() => scan(eligible)}
        feedback={scanFx}
      />
      <Card title={title} subtitle={description}>
        <p className="hint">{selected.length} selected</p>
        <Table
          rolls={rolls.filter((r) => selected.includes(r.id))}
          onSelect={select}
          pulse={
            scanFx?.type === "ok" && selected.includes(scanFx.id)
              ? new Set([scanFx.id])
              : undefined
          }
        />
        <div className="panel-foot">
          <button className="secondary" onClick={() => setSelected([])}>
            Clear selection
          </button>
          <button
            disabled={!selected.length}
            onClick={() =>
              confirm(
                button,
                `${selected.length} selected roll(s). This changes demo data only.`,
                action,
              )
            }
          >
            {button}
          </button>
        </div>
      </Card>
    </>
  );
  if (page === 1)
    return (
      <>
        <TagReader
          tag={tag}
          onClear={() => {
            clear();
            setEpcValue("");
            setEpcInvalid(false);
          }}
        />
        <Card
          title="New roll registration"
          subtitle="Permanent Roll ID · reusable RFID association"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (registering) return;
              const form = e.currentTarget;
              const data = Object.fromEntries(new FormData(form));
              const submittedEpc = String(data.epc || "").trim().toUpperCase();
              setRegistering(true);
              setEpcInvalid(false);

              try {
                // PostgreSQL is authoritative; never generate IDs in React.
                const result = await saveNewRoll({
                  epc: submittedEpc,
                  model_name: data.model,
                  lot_no: data.lot,
                  length_m: Number(data.length),
                  location_code: data.location,
                });
                const newId = result.roll.roll_code;
                setTag((previous) =>
                  previous?.epc === submittedEpc
                    ? { ...previous, state: "registered", rollId: newId }
                    : previous,
                );
                notify(`Roll registered successfully: ${newId}`, "success");
                form.reset();
                setEpcValue("");
                await refreshHistory();
              } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                if (/already registered|already exists|duplicate|epc/i.test(message)) {
                  setEpcInvalid(true);
                  epcField.current?.focus();
                  if (epcField.current) shake(epcField.current);
                }
                notify(`Registration failed: ${message}`, "error");
              } finally {
                setRegistering(false);
              }
            }}
          >
            <div className="form-grid">
              <label>
                Roll ID
                <input
                  disabled
                  value="Assigned automatically on registration"
                />
              </label>
              <label>
                RFID EPC
                <input
                  ref={epcField}
                  name="epc"
                  value={epcValue}
                  aria-invalid={
                    epcInvalid || tag?.state === "duplicate" || undefined
                  }
                  onChange={(e) => {
                    const value = e.target.value;
                    setEpcValue(value);
                    setEpcInvalid(false);
                    // Typing a different number means it is no longer the tag read.
                    if (tag && value.trim().toUpperCase() !== tag.epc) clear();
                  }}
                  required
                  pattern="[A-Fa-f0-9]{8,64}"
                  placeholder="Enter 8–64 hexadecimal characters"
                />
              </label>
              <label>
                Model code
                <select name="model">
                  {["D27A", "D38L", "P15B", "D42N"].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label>
                Lot number
                <input name="lot" required placeholder="e.g. LOT-261110-04" />
              </label>
              <label>
                Roll length (m)
                <input
                  type="number"
                  name="length"
                  required
                  min="0.01"
                  step="0.01"
                  placeholder="250"
                />
              </label>
              <label>
                PK storage location
                <select name="location">
                  <option>PK-A01</option>
                  <option>PK-A02</option>
                  <option>PK-A03</option>
                </select>
              </label>
            </div>
            <div className="panel-foot">
              <span className="subtle">
                Roll ID and registration time are assigned by PostgreSQL.
              </span>
              <button type="submit" disabled={tag?.state === "duplicate"}>
                <Plus size={16} /> Register roll
              </button>
            </div>
          </form>
        </Card>
        <Card title="Registered rolls">
          <div className="filters">
            <SearchBox value={query} onChange={setQuery} />
            <select
              aria-label="Filter model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            >
              {["All models", "D27A", "D38L", "P15B", "D42N"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <span className="subtle">{filteredHistory.length} matching rolls</span>
            <button
              className="secondary"
              type="button"
              onClick={refreshHistory}
              disabled={historyLoading}
            >
              {historyLoading ? "Loading..." : "Refresh"}
            </button>
          </div>
          {historyError ? (
            <p className="hint" role="alert">
              Cannot load PostgreSQL registrations: {historyError}
            </p>
          ) : historyLoading && historyRolls.length === 0 ? (
            <p className="hint">Loading PostgreSQL registrations...</p>
          ) : (
            <Table rolls={filteredHistory} onSelect={select} pulse={pulse} />
          )}
        </Card>
      </>
    );
  if (page === 2)
    return (
      <>
        <div className="kpi-grid three">
          <KPI label="Available rolls" value={pkStorageRolls.length} />
          <KPI label="Models in stock" value={new Set(pkStorageRolls.map((r) => r.model)).size} />
          <KPI label="Total available length" value={
            pkStorageRolls.reduce((sum, r) => sum + r.length, 0).toLocaleString() + " m"
          } />
        </div>
        <Card title="PK roll inventory" subtitle="Live PostgreSQL inventory · Station 1">
          <div className="filters">
            <SearchBox value={query} onChange={setQuery} />
            <select aria-label="Filter model" value={model} onChange={(e) => setModel(e.target.value)}>
              {["All models", "D27A", "D38L", "P15B", "D42N"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <span className="subtle">{filteredPkStorage.length} matching rolls</span>
            <button className="secondary" type="button" onClick={refreshPkStorage} disabled={pkStorageLoading}>
              {pkStorageLoading ? "Loading..." : "Refresh"}
            </button>
          </div>
          {pkStorageError ? (
            <p className="hint" role="alert">Cannot load PK storage: {pkStorageError}</p>
          ) : pkStorageLoading && pkStorageRolls.length === 0 ? (
            <p className="hint">Loading PostgreSQL inventory...</p>
          ) : (
            <Table rolls={filteredPkStorage} onSelect={select} pulse={pulse} />
          )}
        </Card>
      </>
    );
  // Station 2 uses the live PostgreSQL DispatchQueue
  // rendered in App.jsx.
  // Old manual demo controls are intentionally removed.
  if (page === 3) return null;

  if (page === 4)
    return (
      <>
        <Card
          title="Incoming shipment"
          subtitle="DSP-PK-0008 · Port Klang → Sendayan"
        >
          <div className="receipt-summary">
            <div>
              <strong>
                <Count
                  value={rolls.filter((r) => r.status === "In Transit").length}
                />
              </strong>
              <span>Pending rolls</span>
            </div>
            <label>
              Receiving location
              <select
                value={location}
                onChange={(e) => setLocation(e.target.value)}
              >
                <option>SDY-B01</option>
                <option>SDY-B02</option>
                <option>SDY-B03</option>
              </select>
            </label>
          </div>
        </Card>
        {batch(
          "Receiving verification",
          "Unknown and duplicate EPCs show an exception. Pending rolls remain in transit.",
          "Confirm receipt",
          () =>
            update(
              selected,
              { status: "Received", location },
              "Roll received at SDY",
            ),
          ["In Transit"],
        )}
        <Card
          title="Expected rolls"
          subtitle="Pending receipt does not mean missing"
        >
          <Table
            rolls={rolls.filter((r) => r.status === "In Transit")}
            onSelect={select}
            pulse={pulse}
          />
        </Card>
      </>
    );
  if (page === 5)
    return (
      <>
        <div className="tabs">
          {["Inventory", "Issue to production", "Complete consumption"].map(
            (t) => (
              <button
                key={t}
                className={tab === t ? "active" : ""}
                onClick={() => {
                  setTab(t);
                  setSelected([]);
                }}
              >
                {t}
              </button>
            ),
          )}
        </div>
        {tab === "Inventory" ? (
          <>
            <div className="kanban">
              {["D27A", "D38L", "P15B", "D42N"].map((m) => {
                const count = sdyInventory?.filter((r) => r.model === m).length ?? 0;
                return (
                  <Card
                    key={m}
                    title={m}
                    action={
                      count < threshold ? <Badge>Low stock</Badge> : undefined
                    }
                  >
                    <strong className="stock-number">
                      <Count value={count} />
                      <small> rolls</small>
                    </strong>
                    <div className="stock-track">
                      <i
                        style={{
                          width: Math.min((count / threshold) * 100, 100) + "%",
                        }}
                      />
                    </div>
                    <p className="subtle">
                      Minimum {threshold} rolls
                    </p>
                  </Card>
                );
              })}
            </div>
            <Card title="SDY inventory">
              {controls}
              {sdyInventoryError ? (
                <p className="hint" role="alert">{sdyInventoryError}</p>
              ) : sdyInventory === null ? (
                <p className="hint">Loading SDY storage…</p>
              ) : (
                <Table
                  rolls={sdyInventory.filter((r) =>
                    [r.id, r.epc, r.model, r.lot].join(" ").toLowerCase().includes(query.toLowerCase()) &&
                    (model === "All models" || r.model === model)
                  )}
                  onSelect={select}
                  pulse={pulse}
                />
              )}
            </Card>
          </>
        ) : (
          <>
            {batch(
              tab,
              tab === "Issue to production"
                ? "Release stock to production. This does not mark consumption complete."
                : "Confirm that production has consumed these rolls.",
              tab === "Issue to production"
                ? "Confirm production issue"
                : "Mark consumed",
              () =>
                update(
                  selected,
                  {
                    status:
                      tab === "Issue to production" ? "Issued" : "Completed",
                    location: "SDY Production",
                  },
                  tab === "Issue to production"
                    ? "Issued to production"
                    : "Consumption completed",
                ),
              tab === "Issue to production" ? ["Received"] : ["Issued"],
            )}
            <Card title="Eligible rolls">
              <Table
                rolls={rolls.filter(
                  (r) =>
                    r.status ===
                    (tab === "Issue to production" ? "Received" : "Issued"),
                )}
                onSelect={select}
                pulse={pulse}
              />
            </Card>
          </>
        )}
      </>
    );
  if (page === 6)
    return (
      <>
        {batch(
          "Tag release",
          "Only consumed rolls qualify. Permanent roll records and events are retained.",
          "Release tags for reuse",
          () =>
            update(
              selected,
              { status: "Released", epc: "" },
              "RFID tag released",
            ),
          ["Completed"],
        )}
        <Card
          title="Eligible completed rolls"
          subtitle="Software assignment release only · physical readers are disconnected"
        >
          <Table
            rolls={rolls.filter((r) => r.status === "Completed")}
            onSelect={select}
            pulse={pulse}
          />
        </Card>
      </>
    );
  if (page === 7) {
    return <LiveReports />;
  }
  return (
    <>
      <DeviceMonitoring />

      <Card
        title="System information"
        subtitle="SUGIHARA RollFlow operational configuration"
      >
        <div className="settings-row">
          <span>System name</span>
          <strong>SUGIHARA RollFlow</strong>
        </div>

        <div className="settings-row">
          <span>Database platform</span>
          <strong>PostgreSQL</strong>
        </div>

        <div className="settings-row">
          <span>Operational timezone</span>
          <strong>Asia/Kuala_Lumpur</strong>
        </div>

        <div className="settings-row">
          <span>Production sites</span>
          <strong>Port Klang / Sendayan</strong>
        </div>
      </Card>

      <div className="dashboard-grid">
        <Card
          title="Dispatch configuration"
          subtitle="Station 2 - Port Klang"
        >
          <div className="settings-row">
            <span>Dispatch workflow</span>
            <strong>Automatic RFID</strong>
          </div>

          <div className="settings-row">
            <span>Destination</span>
            <strong>Sendayan</strong>
          </div>

          <div className="settings-row">
            <span>Automatic dispatch status</span>
            <span className="subtle">
              Check backend configuration
            </span>
          </div>

          <div className="settings-row">
            <span>RFID sensitivity</span>
            <span className="subtle">
              Managed on backend
            </span>
          </div>

          <p className="hint">
            Dispatch activation and RFID sensitivity
            are managed on the AI PC, not from this page.
          </p>
        </Card>
      </div>

      <details className="station2-settings-diagnostics" open>
        <summary>
          Station 2 Diagnostics — Live RFID Monitoring
        </summary>

        <p className="hint">
          Live reader activity, EPC detections,
          RSSI, advanced operations and batch progress.
        </p>

        <Station2Live />

        <Station2BatchProgress />
      </details>

    </>
  );
}

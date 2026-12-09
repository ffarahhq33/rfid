import React, { useEffect, useRef, useState } from "react";
import LiveReports from "../components/LiveReports";
import SystemControlCentre from "./SystemControlCentre";
import Station5Reset from "../components/Station5Reset";
import { Download, Pencil, Plus } from "lucide-react";
import RollCorrection from "../components/RollCorrection";
import { rollModels } from "../data/rollModels";
import "./PkInventory.css";
import {
  Card,
  KPI,
  Badge,
  Dialog,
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
  operator,
  canManageAccounts,
}) {
  const [query, setQuery] = useState(""),
    [epc, setEpc] = useState(""),
    [selected, setSelected] = useState([]),
    [model, setModel] = useState("All models"),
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
  const [editingRoll, setEditingRoll] = useState(null);
  const [openPkModel, setOpenPkModel] = useState(null);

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
  const [otherStationRolls, setOtherStationRolls] = useState([]);
  const [pkStorageLoading, setPkStorageLoading] = useState(false);
  const [pkStorageError, setPkStorageError] = useState("");

  async function refreshPkStorage() {
    setPkStorageLoading(true);
    setPkStorageError("");
    try {
      const { rolls, stationRolls } = await loadStation1Inventory();
      setPkStorageRolls(rolls);
      setOtherStationRolls(stationRolls);
    } catch (error) {
      setPkStorageError(error instanceof Error ? error.message : String(error));
    } finally {
      setPkStorageLoading(false);
    }
  }

  const editAction = (operator || page === 2) ? (roll) => roll.storedInPk && roll.revision && (
    <button
      type="button"
      className="icon-button"
      aria-label={`Edit roll ${roll.id}`}
      title="Edit roll details"
      onClick={(event) => {
        event.stopPropagation();
        setOpenPkModel(null);
        setEditingRoll(roll);
      }}
    >
      <Pencil size={17} aria-hidden="true" />
    </button>
  ) : undefined;

  const correctionDialog = editingRoll && (
    <RollCorrection
      roll={editingRoll}
      onClose={() => setEditingRoll(null)}
      onSaved={() => {
        setEditingRoll(null);
        notify(`Roll updated: ${editingRoll.id}`, "success");
        if (page === 1) refreshHistory();
        else refreshPkStorage();
      }}
    />
  );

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
  const pkModels = [...new Set([...rollModels, ...pkStorageRolls.map((roll) => roll.model)])];
  const pkGroups = new Map(
    pkModels.filter((code) => model === "All models" || code === model)
      .map((code) => [code, []]),
  );
  for (const roll of filteredPkStorage) pkGroups.get(roll.model).push(roll);

  // Station 4: live PostgreSQL inventory.

  const [sdyInventory, setSdyInventory] = useState(null);

  const [sdyInventoryError, setSdyInventoryError] =
    useState("");

  const [sdyInventoryLoading, setSdyInventoryLoading] =
    useState(false);

  const [sdyRefreshKey, setSdyRefreshKey] =
    useState(0);

  useEffect(() => {
    if (page !== 5) return;

    let active = true;
    let timer;

    async function refreshSdyInventory() {
      if (!active) return;

      setSdyInventoryLoading(true);

      try {
        const inventory = await loadStation4Inventory();

        if (!active) return;

        setSdyInventory(inventory);
        setSdyInventoryError("");

      } catch (error) {
        if (active) {
          setSdyInventoryError(
            error instanceof Error
              ? error.message
              : String(error)
          );
        }

      } finally {
        if (active) {
          setSdyInventoryLoading(false);

          timer = setTimeout(
            refreshSdyInventory,
            3000
          );
        }
      }
    }

    refreshSdyInventory();

    return () => {
      active = false;
      clearTimeout(timer);
    };

  }, [page, sdyRefreshKey]);

  const sdyStorageRolls = sdyInventory || [];

  const filteredSdyStorage = sdyStorageRolls.filter(
    r =>
      [r.id, r.epc, r.model, r.lot, r.location]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()) &&
      (model === "All models" || r.model === model)
  );

  const sdyStorageModels = [...new Set(
    sdyStorageRolls.map(r => r.model).filter(Boolean)
  )].sort();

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
        {["All models", ...rollModels].map((m) => (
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
  function groupInventory(inventory) {
    const groups = new Map([...new Set([...rollModels, ...inventory.map((roll) => roll.model)])]
      .filter((code) => model === "All models" || code === model)
      .map((code) => [code, []]));
    for (const roll of inventory) {
      if (groups.has(roll.model) &&
          [roll.id, roll.epc, roll.model, roll.lot].join(" ").toLowerCase().includes(query.toLowerCase())) {
        groups.get(roll.model).push(roll);
      }
    }
    return groups;
  }

  const inventoryGroups = page === 5
    ? groupInventory(sdyInventory || [])
    : pkGroups;
  const otherStationGroups = new Map([2, 3].map((station) => [
    station, groupInventory(otherStationRolls.filter((roll) => roll.currentStation === station)),
  ]));
  const dialogStation = openPkModel?.station;
  const dialogModel = openPkModel?.model;
  const dialogRows = (otherStationGroups.get(dialogStation) || inventoryGroups).get(dialogModel) || [];
  const dialogEditAction = dialogStation === 1 ? editAction : undefined;
  const inventoryCards = (
            <div className="pk-model-grid">
              {[...inventoryGroups].map(([code, modelRolls]) => (
                <button type="button" className="pk-model-card" key={code} aria-haspopup="dialog" onClick={() => setOpenPkModel({ model: code, station: page === 5 ? 4 : 1 })}>
                    <span className="pk-model-name">{code}</span>
                    <span className="pk-model-count">{modelRolls.length} {modelRolls.length === 1 ? "roll" : "rolls"}</span>
                </button>
              ))}
            </div>
  );
  const inventoryDialog = (
        openPkModel && (
          <Dialog title={`${dialogModel} · Station ${dialogStation}`} onClose={() => setOpenPkModel(null)}>
            <div className="table-scroll pk-model-details">
                  <table aria-label={`${dialogModel} inventory`}>
                    <thead>
                      <tr>
                        <th scope="col">Roll ID</th>
                        <th scope="col">Lot number</th>
                        <th scope="col">Roll DOB</th>
                        <th scope="col">Length</th>
                        <th scope="col">Location</th>
                        <th scope="col">{dialogStation === 2 || dialogStation === 3 ? "Status" : "Availability"}</th>
                        {dialogEditAction && <th scope="col">Edit</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {dialogRows.map((roll) => (
                        <tr key={roll.id}>
                          <td><button type="button" className="text-button mono" onClick={() => { setOpenPkModel(null); select(roll); }}>{roll.id}</button><small className="subtext mono">{roll.epc}</small></td>
                          <td>{roll.lot}</td>
                          <td>{roll.dateOfBirth || "Not recorded"}</td>
                          <td>{roll.length} m</td>
                          <td>{roll.location}</td>
                          <td><Badge>{roll.status}</Badge></td>
                          {dialogEditAction && <td>{dialogEditAction(roll)}</td>}
                        </tr>
                      ))}
                      {!dialogRows.length && (
                        <tr><td className="subtle" colSpan={dialogEditAction ? 7 : 6}>No matching rolls</td></tr>
                      )}
                    </tbody>
                  </table>
            </div>
          </Dialog>
        )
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
                <select name="model" defaultValue="" required>
                  <option value="" disabled>Select a model</option>
                  {rollModels.map((m) => (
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
              {["All models", ...rollModels].map((m) => (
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
            <Table rolls={filteredHistory} onSelect={select} pulse={pulse} rowAction={editAction} />
          )}
        </Card>
        {correctionDialog}
      </>
    );
  if (page === 2)
    return (
      <>
        {!operator && (
          <div className="kpi-grid three">
            <KPI label="Available rolls" value={pkStorageRolls.filter((roll) => roll.status === "Available").length} />
            <KPI label="Models in stock" value={new Set(pkStorageRolls.map((roll) => roll.model)).size} />
            <KPI label="Total available length" value={
              pkStorageRolls.reduce((sum, roll) => sum + (roll.status === "Available" ? roll.length : 0), 0).toLocaleString() + " m"
            } />
          </div>
        )}
        <Card title="PK roll inventory">
          <div className="filters">
            <SearchBox value={query} onChange={setQuery} />
            <select aria-label="Filter model" value={model} onChange={(e) => setModel(e.target.value)}>
              {["All models", ...pkModels].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <span className="subtle">{filteredPkStorage.length} matching {filteredPkStorage.length === 1 ? "roll" : "rolls"}</span>
            <button className="secondary" type="button" onClick={refreshPkStorage} disabled={pkStorageLoading}>
              {pkStorageLoading ? "Loading..." : "Refresh"}
            </button>
          </div>
          {pkStorageError ? (
            <p className="hint" role="alert">Cannot load PK storage: {pkStorageError}</p>
          ) : pkStorageLoading && pkStorageRolls.length === 0 ? (
            <p className="hint">Loading PostgreSQL inventory...</p>
          ) : !operator ? (
            inventoryCards
          ) : (
            <div className="pk-model-grid pk-station-grid">
              {["PK Storage", "PK Dispatch", "SDY Receiving"].map((name, index) => {
                const station = index + 1;
                const groups = station === 1 ? pkGroups : otherStationGroups.get(station);
                const rows = [...groups].map(([model, rolls]) => ({ model, count: rolls.length }));
                const total = rows.reduce((sum, row) => sum + row.count, 0);
                return (
                  <section className="pk-model-card pk-station-panel" key={station}>
                    <header>
                      <h3>
                        <span>Station {station}</span>{" "}
                        <span>{name}</span>
                      </h3>
                      <p><strong>{total}</strong> {total === 1 ? "roll" : "rolls"}</p>
                    </header>
                    <table aria-label={`Station ${station} rolls by model`}>
                      <thead><tr><th scope="col">Model</th><th scope="col">Rolls</th></tr></thead>
                      <tbody>
                        {rows.map((row) => (
                          <tr key={row.model}>
                            <td><button type="button" className="text-button" aria-haspopup="dialog" onClick={() => setOpenPkModel({ model: row.model, station })}>{row.model}</button></td>
                            <td>{row.count}</td>
                          </tr>
                        ))}
                        {!rows.length && <tr><td colSpan={2}>No rolls at this station</td></tr>}
                      </tbody>
                    </table>
                  </section>
                );
              })}
            </div>
          )}
        </Card>
        {inventoryDialog}
        {correctionDialog}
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
  // Station 4: automatic SDY storage inventory.
  if (page === 5)
    return (
      <>
        <div className="kpi-grid three">

          <KPI
            label="Available rolls"
            value={
              sdyInventoryError || sdyInventory === null
                ? "—"
                : sdyStorageRolls.length
            }
          />

          <KPI
            label="Models in stock"
            value={
              sdyInventoryError || sdyInventory === null
                ? "—"
                : sdyStorageModels.length
            }
          />

          <KPI
            label="Total available length"
            value={
              sdyInventoryError || sdyInventory === null
                ? "—"
                : sdyStorageRolls.reduce(
                    (sum, r) => sum + r.length,
                    0
                  ).toLocaleString("en-MY", {
                    maximumFractionDigits: 2
                  }) + " m"
            }
          />

        </div>

        <Card
          title="SDY roll inventory"
          subtitle="Live PostgreSQL inventory · Station 4"
        >

          <div className="filters">

            <SearchBox
              value={query}
              onChange={setQuery}
            />

            <select
              aria-label="Filter model"
              value={model}
              onChange={e => setModel(e.target.value)}
            >
              {[...new Set([
                "All models",
                ...sdyStorageModels,
                ...(model === "All models" ? [] : [model])
              ])].map(m => (
                <option key={m}>{m}</option>
              ))}
            </select>

            <span className="subtle">
              {sdyInventoryError || sdyInventory === null
                ? "—"
                : `${filteredSdyStorage.length} matching rolls`}
            </span>

            <button
              className="secondary"
              type="button"
              disabled={sdyInventoryLoading}
              onClick={() => setSdyRefreshKey(k => k + 1)}
            >
              {sdyInventoryLoading ? "Loading..." : "Refresh"}
            </button>

          </div>

          {sdyInventoryError ? (
            <p className="hint" role="alert">
              Cannot load SDY storage: {sdyInventoryError}
            </p>
          ) : sdyInventory === null ? (
            <p className="hint">
              Loading PostgreSQL inventory...
            </p>
          ) : (
            inventoryCards
          )}

        </Card>
        {inventoryDialog}
      </>
    );

  // Station 5: dedicated RFID tag return dashboard.
  if (page === 6) {
    return <Station5Reset />;
  }

  if (page === 7) {
    return <LiveReports />;
  }
  return <SystemControlCentre canManageAccounts={canManageAccounts} />;
}

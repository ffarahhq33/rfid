import React, { useState } from "react";
import { Dialog } from "./UI";
import { saveRollCorrection } from "../data/api";
import { rollModels } from "../data/rollModels";

export default function RollCorrection({ roll, onClose, onSaved }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const locations = ["PK-ROLL", "PK-A01", "PK-A02", "PK-A03"];

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    const details = Object.fromEntries(new FormData(event.currentTarget));
    setSaving(true);
    setError("");
    try {
      await saveRollCorrection(roll.id, { ...details, revision: roll.revision });
    } catch (failure) {
      setError(failure.message);
      setSaving(false);
      return;
    }
    onSaved();
  }

  return (
    <Dialog title="Edit roll details" onClose={() => { if (!saving) onClose(); }}>
      {(close) => (
        <form onSubmit={submit}>
          <div className="form-grid">
            <label>Roll ID<input value={roll.id} readOnly /></label>
            <label>RFID EPC<input value={roll.epc || "Tag released"} readOnly /></label>
            <label>
              Model code
              <select name="model_name" defaultValue={roll.model} required autoFocus>
                {!rollModels.includes(roll.model) && <option value={roll.model}>{roll.model} (current)</option>}
                {rollModels.map((model) => <option key={model}>{model}</option>)}
              </select>
            </label>
            <label>Lot number<input name="lot_no" defaultValue={roll.lotNumber} maxLength={100} /></label>
            <label>Roll length (m)<input name="length_m" type="number" min="0.01" max="9999999999.99" step="0.01" defaultValue={roll.length} required /></label>
            <label>Roll date of birth<input value={roll.dateOfBirth || "Not recorded"} readOnly /></label>
            <label>
              PK storage location
              <select name="location_code" defaultValue={locations.includes(roll.location) ? roll.location : ""} required>
                <option value="" disabled>Select a location</option>
                {locations.map((location) => <option key={location}>{location}</option>)}
              </select>
            </label>
          </div>
          <p className="hint">Roll ID, EPC and roll date of birth are locked. Status follows the station workflow.</p>
          {error && <p className="hint" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="secondary" onClick={close} disabled={saving}>Cancel</button>
            <button type="submit" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

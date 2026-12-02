import React, { useEffect, useRef, useState } from "react";
import { RotateCcw, AlertTriangle } from "lucide-react";

export default function TrialReset() {
  const dialog = useRef(null);
  const [enabled, setEnabled] = useState(false);
  const [total, setTotal] = useState(0);
  const [confirmation, setConfirmation] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function getStatus() {
    const response = await fetch("/api/trial-reset/status", {
      cache: "no-store"
    });

    if (!response.ok) {
      throw new Error("Cannot connect to reset API");
    }

    return response.json();
  }

  useEffect(() => {
    getStatus()
      .then(data => setEnabled(data.enabled === true))
      .catch(() => setEnabled(false));
  }, []);

  async function openReset() {
    try {
      const data = await getStatus();

      if (!data.enabled || data.resetting) {
        throw new Error("Reset unavailable");
      }

      setTotal(data.rolls);
      setConfirmation("");
      setPassword("");
      setError("");

      dialog.current.showModal();

    } catch (err) {
      window.alert(err.message);
    }
  }

  async function executeReset(event) {
    event.preventDefault();

    if (confirmation !== "RESET" || busy) return;

    if (!window.isSecureContext) {
      setError("Use the HTTPS RollFlow website.");
      return;
    }

    setBusy(true);
    setError("");

    try {
      const response = await fetch(
        "/api/trial-reset/execute",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            confirmation,
            password,
            expectedRolls: total
          })
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.message || "Reset operation failed"
        );
      }

      setPassword("");
      dialog.current.close();

      window.alert(
        "Trial reset successful!\n\n" +
        "Rolls deleted: " + data.rollsDeleted + "\n" +
        "RFID tags released: " + data.tagsReleased + "\n" +
        "Backup created: " + data.backup
      );

      window.location.reload();

    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!enabled) return null;

  return (
    <>
      <button
        type="button"
        onClick={openReset}
        style={{
          background: "#fff",
          color: "#b91c1c",
          border: "1px solid #dc2626",
          whiteSpace: "nowrap"
        }}
      >
        <RotateCcw size={17} />
        Reset Data
      </button>

      <dialog
        ref={dialog}
        onCancel={e => {
          if (busy) e.preventDefault();
        }}
        style={{
          width: "min(480px, 92vw)",
          padding: 28,
          border: "1px solid #e2e8f0",
          borderRadius: 16,
          background: "#fff",
          color: "#19344f",
          margin: "auto",
          boxShadow: "0 20px 80px #0005"
        }}
      >
        <form
          onSubmit={executeReset}
          style={{ display: "grid", gap: 16 }}
        >
          <div style={{
            display: "flex",
            gap: 12,
            alignItems: "center",
            color: "#b91c1c"
          }}>
            <AlertTriangle size={28} />
            <h2>Reset Trial Data?</h2>
          </div>

          <div style={{
            background: "#fef2f2",
            borderRadius: 10,
            padding: 16,
            lineHeight: 1.6
          }}>
            <strong>{total} registered rolls will be deleted.</strong>
            <p>
              All trial movements, shipments, assignments
              and scan history will be cleared.
            </p>
            <p>
              A backup will be created before deletion.
              Remove RFID tags from all reading areas first.
            </p>
          </div>

          <label>
            Type RESET to confirm
            <input
              value={confirmation}
              onChange={e => setConfirmation(e.target.value)}
              placeholder="RESET"
              disabled={busy}
              style={{
                display: "block",
                width: "100%",
                padding: 12,
                marginTop: 6,
                border: "1px solid #cbd5e1",
                borderRadius: 8
              }}
            />
          </label>

          <label>
            Reset password
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              autoComplete="off"
              disabled={busy}
              style={{
                display: "block",
                width: "100%",
                padding: 12,
                marginTop: 6,
                border: "1px solid #cbd5e1",
                borderRadius: 8
              }}
            />
          </label>

          {error && (
            <p role="alert" style={{ color: "#b91c1c" }}>
              {error}
            </p>
          )}

          <div style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 10
          }}>
            <button
              type="button"
              disabled={busy}
              className="secondary"
              onClick={() => {
                setPassword("");
                dialog.current.close();
              }}
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={
                busy ||
                confirmation !== "RESET" ||
                !password
              }
              style={{ background: "#b91c1c", color: "#fff" }}
            >
              {busy ? "Resetting..." : "Confirm Reset"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

import React, { useEffect, useState } from "react";
import { Card } from "./UI";

const roleNames = { full: "Management", operator: "Operator" };
const endpoint = "/api/auth/accounts";

export default function AccountManagement() {
  const [accounts, setAccounts] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not load accounts.");
        setAccounts((await response.json()).accounts);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure.message);
      }
    }
    load();
    return () => controller.abort();
  }, []);

  async function createAccount(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message || "Could not create the account.");
      setAccounts((current) => [...(current || []), data]);
      setNotice(`Created ${data.username} with ${roleNames[data.role]} access.`);
      form.reset();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="User accounts">
      <form onSubmit={createAccount}>
        <div className="form-grid">
          <label>Username<input name="username" autoComplete="off" maxLength={128} required /></label>
          <label>Password<input name="password" type="password" autoComplete="new-password" minLength={12} required /></label>
          <label>
            Access
            <select name="role" defaultValue="operator">
              <option value="operator">Operator · Registration and Storage</option>
              <option value="full">Management · All stations</option>
            </select>
          </label>
        </div>
        <div className="panel-foot">
          <small>Use at least 12 characters for the password.</small>
          <button type="submit" disabled={busy || !accounts}>{busy ? "Creating…" : "Create account"}</button>
        </div>
      </form>
      {error && <p className="hint" role="alert">{error}</p>}
      {notice && <p className="hint" role="status">{notice}</p>}
      {accounts && (
        <div className="table-scroll">
          <table aria-label="RollFlow accounts">
            <thead><tr><th scope="col">Username</th><th scope="col">Access</th></tr></thead>
            <tbody>{accounts.map(({ username, role }) => (
              <tr key={username}><td>{username}</td><td>{roleNames[role]}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

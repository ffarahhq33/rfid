import React, { useEffect, useRef, useState } from "react";
import App from "./App";
import "./session.css";

async function sessionRequest(action, credentials) {
  const response = await fetch(`/api/auth/${action}`, action === "session"
    ? { cache: "no-store" }
    : {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(credentials || {}),
      });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok || (response.status !== 204 && !data)) {
    throw new Error(data?.message || "RollFlow could not complete the request.");
  }
  return data;
}

export default function Session() {
  const [session, setSession] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestVersion = useRef(0);

  async function refresh() {
    const version = ++requestVersion.current;
    try {
      const state = await sessionRequest("session");
      if (version === requestVersion.current) setSession(state);
    } catch {
      if (version === requestVersion.current) {
        setError("Unable to reach RollFlow. Check that the server is running and reload.");
      }
    }
  }

  useEffect(() => { refresh(); }, []);

  useEffect(() => {
    if (!session?.user || busy) return;
    const timer = setInterval(refresh, 30_000);
    return () => clearInterval(timer);
  }, [session?.user, busy]);

  async function signIn(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const result = await sessionRequest("login", values);
      setSession({ ...session, ...result });
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    requestVersion.current += 1;
    setBusy(true);
    setError("");
    try {
      await sessionRequest("logout");
      setSession({ ...session, user: null, role: null });
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  if (session?.user) {
    return <App key={session.role} session={session} signOut={signOut} signingOut={busy} sessionError={error} />;
  }

  return (
    <main className="sign-in">
      <section className="sign-in-card" aria-labelledby="sign-in-heading">
        <img src="/sugihara-logo.png" alt="Sugihara" width="132" />
        <h1 id="sign-in-heading">Sign in to RollFlow</h1>
        {session?.environment === "testing" && <p>Testing · Laptop sample data</p>}
        {session ? (
          <form onSubmit={signIn}>
            <label>Username<input name="username" autoComplete="username" required maxLength={128} /></label>
            <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
            {error && <p role="alert">{error}</p>}
            <button type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
          </form>
        ) : <p role={error ? "alert" : "status"}>{error || "Checking session…"}</p>}
        {session?.environment === "testing" && import.meta.env.VITE_LAPTOP_OPERATOR_PASSWORD && (
          <aside className="sign-in-help" aria-label="Operator sign-in help">
            <strong>Laptop preview accounts</strong>
            <dl>
              <div><dt>Operator</dt><dd>Sugioperator</dd></div>
              <div><dt>Password</dt><dd>{import.meta.env.VITE_LAPTOP_OPERATOR_PASSWORD}</dd></div>
              {import.meta.env.VITE_LAPTOP_MANAGEMENT_PASSWORD && (
                <>
                  <div><dt>Management</dt><dd>Sugidigital</dd></div>
                  <div><dt>Password</dt><dd>{import.meta.env.VITE_LAPTOP_MANAGEMENT_PASSWORD}</dd></div>
                </>
              )}
            </dl>
          </aside>
        )}
      </section>
    </main>
  );
}

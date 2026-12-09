import React, { useEffect, useRef, useState } from "react";
import App from "./App";
import { ArrowRight, Eye, EyeOff, LockKeyhole, PackageCheck, ScanLine, Truck } from "lucide-react";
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
  const [showPassword, setShowPassword] = useState(false);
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
    setShowPassword(false);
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
      <section className="sign-in-brand" aria-label="About RollFlow">
        <div className="sign-in-brand-badge">
          <img src="/sugihara-logo.png" alt="" width="42" height="42" />
          <span><small>Sugihara Digital</small><strong>RollFlow</strong></span>
        </div>
        <div className="sign-in-brand-content">
          <h2 className="sign-in-brand-name">Every roll.<br />{" "}Every step.</h2>
          <p className="sign-in-brand-description">Follow rolls from registration in Port Klang to receiving and storage in Sendayan.</p>
          <ul>
            <li><ScanLine aria-hidden="true" /> Register rolls with RFID</li>
            <li><Truck aria-hidden="true" /> Track dispatch and transit</li>
            <li><PackageCheck aria-hidden="true" /> Confirm receiving and check stock</li>
          </ul>
        </div>
        <small className="sign-in-brand-footer">Sugihara Grand Industries Sdn Bhd</small>
      </section>
      <section className="sign-in-card" aria-labelledby="sign-in-heading">
        <header className="sign-in-heading">
          <span className="sign-in-lock"><LockKeyhole size={23} aria-hidden="true" /></span>
          <h1 id="sign-in-heading">Sign in to RollFlow</h1>
        </header>
        {session?.environment === "testing" && <p>Testing · Laptop sample data</p>}
        {session ? (
          <form onSubmit={signIn}>
            <label>Username<input name="username" autoComplete="username" required maxLength={128} /></label>
            <div className="sign-in-password">
              <label htmlFor="rollflow-password">Password</label>
              <div>
                <input id="rollflow-password" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required />
                <button type="button" className="sign-in-reveal" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(!showPassword)}>
                  {showPassword ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
                </button>
              </div>
            </div>
            {error && <p role="alert">{error}</p>}
            <button className="sign-in-submit" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}<ArrowRight size={18} aria-hidden="true" /></button>
          </form>
        ) : <p role={error ? "alert" : "status"}>{error || "Checking session…"}</p>}
        {import.meta.env.MODE === "laptop" && session?.environment === "testing" && import.meta.env.VITE_LAPTOP_OPERATOR_PASSWORD && (
          <aside className="sign-in-help" aria-label="Operator sign-in help">
            <strong>Laptop preview accounts</strong>
            <dl>
              <div><dt>Operator</dt><dd>{import.meta.env.VITE_LAPTOP_OPERATOR_USERNAME || "operator"}</dd></div>
              <div><dt>Password</dt><dd>{import.meta.env.VITE_LAPTOP_OPERATOR_PASSWORD}</dd></div>
              {import.meta.env.VITE_LAPTOP_MANAGEMENT_PASSWORD && (
                <>
                  <div><dt>Management</dt><dd>{import.meta.env.VITE_LAPTOP_MANAGEMENT_USERNAME || "admin"}</dd></div>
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

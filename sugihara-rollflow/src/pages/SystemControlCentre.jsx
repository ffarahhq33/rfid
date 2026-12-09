import React, { useEffect, useState } from "react";
import {
  LayoutDashboard,
  Activity,
  Settings,
  ShieldCheck,
  Server
} from "lucide-react";

import DeviceMonitoring from "../components/DeviceMonitoring";
import InfrastructureMonitoring from "../components/InfrastructureMonitoring";
import StationDiagnostics from "../components/StationDiagnostics";
import TrialReset from "../components/TrialReset";
import AccountManagement from "../components/AccountManagement";
import { Card } from "../components/UI";

const tabs = [
  { id: "overview", name: "Overview", icon: LayoutDashboard },
  { id: "diagnostics", name: "Diagnostics", icon: Activity },
  { id: "infrastructure", name: "Infrastructure", icon: Server },
  { id: "settings", name: "Settings", icon: Settings },
  { id: "admin", name: "Admin", icon: ShieldCheck }
];

function InfoRow({ label, value }) {
  return (
    <div className="control-info-row">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export default function SystemControlCentre({ canManageAccounts }) {
  const [activeTab, setActiveTab] = useState("overview");
  const [selectedStation, setSelectedStation] = useState(2);

  const [dispatchConfig, setDispatchConfig] = useState(null);

  useEffect(() => {
    if (activeTab !== "settings") return;

    let active = true;
    let timer;
    let controller;

    async function refreshConfig() {
      controller = new AbortController();

      const timeout = setTimeout(
        () => controller.abort(), 5000
      );

      try {
        const response = await fetch(
          "/api/station2/detections",
          {
            cache: "no-store",
            signal: controller.signal
          }
        );

        if (!response.ok) {
          throw new Error("Configuration unavailable");
        }

        const data = await response.json();

        if (active) setDispatchConfig(data);
      } catch {
        if (active) setDispatchConfig(null);
      } finally {
        clearTimeout(timeout);

        if (active) {
          timer = setTimeout(refreshConfig, 5000);
        }
      }
    }

    refreshConfig();

    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [activeTab]);

  const dispatchKnown =
    typeof dispatchConfig?.dispatchEnabled === "boolean" &&
    typeof dispatchConfig?.autoDispatchEnabled === "boolean";

  const autoEnabled =
    dispatchKnown &&
    dispatchConfig.dispatchEnabled &&
    dispatchConfig.autoDispatchEnabled;

  function openDiagnostics(station) {
    setSelectedStation(station);
    setActiveTab("diagnostics");
  }

  return (
    <section className="control-centre">

      <header className="control-header">
        <div>
          <h2>System Control Centre</h2>
          <p>
            Device health, RFID diagnostics and system configuration
          </p>
        </div>
      </header>

      <nav className="control-tabs" aria-label="System controls">
        {tabs.map(({ id, name, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={activeTab === id ? "active" : ""}
            aria-pressed={activeTab === id}
            onClick={() => setActiveTab(id)}
          >
            <Icon size={18} />
            <span>{name}</span>
          </button>
        ))}
      </nav>

      <div className="control-content">

        {activeTab === "overview" && (
          <DeviceMonitoring onSelectStation={openDiagnostics} />
        )}

        {activeTab === "diagnostics" && (
          <StationDiagnostics
            selected={selectedStation}
            setSelected={setSelectedStation}
          />
        )}

        {activeTab === "infrastructure" && (
          <InfrastructureMonitoring
            onSelectStation={openDiagnostics}
          />
        )}

        {activeTab === "settings" && (
          <div className="control-settings-grid">
            <Card
              title="System information"
              subtitle="RollFlow operational configuration"
            >
              <InfoRow
                label="System name"
                value="SUGIHARA RollFlow"
              />
              <InfoRow
                label="Database platform"
                value="PostgreSQL"
              />
              <InfoRow
                label="Operational timezone"
                value="Asia/Kuala_Lumpur"
              />
              <InfoRow
                label="Production sites"
                value="Port Klang / Sendayan"
              />
            </Card>

            <Card
              title="Dispatch configuration"
              subtitle="Station 2 — Port Klang"
            >
              <InfoRow
                label="Dispatch workflow"
                value="Automatic RFID"
              />
              <InfoRow
                label="Destination"
                value="Sendayan"
              />
              <InfoRow
                label="Automatic dispatch"
                value={
                  !dispatchKnown ? "Unknown" :
                  autoEnabled ? "Enabled" : "Disabled"
                }
              />
              <InfoRow
                label="RSSI threshold"
                value={
                  Number.isFinite(dispatchConfig?.rssiMin)
                    ? `${dispatchConfig.rssiMin} dBm`
                    : "Unknown"
                }
              />
              <p className="hint">
                Live backend configuration · Read-only
                · Refreshes every 5 seconds.
              </p>
            </Card>
          </div>
        )}

        {activeTab === "admin" && canManageAccounts && <AccountManagement />}
        {activeTab === "admin" && (
          <Card
            title="Administrative operations"
            subtitle="Restricted system maintenance"
          >
            <div className="control-admin-row">
              <div>
                <span className="control-danger-label">Danger zone</span>
                <h3>Trial Reset</h3>
                <p>
                  Deletes roll records, shipments, scan history
                  and tag assignments across stations.
                  This is separate from Station 5 tag release.
                  Password and confirmation are required.
                </p>
              </div>
              <TrialReset />
            </div>
          </Card>
        )}

      </div>
    </section>
  );
}

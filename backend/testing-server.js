const path = require("node:path");
const express = require("express");
const { installAuth } = require("./auth");
const { validateInput, validateCorrection, malaysiaDate, RegistrationError } = require("./station/station0/registration-service");

const app = express();
const port = Number(process.env.ROLLFLOW_TEST_PORT || 5175);
app.use(express.json());
installAuth(app, true);

const now = () => new Date().toISOString();
const sample = (number, status, location) => ({
  roll_id: `TEST-${number}`,
  roll_code: `TEST-${number}`,
  epc: `E2${String(number).padStart(22, "0")}`,
  model_code: "Demo Fabric",
  lot_no: "TEST-LOT",
  length_m: 100 + number,
  storage_location: location,
  status,
  current_station: status === "PK_STORED" ? 1 : null,
  revision: "1",
  registered_at: now(),
});

app.patch("/api/station0/registrations/:rollCode", (req, res, next) => {
  try {
    const input = validateCorrection(req.body);
    const roll = rolls.find((entry) => entry.roll_code === req.params.rollCode);
    if (!roll || roll.status !== "PK_STORED" || roll.revision !== req.body.revision) {
      return res.status(409).json({ message: "This roll changed or left PK Storage. Refresh the list and try again." });
    }
    Object.assign(roll, {
      model_code: input.model, lot_no: input.lot, length_m: input.length,
      storage_location: input.locationCode,
      revision: String(Number(roll.revision) + 1),
    });
    res.sendStatus(204);
  } catch (error) {
    if (!(error instanceof RegistrationError)) return next(error);
    res.status(error.status).json({ message: error.message, code: error.code });
  }
});
const rolls = [
  sample(1, "PK_STORED", "PK-A01"),
  sample(2, "IN_TRANSIT", "PK → SDY"),
  sample(3, "SDY_STORED", "SDY Storage"),
];
const pick = (status) => rolls.filter((roll) => roll.status === status);
const queueRows = (status, label) => pick(status).map((roll) => ({
  id: roll.roll_code, model: roll.model_code, length: roll.length_m,
  location: roll.storage_location, registeredAt: roll.registered_at, status: label,
}));
const success = (data) => ({ success: true, ...data });
const reads = {
  "/status": () => ({ system: "SUGIHARA RollFlow Testing", status: "ONLINE" }),
  "/device-health/status": () => ({ server: "ONLINE", devices: [] }),
  "/trial-reset/status": () => ({ enabled: false }),
  "/station0/status": () => ({ station: 0, status: "ONLINE" }),
  "/station0/reader/latest": () => ({ scan: null }),
  "/station0/registrations": () => ({ rolls }),
  "/station1/inventory": () => {
    return {
      rolls: pick("PK_STORED"),
      stationRolls: pick("IN_TRANSIT").map(({ epc, ...roll }) => ({ ...roll, current_station: 2 })),
    };
  },
  "/station2/queue": () => ({
    queue: { waiting: queueRows("PK_STORED", "Available"), loading: [],
      dispatched: queueRows("IN_TRANSIT", "In Transit") },
  }),
  "/station2/reports/live": () => ({ rolls, events: [] }),
  "/station2/detections": () => ({ tags: [], dispatchEnabled: false, autoDispatchEnabled: false }),
  "/station2/scans": () => ({ rolls: [] }),
  "/station2/reader/status": () => ({ heartbeatOnline: false, readerServiceActive: false, status: "OFFLINE" }),
  "/station2/batches/overview": () => ({ batches: [] }),
  "/station2/monitor/summary": () => ({ alerts: {}, batches: {}, session: null }),
  "/station3/status": () => ({ status: "ONLINE", database: "Laptop sample data", receivingEnabled: false }),
  "/station3/rolls": () => ({ rolls: [...pick("IN_TRANSIT"), ...pick("SDY_STORED")] }),
  "/station3/shipments": () => ({ shipments: [] }),
  "/station4/inventory": () => ({ rolls: pick("SDY_STORED") }),
  "/station5/dashboard-readonly": () => {
    const pending = pick("SDY_STORED").map((roll) => ({ ...roll, assignment_id: roll.roll_id }));
    return {
      active_sdy_tags: pending.length, released_today: 0, released_not_reused: 0,
      pending, released: [], server_time: now(),
    };
  },
};
for (const [route, read] of Object.entries(reads)) {
  app.get(`/api${route}`, (_req, res) => res.json(success(read())));
}
app.post("/api/station0/register", (req, res, next) => {
  try {
    const input = validateInput(req.body);
    if (rolls.some((roll) => roll.epc === input.epc)) {
      return res.status(409).json({ message: "RFID EPC already exists." });
    }
    const roll = {
      ...sample(rolls.length + 1, "PK_STORED", input.locationCode),
      epc: input.epc, model_code: input.model, lot_no: input.lot, length_m: input.length,
      date_of_birth: input.dob || malaysiaDate(),
    };
    rolls.unshift(roll);
    res.status(201).json(success({ roll }));
  } catch (error) {
    if (!(error instanceof RegistrationError)) return next(error);
    res.status(error.status).json({ message: error.message, code: error.code });
  }
});

app.use("/api", (_req, res) => res.status(404).json({ message: "API route not available in testing." }));
app.use(express.static(path.join(__dirname, "../sugihara-rollflow/dist")));
app.listen(port, "127.0.0.1", () => console.log(`RollFlow testing: http://127.0.0.1:${port}`));

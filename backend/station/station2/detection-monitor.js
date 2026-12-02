const crypto = require("crypto");

function attachDetectionMonitor(router) {
  const detections = new Map();
  require("../../trial-reset").onReset(
    () => detections.clear()
  );

  function authorized(req) {
    const expected = process.env.RFID_INGEST_TOKEN || "";
    const supplied = req.get("x-rfid-token") || "";

    if (!expected || !supplied) return false;

    const a = Buffer.from(expected);
    const b = Buffer.from(supplied);

    return a.length === b.length &&
      crypto.timingSafeEqual(a, b);
  }

  router.post("/scan/reader", (req, res, next) => {
    if (!authorized(req) || req.body?.plant !== "PK") {
      return next();
    }

    const epc = String(req.body?.epc || "")
      .trim()
      .toUpperCase();

    if (!/^(?:[A-F0-9]{2}){4,32}$/.test(epc)) {
      return next();
    }

    res.on("finish", () => {
      const code = res.statusCode;

      const status =
        code === 200 ? "ACCEPTED" :
        code === 404 ? "UNKNOWN" :
        code === 409 ? "INELIGIBLE" :
        "ERROR";

      const old = detections.get(epc);
      const now = new Date().toISOString();

      detections.delete(epc);
      detections.set(epc, {
        epc,
        roll_code: null,
        model_code: null,
        rssi: Number.isInteger(req.body?.rssi)
          ? req.body.rssi
          : null,
        status,
        source: "RFID_READER",
        firstSeen: old?.firstSeen || now,
        lastSeen: now,
        reads: (old?.reads || 0) + 1
      });

      while (detections.size > 500) {
        detections.delete(detections.keys().next().value);
      }

      console.log("[RFID MONITOR]", epc, status);
    });

    next();
  });

  router.get("/detections", (req, res) => {
    const tags = [...detections.values()].reverse();

    res.json({
      station: "Station 2",
      total: tags.length,
      accepted: tags.filter(
        t => t.status === "ACCEPTED"
      ).length,
      unknown: tags.filter(
        t => t.status === "UNKNOWN"
      ).length,
      tags,
      dispatchEnabled:
        process.env.STATION2_DISPATCH_ENABLED === "true",
      autoDispatchEnabled:
        process.env.STATION2_AUTO_DISPATCH_ENABLED === "true",
      rssiMin: Number(
        process.env.STATION2_AUTO_RSSI_MIN ?? -50
      ),
      source: "MEMORY"
    });
  });
}

module.exports = { attachDetectionMonitor };

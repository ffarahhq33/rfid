const crypto = require("crypto");

function attachReaderHealth(router) {
  let lastHeartbeat = null;

  function authorized(req) {
    const expected = process.env.RFID_INGEST_TOKEN || "";
    const supplied = req.get("x-rfid-token") || "";

    if (!expected || !supplied) return false;

    const a = Buffer.from(expected);
    const b = Buffer.from(supplied);

    return a.length === b.length &&
      crypto.timingSafeEqual(a, b);
  }

  router.post("/reader/heartbeat", (req, res) => {
    if (!authorized(req)) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized"
      });
    }

    if (
      req.body?.plant !== "PK" ||
      req.body?.station !== 2 ||
      typeof req.body?.service_active !== "boolean"
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid heartbeat"
      });
    }

    lastHeartbeat = {
      receivedAt: new Date().toISOString(),
      serviceActive: req.body.service_active
    };

    res.json({ success: true });
  });

  router.get("/reader/status", (req, res) => {
    const age = lastHeartbeat
      ? Date.now() -
        Date.parse(lastHeartbeat.receivedAt)
      : null;

    const heartbeatRecent =
      age !== null && age >= 0 && age < 30000;

    res.json({
      station: 2,
      heartbeatOnline: heartbeatRecent,
      readerServiceActive: heartbeatRecent
        ? lastHeartbeat.serviceActive
        : false,
      status: !heartbeatRecent
        ? "OFFLINE"
        : lastHeartbeat.serviceActive
          ? "ONLINE"
          : "SERVICE_STOPPED",
      lastHeartbeat: lastHeartbeat?.receivedAt || null,
      secondsSinceHeartbeat: age === null
        ? null
        : Math.floor(age / 1000),
      source: "PI_HEARTBEAT"
    });
  });
}

module.exports = { attachReaderHealth };

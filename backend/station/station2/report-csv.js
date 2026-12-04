const MAX_EXPORT_ROWS = 50000;

function formatMYT(value) {
  if (!value) return "";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) return "";

  return date.toLocaleString("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    hour12: false
  });
}

function escapeCSV(value, type = "text") {
  if (value == null) return '""';

  let text = String(value);

  if (type === "datetime") {
    text = formatMYT(value);
  }

  // Prevent spreadsheet formula injection.
  if (
    type === "text" &&
    (/^\s*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text))
  ) {
    text = "'" + text;
  }

  return '"' + text.replaceAll('"', '""') + '"';
}

const COLUMNS = {
  inventory: [
    ["Roll ID", "id"],
    ["RFID EPC", "epc"],
    ["Model", "model"],
    ["Lot", "lot"],
    ["Length (m)", "length", "number"],
    ["Weight (kg)", "weight", "number"],
    ["Status", "status"],
    ["Station", "station", "number"],
    ["Location", "location"],
    ["Shipment Reference", "shipment_code"],
    ["Registered (MYT)", "registered_at", "datetime"],
    ["Dispatched (MYT)", "dispatched_at", "datetime"],
    ["Last Updated (MYT)", "updated_at", "datetime"],
    ["Completed (MYT)", "completed_at", "datetime"]
  ],

  history: [
    ["Event ID", "event_id"],
    ["Time (MYT)", "event_time", "datetime"],
    ["Roll ID", "roll_id"],
    ["Model", "model"],
    ["Lot", "lot"],
    ["Station", "station_id", "number"],
    ["Event Type", "event_type"],
    ["Movement", "action_label"],
    ["Site", "site"],
    ["Reference", "reference_code"],
    ["Notes", "notes"]
  ],

  shipments: [
    ["Shipment Reference", "shipment_code"],
    ["Roll ID", "roll_id"],
    ["Model", "model"],
    ["Lot", "lot"],
    ["Length (m)", "length", "number"],
    ["Origin", "origin_site"],
    ["Destination", "destination_site"],
    ["Vehicle No", "vehicle_no"],
    ["Dispatched (MYT)", "dispatched_at", "datetime"],
    ["Received (MYT)", "received_at", "datetime"],
    ["Transit Duration (min)", "transit_minutes", "number"],
    ["Reconciliation Status", "reconciliation_status"],
    ["Shipment Status", "shipment_status"],
    ["Receiving Result", "receiving_result"]
  ]
};

function sendReportCSV(res, report, rows) {
  if (rows.length > MAX_EXPORT_ROWS) {
    return res.status(413).json({
      success: false,
      message: "Export exceeds 50000 records. Please narrow your filters."
    });
  }

  const columns = COLUMNS[report];

  if (!columns) {
    throw new Error("Unknown CSV report type");
  }

  const lines = [
    columns.map(([label]) =>
      escapeCSV(label)
    ).join(",")
  ];

  for (const row of rows) {
    lines.push(
      columns.map(([, key, type]) =>
        escapeCSV(row[key], type)
      ).join(",")
    );
  }

  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date()).replaceAll("/", "-");

  res.set({
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition":
      `attachment; filename="rollflow-${report}-${date}.csv"`,
    "Cache-Control": "no-store"
  });

  return res.send("\uFEFF" + lines.join("\r\n"));
}

module.exports = {
  MAX_EXPORT_ROWS,
  sendReportCSV
};

function attachReportRoutes(router, pool) {
  router.get("/reports/live", async (req, res) => {
    try {
      const inventory = await pool.query(`
        SELECT
          r.roll_code AS id,
          ta.epc,
          r.model_code AS model,
          r.lot_no AS lot,
          r.length_m AS length,
          r.status,
          r.current_station AS station,
          COALESCE(sl.location_code, '—') AS location,
          r.registered_at AS registered_at,
          shipment.shipment_code,
          shipment.dispatched_at
        FROM rolls r
        LEFT JOIN storage_locations sl
          ON sl.location_id = r.current_location_id
        LEFT JOIN LATERAL (
          SELECT t.epc
          FROM tag_assignments t
          WHERE t.roll_id = r.roll_id
            AND t.released_at IS NULL
          ORDER BY t.assigned_at DESC
          LIMIT 1
        ) ta ON TRUE
        LEFT JOIN LATERAL (
          SELECT s.shipment_code, s.dispatched_at
          FROM shipment_rolls sr
          JOIN shipments s
            ON s.shipment_id = sr.shipment_id
          WHERE sr.roll_id = r.roll_id
          ORDER BY s.dispatched_at DESC NULLS LAST
          LIMIT 1
        ) shipment ON TRUE
        ORDER BY r.roll_code
        LIMIT 1000
      `);

      // Read actual movement events.
      // JSON conversion tolerates varying timestamp
      // column names without inventing event dates.
      const history = await pool.query(`
        SELECT
          r.roll_code AS roll_id,
          e.event_type,
          e.action_label,
          e.site,
          e.reference_code,
          COALESCE(
            NULLIF(to_jsonb(e)->>'occurred_at', ''),
            NULLIF(to_jsonb(e)->>'created_at', ''),
            NULLIF(to_jsonb(e)->>'event_at', '')
          ) AS event_time
        FROM roll_events e
        JOIN rolls r ON r.roll_id = e.roll_id
        ORDER BY
          COALESCE(
            NULLIF(to_jsonb(e)->>'occurred_at', '')::timestamptz,
            NULLIF(to_jsonb(e)->>'created_at', '')::timestamptz,
            NULLIF(to_jsonb(e)->>'event_at', '')::timestamptz
          ) DESC NULLS LAST,
          e.roll_id DESC
        LIMIT 500
      `);

      const rolls = inventory.rows;

      res.json({
        success: true,
        source: "POSTGRESQL",
        summary: {
          total: rolls.length,
          pkStored: rolls.filter(
            r => r.status === "PK_STORED"
          ).length,
          inTransit: rolls.filter(
            r => r.status === "IN_TRANSIT"
          ).length,
          received: rolls.filter(
            r => ["RECEIVED", "SDY_STORED"].includes(r.status)
          ).length
        },
        rolls,
        events: history.rows
      });

    } catch (error) {
      console.error("[REPORTS LIVE]", error);

      res.status(500).json({
        success: false,
        message: "Unable to load PostgreSQL reports"
      });
    }
  });
}

module.exports = { attachReportRoutes };

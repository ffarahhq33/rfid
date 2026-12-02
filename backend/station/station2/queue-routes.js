function attachQueueRoutes(router, pool) {
  router.get("/queue", async (req, res) => {
    try {
      const waiting = await pool.query(`
        SELECT
          r.roll_code AS id,
          r.model_code AS model,
          r.length_m AS length,
          r.date_of_birth AS dob,
          to_char(
            r.registered_at AT TIME ZONE 'Asia/Kuala_Lumpur',
            'DD Mon YYYY HH24:MI'
          ) AS "registeredAt",
          l.location_code AS location
        FROM rolls r
        JOIN storage_locations l
          ON l.location_id = r.current_location_id
        WHERE r.status = 'PK_STORED'
          AND r.current_station = 1
          AND l.site = 'PK'
          AND l.active = TRUE
          AND NOT EXISTS (
            SELECT 1
            FROM station2_dispatch_batch_rolls br
            JOIN station2_dispatch_batches b
              ON b.batch_id = br.batch_id
            WHERE br.roll_id = r.roll_id
              AND b.status IN ('PREPARING', 'READY')
          )
          AND NOT EXISTS (
            SELECT 1
            FROM shipment_rolls sr
            JOIN shipments s
              ON s.shipment_id = sr.shipment_id
            WHERE sr.roll_id = r.roll_id
              AND s.status IN ('IN_TRANSIT', 'PARTIALLY_RECEIVED')
          )
        ORDER BY r.roll_code
      `);

      const loading = await pool.query(`
        SELECT
          r.roll_code AS id,
          r.model_code AS model,
          r.length_m AS length,
          r.date_of_birth AS dob,
          to_char(
            r.registered_at AT TIME ZONE 'Asia/Kuala_Lumpur',
            'DD Mon YYYY HH24:MI'
          ) AS "registeredAt",
          l.location_code AS location,
          b.batch_id AS batch_id,
          b.status AS batch_status
        FROM station2_dispatch_batch_rolls br
        JOIN station2_dispatch_batches b
          ON b.batch_id = br.batch_id
        JOIN rolls r
          ON r.roll_id = br.roll_id
        LEFT JOIN storage_locations l
          ON l.location_id = r.current_location_id
        WHERE b.status IN ('PREPARING', 'READY')
        ORDER BY br.added_at, r.roll_code
      `);

      const dispatched = await pool.query(`
        SELECT DISTINCT ON (r.roll_id)
          r.roll_code AS id,
          r.model_code AS model,
          r.length_m AS length,
          r.date_of_birth AS dob,
          to_char(
            r.registered_at AT TIME ZONE 'Asia/Kuala_Lumpur',
            'DD Mon YYYY HH24:MI'
          ) AS "registeredAt",
          'PK -> SDY' AS location,
          s.shipment_code,
          to_char(
            s.dispatched_at AT TIME ZONE 'Asia/Kuala_Lumpur',
            'DD Mon YYYY HH24:MI'
          ) AS "dispatchedAt"
        FROM shipment_rolls sr
        JOIN shipments s
          ON s.shipment_id = sr.shipment_id
        JOIN rolls r
          ON r.roll_id = sr.roll_id
        WHERE s.status IN ('IN_TRANSIT', 'PARTIALLY_RECEIVED')
          AND sr.received_at IS NULL
          AND s.origin_site = 'PK'
          AND s.destination_site = 'SDY'
        ORDER BY r.roll_id, s.dispatched_at DESC NULLS LAST
      `);

      const format = (rows, status) =>
        rows.map(row => ({
          ...row,
          length: Number(row.length),
          status
        }));

      const queue = {
        waiting: format(waiting.rows, "Available"),
        loading: format(loading.rows, "Now Loading"),
        dispatched: format(dispatched.rows, "In Transit")
      };

      res.json({
        success: true,
        station: 2,
        source: "POSTGRESQL",
        queue,
        counts: {
          waiting: queue.waiting.length,
          loading: queue.loading.length,
          dispatched: queue.dispatched.length
        },
        dispatchEnabled: false
      });
    } catch (error) {
      console.error("[STATION 2 QUEUE ERROR]", error);
      res.status(500).json({
        success: false,
        message: "Failed to load dispatch queue"
      });
    }
  });
}

module.exports = { attachQueueRoutes };

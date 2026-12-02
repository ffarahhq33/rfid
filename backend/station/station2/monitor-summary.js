function attachMonitorSummary(router, pool) {
  router.get("/monitor/summary", async (req, res) => {
    try {
      const [history, batches, session] = await Promise.all([
        pool.query(`
          SELECT result, COUNT(*)::int AS total
          FROM station2_scan_history
          WHERE scanned_at >= NOW() - INTERVAL '24 hours'
          GROUP BY result
        `),

        pool.query(`
          SELECT
            COUNT(*) FILTER (
              WHERE status = 'PREPARING'
            )::int AS preparing,
            COALESCE(
              SUM(expected_qty) FILTER (
                WHERE status = 'PREPARING'
              ), 0
            )::int AS expected_rolls
          FROM station2_dispatch_batches
        `),

        pool.query(`
          SELECT
            state,
            batch_id,
            updated_at
          FROM station2_scan_session
          WHERE id = 1
        `)
      ]);

      const alerts = Object.fromEntries(
        history.rows.map(row => [
          row.result,
          row.total
        ])
      );

      res.json({
        success: true,
        station: 2,
        source: "POSTGRESQL",
        period: "LAST_24_HOURS",
        alerts,
        batches: batches.rows[0],
        session: session.rows[0] || null,
        dispatchEnabled: false
      });
    } catch (error) {
      console.error(
        "[STATION 2 MONITOR]",
        error.message
      );

      res.status(500).json({
        success: false,
        message: "Monitoring unavailable"
      });
    }
  });
}

module.exports = { attachMonitorSummary };

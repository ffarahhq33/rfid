function attachBatchOverview(router, pool) {
  router.get("/batches/overview", async (req, res) => {
    try {
      const result = await pool.query(`
        SELECT
          b.batch_id,
          b.destination,
          b.vehicle_no,
          b.expected_qty,
          b.status,
          b.created_at,
          COUNT(br.roll_id)::int AS collected_qty
        FROM station2_dispatch_batches b
        LEFT JOIN station2_dispatch_batch_rolls br
          ON br.batch_id = b.batch_id
        WHERE b.status IN ('PREPARING', 'READY')
        GROUP BY b.batch_id
        ORDER BY b.created_at DESC
        LIMIT 20
      `);

      res.json({
        success: true,
        station: 2,
        batches: result.rows.map(batch => ({
          ...batch,
          remaining_qty: batch.expected_qty == null
            ? null
            : Math.max(batch.expected_qty - batch.collected_qty, 0),
          progress_percent: batch.expected_qty == null
            ? null
            : batch.expected_qty > 0
            ? Math.round(
                batch.collected_qty * 100 /
                batch.expected_qty
              )
            : 0
        })),
        dispatchEnabled: false
      });
    } catch (error) {
      console.error("[BATCH OVERVIEW]", error.message);
      res.status(500).json({
        success: false,
        message: "Cannot load batch overview"
      });
    }
  });
}

module.exports = { attachBatchOverview };

const { correctStoredRoll, RegistrationError } = require("./registration-service");

// Station 0 history always shows registered rolls, including later transfers.
// Auth middleware supplied by station0/routes.js.
function registerHistoryRoutes(router, pool, verifyToken) {
  router.get("/registrations", verifyToken, async (req, res) => {
    const rawLimit = Number(req.query.limit ?? 100);
    const limit = Number.isInteger(rawLimit) && rawLimit >= 1
      ? Math.min(rawLimit, 100) : 100;
    try {
      const [result, countResult] = await Promise.all([
        pool.query(`
          SELECT
              r.roll_code AS roll_id,
              r.roll_code,
              ta.epc,
              r.model_code,
              r.lot_no,
              r.length_m,
              r.date_of_birth::text AS date_of_birth,
              r.xmin::text AS revision,
              sl.location_code AS storage_location,
              r.registered_at,
              to_char(
                r.registered_at AT TIME ZONE 'Asia/Kuala_Lumpur',
                'YYYY-MM-DD HH24:MI:SS'
              ) AS registered_at_myt,
              r.current_station,
              r.status
          FROM rolls r
          LEFT JOIN tag_assignments ta
            ON ta.roll_id = r.roll_id
           AND ta.released_at IS NULL
          LEFT JOIN storage_locations sl
            ON sl.location_id = r.current_location_id
          ORDER BY r.roll_id DESC
          LIMIT $1
        `, [limit]),
        pool.query(`SELECT COUNT(*)::int AS total FROM rolls WHERE roll_id IS NOT NULL`)
      ]);
      return res.json({ success: true, rolls: result.rows, total: countResult.rows[0].total });
    } catch (error) {
      console.error('[STATION 0 HISTORY]', error);
      return res.status(500).json({ success: false, message: 'Could not load registration history' });
    }
  });
  router.patch("/registrations/:rollCode", verifyToken, async (req, res, next) => {
    try {
      await correctStoredRoll(pool, req.params.rollCode, req.body);
      res.sendStatus(204);
    } catch (error) {
      if (!(error instanceof RegistrationError)) return next(error);
      res.status(error.status).json({ message: error.message, code: error.code });
    }
  });
}
module.exports = { registerHistoryRoutes };

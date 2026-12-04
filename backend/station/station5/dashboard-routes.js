const express = require("express");

module.exports = function station5DashboardRoutes(pool) {
  const router = express.Router();

  router.get("/dashboard-readonly", async (req, res) => {
    try {
      const result = await pool.query(`
        WITH pending AS (
          SELECT
            a.assignment_id,
            a.epc,
            r.roll_id,
            r.roll_code,
            r.model_code,
            r.lot_no,
            r.length_m,
            r.status,
            r.date_of_birth,
            a.assigned_at,
            r.updated_at
          FROM tag_assignments a
          JOIN rolls r
            ON r.roll_id = a.roll_id
          WHERE a.released_at IS NULL
          AND r.status IN (
            'SDY_RECEIVED',
            'SDY_STORED',
            'ISSUED'
          )
        ),

        released_today AS (
          SELECT
            a.assignment_id,
            a.epc,
            r.roll_code,
            r.model_code,
            r.lot_no,
            r.length_m,
            a.released_at
          FROM tag_assignments a
          JOIN rolls r
            ON r.roll_id = a.roll_id
          WHERE a.released_at IS NOT NULL
          AND (
            a.released_at AT TIME ZONE 'Asia/Kuala_Lumpur'
          )::date = (
            now() AT TIME ZONE 'Asia/Kuala_Lumpur'
          )::date
        ),

        latest_assignments AS (
          SELECT DISTINCT ON (epc)
            epc,
            assignment_id,
            assigned_at,
            released_at
          FROM tag_assignments
          ORDER BY
            epc,
            assigned_at DESC,
            assignment_id DESC
        ),

        released_unused AS (
          SELECT a.epc
          FROM latest_assignments a
          JOIN rfid_tags t ON t.epc = a.epc
          WHERE a.released_at IS NOT NULL
          AND t.tag_status = 'AVAILABLE'
          AND NOT EXISTS (
            SELECT 1
            FROM tag_assignments active
            WHERE active.epc = a.epc
            AND active.released_at IS NULL
          )
        )

        SELECT
          (SELECT COUNT(*)::int FROM pending)
            AS active_sdy_tags,

          (SELECT COUNT(*)::int FROM released_today)
            AS released_today,

          (SELECT COUNT(*)::int FROM released_unused)
            AS released_not_reused,

          COALESCE(
            (
              SELECT json_agg(
                p ORDER BY p.updated_at DESC
              )
              FROM pending p
            ),
            '[]'::json
          ) AS pending,

          COALESCE(
            (
              SELECT json_agg(
                t ORDER BY t.released_at DESC
              )
              FROM released_today t
            ),
            '[]'::json
          ) AS released,

          now() AS server_time
      `);

      res.set("Cache-Control", "no-store");

      return res.json({
        success: true,
        ...result.rows[0]
      });

    } catch (error) {
      console.error(
        "[Station5 Dashboard]",
        error.message
      );

      return res.status(500).json({
        success: false,
        error: "Station 5 dashboard unavailable"
      });
    }
  });

  return router;
};

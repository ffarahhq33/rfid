const {
  MAX_EXPORT_ROWS,
  sendReportCSV
} = require("./report-csv");

function attachReportRoutes(router, pool) {

  router.get("/reports/inventory", async (req, res) => {

    const exportCSV = req.query.format === "csv";

    if (
      req.query.format &&
      !["json", "csv"].includes(req.query.format)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid report format"
      });
    }

    const query = String(req.query.q || "").trim();
    const status = String(req.query.status || "ALL");
    const model = String(req.query.model || "ALL");
    const location = String(req.query.location || "ALL");

    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.pageSize || 15);

    const validStatuses = [
      "ALL",
      "REGISTERED",
      "PK_STORED",
      "IN_TRANSIT",
      "SDY_RECEIVED",
      "SDY_STORED",
      "ISSUED",
      "COMPLETED"
    ];

    if (
      query.length > 200 ||
      model.length > 200 ||
      location.length > 200 ||
      !validStatuses.includes(status) ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 1000000 ||
      ![15, 25, 50].includes(pageSize)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid inventory filters"
      });
    }

    const locationExpression = `
      CASE
        WHEN r.status = 'IN_TRANSIT'
          THEN 'PK → SDY'
        ELSE COALESCE(sl.location_code, '—')
      END
    `;

    const joins = `
      FROM public.rolls r

      LEFT JOIN public.storage_locations sl
        ON sl.location_id = r.current_location_id

      LEFT JOIN public.tag_assignments ta
        ON ta.roll_id = r.roll_id
        AND ta.released_at IS NULL

      LEFT JOIN LATERAL (
        SELECT
          s.shipment_code,
          s.dispatched_at
        FROM public.shipment_rolls sr
        JOIN public.shipments s
          ON s.shipment_id = sr.shipment_id
        WHERE sr.roll_id = r.roll_id
        ORDER BY
          s.dispatched_at DESC NULLS LAST,
          s.shipment_id DESC
        LIMIT 1
      ) shipment ON TRUE
    `;

    const conditions = [];
    const values = [];

    function parameter(value) {
      values.push(value);
      return "$" + values.length;
    }

    if (query) {
      const term = parameter(query);

      conditions.push(`(
        STRPOS(LOWER(r.roll_code),
          LOWER(${term})) > 0

        OR STRPOS(LOWER(COALESCE(ta.epc, '')),
          LOWER(${term})) > 0

        OR STRPOS(LOWER(COALESCE(r.model_code, '')),
          LOWER(${term})) > 0

        OR STRPOS(LOWER(COALESCE(r.lot_no, '')),
          LOWER(${term})) > 0

        OR STRPOS(
          LOWER(COALESCE(shipment.shipment_code, '')),
          LOWER(${term})
        ) > 0

        OR STRPOS(
          LOWER(${locationExpression}),
          LOWER(${term})
        ) > 0
      )`);
    }

    if (status !== "ALL") {
      conditions.push(
        "r.status = " + parameter(status)
      );
    }

    if (model !== "ALL") {
      conditions.push(
        "r.model_code = " + parameter(model)
      );
    }

    if (location !== "ALL") {
      conditions.push(
        "(" + locationExpression + ") = " +
        parameter(location)
      );
    }

    const where = conditions.length
      ? "WHERE " + conditions.join(" AND ")
      : "";

    let client;

    try {
      client = await pool.connect();

      await client.query(
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"
      );

      await client.query(
        "SET LOCAL statement_timeout = '5000ms'"
      );

      const totals = await client.query(`
        SELECT
          status,
          COUNT(*) AS count,
          SUM(length_m) AS total_length
        FROM public.rolls
        GROUP BY status
      `);

      const byStatus = Object.fromEntries(
        totals.rows.map(row => [
          row.status,
          Number(row.count)
        ])
      );

      const total = totals.rows.reduce(
        (sum, row) => sum + Number(row.count),
        0
      );

      const totalLength = totals.rows.reduce(
        (sum, row) => sum + Number(row.total_length),
        0
      );

      const summary = {
        total,
        totalLength,
        registered: byStatus.REGISTERED ?? 0,
        pkStored: byStatus.PK_STORED ?? 0,
        inTransit: byStatus.IN_TRANSIT ?? 0,
        received: byStatus.SDY_RECEIVED ?? 0,
        sdyStored: byStatus.SDY_STORED ?? 0,
        issued: byStatus.ISSUED ?? 0,
        completed: byStatus.COMPLETED ?? 0,
        byStatus
      };

      const modelOptions = await client.query(`
        SELECT DISTINCT model_code AS model
        FROM public.rolls
        WHERE model_code IS NOT NULL
          AND model_code <> ''
        ORDER BY model
      `);

      const locationOptions = await client.query(`
        SELECT DISTINCT
          ${locationExpression} AS location
        FROM public.rolls r
        LEFT JOIN public.storage_locations sl
          ON sl.location_id = r.current_location_id
        ORDER BY location
      `);

      const matching = await client.query(`
        SELECT
          COUNT(*) AS total,
          COALESCE(SUM(r.length_m), 0)
            AS matching_length

        ${joins}
        ${where}
      `, values);

      const matchingTotal =
        Number(matching.rows[0].total);

      const totalPages = Math.max(
        1, Math.ceil(matchingTotal / pageSize)
      );

      const currentPage = Math.min(page, totalPages);
      const offset = (currentPage - 1) * pageSize;

      const inventory = await client.query(`
        SELECT
          r.roll_code AS id,
          ta.epc,
          r.model_code AS model,
          r.lot_no AS lot,
          r.length_m AS length,
          r.weight_kg AS weight,
          r.status,
          r.current_station AS station,
          ${locationExpression} AS location,
          r.registered_at,
          r.updated_at,
          r.completed_at,
          r.date_of_birth,
          shipment.shipment_code,
          shipment.dispatched_at

        ${joins}
        ${where}

        ORDER BY r.roll_code ASC

        LIMIT $${values.length + 1}
        OFFSET $${values.length + 2}

      `, [
        ...values,
        exportCSV ? MAX_EXPORT_ROWS + 1 : pageSize,
        exportCSV ? 0 : offset
      ]);

      await client.query("COMMIT");

      if (exportCSV) {
        return sendReportCSV(
          res,
          "inventory",
          inventory.rows
        );
      }

      res.set("Cache-Control", "no-store");

      res.json({
        success: true,
        source: "POSTGRESQL",

        summary,

        rolls: inventory.rows,

        options: {
          models: modelOptions.rows.map(r => r.model),
          locations: locationOptions.rows.map(
            r => r.location
          )
        },

        pagination: {
          total: matchingTotal,
          page: currentPage,
          pageSize,
          totalPages
        },

        matchingLength: Number(
          matching.rows[0].matching_length
        ),

        filters: {
          q: query,
          status,
          model,
          location
        }
      });

    } catch (error) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }

      console.error(
        "[INVENTORY REPORT]",
        error.message
      );

      res.status(500).json({
        success: false,
        message: "Unable to retrieve inventory report"
      });

    } finally {
      if (client) client.release();
    }
  });



  router.get("/reports/shipments", async (req, res) => {

    const exportCSV = req.query.format === "csv";

    if (
      req.query.format &&
      !["json", "csv"].includes(req.query.format)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid report format"
      });
    }

    const query = String(req.query.q || "").trim();
    const status = String(req.query.status || "ALL");

    const startDate = String(req.query.startDate || "");
    const endDate = String(req.query.endDate || "");

    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.pageSize || 15);

    function validDate(value) {
      if (!value) return true;

      if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) {
        return false;
      }

      const date = new Date(value + "T00:00:00Z");

      return Number.isFinite(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
    }

    if (
      query.length > 200 ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 1000000 ||
      ![15, 25, 50].includes(pageSize) ||
      ![
        "ALL",
        "IN_TRANSIT",
        "RECEIVED",
        "EXCEPTION"
      ].includes(status) ||
      !validDate(startDate) ||
      !validDate(endDate) ||
      (startDate && endDate && startDate > endDate)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid shipment report filters"
      });
    }

    const values = [];

    const conditions = [
      "sr.scanned_out_at IS NOT NULL",
      "s.status <> 'CANCELLED'"
    ];

    function parameter(value) {
      values.push(value);
      return "$" + values.length;
    }

    if (query) {
      const term = parameter(query);

      conditions.push(`(
        STRPOS(LOWER(r.roll_code), LOWER(${term})) > 0
        OR STRPOS(LOWER(r.model_code), LOWER(${term})) > 0
        OR STRPOS(LOWER(r.lot_no), LOWER(${term})) > 0
        OR STRPOS(LOWER(s.shipment_code), LOWER(${term})) > 0
        OR STRPOS(
          LOWER(COALESCE(s.vehicle_no, '')),
          LOWER(${term})
        ) > 0
      )`);
    }

    if (startDate) {
      conditions.push(`
        sr.scanned_out_at >= (
          ${parameter(startDate)}::date::timestamp
          AT TIME ZONE 'Asia/Kuala_Lumpur'
        )
      `);
    }

    if (endDate) {
      conditions.push(`
        sr.scanned_out_at < (
          (${parameter(endDate)}::date + 1)::timestamp
          AT TIME ZONE 'Asia/Kuala_Lumpur'
        )
      `);
    }

    const baseWhere = "WHERE " + conditions.join(" AND ");

    const joins = `
      FROM public.shipment_rolls sr
      JOIN public.shipments s
        ON s.shipment_id = sr.shipment_id
      JOIN public.rolls r
        ON r.roll_id = sr.roll_id
    `;

    const statusConditions = {
      ALL: "TRUE",
      IN_TRANSIT: "sr.received_at IS NULL",
      RECEIVED: "sr.received_at IS NOT NULL",
      EXCEPTION: "sr.receiving_result = 'EXCEPTION'"
    };

    const filteredWhere =
      baseWhere + " AND " + statusConditions[status];

    let client;

    try {
      client = await pool.connect();

      await client.query(
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"
      );

      await client.query(
        "SET LOCAL statement_timeout = '5000ms'"
      );

      const totals = await client.query(`
        SELECT
          COUNT(*) AS dispatched,

          COUNT(*) FILTER (
            WHERE sr.received_at IS NOT NULL
          ) AS received,

          COUNT(*) FILTER (
            WHERE sr.received_at IS NULL
          ) AS outstanding,

          COUNT(*) FILTER (
            WHERE sr.receiving_result = 'EXCEPTION'
          ) AS exceptions,

          COALESCE(SUM(r.length_m), 0)
            AS dispatched_length,

          COALESCE(SUM(r.length_m) FILTER (
            WHERE sr.received_at IS NOT NULL
          ), 0) AS received_length,

          COALESCE(SUM(r.length_m) FILTER (
            WHERE sr.received_at IS NULL
          ), 0) AS outstanding_length

        ${joins}
        ${baseWhere}
      `, values);

      const t = totals.rows[0];

      const dispatched = Number(t.dispatched);
      const received = Number(t.received);

      const summary = {
        dispatched,
        received,
        outstanding: Number(t.outstanding),
        exceptions: Number(t.exceptions),

        dispatchedLength: Number(t.dispatched_length),
        receivedLength: Number(t.received_length),
        outstandingLength: Number(t.outstanding_length),

        receivingRate: dispatched > 0
          ? Number(
              (received / dispatched * 100).toFixed(2)
            )
          : null
      };

      const count = await client.query(`
        SELECT COUNT(*) AS total
        ${joins}
        ${filteredWhere}
      `, values);

      const total = Number(count.rows[0].total);

      const totalPages = Math.max(
        1, Math.ceil(total / pageSize)
      );

      const currentPage = Math.min(page, totalPages);
      const offset = (currentPage - 1) * pageSize;

      const records = await client.query(`
        SELECT
          s.shipment_id,
          s.shipment_code,

          r.roll_code AS roll_id,
          r.model_code AS model,
          r.lot_no AS lot,
          r.length_m AS length,

          s.origin_site,
          s.destination_site,
          s.vehicle_no,

          s.status AS shipment_status,
          r.status AS roll_status,

          sr.scanned_out_at AS dispatched_at,
          sr.received_at,
          sr.receiving_result,

          CASE
            WHEN sr.received_at IS NOT NULL
              THEN 'RECEIVED'
            ELSE 'IN_TRANSIT'
          END AS reconciliation_status,

          CASE
            WHEN sr.received_at IS NOT NULL
            THEN ROUND(
              EXTRACT(EPOCH FROM (
                sr.received_at - sr.scanned_out_at
              )) / 60, 2
            )
            ELSE NULL
          END AS transit_minutes

        ${joins}
        ${filteredWhere}

        ORDER BY
          sr.scanned_out_at DESC,
          s.shipment_id DESC,
          sr.roll_id DESC

        LIMIT $${values.length + 1}
        OFFSET $${values.length + 2}

      `, [
        ...values,
        exportCSV ? MAX_EXPORT_ROWS + 1 : pageSize,
        exportCSV ? 0 : offset
      ]);

      await client.query("COMMIT");

      if (exportCSV) {
        return sendReportCSV(
          res,
          "shipments",
          records.rows
        );
      }

      res.set("Cache-Control", "no-store");

      res.json({
        success: true,
        source: "POSTGRESQL",

        summary,

        shipments: records.rows,

        pagination: {
          total,
          page: currentPage,
          pageSize,
          totalPages
        },

        filters: {
          q: query,
          status,
          startDate,
          endDate
        }
      });

    } catch (error) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }

      console.error(
        "[SHIPMENT REPORT]",
        error.message
      );

      res.status(500).json({
        success: false,
        message: "Unable to retrieve shipment report"
      });

    } finally {
      if (client) client.release();
    }
  });



  router.get("/reports/history", async (req, res) => {

    const exportCSV = req.query.format === "csv";

    if (
      req.query.format &&
      !["json", "csv"].includes(req.query.format)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid report format"
      });
    }

    const query = String(req.query.q || "").trim();
    const station = String(req.query.station || "ALL");
    const startDate = String(req.query.startDate || "");
    const endDate = String(req.query.endDate || "");

    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.pageSize || 15);

    function validDate(value) {
      if (!value) return true;

      if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) {
        return false;
      }

      const date = new Date(value + "T00:00:00Z");

      return Number.isFinite(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
    }

    if (
      query.length > 200 ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 1000000 ||
      ![15, 25, 50].includes(pageSize) ||
      !["ALL", "0", "1", "2", "3", "4", "5"].includes(station) ||
      !validDate(startDate) ||
      !validDate(endDate) ||
      (startDate && endDate && startDate > endDate)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid report filters"
      });
    }

    const conditions = [];
    const values = [];

    function parameter(value) {
      values.push(value);
      return "$" + values.length;
    }

    if (query) {
      const term = parameter(query);

      conditions.push(`(
        STRPOS(LOWER(r.roll_code), LOWER(${term})) > 0
        OR STRPOS(LOWER(r.model_code), LOWER(${term})) > 0
        OR STRPOS(LOWER(COALESCE(e.event_type, '')),
          LOWER(${term})) > 0
        OR STRPOS(LOWER(COALESCE(e.action_label, '')),
          LOWER(${term})) > 0
        OR STRPOS(LOWER(COALESCE(e.reference_code, '')),
          LOWER(${term})) > 0
      )`);
    }

    if (station !== "ALL") {
      conditions.push(
        "e.station_id = " + parameter(Number(station))
      );
    }

    if (startDate) {
      conditions.push(`
        e.occurred_at >= (
          ${parameter(startDate)}::date::timestamp
          AT TIME ZONE 'Asia/Kuala_Lumpur'
        )
      `);
    }

    if (endDate) {
      conditions.push(`
        e.occurred_at < (
          (${parameter(endDate)}::date + 1)::timestamp
          AT TIME ZONE 'Asia/Kuala_Lumpur'
        )
      `);
    }

    const where = conditions.length
      ? "WHERE " + conditions.join(" AND ")
      : "";

    let client;

    try {
      client = await pool.connect();

      await client.query(
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"
      );

      await client.query(
        "SET LOCAL statement_timeout = '5000ms'"
      );

      const count = await client.query(`
        SELECT COUNT(*) AS total
        FROM public.roll_events e
        JOIN public.rolls r
          ON r.roll_id = e.roll_id
        ${where}
      `, values);

      const total = Number(count.rows[0].total);

      const totalPages = Math.max(
        1, Math.ceil(total / pageSize)
      );

      const currentPage = Math.min(page, totalPages);
      const offset = (currentPage - 1) * pageSize;

      const records = await client.query(`
        SELECT
          e.event_id,
          r.roll_code AS roll_id,
          r.model_code AS model,
          r.lot_no AS lot,
          e.station_id,
          e.event_type,
          e.action_label,
          e.site,
          e.reference_code,
          e.notes,
          e.occurred_at AS event_time
        FROM public.roll_events e
        JOIN public.rolls r
          ON r.roll_id = e.roll_id
        ${where}
        ORDER BY
          e.occurred_at DESC,
          e.event_id DESC
        LIMIT $${values.length + 1}
        OFFSET $${values.length + 2}
      `, [
        ...values,
        exportCSV ? MAX_EXPORT_ROWS + 1 : pageSize,
        exportCSV ? 0 : offset
      ]);

      await client.query("COMMIT");

      if (exportCSV) {
        return sendReportCSV(
          res,
          "history",
          records.rows
        );
      }

      res.set("Cache-Control", "no-store");

      res.json({
        success: true,
        source: "POSTGRESQL",
        events: records.rows,
        pagination: {
          total,
          page: currentPage,
          pageSize,
          totalPages
        },
        filters: {
          q: query,
          station,
          startDate,
          endDate
        }
      });

    } catch (error) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }

      console.error(
        "[MOVEMENT HISTORY]",
        error.message
      );

      res.status(500).json({
        success: false,
        message: "Unable to retrieve movement history"
      });

    } finally {
      if (client) client.release();
    }
  });



  router.get("/reports/roll/:rollCode", async (req, res) => {
    const rollCode = req.params.rollCode;

    if (!rollCode || rollCode.length > 60) {
      return res.status(400).json({
        success: false,
        message: "Invalid roll ID"
      });
    }

    let client;

    try {
      client = await pool.connect();

      await client.query(
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"
      );

      await client.query(
        "SET LOCAL statement_timeout = '5000ms'"
      );

      const inventory = await client.query(`
        SELECT
          r.roll_id,
          r.roll_code AS id,
          r.model_code AS model,
          r.lot_no AS lot,
          r.length_m AS length,
          r.weight_kg AS weight,
          r.date_of_birth,
          r.status,
          r.current_station AS station,
          sl.location_code AS location,
          r.registered_at,
          r.updated_at,
          r.completed_at
        FROM public.rolls r
        LEFT JOIN public.storage_locations sl
          ON sl.location_id = r.current_location_id
        WHERE r.roll_code = $1
      `, [rollCode]);

      if (!inventory.rows.length) {
        await client.query("ROLLBACK");

        return res.status(404).json({
          success: false,
          message: "Roll not found"
        });
      }

      const roll = inventory.rows[0];

      const history = await client.query(`
        SELECT
          event_id,
          station_id,
          event_type,
          action_label,
          site,
          reference_code,
          notes,
          occurred_at AS event_time
        FROM public.roll_events
        WHERE roll_id = $1
        ORDER BY occurred_at ASC, event_id ASC
      `, [roll.roll_id]);

      const assignments = await client.query(`
        SELECT
          assignment_id,
          epc,
          assigned_at,
          released_at
        FROM public.tag_assignments
        WHERE roll_id = $1
        ORDER BY assigned_at DESC, assignment_id DESC
      `, [roll.roll_id]);

      const shipments = await client.query(`
        SELECT
          s.shipment_code,
          s.origin_site,
          s.destination_site,
          s.vehicle_no,
          s.status,
          s.dispatched_at,
          sr.scanned_out_at,
          sr.received_at,
          sr.receiving_result
        FROM public.shipment_rolls sr
        JOIN public.shipments s
          ON s.shipment_id = sr.shipment_id
        WHERE sr.roll_id = $1
        ORDER BY
          s.created_at DESC,
          s.shipment_id DESC
      `, [roll.roll_id]);

      await client.query("COMMIT");

      const activeTag = assignments.rows.find(
        a => a.released_at === null
      );

      res.set("Cache-Control", "no-store");

      res.json({
        success: true,
        source: "POSTGRESQL",

        roll: {
          ...roll,
          epc: activeTag?.epc ?? null
        },

        events: history.rows.map(event => ({
          ...event,
          roll_id: roll.id
        })),

        assignments: assignments.rows,
        shipments: shipments.rows
      });

    } catch (error) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }

      console.error(
        "[ROLL TRACEABILITY]",
        error.message
      );

      res.status(500).json({
        success: false,
        message: "Unable to retrieve roll history"
      });

    } finally {
      if (client) client.release();
    }
  });


  router.get("/reports/live", async (req, res) => {
    try {
      const inventory = await pool.query(`
        SELECT
          r.roll_code AS id,
          ta.epc,
          r.model_code AS model,
          r.lot_no AS lot,
          r.length_m AS length,
          r.weight_kg AS weight,
          r.updated_at,
          r.completed_at,
          r.date_of_birth,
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
          e.event_id,
          e.station_id,
          e.notes,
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

      const totals = await pool.query(`
        SELECT
          status,
          COUNT(*)::int AS count,
          SUM(length_m) AS total_length
        FROM public.rolls
        GROUP BY status
      `);

      const byStatus = Object.fromEntries(
        totals.rows.map(row => [
          row.status,
          row.count
        ])
      );

      const total = totals.rows.reduce(
        (sum, row) => sum + row.count,
        0
      );

      const totalLength = totals.rows.reduce(
        (sum, row) => sum + Number(row.total_length),
        0
      );

      const eventCount = await pool.query(`
        SELECT COUNT(*)::int AS total
        FROM public.roll_events e
        JOIN public.rolls r
          ON r.roll_id = e.roll_id
      `);

      res.json({
        success: true,
        source: "POSTGRESQL",
        summary: {
          total,
          totalLength,
          registered: byStatus.REGISTERED ?? 0,
          pkStored: byStatus.PK_STORED ?? 0,
          inTransit: byStatus.IN_TRANSIT ?? 0,
          received: byStatus.SDY_RECEIVED ?? 0,
          sdyStored: byStatus.SDY_STORED ?? 0,
          issued: byStatus.ISSUED ?? 0,
          completed: byStatus.COMPLETED ?? 0,
          byStatus
        },

        limits: {
          inventoryLimit: 1000,
          inventoryReturned: rolls.length,
          inventoryTotal: total,
          inventoryTruncated: total > rolls.length,

          eventLimit: 500,
          eventsReturned: history.rows.length,
          eventsTotal: eventCount.rows[0].total,
          eventsTruncated:
            eventCount.rows[0].total > history.rows.length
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

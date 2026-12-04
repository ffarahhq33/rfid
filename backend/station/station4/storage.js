const pool = require("../../config/db");

const REFRESH_MS = 3000;

async function storeReceivedRolls() {
  return pool.query(`
    WITH storage AS (
      SELECT location_id, location_code
      FROM public.storage_locations
      WHERE location_code = 'SDY-ROLL'
        AND site = 'SDY'
        AND active = TRUE
    ),
    moved AS (
      UPDATE public.rolls r
      SET
        current_station = 4,
        status = 'SDY_STORED',
        current_location_id = storage.location_id,
        updated_at = NOW()
      FROM storage
      WHERE r.current_station = 3
        AND r.status = 'SDY_RECEIVED'
      RETURNING
        r.roll_id,
        r.updated_at,
        storage.location_code
    )
    INSERT INTO public.roll_events (
      roll_id,
      station_id,
      event_type,
      action_label,
      site,
      notes,
      occurred_at
    )
    SELECT
      roll_id,
      4,
      'SDY_STORAGE_AUTO_ASSIGNED',
      'Roll automatically assigned to SDY storage',
      'SDY',
      'Storage location: ' || location_code,
      updated_at
    FROM moved
  `);
}

function startStorageWorker() {
  async function processReceipts() {
    try {
      const result = await storeReceivedRolls();

      if (result.rowCount > 0) {
        console.log(
          `[STATION 4 STORAGE] ${result.rowCount} roll(s) automatically stored`
        );
      }

    } catch (error) {
      console.error(
        "[STATION 4 STORAGE]",
        error.message
      );

    } finally {
      setTimeout(
        processReceipts,
        REFRESH_MS
      ).unref();
    }
  }

  void processReceipts();
}

module.exports = { startStorageWorker };

const pool = require("../../config/db");

const REFRESH_MS = 3000;

async function storeReceivedRolls() {
  return pool.query(`
    UPDATE rolls
    SET current_station = '4', status = 'At SDY Storage', updated_at = NOW()
    WHERE current_station::text = '3' AND status = 'SDY_RECEIVED'
  `);
}

function startStorageWorker() {
  async function processReceipts() {
    try {
      await storeReceivedRolls();
    } catch (error) {
      console.error("[STATION 4 STORAGE]", error.message);
    } finally {
      setTimeout(processReceipts, REFRESH_MS).unref();
    }
  }

  void processReceipts();
}

module.exports = { startStorageWorker };

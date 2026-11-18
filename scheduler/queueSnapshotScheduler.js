const cron = require('node-cron');
const { query } = require('../config/database');
const mikrotikService = require('../services/mikrotikService');
const logger = require('../utils/logger');

async function takeQueueSnapshot() {
  try {
    const queues = await mikrotikService.getSimpleQueues();
    if (!queues || !queues.length) {
      logger.warn('[QueueSnapshot] no queues');
      return 0;
    }
    let count = 0;
    for (const q of queues) {
      const raw = (q.name || '').replace(/<pppoe-|\>/g, '');
      const name = raw.replace(/-\d+$/, ''); // normalize ridhoi-jl.blambangan-1 -> ridhoi-jl.blambangan
      if (!name) continue;
      const [d, u] = (q.bytes || '0/0').split('/').map(v => parseInt(v, 10) || 0);
      const total = d + u;
      // Pakai WIB date: CURRENT_DATE di DB = UTC, jadi pakai NOW() AT TIME ZONE 'Asia/Jakarta'
      await query(
        `INSERT INTO queue_daily_snapshot (username_dial, total_bytes, down_bytes, up_bytes, snapshot_date)
         VALUES ($1,$2,$3,$4, (NOW() AT TIME ZONE 'Asia/Jakarta')::date)
         ON CONFLICT (username_dial, snapshot_date) DO UPDATE SET total_bytes=$2, down_bytes=$3, up_bytes=$4`,
        [name, total, d, u]
      );
      count++;
    }
    logger.info(`[QueueSnapshot] saved ${count} snapshots WIB ${(new Date()).toLocaleDateString('id-ID',{timeZone:'Asia/Jakarta'})}`);
    return count;
  } catch (e) {
    logger.error('[QueueSnapshot] fail ' + e.message);
    return 0;
  }
}

function initializeQueueSnapshotScheduler() {
  // Tiap hari 00:05 WIB snapshot
  cron.schedule('5 0 * * *', async () => {
    await takeQueueSnapshot();
  }, { timezone: 'Asia/Jakarta' });
  logger.info('[QueueSnapshot] Scheduler 00:05 WIB daily');
  // Ambil snapshot pertama setelah boot (delay 30s)
  setTimeout(() => takeQueueSnapshot().catch(()=>{}), 30000);
}

module.exports = { initializeQueueSnapshotScheduler, takeQueueSnapshot };

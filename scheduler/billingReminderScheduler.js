const cron = require('node-cron');
const { query } = require('../config/database');
const logger = require('../utils/logger');
const { DateTime } = require('luxon');
const { buildExpiredNotificationMessage, buildWaLink } = require('../utils/billingTemplates');

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

async function sendTelegram(text) {
  if (!BOT_TOKEN || !CHAT_ID) {
    logger.warn('[BillingReminder] TELEGRAM not configured, skip');
    return;
  }
  try {
    const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: CHAT_ID, text })
    });
    const j = await r.json();
    if (!j.ok) logger.warn('[BillingReminder] telegram fail ' + JSON.stringify(j));
    else logger.info('[BillingReminder] telegram sent');
  } catch (e) {
    logger.error('[BillingReminder] telegram error ' + e.message);
  }
}

async function checkBillingReminders() {
  const now = DateTime.now().setZone('Asia/Jakarta');
  const today = now.toFormat('yyyy-MM-dd');
  logger.info(`[BillingReminder] check ${today} WIB`);

  // Ambil H-3, H-1, dan Expired hari ini sekaligus
  const h3 = await query(
    `SELECT username_dial, name, phone, expired_date, price, package FROM users WHERE user_status='Active' AND expired_date = CURRENT_DATE + INTERVAL '3 days' ORDER BY expired_date`
  );
  const h1 = await query(
    `SELECT username_dial, name, phone, expired_date, price, package FROM users WHERE user_status='Active' AND expired_date = CURRENT_DATE + INTERVAL '1 day' ORDER BY expired_date`
  );
  const expired = await query(
    `SELECT username_dial, name, phone, expired_date, price, package FROM users WHERE user_status='Active' AND expired_date = CURRENT_DATE ORDER BY name`
  );

  // Kirim rekap Telegram dengan link WA 1-klik (GRATIS - tanpa API berbayar)
  // H-3
  for (const u of h3.rows) {
    const msg = buildExpiredNotificationMessage(u);
    const waLink = buildWaLink(u.phone, msg);
    const text = `Tagihan H-3 \u23F0\n${u.name} (${u.username_dial}) - ${u.package} Rp${Number(u.price).toLocaleString('id-ID')} - jatuh tempo ${u.expired_date.toISOString().slice(0,10)}\nHP: ${u.phone}\nKirim WA: ${waLink}`;
    await sendTelegram(text);
  }
  if (h3.rows.length) logger.info(`[BillingReminder] H-3 sent ${h3.rows.length}`);

  // H-1
  for (const u of h1.rows) {
    const msg = buildExpiredNotificationMessage(u);
    const waLink = buildWaLink(u.phone, msg);
    const text = `Tagihan H-1 \u26A0\uFE0F\n${u.name} (${u.username_dial}) - ${u.package} Rp${Number(u.price).toLocaleString('id-ID')} - jatuh tempo besok ${u.expired_date.toISOString().slice(0,10)}\nHP: ${u.phone}\nKirim WA: ${waLink}`;
    await sendTelegram(text);
  }
  if (h1.rows.length) logger.info(`[BillingReminder] H-1 sent ${h1.rows.length}`);

  // Expired today
  for (const u of expired.rows) {
    const msg = buildExpiredNotificationMessage(u);
    const waLink = buildWaLink(u.phone, msg);
    const text = `Jatuh Tempo Hari Ini \uD83D\uDCC5 ${today}\n${u.name} (${u.username_dial}) exp ${u.expired_date.toISOString().slice(0,10)} - ${u.package} Rp${Number(u.price).toLocaleString('id-ID')}\nHP: ${u.phone}\nKirim WA: ${waLink}\nAkan diisolir besok 00:30 jika belum bayar.`;
    await sendTelegram(text);
  }
  if (expired.rows.length) logger.info(`[BillingReminder] expiredToday sent ${expired.rows.length}`);

  return { h3: h3.rows.length, h1: h1.rows.length, expiredToday: expired.rows.length };
}

function initializeBillingReminderScheduler() {
  cron.schedule('0 9 * * *', async () => {
    try { await checkBillingReminders(); } catch(e){ logger.error('[BillingReminder] cron fail '+e.message); }
  }, { timezone: 'Asia/Jakarta' });
  logger.info('[BillingReminder] Scheduler initialized - daily 09:00 WIB H-3/H-1 + expired (WA 1-klik gratis, tanpa API berbayar)');
}

module.exports = { initializeBillingReminderScheduler, checkBillingReminders, sendTelegram };

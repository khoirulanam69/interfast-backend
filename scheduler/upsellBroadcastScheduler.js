const cron = require('node-cron');
const { query } = require('../config/database');
const logger = require('../utils/logger');
const { buildUpsellMessage } = require('../utils/upsellTemplates');

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

async function sendTelegram(text) {
  if (!BOT_TOKEN || !CHAT_ID) {
    logger.warn('[UpsellBroadcast] TELEGRAM not configured');
    return false;
  }
  try {
    const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: CHAT_ID, text, parse_mode: 'Markdown' }),
    });
    const j = await r.json();
    if (!j.ok) {
      logger.warn('[UpsellBroadcast] telegram fail ' + JSON.stringify(j));
      // retry without markdown
      const r2 = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: CHAT_ID, text }),
      });
      const j2 = await r2.json();
      return !!j2.ok;
    }
    return true;
  } catch (e) {
    logger.error('[UpsellBroadcast] telegram error ' + e.message);
    // retry plain
    try {
      const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: CHAT_ID, text }),
      });
      const j = await r.json();
      return !!j.ok;
    } catch (_) { return false; }
  }
}

async function getUpsellCandidatesFromDB() {
  // Reuse logic dari /api/mikrotik/upsell-candidates tapi tanpa hit MikroTik (pakai snapshot)
  // Hitung pemakaian per siklus langganan: expired-30d s/d expired
  const perUser = await query(`
    SELECT u.id, u.username_dial, u.name, u.package, u.phone, u.expired_date,
           GREATEST(u.installation_date::date, (u.expired_date::date - INTERVAL '30 days')) as period_start,
           (u.expired_date::date) as period_end,
           (SELECT total_bytes FROM queue_daily_snapshot q WHERE q.username_dial = u.username_dial ORDER BY q.snapshot_date DESC LIMIT 1) as latest_bytes,
           (SELECT total_bytes FROM queue_daily_snapshot q WHERE q.username_dial = u.username_dial AND q.snapshot_date >= GREATEST(u.installation_date::date, (u.expired_date::date - INTERVAL '30 days')) ORDER BY q.snapshot_date ASC LIMIT 1) as baseline_bytes
    FROM users u WHERE u.user_status='Active' ORDER BY u.username_dial
  `);
  const candidates = [];
  for (const r of perUser.rows) {
    const latest = r.latest_bytes ? parseInt(r.latest_bytes, 10) : 0;
    const baseline = r.baseline_bytes ? parseInt(r.baseline_bytes, 10) : null;
    let monthly = 0;
    if (latest === 0) monthly = 0;
    else if (baseline === null) monthly = latest;
    else monthly = Math.max(0, latest - baseline);
    // ambil total lifetime dari latest atau 0 (snapshot harian)
    const totalGB = (latest / (1024 ** 3)).toFixed(1);
    const monthlyGB = (monthly / (1024 ** 3)).toFixed(1);
    const isHeavy = monthly > 100 * 1024 ** 3;
    const periodStart = r.period_start ? new Date(r.period_start).toISOString().slice(0, 10) : null;
    const periodEnd = r.period_end ? new Date(r.period_end).toISOString().slice(0, 10) : null;
    candidates.push({
      id: r.id,
      username_dial: r.username_dial,
      name: r.name,
      package: r.package,
      phone: r.phone,
      expired_date: r.expired_date,
      monthlyGB,
      totalGB,
      monthlyBytes: monthly,
      isHeavy,
      periodStart,
      periodEnd,
    });
  }
  candidates.sort((a, b) => parseFloat(b.monthlyGB) - parseFloat(a.monthlyGB));
  return candidates;
}

async function runUpsellBroadcast(dryRun = false) {
  const candidates = await getUpsellCandidatesFromDB();
  const heavyStarter = candidates.filter(c => c.isHeavy && (c.package || '').toLowerCase() === 'starter');
  const totalExtra = heavyStarter.length * 40000;

  if (!heavyStarter.length) {
    logger.info('[UpsellBroadcast] tidak ada heavy Starter siklus ini');
    if (!dryRun) await sendTelegram(`📊 *Upsell Mingguan* — ${new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' })}\nTidak ada kandidat Heavy (>100GB/siklus) Starter minggu ini.\nSnapshot: ${candidates.length} active.`);
    return { sent: 0, candidates: candidates.length, heavy: 0, totalExtra: 0, dryRun, preview: heavyStarter };
  }

  // Telegram rekap untuk admin (kamu) — list WA tinggal forward
  let rekap = `📈 *Broadcast Upsell Mingguan* — ${new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long' })} 10:00 WIB\n`;
  rekap += `Siklus 30 hari (reset saat expired). Heavy = >100GB/siklus\n\n`;
  rekap += `Kandidat Heavy Starter: *${heavyStarter.length}* orang — potensi *+Rp ${totalExtra.toLocaleString('id-ID')}/bulan* (Pro 140k - Starter 100k)\n\n`;
  heavyStarter.slice(0, 10).forEach((c, i) => {
    rekap += `${i + 1}. *${c.name}* (${c.username_dial})\n`;
    rekap += `   Siklus: *${c.monthlyGB} GB* (${c.periodStart?.slice(5)}→${c.periodEnd?.slice(5)}) | Total ${c.totalGB} GB\n`;
    rekap += `   WA: ${c.phone} → [Klik WA](https://wa.me/${String(c.phone).replace(/\D/g,'')})\n`;
  });
  if (heavyStarter.length > 10) rekap += `\n...dan ${heavyStarter.length - 10} lagi. Buka Upsell di dashboard untuk lengkap.\n`;
  rekap += `\n*Template WA (tinggal copy-forward):*\n`;
  // Tampilkan 2 contoh template penuh
  for (const c of heavyStarter.slice(0, 2)) {
    rekap += `\n— Untuk ${c.name} —\n${buildUpsellMessage(c)}\n`;
  }
  rekap += `\nBuka interfast-management.mkaindo.com → Upsell untuk 1-klik upgrade Pro/Gamers.`;

  // Telegram punya limit 4096 char, split jika perlu
  const chunks = [];
  for (let i = 0; i < rekap.length; i += 3800) chunks.push(rekap.slice(i, i + 3800));

  if (dryRun) {
    return { sent: 0, candidates: candidates.length, heavy: heavyStarter.length, totalExtra, dryRun: true, preview: heavyStarter.slice(0, 5), rekapPreview: chunks[0]?.slice(0, 1000) };
  }

  let sent = 0;
  for (const chunk of chunks) {
    const ok = await sendTelegram(chunk);
    if (ok) sent++;
    if (chunks.length > 1) await new Promise(r => setTimeout(r, 800));
  }
  logger.info(`[UpsellBroadcast] sent ${sent}/${chunks.length} chunks, heavy ${heavyStarter.length}`);
  return { sent, chunks: chunks.length, candidates: candidates.length, heavy: heavyStarter.length, totalExtra, dryRun: false };
}

function initializeUpsellBroadcastScheduler() {
  // Senin 10:00 WIB
  cron.schedule('0 10 * * 1', async () => {
    try {
      await runUpsellBroadcast(false);
    } catch (e) {
      logger.error('[UpsellBroadcast] cron fail ' + e.message);
    }
  }, { timezone: 'Asia/Jakarta' });
  logger.info('[UpsellBroadcast] Scheduler Senin 10:00 WIB');
}

module.exports = { initializeUpsellBroadcastScheduler, runUpsellBroadcast, getUpsellCandidatesFromDB, buildUpsellMessage };

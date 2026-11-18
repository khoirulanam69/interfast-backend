const express = require('express');
const router = express.Router();
const mikrotikController = require('../controllers/mikrotikController');
const { validateRequest } = require('../middleware/validation');
const { userStatusSchema, credentialsSchema, secretSchema, queueSchema } = require('../schemas/mikrotik');

// Connection and system routes
router.get('/test-connection', mikrotikController.testConnection);
router.get('/system/identity', mikrotikController.getSystemIdentity);
router.get('/system/resource', mikrotikController.getSystemResource);
router.get('/system/clock', mikrotikController.getSystemClock);
router.post('/system/reboot', mikrotikController.rebootSystem);

// User management routes
router.post('/user/update-status', validateRequest(userStatusSchema), mikrotikController.updateUserStatus);
router.post('/user/regenerate-credentials', validateRequest(credentialsSchema), mikrotikController.regenerateUserCredentials);
router.post('/user/create-secret', validateRequest(secretSchema), mikrotikController.createPPPSecret);
router.delete('/user/:username', mikrotikController.removeUser);

// Interface management routes
router.get('/interfaces', mikrotikController.getInterfaces);
router.get('/interfaces/:name', mikrotikController.getInterfaceDetails);
router.post('/interfaces/:name/enable', mikrotikController.enableInterface);
router.post('/interfaces/:name/disable', mikrotikController.disableInterface);

// PPP management routes
router.get('/ppp/secrets', mikrotikController.getPPPSecrets);
router.get('/ppp/active', mikrotikController.getActivePPPConnections);
router.get('/ppp/profiles', mikrotikController.getPPPProfiles);
router.post('/ppp/secret', validateRequest(secretSchema), mikrotikController.createPPPSecret);
router.put('/ppp/secret/:name', mikrotikController.updatePPPSecret);
router.delete('/ppp/secret/:name', mikrotikController.deletePPPSecret);
router.delete('/ppp/active/:username', mikrotikController.disconnectPPPUser);
// Legacy compat: frontend calls DELETE /ppp/secret/:id with .id
router.delete('/ppp/secret-id/:id', mikrotikController.deletePPPSecret);

// Wireless management routes
router.get('/wireless/interfaces', mikrotikController.getWirelessInterfaces);
router.get('/wireless/security-profiles', mikrotikController.getWirelessSecurityProfiles);
router.get('/wireless/registration-table', mikrotikController.getWirelessRegistrationTable);
router.post('/wireless/scan/:interface', mikrotikController.scanWireless);
router.post('/wireless/:interface/enable', mikrotikController.enableWireless);
router.post('/wireless/:interface/disable', mikrotikController.disableWireless);

// IP management routes
router.get('/ip/addresses', mikrotikController.getIPAddresses);
router.post('/ip/addresses', mikrotikController.addIPAddress);
router.get('/ip/routes', mikrotikController.getRoutes);
router.get('/ip/dns', mikrotikController.getDNSSettings);
router.get('/ip/dhcp-server', mikrotikController.getDHCPServers);
router.get('/ip/firewall/rules', mikrotikController.getFirewallRules);

// Queue management routes
router.get('/queue/simple', mikrotikController.getSimpleQueues);
router.get('/queue/tree', mikrotikController.getQueueTree);
router.post('/queue/simple', validateRequest(queueSchema), mikrotikController.createSimpleQueue);
router.put('/queue/simple/:id', mikrotikController.updateSimpleQueue);
router.delete('/queue/simple/:id', mikrotikController.deleteSimpleQueue);

// Monitoring routes
router.get('/monitor/traffic/:interface', mikrotikController.monitorInterfaceTraffic);
router.get('/monitor/resource', mikrotikController.monitorSystemResource);
router.get('/log', mikrotikController.getSystemLog);

// Legacy frontend compat aliases (old API_CONFIG references /queues, /monitoring etc.)
router.get('/queues', mikrotikController.getSimpleQueues);
router.get('/monitoring', mikrotikController.monitorSystemResource);
router.get('/wireless', mikrotikController.getWirelessInterfaces);


router.get('/upsell-candidates', async (req, res) => {
  try {
    const mikrotikService = require('../services/mikrotikService');
    const db = require('../config/database');
    // Ambil queue simple dari MikroTik
    const queues = await mikrotikService.getSimpleQueues().catch(()=>[]);
    // Ambil users dari DB untuk join paket
    const usersRes = await db.query(`SELECT id, username_dial, name, package, phone FROM users WHERE user_status='Active'`);
    const users = usersRes.rows;
    // Map queue bytes per user (lifetime) - normalize -1 suffix (MikroTik auto-suffix duplicate)
    const map = {};
    for (const q of queues) {
      const rawName = (q.name||'').replace(/<pppoe-|\>/g,'');
      const name = rawName.replace(/-\d+$/, '');
      const max = q['max-limit']||'';
      const bytes = q.bytes||'0/0';
      const parts = bytes.split('/');
      const down = parseInt(parts[0]||'0',10);
      const up = parseInt(parts[1]||'0',10);
      const total = down + up;
      map[name] = { name, rawName, maxLimit: max, bytes, total, down, up, raw: q };
      if (rawName !== name) map[rawName] = map[name];
    }
    // Hitung pemakaian per SIKLUS LANGGANAN: reset saat habis masa aktif
    // periode = expired_date - 30 hari  s/d  expired_date (siklus berjalan)
    // baseline = snapshot pertama >= periode_start, latest = snapshot terbaru
    let usageMap = {};
    let periodInfoMap = {};
    try {
      const perUser = await db.query(`
        SELECT u.username_dial,
               u.expired_date,
               GREATEST(u.installation_date::date, (u.expired_date::date - INTERVAL '30 days')) as period_start,
               (u.expired_date::date) as period_end,
               (SELECT total_bytes FROM queue_daily_snapshot q WHERE q.username_dial = u.username_dial ORDER BY q.snapshot_date DESC LIMIT 1) as latest_bytes,
               (SELECT snapshot_date FROM queue_daily_snapshot q WHERE q.username_dial = u.username_dial ORDER BY q.snapshot_date DESC LIMIT 1) as latest_date,
               (SELECT total_bytes FROM queue_daily_snapshot q WHERE q.username_dial = u.username_dial AND q.snapshot_date >= GREATEST(u.installation_date::date, (u.expired_date::date - INTERVAL '30 days')) ORDER BY q.snapshot_date ASC LIMIT 1) as baseline_bytes,
               (SELECT snapshot_date FROM queue_daily_snapshot q WHERE q.username_dial = u.username_dial AND q.snapshot_date >= GREATEST(u.installation_date::date, (u.expired_date::date - INTERVAL '30 days')) ORDER BY q.snapshot_date ASC LIMIT 1) as baseline_date
        FROM users u WHERE u.user_status='Active'
      `);
      const todayWIB = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
      for (const r of perUser.rows) {
        const latest = r.latest_bytes ? parseInt(r.latest_bytes,10) : 0;
        const baseline = r.baseline_bytes ? parseInt(r.baseline_bytes,10) : null;
        const baselineDate = r.baseline_date ? new Date(r.baseline_date).toISOString().slice(0,10) : null;
        const latestDate = r.latest_date ? new Date(r.latest_date).toISOString().slice(0,10) : null;
        const periodStart = r.period_start ? new Date(r.period_start).toISOString().slice(0,10) : null;
        const periodEnd = r.period_end ? new Date(r.period_end).toISOString().slice(0,10) : null;
        let monthly = 0;
        if (latest === 0) {
          monthly = 0;
        } else if (baseline === null) {
          // belum ada snapshot di periode ini
          if (periodStart && periodStart > todayWIB) {
            // periode baru belum mulai (expired jauh, mis sukadi) -> pakai akumulasi sejak instalasi
            monthly = latest;
          } else {
            // periode sudah mulai tapi snapshot belum mencakup awal periode -> pakai latest sebagai perkiraan (lifetime hingga kini untuk periode ini)
            // setelah snapshot menutupi periode_start, delta akan akurat
            monthly = latest;
          }
        } else if (baselineDate === latestDate) {
          // hanya 1 snapshot di periode ini -> delta 0, fallback ke latest untuk hari pertama agar tidak 0GB menyesatkan
          // tapi tandai mode sebagai 'lifetime-estimate' sampai 2 snapshot
          monthly = latest;
        } else {
          monthly = latest - baseline;
          if (monthly < 0) monthly = latest; // queue reset
        }
        usageMap[r.username_dial] = monthly;
        periodInfoMap[r.username_dial] = { periodStart, periodEnd, baselineDate, latestDate };
      }
    } catch(e){ /* table empty */ }
    const snapDaysRes = await db.query(`SELECT COUNT(DISTINCT snapshot_date) as c FROM queue_daily_snapshot`).catch(()=>({rows:[{c:0}]}));
    const snapDays = parseInt(snapDaysRes.rows[0]?.c || '0',10);
    // Selalu pakai mode siklus langganan; snapDays untuk info banner
    // Gabung
    const candidates = users.map(u => {
      const q = map[u.username_dial] || null;
      const totalBytes = q ? q.total : 0;
      const monthlyBytes = usageMap[u.username_dial] ?? totalBytes;
      const totalGB = (totalBytes / (1024**3)).toFixed(1);
      const monthlyGB = (monthlyBytes / (1024**3)).toFixed(1);
      // Heavy jika pemakaian siklus >100GB (upsell Pro 15M)
      const isHeavy = monthlyBytes > 100 * 1024**3;
      return {
        id: u.id,
        username_dial: u.username_dial,
        name: u.name,
        package: u.package,
        phone: u.phone,
        queue: q,
        totalGB,
        monthlyGB,
        monthlyBytes,
        isHeavy,
        mode: 'billing',
        periodStart: periodInfoMap[u.username_dial]?.periodStart || null,
        periodEnd: periodInfoMap[u.username_dial]?.periodEnd || null,
      };
    }).sort((a,b)=> parseFloat(b.monthlyGB) - parseFloat(a.monthlyGB));

    const heavy = candidates.filter(c=>c.isHeavy && c.package && c.package.toLowerCase()==='starter');
    const mode = 'billing';
    const totalExtra = heavy.length * 40000; // selisih Starter 100k -> Pro 140k

    res.json({ success: true, data: { candidates, heavy, totalExtra, totalUsers: users.length, mode, snapDays } });
  } catch(e){
    res.status(500).json({ success:false, error:e.message });
  }
});

module.exports = router;

#!/usr/bin/env node
// stellaTools — capability adapters for Hermes Brain (Stella thin client)
// REFACTORED: per-tool timeout, status, diagnosis orchestration
// Usage: node services/stellaTools.js <tool> [args...]

require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const db = require('../config/database');

// --- helpers ---
function timed(fn, label) {
  return async (...args) => {
    const t0 = Date.now();
    try {
      const v = await Promise.race([
        fn(...args),
        new Promise((_, rej) => setTimeout(() => rej(new Error('TOOL_TIMEOUT')), 15000))
      ]);
      return { ...v, _meta: { tool: label, duration_ms: Date.now() - t0, status: v.success ? 'SUCCESS' : (v.error ? 'ERROR' : ' SUCCESS') } };
    } catch (e) {
      const isTimeout = e.message === 'TOOL_TIMEOUT';
      return { success: false, tool: label, status: isTimeout ? 'TIMEOUT' : 'ERROR', error: e.message.slice(0, 400), duration_ms: Date.now() - t0 };
    }
  };
}

async function customerLookupRaw(name) {
  const q = (name || '').trim();
  if (!q) return { success: false, status: 'INVALID_INPUT', error: 'name required' };
  try {
    const r = await db.query(
      `SELECT id, name, username_dial, phone, package, user_status, expired_date FROM users WHERE lower(name) LIKE '%' || lower($1) || '%' OR lower(username_dial) LIKE '%' || lower($1) || '%' LIMIT 5`,
      [q]
    );
    if (!r.rows.length) return { success: true, status: 'NOT_FOUND', tool: 'customer_lookup', query: q, rows: [] };
    if (r.rows.length > 1) {
      // Multiple candidates — return for Hermes to ask clarification
      const ids = r.rows.map(x => ({ name: x.name, username: x.username_dial, package: x.package, status: x.user_status }));
      // If exact single Fahmi case still 5 max, Hermes should clarify. We still return rows but flag.
      const exact = r.rows.filter(x => x.name.toLowerCase() === q.toLowerCase() || x.username_dial.toLowerCase() === q.toLowerCase());
      if (exact.length === 1) return { success: true, status: 'SUCCESS', tool: 'customer_lookup', query: q, rows: [exact[0]], candidates: r.rows.length };
      // Heuristic: if all same normalized name? treat as one logical? but spec says must clarify when >1.
      return { success: true, status: 'MULTIPLE', tool: 'customer_lookup', query: q, rows: r.rows, candidates: ids, message: 'Multiple customers matched' };
    }
    return { success: true, status: 'SUCCESS', tool: 'customer_lookup', query: q, rows: r.rows };
  } catch (e) {
    return { success: false, status: 'UNAVAILABLE', tool: 'customer_lookup', error: e.message.slice(0, 400) };
  }
}

async function billingLookupRaw() {
  try {
    const r = await db.query(`SELECT name, username_dial, phone, expired_date FROM users WHERE expired_date <= NOW() + INTERVAL '3 days' ORDER BY expired_date LIMIT 5`);
    const total = await db.query(`SELECT COUNT(*) as total, COUNT(*) FILTER (WHERE user_status::text='Active') as aktif FROM users`);
    return { success: true, status: 'SUCCESS', tool: 'billing_lookup', overdue: r.rows, summary: total.rows[0] };
  } catch (e) {
    return { success: false, status: 'UNAVAILABLE', tool: 'billing_lookup', error: e.message.slice(0, 400) };
  }
}

async function pppStatusRaw(query) {
  let username = (query || '').trim();
  if (!username) return { success: false, status: 'INVALID_INPUT', tool: 'ppp_status', error: 'username/name required' };
  if (!username.includes('-')) {
    try {
      const r = await db.query(`SELECT username_dial FROM users WHERE lower(name) LIKE '%' || lower($1) || '%' OR lower(username_dial) LIKE '%' || lower($1) || '%' LIMIT 1`, [username]);
      if (r.rows.length && r.rows[0].username_dial) username = r.rows[0].username_dial;
    } catch {}
  }
  const mik = require('./mikrotikService');
  let conn;
  try {
    conn = await mik.connect();
    // per-tool timeout via outer wrapper, inner also uses 10s
    const active = await Promise.race([mik.execute(conn, '/ppp/active/print', [`?name=${username}`], `ppp-active-${username}`), new Promise((_,rej)=>setTimeout(()=>rej(new Error('MIKROTIK_TIMEOUT')),10000))]).catch(e=>{ throw e; });
    const secret = await Promise.race([mik.execute(conn, '/ppp/secret/print', [`?name=${username}`], `ppp-secret-${username}`), new Promise((_,rej)=>setTimeout(()=>rej(new Error('MIKROTIK_TIMEOUT')),10000))]).catch(()=>[]);
    let customer = null;
    try {
      const cr = await db.query(`SELECT name, username_dial, package, user_status, expired_date FROM users WHERE username_dial=$1 LIMIT 1`, [username]);
      if (cr.rows.length) customer = cr.rows[0];
    } catch {}
    const isActive = Array.isArray(active) && active.length > 0;
    return { success: true, status: isActive ? 'SUCCESS' : 'NOT_FOUND', tool: 'ppp_status', query, username, active: active || [], secret: (Array.isArray(secret) && secret[0]) || null, customer, ppp_online: isActive, uptime: isActive ? active[0].uptime : null, address: isActive ? active[0].address : null };
  } catch (e) {
    const isTimeout = e.message.includes('TIMEOUT');
    return { success: false, status: isTimeout ? 'TIMEOUT' : 'UNAVAILABLE', tool: 'ppp_status', error: e.message.slice(0, 400), query, username };
  } finally { try { if (conn) mik.safeClose(conn); } catch {} }
}

async function vpsStatusRaw() {
  const { execSync } = require('child_process');
  try {
    const free = execSync('free -h 2>&1', { timeout: 3000 }).toString().trim().split('\n').slice(0, 2).join(' | ');
    const df = execSync('df -h / 2>&1 | tail -n 1', { timeout: 3000 }).toString().trim();
    const pm2 = execSync('pm2 jlist 2>&1 | head -c 4000', { timeout: 4000 }).toString();
    let pm2brief = '';
    try { const j = JSON.parse(pm2); pm2brief = j.map(x => `${x.name}:${x.pm2_env.status}/${Math.round((x.monit.memory||0)/1024/1024)}M`).join(', '); } catch { pm2brief = pm2.slice(0, 300).replace(/\n/g,' '); }
    return { success: true, status: 'SUCCESS', tool: 'vps_status', free, df, pm2: pm2brief };
  } catch (e) {
    return { success: false, status: 'UNAVAILABLE', tool: 'vps_status', error: e.message.slice(0,400) };
  }
}

async function tradingStatusRaw() {
  async function fetchLocal(path) {
    try { const res = await fetch(`http://127.0.0.1:3002/api/trading${path}`, { signal: AbortSignal.timeout(5000) }); return await res.json(); } catch(e){ return { success:false, status:'UNAVAILABLE', error:e.message }; }
  }
  const spot = await fetchLocal('/spot');
  const sys = await fetchLocal('/system-status');
  return { success: true, status: 'SUCCESS', tool: 'trading_status', spot, system: sys };
}

async function oltPowerRaw(name) {
  const cust = await customerLookupRaw(name);
  const oltUser = process.env.OLT_USER || process.env.OLT_USERNAME || '';
  const oltPass = process.env.OLT_PASS || process.env.OLT_PASSWORD || '';
  let olt = { configured: !!(oltUser && oltPass), reachable: false, status: 'UNAVAILABLE', hint: '' };
  if (oltUser && oltPass) {
    try {
      const auth = Buffer.from(`${oltUser}:${oltPass}`).toString('base64');
      const res = await fetch('http://192.168.0.88/', { headers:{Authorization:'Basic '+auth}, signal: AbortSignal.timeout(8000) });
      const txt = await res.text();
      olt.reachable = res.ok;
      olt.status = res.ok ? 'SUCCESS' : 'AUTH_ERROR';
      olt.hint = txt.slice(0,500).replace(/\s+/g,' ');
    } catch(e){
      olt.status = e.name === 'TimeoutError' || e.message.includes('Timeout') ? 'TIMEOUT' : 'UNAVAILABLE';
      olt.hint = e.message.slice(0,300);
    }
  } else {
    olt.status = 'UNAVAILABLE';
    olt.hint = 'OLT_USER/OLT_PASS not configured — only DB/MikroTik available. OLT 192.168.0.88 via WG 10.10.10.2';
  }
  // Provide Rx hint if known: cannot invent — mark UNKNOWN when unavailable
  const rx_power = null; // no SNMP yet — mark UNKNOWN to prevent invention
  return { success: true, status: (cust.status === 'SUCCESS' || cust.status === 'MULTIPLE') ? 'SUCCESS' : cust.status, tool: 'olt_power', query: name, customer: cust.rows || [], candidates: cust.candidates||null, olt, rx_power, rx_status: olt.configured && olt.reachable ? 'UNKNOWN' : 'UNAVAILABLE' };
}

// Deep diagnosis: orchestrates customer → ppp → olt evidence in one call to save Hermes turns
async function diagnoseCustomerRaw(name) {
  const t0 = Date.now();
  const evidence = { request: name, started_at: new Date().toISOString() };
  const logs = [];
  function log(tool, status, duration_ms, extra){ logs.push({ tool, status, duration_ms, ...extra }); }

  // STEP 1 — identify
  const t1 = Date.now();
  const cust = await customerLookupRaw(name);
  log('customer_lookup', cust.status, Date.now()-t1, { rows: cust.rows?.length||0 });
  evidence.customer = cust;
  if (cust.status === 'NOT_FOUND') return { success:true, status:'NOT_FOUND', tool:'diagnose_customer', query:name, evidence, logs, confidence:'LOW', summary:`Pelanggan ${name} tidak ditemukan di database.` };
  if (cust.status === 'MULTIPLE') return { success:true, status:'MULTIPLE', tool:'diagnose_customer', query:name, evidence, logs, confidence:'LOW', message:`Ditemukan ${cust.rows.length} pelanggan dengan nama mirip ${name}. Klarifikasi diperlukan.`, candidates: cust.candidates };
  if (cust.status !== 'SUCCESS') return { success:false, status: cust.status, tool:'diagnose_customer', query:name, evidence, logs, error: cust.error };

  const target = cust.rows[0];
  const pppName = target.username_dial || name;

  // STEP 2 — PPP/MikroTik + OLT in parallel (per-tool timeout handled inside)
  const t2 = Date.now();
  const [ppp, olt] = await Promise.all([
    pppStatusRaw(pppName).then(r=>{ log('ppp_status', r.status, Date.now()-t2, { online: r.ppp_online||false }); return r; }),
    oltPowerRaw(name).then(r=>{ log('olt_power', r.olt?.status||r.status, Date.now()-t2, { configured: r.olt?.configured }); return r; })
  ]);
  evidence.ppp = ppp;
  evidence.olt = olt;
  // also grab billing context if needed
  evidence.customer_record = target;

  // Build cross-check assessment without inventing Rx
  const findings = [];
  if (ppp.ppp_online) findings.push(`PPP aktif uptime ${ppp.uptime||'-'} address ${ppp.address||'-'}`);
  else if (ppp.status === 'TIMEOUT') findings.push('PPP check timeout — data MikroTik belum tersedia');
  else findings.push('PPP tidak aktif / tidak ada session');

  if (olt.olt?.configured && olt.olt?.reachable) findings.push('OLT terhubung');
  else if (!olt.olt?.configured) findings.push('Data OLT tidak tersedia (kredensial belum dikonfigurasi)');
  else findings.push(`OLT ${olt.olt.status} — ${olt.olt.hint.slice(0,80)}`);

  // Confidence heuristic without invented Rx
  let confidence = 'LOW';
  let possible_causes = [];
  if (ppp.status === 'TIMEOUT' || olt.olt?.status === 'TIMEOUT') {
    confidence = 'LOW';
    possible_causes.push('Diagnosis terbatas karena salah satu sumber data timeout — butuh retry');
  } else if (!ppp.ppp_online) {
    confidence = 'MEDIUM';
    possible_causes.push('PPP offline — kemungkinan gangguan jaringan / perangkat pelanggan / OLT');
  } else if (ppp.ppp_online && !olt.olt?.configured) {
    confidence = 'LOW';
    possible_causes.push('PPP online tetapi data optik OLT belum tersedia — belum bisa simpulkan penyebab lemot');
  } else {
    confidence = 'MEDIUM';
  }

  evidence.findings = findings;
  evidence.possible_causes = possible_causes;
  evidence.confidence = confidence;
  evidence.total_duration_ms = Date.now()-t0;

  return { success:true, status:'SUCCESS', tool:'diagnose_customer', query:name, evidence, logs, confidence, findings, possible_causes, customer: target };
}

async function main(){
  const tool = (process.argv[2]||'').toLowerCase();
  const arg = process.argv.slice(3).join(' ').trim();
  let out;
  try {
    switch(tool){
      case 'customer_lookup': out = await customerLookupRaw(arg); break;
      case 'billing_lookup': out = await billingLookupRaw(); break;
      case 'ppp_status': out = await pppStatusRaw(arg); break;
      case 'vps_status': out = await vpsStatusRaw(); break;
      case 'trading_status': out = await tradingStatusRaw(); break;
      case 'olt_power': out = await oltPowerRaw(arg); break;
      case 'diagnose_customer': out = await diagnoseCustomerRaw(arg); break;
      default:
        console.error(JSON.stringify({ success:false, status:'INVALID_INPUT', error:`unknown tool: ${tool}. available: customer_lookup, billing_lookup, ppp_status, vps_status, trading_status, olt_power, diagnose_customer` }));
        process.exit(1);
    }
    console.log(JSON.stringify(out, null, 2));
    process.exit(0);
  } catch(e){
    console.error(JSON.stringify({ success:false, status:'ERROR', tool, error:e.message.slice(0,600) }));
    process.exit(1);
  }
}

if(require.main===module) main();
module.exports = { customerLookupRaw, billingLookupRaw, pppStatusRaw, vpsStatusRaw, tradingStatusRaw, oltPowerRaw, diagnoseCustomerRaw };

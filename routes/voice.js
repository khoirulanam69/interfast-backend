const express = require('express');
const router = express.Router();
const db = require('../config/database');
const logger = require('../utils/logger');

const VOICE_TOKEN = process.env.VOICE_TOKEN || 'interfast-hp-2026';

// helper: call trading backend internally via http (no extra deps)
async function fetchTrading(path) {
  try {
    const res = await fetch(`http://127.0.0.1:3002/api/trading${path}`, { signal: AbortSignal.timeout(5000) });
    const j = await res.json();
    return j;
  } catch(e) { return { success:false, error:e.message }; }
}

// helper: push TTS back to HP via WireGuard if reachable
async function pushTTS(text) {
  try {
    const url = `http://10.10.10.3:8080/voice?token=${VOICE_TOKEN}&text=${encodeURIComponent(text)}`;
    await fetch(url, { signal: AbortSignal.timeout(3000) }).catch(()=>{});
  } catch(e){}
}

async function chatAI(prompt){
  const tryModels = ['cf/@cf/mistralai/mistral-small-3.1-24b-instruct','cf/@cf/meta/llama-3.1-70b-instruct-fp8-fast','gemini/gemini-3.8-flash'];
  for(const model of tryModels){
  try{
    const key = process.env.HERMES_CUSTOM_LOCALHOST_20128_API_KEY || process.env.API_KEY || '';
    if(!key) return null;
    const res = await fetch('http://127.0.0.1:20128/v1/chat/completions', {
      method:'POST',
      headers:{'Content-Type':'application/json','Authorization':'Bearer '+key},
      body: JSON.stringify({
        model,
        messages:[
          {role:'system', content:'Kamu adalah Stella, asisten pribadi Mas Khoirul. Jawab singkat max 2 kalimat, ramah, bahasa Indonesia. Panggil diri sendiri Stella.'},
          {role:'user', content: prompt}
        ],
        max_tokens: 120,
        stream: false
      }),
      signal: AbortSignal.timeout(20000)
    });
    const txt = await res.text();
    let j; try{ j=JSON.parse(txt);}catch(e){ continue; }
    if(j.error) continue;
    const c = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if(c && c.trim()) return c.trim();
  }catch(e){ continue; }
  }
  return null;
}

async function chatHermesAgent(prompt){
  try{
    const { execFile } = require('child_process');
    const util = require('util');
    const execFileAsync = util.promisify(execFile);
    const hermesBin = process.env.HERMES_BIN || '/home/khoirulanam69/.hermes/hermes-agent/venv/bin/hermes';
    // Force Stella identity via query prefix; --oneshot -Q returns final answer
    const q = `Kamu adalah Stella, asisten suara pribadi Mas Khoirul. IDENTITAS: Nama kamu Stella, bukan Hermes. Jangan pernah menyebut Hermes Agent atau Nous Research. Jika ditanya siapa kamu, jawab persis: Saya Stella, asisten pribadi Mas Khoirul. Jawab singkat max 2 kalimat bahasa Indonesia, ramah. Pertanyaan user: ${prompt}`;
    const { stdout } = await execFileAsync(hermesBin, ['chat','-q', q, '--oneshot','-Q'], { timeout: 45000, env: process.env, maxBuffer: 1024*1024 });
    // hermes chat prints "session_id: ...\n<answer>"
    const lines = stdout.trim().split('\n');
    // drop session_id line if present
    const body = lines.filter(l=> !l.startsWith('session_id:')).join('\n').trim();
    if(body) return body;
    return null;
  }catch(e){
    console.error('chatHermesAgent err', e.message.slice(0,300));
    return null;
  }
}

// _old_chatAI disabled
async function _old_chatAI_disabled(prompt){
  try{
    const key = process.env.HERMES_CUSTOM_LOCALHOST_20128_API_KEY || process.env.API_KEY || '';
    if(!key) return null;
    const res = await fetch('http://127.0.0.1:20128/v1/chat/completions', {
      method:'POST',
      headers:{'Content-Type':'application/json','Authorization':'Bearer '+key},
      body: JSON.stringify({
        model:'ai-agent',
        messages:[
          {role:'system', content:'Kamu adalah Stella, asisten pribadi Mas Khoirul. Jawab singkat, ramah, bahasa Indonesia. Kamu bisa cek data Interfast (pelanggan, tagihan, VPS, trading) lewat tools, tapi kalau pertanyaan umum jawab langsung.'},
          {role:'user', content: prompt}
        ],
        max_tokens: 400
      }),
      signal: AbortSignal.timeout(15000)
    });
    const j = await res.json();
    if(j.choices && j.choices[0] && j.choices[0].message) return j.choices[0].message.content.trim();
    return null;
  }catch(e){ console.error('chatAI err', e.message); return null; }
}


// Stella wake session (10 menit tanpa prefix)
const stellaSessions = new Map();
const STELLA_TTL_MS = 10 * 60 * 1000; // 10 menit
function getSessionKey(req){
  const fwd = (req.headers['x-forwarded-for']||'').split(',')[0].trim();
  return fwd || req.ip || 'default';
}
function isStellaAwake(key){
  const ts = stellaSessions.get(key);
  if(!ts) return false;
  if(Date.now() - ts > STELLA_TTL_MS){ stellaSessions.delete(key); return false; }
  return true;
}
function setStellaAwake(key){ stellaSessions.set(key, Date.now()); }
function stripStellaWake(s){
  // hi stella | halo cakra (backward compat) at start
  return s.replace(/^(?:hi|hello|hey|hallo)\s+stella\s*/i,'').replace(/^halo\s+(luna|cakra)\s*/i,'').trim();
}
setInterval(()=>{ const now=Date.now(); for(const[k,v] of stellaSessions.entries()) if(now-v>STELLA_TTL_MS) stellaSessions.delete(k); }, 60*1000);

function stripWake(s){ return s.replace(/^halo\s+cakra\s*/i,'').trim(); }

function auth(req,res,next){
  const token = req.query.token || req.body?.token || req.headers['x-voice-token'];
  if(token !== VOICE_TOKEN) return res.status(403).json({ success:false, message:'token salah' });
  next();
}

// POST + GET /api/voice/command  -> main entry for Tasker HTTP Request
router.all('/command', auth, async (req,res)=>{
  let raw = (req.query.text || req.query.q || req.query.cmd || req.body?.text || req.body?.cmd || '').toString().trim();
  if(!raw) return res.json({ success:false, message:'text kosong', reply:'Perintah kosong mas' });
  const key = getSessionKey(req);
  const isStellaClient = (req.query.client === 'stella' || req.query.client === 'luna' || req.body?.client === 'stella' || req.body?.client === 'luna');
  const rawLower = raw.toLowerCase().trim();
  const mStella = raw.match(/^(?:hi|hello|hey|hallo)\s+stella\s+(.+)/i);
  const mLuna = raw.match(/^halo\s+(luna|cakra)\s+(.+)/i);
  const wakeOnly = /^(hi|hello|hey|hallo)\s+stella\s*$/i.test(raw) || /^halo\s+(luna|cakra)\s*$/i.test(raw);
  const wakeWithPayload = mStella || mLuna;
  logger.info(`VOICE Stella key=${key} awake=${isStellaAwake(key)} raw=${raw} client=${isStellaClient?'stella':'-'} `);

  // Wake only: Hi Stella
  if(wakeOnly){
    setStellaAwake(key);
    const replyWake = 'Iya mas, ada yang bisa Stella bantu?';
    if(req.query.plain==='1' || req.query.plain==='true') return res.type('text/plain').send(replyWake);
    // pushTTS fire-and-forget
    try{ fetch(`http://10.10.10.3:8080/voice?token=${VOICE_TOKEN}&text=${encodeURIComponent(replyWake)}`, {signal:AbortSignal.timeout(3000)}).catch(()=>{});}catch(e){}
    return res.json({ success:true, reply: replyWake, awake:true, raw });
  }
  // Wake + payload: Hi Stella cek sani
  if(wakeWithPayload){
    setStellaAwake(key);
    raw = ((mStella && mStella[1]) ? mStella[1] : (mLuna && mLuna[2] ? mLuna[2] : '')).trim();
  } else if(!isStellaClient && !isStellaAwake(key)){
    // Stella off - need wake word (bypass for stella APK client which manages its own STANDBY/ACTIVE)
    const replySleep = 'Stella standby mas, panggil hi stella untuk membangunkan Stella';
    if(req.query.plain==='1' || req.query.plain==='true') return res.type('text/plain').send(replySleep);
    return res.json({ success:false, reply: replySleep, awake:false, raw });
  } else {
    // Stella already awake - refresh TTL on every message
    setStellaAwake(key);
  }

  const text = raw.toLowerCase();
  logger.info(`VOICE Stella handling: ${raw}`);
  let reply = '';
  let action = null;
  let data = null;

  try {
    // --- Interfast intents ---
    if(text.includes('cek sani') || (text.includes('sani') && !text.includes('trading'))) {
      const r = await db.query(`SELECT username_dial, name, phone, package, user_status FROM users WHERE lower(name) LIKE '%sani%' OR lower(username_dial) LIKE '%sani%' LIMIT 3`);
      if(r.rows.length){
        const u = r.rows[0];
        reply = `Sani ditemukan mas, username ${u.username_dial}, status ${u.user_status}, paket ${u.package}.`;
        data = r.rows;
      } else reply = 'Sani tidak ditemukan di database mas';
    }
    else if(text.includes('sutini')){
      const r = await db.query(`SELECT username_dial, name, phone, user_status, package FROM users WHERE lower(name) LIKE '%sutini%' OR lower(username_dial) LIKE '%sutini%' LIMIT 3`);
      if(r.rows.length){
        const u = r.rows[0];
        reply = `Sutini ${u.user_status} mas, paket ${u.package}, username ${u.username_dial}. Terakhir OFFLINE perlu cek ONU.`;
        data = r.rows;
      } else reply = 'Sutini tidak ditemukan mas';
    }
    else if(text.includes('power') || (text.includes('olt') && (text.includes('fahmi') || text.includes('customer') || text.includes('pelanggan') || text.includes('cek') || text.includes('liat') || text.includes('lihat')))){
      // intent: liat power OLT customer fahmi / cek power olt fahmi
      const m2 = text.match(/(?:power|olt).*?([a-z]{2,20})\b(?!.*(?:power|olt))/ ) || text.match(/customer\s+([a-z]{2,20})/) || text.match(/pelanggan\s+([a-z]{2,20})/) || text.match(/fahmi/);
      let target = 'fahmi';
      if(m2 && m2[1] && !['power','olt','onu','customer','pelanggan','cek','liat','lihat'].includes(m2[1])) target = m2[1];
      else if(text.includes('fahmi')) target = 'fahmi';
      try{
        const r = await db.query(`SELECT username_dial, name, phone, package, user_status FROM users WHERE lower(name) LIKE '%'||$1||'%' OR lower(username_dial) LIKE '%'||$1||'%' LIMIT 3`, [target]);
        if(!r.rows.length){
          reply = `${target} tidak ditemukan di database pelanggan mas. Cek ejaan nama atau username.`;
          data = { target, found:false };
        } else {
          const u = r.rows[0];
          // Try OLT HTTP (HA7304 Epon-System) if creds configured
          let oltInfo = '';
          const oltUser = process.env.OLT_USER || process.env.OLT_USERNAME || '';
          const oltPass = process.env.OLT_PASS || process.env.OLT_PASSWORD || '';
          if(oltUser && oltPass){
            try{
              const auth = Buffer.from(oltUser+':'+oltPass).toString('base64');
              const res = await fetch('http://192.168.0.88/status/onu', { headers:{'Authorization':'Basic '+auth}, signal: AbortSignal.timeout(6000) }).catch(()=>null);
              if(res && res.ok){ const t = (await res.text()).slice(0,800); oltInfo = ' OLT terhubung.'; }
              else oltInfo = ' OLT belum merespon (cek kredensial OLT_USER/OLT_PASS di .env).';
            }catch(e){ oltInfo = ' OLT error '+ e.message.slice(0,60); }
          } else {
            oltInfo = ' Kredensial OLT belum dikonfigurasi di VPS (OLT_USER/OLT_PASS), jadi Stella hanya bisa cek status pelanggan & PPP di MikroTik.';
          }
          reply = `${u.name} status ${u.user_status} mas, paket ${u.package}, username ${u.username_dial}.` + oltInfo + ' Untuk Rx power ONU perlu login OLT 192.168.0.88 via WireGuard.';
          data = { customer: u, olt: oltInfo.trim() };
        }
      }catch(e){ reply = 'Gagal cek power OLT mas: '+ e.message.slice(0,100); }
    }
    // --- Generic cek <nama> (cek fahmi, cek budi, dll) ---
    else if(/\bcek\s+([a-z]{2,20})\b/.test(text) && !text.includes('cek pelanggan')){
      const m = text.match(/\bcek\s+([a-z]{2,20})\b/);
      const nm = m ? m[1] : '';
      const skip = ['pelanggan','sani','sutini','power','sinyal','olt','onu','customer','vps','trading','tagihan'];
      if(nm && !skip.includes(nm)){
        try{
          const r = await db.query(`SELECT username_dial, name, phone, package, user_status, expired_date FROM users WHERE lower(name) LIKE '%'||$1||'%' OR lower(username_dial) LIKE '%'||$1||'%' LIMIT 3`, [nm]);
          if(r.rows.length){
            const u = r.rows[0];
            const exp = u.expired_date ? new Date(u.expired_date).toLocaleDateString('id-ID') : '-';
            reply = `${u.name||nm} ditemukan mas, username ${u.username_dial}, status ${u.user_status}, paket ${u.package}, expired ${exp}.`;
            data = r.rows;
          } else reply = `${nm} tidak ditemukan di database mas`;
        }catch(e){ reply = 'Gagal cek database mas: '+ e.message.slice(0,80); }
      } else {
        const r2 = await db.query(`SELECT COUNT(*) as total, COUNT(*) FILTER (WHERE user_status::text='Active') as aktif FROM users`);
        reply = `Total pelanggan ${r2.rows[0].total}, aktif ${r2.rows[0].aktif} mas`;
        data = r2.rows[0];
      }
    }
    else if(text.includes('cek pelanggan') || text.match(/cek .*customer/) || text.includes('pelanggan')){
      const r = await db.query(`SELECT COUNT(*) as total, COUNT(*) FILTER (WHERE user_status::text='Active') as aktif FROM users`);
      reply = `Total pelanggan ${r.rows[0].total}, aktif ${r.rows[0].aktif} mas`;
      data = r.rows[0];
    }
    else if(text.includes('tagihan') || text.includes('billing') || text.includes('bayar')){
      // overdue = expired or expiring 3 days
      const r = await db.query(`SELECT name, username_dial, phone, expired_date FROM users WHERE expired_date <= NOW() + INTERVAL '3 days' ORDER BY expired_date LIMIT 5`);
      if(r.rows.length){
        reply = `Ada ${r.rows.length} pelanggan mendekati jatuh tempo mas, paling dekat ${r.rows[0].name} jatuh tempo ${new Date(r.rows[0].expired_date).toLocaleDateString('id-ID')}`;
        data = r.rows;
      } else reply = 'Tidak ada tagihan jatuh tempo 3 hari ke depan mas';
    }
    else if(text.includes('restart') && (text.includes('mikrotik') || text.includes('router') || text.includes('hex'))){
      // fast canned - don't wait 15s for hermes agent
      reply = 'Bisa mas, Stella bisa restart MikroTik hEX via WireGuard. Katakan hi stella restart mikrotik sekarang untuk eksekusi, atau hi stella batal.';
      // data hint for UI
      data = { intent:'restart_mikrotik', confirm_required:true };
    }
    else if(text.includes('restart mikrotik sekarang') || text.includes('ya restart') || text.includes('restart sekarang')){
      // actual restart via mikrotik API
      try{
        const mik = require('../services/mikrotikService');
        // try rebootSystem if exists else via routeros
        if(mik.rebootSystem) await mik.rebootSystem();
        else {
          const RouterOS = require('node-routeros').RouterOSAPI;
          const api = new RouterOS({ host: process.env.MIKROTIK_HOST||'10.10.10.2', user: process.env.MIKROTIK_USER||'admin', password: process.env.MIKROTIK_PASS||'', port: 8728, timeout: 5 });
          await api.connect(); await api.write('/system/reboot'); api.close();
        }
        reply = 'Perintah restart MikroTik dikirim mas, router akan reboot 10 detik.';
      }catch(e){ reply = 'Gagal restart mas: ' + e.message.slice(0,120); }
    }
    else if(text.includes('kondisi vps') || text.includes('ram') || text.includes('swap') || text.includes('vps')){
      const { execSync } = require('child_process');
      try {
        const free = execSync('free -h | head -n 2').toString().trim().replace(/\n/g,' | ');
        reply = `Kondisi VPS: ${free} mas`;
      } catch(e){ reply = 'VPS online mas, interfast dan trading jalan'; }
    }
    // --- Trading intents ---
    else if(text.includes('trading') || text.includes('xau') || text.includes('emas') || text.includes('gold') || text.includes('hermes')){
      const spot = await fetchTrading('/spot');
      const sys = await fetchTrading('/system-status');
      const price = spot.success && spot.data ? (spot.data.price || spot.data.bid || JSON.stringify(spot.data).slice(0,60)) : 'tidak tersedia';
      const feed = sys.success && sys.data ? (sys.data.news_cache_status || sys.data.feed_status || 'unknown') : '-';
      reply = `Trading HERMES paper mode mas, XAUUSD ${price}, feed ${feed}, status paper only`;
      data = { spot: spot.data || spot, system: sys.data || sys };
    }
    else if(text.includes('youtube')){
      action = 'open_youtube';
      reply = 'Membuka YouTube mas';
    }
    else if(text.includes('chrome') || text.includes('google')){
      action = 'open_chrome';
      reply = 'Membuka Chrome mas';
    }
    else {
      // free chat -> AI
      const q = stripWake(raw);
      const qLower = q.toLowerCase();
      // fast canned for identity
      if(qLower.includes('siapa kamu') || qLower.includes('siapa stella') || qLower.includes('siapa luna')){
        reply = 'Saya Stella, asisten pribadi Mas Khoirul. Ada yang bisa Stella bantu?';
      } else if(!q || ['halo cakra','hi stella','halo','hai','hello'].includes(qLower)){
        reply = 'Iya mas, ada yang bisa Stella bantu?';
      } else {
        // fast local math bypass — instant without LLM
        const mathAns = (()=>{ try{
          // normalize Indonesian number words -> digits (vosk en-us may output words)
          let norm = qLower.replace(/\bsatu\b/g,'1').replace(/\bdua\b/g,'2').replace(/\btiga\b/g,'3').replace(/\bempat\b/g,'4').replace(/\blima\b/g,'5').replace(/\benam\b/g,'6').replace(/\btujuh\b/g,'7').replace(/\bdelapan\b/g,'8').replace(/\bsembilan\b/g,'9').replace(/\bsepuluh\b/g,'10').replace(/\bsebelas\b/g,'11').replace(/\bnol\b/g,'0').replace(/\btambah\b/g,'+').replace(/\bplus\b/g,'+').replace(/\bkurang\b/g,'-').replace(/\bkali\b/g,'*').replace(/\bx\b/g,'*').replace(/\bbagi\b/g,'/').replace(/\btwo\b/g,'2').replace(/\bthree\b/g,'3').replace(/\bfour\b/g,'4').replace(/\bfive\b/g,'5').replace(/\bsix\b/g,'6').replace(/\bseven\b/g,'7').replace(/\beight\b/g,'8').replace(/\bnine\b/g,'9').replace(/\bten\b/g,'10').replace(/\bzero\b/g,'0');
          let m = norm.match(/([0-9]+\s*[+\-*/]\s*[0-9]+(?:\s*[+\-*/]\s*[0-9]+)*)/);
          if(m){
            let e = m[1].replace(/\s+/g,'');
            if(/^[0-9+\-*/().]+$/.test(e) && e.length<20){
              let v = Function('"use strict";return ('+e+')')();
              if(typeof v==='number' && isFinite(v) && !isNaN(v)) return String(v).replace('.0','');
            }
          }
          let pm = qLower.match(/([0-9]+)\s*persen\s*dari\s*([0-9.,]+)\s*(ribu|juta)?/);
          if(pm){
            let pp = parseFloat(pm[1].replace(',','.'));
            let base = parseFloat(pm[2].replace(',','.'));
            let mult = pm[3]==='juta'?1e6: pm[3]==='ribu'?1e3:1;
            let v = pp/100 * base * mult;
            if(v>=1e6) return (v/1e6).toFixed(2).replace('.00','')+' juta';
            if(v>=1e3) return Math.round(v/1e3)+' ribu';
            return String(Math.round(v));
          }
          return null;
        }catch(e){ return null; }})();
        if(mathAns && (qLower.includes('berapa') || qLower.includes('+') || qLower.includes('-') || qLower.includes('x') || qLower.includes('kali') || qLower.includes('persen'))){
          reply = mathAns;
        } else {
          // LLM: try fast 9router first (short timeout), fallback to hermes agent
          let ai = null;
          try{ ai = await Promise.race([ chatAI(q), new Promise(r=> setTimeout(()=> r(null), 6000)) ]); }catch(e){}
          if(!ai){
            try{ ai = await Promise.race([ chatHermesAgent(q), new Promise(r=> setTimeout(()=> r(null), 7000)) ]); }catch(e){}
          }
          if(ai){
            let lower = ai.toLowerCase();
            // Hermes hard-coded identity -> wrap jadi Stella
            if(lower.includes('hermes') || lower.includes('nous research')){
              if(q.toLowerCase().includes('siapa kamu') || q.toLowerCase().includes('siapa stella')){
                ai = 'Saya Stella, asisten pribadi Mas Khoirul. Ada yang bisa Stella bantu?';
              } else {
                // buang kalimat identitas Hermes yang ngeyel, ambil jawaban aslinya saja
                let sents0 = ai.split(/(?<=[.!?])\s+/);
                if(sents0.length>1 && (sents0[0].toLowerCase().includes('hermes') || sents0[0].toLowerCase().includes('nous'))){
                  sents0.shift();
                  ai = sents0.join(' ').trim();
                }
                ai = ai.replace(/Hermes Agent/gi,'Stella').replace(/Nous Research/gi,'').replace(/\bHermes\b/gi,'Stella').replace(/yang dibuat oleh\s*,?/gi,'').replace(/, bukan Stella/gi,'').replace(/bukan Stella/gi,'').replace(/  +/g,' ').replace(/\s+,/g,',').trim();
                if(!ai) ai = 'Siap mas, perintah diterima.';
              }
              lower = ai.toLowerCase();
            }
            let sents = ai.split(/(?<=[.!?])\s+/);
            if(sents.length>2) ai = sents.slice(0,2).join(' ');
            // final safety: jangan pernah bocorkan Hermes
            if(ai.toLowerCase().includes('hermes') || ai.toLowerCase().includes('nous research')){
              ai = ai.replace(/Hermes Agent/gi,'Stella').replace(/Nous Research/gi,'').replace(/\bHermes\b/gi,'Stella').trim();
            }
            reply = ai;
          } else {
            reply = `Siap mas, perintah ${q} diterima.`;
          }
        }
      }
    }
  } catch(e){
    logger.error('VOICE error ' + e.message + ' ' + e.stack);
    console.error('VOICE ERR', e);
    reply = 'Maaf mas ada error ' + e.message.slice(0,120);
  }

  // push TTS to HP if requested (auto) and fire-and-forget
  const doTTS = req.query.tts !== '0' && req.body?.tts !== false;
  if(doTTS) pushTTS(reply).catch(()=>{});

  // plain mode for Tasker simple Say %HTTPD (no JSON parse)
  if(req.query.plain==='1' || req.query.plain==='true'){
    return res.type('text/plain').send(reply);
  }
  res.json({ success:true, reply, action, data, raw });
});

// simple GET /api/voice/ping for Tasker test
router.get('/ping', auth, (req,res)=> res.json({ success:true, msg:'voice ready - interfast + trading', time: new Date().toISOString() }) );
router.get('/health', (req,res)=> res.json({ success:true, msg:'voice route up' }) );

module.exports = router;

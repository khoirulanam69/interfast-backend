const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { execFile } = require('child_process');
const util = require('util');
const execFileAsync = util.promisify(execFile);
const logger = require('../utils/logger');
const { query } = require('../config/database');
const http = require('http');

const VOICE_TOKEN = process.env.VOICE_TOKEN || 'interfast-hp-2026';
const HERMES_BIN = process.env.HERMES_BIN || '/home/khoirulanam69/.hermes/hermes-agent/venv/bin/hermes';
const STELLA_HOST = process.env.STELLA_HOST || '10.10.10.3';
const STELLA_PORT = parseInt(process.env.STELLA_PORT) || 8080;

function auth(req, res, next) {
  const token = req.body?.token || req.query.token || req.headers['x-voice-token'];
  if (token !== VOICE_TOKEN) return res.status(403).json({ success: false, status: 'failed', text: 'token salah' });
  next();
}

function stripWake(s) {
  return s.replace(/^(?:hi|hello|hey|hallo)\s+stella\s*/i, '').replace(/^halo\s+(luna|cakra)\s*/i, '').trim();
}

function classifyTask(text) {
  const t = text.toLowerCase();
  const deepHints = [
    'lemot', 'lambat', 'putus', 'gangguan', 'analisis', 'analisa', 'investigasi',
    'diagnosis', 'coba analisis', 'kenapa.*lambat', 'mengeluh', 'bandingkan kondisi'
  ];
  const isDeep = deepHints.some(k => {
    if (k.includes('.*')) return new RegExp(k).test(t);
    return t.includes(k);
  });
  if (isDeep) return 'LONG_RUNNING';
  return 'FAST';
}

function cleanForTTS(s) {
  let out = s.trim();
  const isDeep = /kesimpulan|temuan|confidence|teridentifikasi|kondisi/i.test(out);
  const maxSents = isDeep ? 6 : 2;
  const sents = out.split(/(?<=[.!?])\s+/);
  if (sents.length > maxSents) out = sents.slice(0, maxSents).join(' ');
  if (out.toLowerCase().includes('hermes agent') || out.toLowerCase().includes('nous research')) {
    out = out.replace(/Hermes Agent/gi, 'Stella').replace(/Nous Research/gi, '').replace(/\bHermes\b/gi, 'Stella').replace(/\s{2,}/g,' ').trim();
  }
  return out;
}

async function runHermes(requestId, text, taskType) {
  const hermesTimeout = 70000;
  const systemHint = `Kamu adalah Hermes Brain untuk Stella (voice interface). Stella hanya telinga+mulut, kamu adalah otak tunggal. Semua reasoning, intent, tool selection, analisis ada di kamu. Tools via terminal(command="node ~/deploy/interfast-backend/services/stellaTools.js <tool> [arg]"). Tools WAJIB:
- customer_lookup <nama> : untuk "cek Fahmi/cek pelanggan/berapa pelanggan"
- diagnose_customer <nama> : ORKESTRASI LENGKAP — untuk "lemot/lambat/putus/analisis/diagnosis/mengeluh lemot/coba analisis". Tool ini otomatis: customer_lookup + ppp_status + olt_power paralel, dengan per-tool timeout, partial success. PAKAI INI untuk DEEP_ANALYSIS, jangan panggil customer_lookup terpisah.
- ppp_status <nama_or_username> : untuk "cek status PPP / apakah online / uptime" (jika bukan analisis)
- olt_power <nama> : untuk "power OLT / sinyal / Rx" tunggal
- billing_lookup : untuk "tagihan/billing/jatuh tempo"
- vps_status : untuk "cek VPS/kondisi vps/free/disk"
- trading_status : untuk "cek trading/trading/xau/emas/gold"
Aturan:
- Jika DEEP_ANALYSIS/LONG_RUNNING, WAJIB pakai diagnose_customer.
- Tool timeout != agent timeout. Jika satu tool TIMEOUT/UNAVAILABLE, lanjutkan dengan data yang ada, sebutkan di jawaban: "Data OLT belum tersedia".
- JANGAN mengarang Rx power/traffic/latency. Jika tidak ada, katakan UNKNOWN/belum tersedia.
- Output HANYA teks jawaban final untuk TTS. Bersih tanpa Markdown/JSON.
Request_id=${requestId} TASK_TYPE=${taskType}.`;

  const userPrompt = `${systemHint}\n\nPerintah user: ${text}\n\nInstruksi: pahami intent, pilih tool yang tepat via terminal jika perlu, lalu Output HANYA teks jawaban final (tanpa JSON, tanpa reasoning).`;
  const start = Date.now();
  logger.info(`[HERMES_BRAIN] START request_id=${requestId} task=${taskType} text="${text}"`);
  let hermesText = null;
  let hermesError = null;
  try {
    const { stdout, stderr } = await execFileAsync(HERMES_BIN, ['chat', '-q', userPrompt, '--oneshot', '-Q', '--yolo', '--run-budget', String(hermesTimeout + 10)], {
      timeout: hermesTimeout + 15000,
      env: process.env,
      maxBuffer: 1024 * 1024
    });
    const lines = stdout.trim().split('\n');
    const body = lines.filter(l => !l.startsWith('session_id:')).join('\n').trim();
    if (body) hermesText = body;
    else if (stderr) logger.warn(`[HERMES_BRAIN] EMPTY body stderr=${String(stderr).slice(0,500)} request_id=${requestId}`);
    logger.info(`[HERMES_BRAIN] OK request_id=${requestId} task=${taskType} ms=${Date.now() - start} len=${(hermesText||'').length}`);
  } catch (e) {
    hermesError = e.message.slice(0, 600);
    logger.error(`[HERMES_BRAIN] FAIL request_id=${requestId} task=${taskType} ms=${Date.now()-start} err=${hermesError}`);
  }
  return { hermesText, hermesError, duration_ms: Date.now() - start };
}

// Push Result directly to Stella over WireGuard with Backoff Retry
async function pushResultToStella(taskId, requestId, text, retryCount = 0) {
  const maxRetries = 4;
  const backoffDelays = [5000, 15000, 30000, 60000];

  const payload = JSON.stringify({
    task_id: taskId,
    request_id: requestId,
    status: 'completed',
    text: text,
    timestamp: new Date().toISOString()
  });

  const options = {
    hostname: STELLA_HOST,
    port: STELLA_PORT,
    path: '/voice/task-result',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload),
      'X-Voice-Token': VOICE_TOKEN
    },
    timeout: 8000
  };

  return new Promise((resolve) => {
    const req = http.request(options, async (res) => {
      if (res.statusCode === 200) {
        logger.info(`[PUSH_STELLA] SUCCESS task_id=${taskId} request_id=${requestId}`);
        await query(`UPDATE hermes_tasks SET delivered=TRUE, delivered_at=NOW() WHERE task_id=$1`, [taskId]);
        resolve(true);
      } else {
        logger.warn(`[PUSH_STELLA] Non-200 response (${res.statusCode}) task_id=${taskId}`);
        handleRetry();
      }
    });

    req.on('error', (err) => {
      logger.warn(`[PUSH_STELLA] Connection failed: ${err.message} task_id=${taskId}`);
      handleRetry();
    });

    req.on('timeout', () => {
      req.destroy();
      logger.warn(`[PUSH_STELLA] Timeout task_id=${taskId}`);
      handleRetry();
    });

    req.write(payload);
    req.end();

    async function handleRetry() {
      if (retryCount < maxRetries) {
        const delay = backoffDelays[retryCount] || 60000;
        logger.info(`[PUSH_STELLA] Retrying in ${delay / 1000}s (attempt ${retryCount + 1}/${maxRetries}) task_id=${taskId}`);
        setTimeout(() => pushResultToStella(taskId, requestId, text, retryCount + 1), delay);
      } else {
        logger.error(`[PUSH_STELLA] Max retries reached. Result saved in DB as undelivered. task_id=${taskId}`);
      }
      resolve(false);
    }
  });
}

// Background Task Worker
async function processTaskInBackground(taskId, requestId, command, client) {
  try {
    await query(`UPDATE hermes_tasks SET status='PROCESSING', started_at=NOW(), attempt=attempt+1 WHERE task_id=$1`, [taskId]);
    const { hermesText, hermesError } = await runHermes(requestId, command, 'DEEP_ANALYSIS');
    
    if (hermesText) {
      const cleaned = cleanForTTS(hermesText);
      await query(
        `UPDATE hermes_tasks SET status='COMPLETED', completed_at=NOW(), result_text=$1 WHERE task_id=$2`,
        [cleaned, taskId]
      );
      logger.info(`[TASK_WORKER] COMPLETED task_id=${taskId}`);
      pushResultToStella(taskId, requestId, cleaned);
    } else {
      const errorMsg = 'Maaf mas, analisis Hermes tidak dapat diselesaikan saat ini.';
      await query(
        `UPDATE hermes_tasks SET status='FAILED', completed_at=NOW(), error_text=$1, result_text=$2 WHERE task_id=$3`,
        [hermesError || 'Hermes empty response', errorMsg, taskId]
      );
      logger.warn(`[TASK_WORKER] FAILED task_id=${taskId}`);
      pushResultToStella(taskId, requestId, errorMsg);
    }
  } catch (err) {
    logger.error(`[TASK_WORKER] Execution error: ${err.message}`);
    await query(
      `UPDATE hermes_tasks SET status='FAILED', completed_at=NOW(), error_text=$1 WHERE task_id=$2`,
      [err.message, taskId]
    );
  }
}

// 1. Unified Voice Endpoint
router.post('/voice', auth, async (req, res) => {
  const raw = (req.body?.text || req.body?.q || req.body?.cmd || req.query.text || '').toString().trim();
  const requestId = (req.body?.request_id || req.body?.requestId || req.headers['x-request-id'] || crypto.randomUUID()).toString().slice(0, 36);
  const client = (req.body?.client || req.query.client || 'stella').toString();

  if (!raw) return res.json({ success: false, status: 'failed', text: 'Perintah kosong mas', request_id: requestId });

  const text = stripWake(raw);
  if (!text) return res.json({ success: true, status: 'completed', text: 'Iya mas, ada yang bisa Stella bantu?', request_id: requestId });

  const taskType = classifyTask(text);

  if (taskType === 'LONG_RUNNING') {
    const taskId = crypto.randomUUID();
    const ackText = 'Baik, saya cek dulu. Prosesnya membutuhkan waktu agak lama.';

    await query(
      `INSERT INTO hermes_tasks (task_id, request_id, client, command, task_type, status)
       VALUES ($1, $2, $3, $4, $5, 'QUEUED')`,
      [taskId, requestId, client, text, taskType]
    );

    logger.info(`[VOICE_ROUTE] LONG_RUNNING TASK QUEUED task_id=${taskId} request_id=${requestId}`);

    // Trigger async processing
    setImmediate(() => processTaskInBackground(taskId, requestId, text, client));

    return res.json({
      success: true,
      status: 'processing',
      request_id: requestId,
      task_id: taskId,
      ack_text: ackText
    });
  }

  // FAST Task execution
  const { hermesText, hermesError } = await runHermes(requestId, text, 'FAST');
  if (hermesText) {
    const out = cleanForTTS(hermesText);
    return res.json({ success: true, status: 'completed', text: out, request_id: requestId });
  }

  const fallback = 'Maaf mas, Hermes sedang tidak bisa memproses perintah itu sekarang.';
  return res.json({ success: false, status: 'failed', text: fallback, request_id: requestId, error: hermesError });
});

// 2. Explicit Tasks Creation Endpoint
router.post('/tasks', auth, async (req, res) => {
  const raw = (req.body?.text || '').toString().trim();
  const requestId = (req.body?.request_id || crypto.randomUUID()).toString().slice(0, 36);
  const client = (req.body?.client || 'stella').toString();

  if (!raw) return res.json({ success: false, status: 'failed', text: 'Perintah kosong' });

  const text = stripWake(raw);
  const taskId = crypto.randomUUID();
  const ackText = 'Baik, saya cek dulu. Prosesnya membutuhkan waktu agak lama.';

  await query(
    `INSERT INTO hermes_tasks (task_id, request_id, client, command, task_type, status)
     VALUES ($1, $2, $3, $4, 'LONG_RUNNING', 'QUEUED')`,
    [taskId, requestId, client, text]
  );

  setImmediate(() => processTaskInBackground(taskId, requestId, text, client));

  return res.json({
    success: true,
    status: 'processing',
    task_id: taskId,
    request_id: requestId,
    ack_text: ackText
  });
});

// 3. Task Status Lookup
router.get('/tasks/:taskId', auth, async (req, res) => {
  const { rows } = await query(`SELECT task_id, status, result_text, error_text FROM hermes_tasks WHERE task_id=$1`, [req.params.taskId]);
  if (!rows || rows.length === 0) {
    return res.status(404).json({ success: false, text: 'Task tidak ditemukan' });
  }
  const task = rows[0];
  if (task.status === 'COMPLETED') {
    return res.json({ success: true, status: 'completed', text: task.result_text, task_id: task.task_id });
  }
  if (task.status === 'FAILED') {
    return res.json({ success: false, status: 'failed', text: task.result_text || task.error_text, task_id: task.task_id });
  }
  return res.json({ success: true, status: task.status.toLowerCase(), task_id: task.task_id });
});

// 4. Sync Undelivered Completed Tasks for Reconnecting Stella
router.post('/sync', auth, async (req, res) => {
  const client = (req.body?.client || 'stella').toString();
  const { rows } = await query(
    `SELECT task_id, request_id, result_text, completed_at
     FROM hermes_tasks
     WHERE client=$1 AND status='COMPLETED' AND delivered=FALSE
     ORDER BY completed_at ASC LIMIT 5`,
    [client]
  );

  return res.json({
    success: true,
    count: rows.length,
    tasks: rows.map(r => ({
      task_id: r.task_id,
      request_id: r.request_id,
      text: r.result_text,
      timestamp: r.completed_at
    }))
  });
});

// 5. Acknowledge Delivery
router.post('/tasks/:taskId/ack', auth, async (req, res) => {
  await query(`UPDATE hermes_tasks SET delivered=TRUE, delivered_at=NOW() WHERE task_id=$1`, [req.params.taskId]);
  return res.json({ success: true, task_id: req.params.taskId });
});

router.get('/health', (req, res) => res.json({ success: true, msg: 'hermes gateway up (async enabled)' }));

module.exports = router;

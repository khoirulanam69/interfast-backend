const { exec } = require('child_process');
const https = require('https');

const BOT_TOKEN = '8806136162:AAHsbGShlhMEHHA1lAx2Cz74_rjrzIloWOA';
const CHAT_ID = '6472656050';

function sendTelegram(message) {
    const data = JSON.stringify({
        chat_id: CHAT_ID,
        text: message,
        parse_mode: 'Markdown'
    });

    const options = {
        hostname: 'api.telegram.org',
        port: 443,
        path: `/bot${BOT_TOKEN}/sendMessage`,
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Content-Length': data.length
        }
    };

    const req = https.request(options, (res) => {
        res.on('data', () => {});
    });

    req.on('error', (e) => {
        console.error(`Error sending Telegram: ${e.message}`);
    });

    req.write(data);
    req.end();
}

async function checkMikrotik() {
    exec(`ping -c 3 ${MIKROTIK_IP}`, (error, stdout, stderr) => {
        if (error) {
            const alert = `🚨 *SYSTEM ALERT: MIKROTIK OFFLINE* 🚨\n\n` +
                          `Router *10.10.10.2* tidak merespons (RTO).\n` +
                          `Sistem tidak dapat memantau koneksi pelanggan sampai router kembali online.\n\n` +
                          `Mohon cek listrik/koneksi fisik di lokasi pusat.`;
            sendTelegram(alert);
        }
    });
}

// Run check every 60 seconds
setInterval(checkMikrotik, 60000);
checkMikrotik();

const { google } = require('googleapis');
const https = require('https');
const fs = require('fs');

const SPREADSHEET_ID = '1zRTZFgM2jOGAZwgoeyTrgwQlWdXbDVkCXXbfOzJgKDw';
const BOT_TOKEN = '8715486936:AAEySfsebwASpi_uPIroy9oiKUaN1td_xUE';
const CHAT_ID = '6472656050';

function notifyTelegram(message) {
    const data = JSON.stringify({ chat_id: CHAT_ID, text: message, parse_mode: 'Markdown' });
    const options = {
        hostname: 'api.telegram.org', port: 443,
        path: `/bot${BOT_TOKEN}/sendMessage`, method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': data.length }
    };
    const req = https.request(options, (res) => { res.on('data', () => {}); });
    req.write(data); req.end();
}

async function checkRetension(auth) {
    const sheets = google.sheets({ version: 'v4', auth });
    const response = await sheets.spreadsheets.values.get({
        spreadsheetId: SPREADSHEET_ID,
        range: 'Transaksi!A:H',
    });

    const rows = response.data.values;
    if (!rows) return;

    const today = new Date();
    const reminders = [];

    rows.slice(1).forEach(row => {
        const [dateStr, nama, noWa, motor, jasa, sparepart, biaya, mekanik] = row;
        const lastDate = new Date(dateStr);
        const diffDays = (today - lastDate) / (1000 * 60 * 60 * 24);

        if (diffDays >= 45 && diffDays <= 50) {
            const waLink = `https://wa.me/${noWa}?text=${encodeURIComponent(`Halo ${nama}, sudah 1,5 bulan sejak servis ${motor} di Autopart69. Waktunya cek kondisi & ganti oli agar mesin tetap awet. Yuk mampir!`)}`;
            reminders.push(`👤 *${nama}* (${motor})\n🔗 [Kirim WA Pengingat](${waLink})`);
        }
    });

    if (reminders.length > 0) {
        notifyTelegram(`📅 *Pengingat Servis Harian (${new Date().toLocaleDateString('id-ID')})*:\n\n${reminders.join('\n\n')}`);
    } else {
        notifyTelegram(`✅ Cek harian: Tidak ada pelanggan butuh pengingat servis hari ini (${new Date().toLocaleDateString('id-ID')}).`);
    }
}

function runCheck() {
    console.log(`[${new Date().toISOString()}] Menjalankan cek pengingat servis...`);
    const keyFile = '/home/khoirulanam69/deploy/interfast-backend/scripts/google-credentials.json';
    if (!fs.existsSync(keyFile)) {
        console.error('File kredensial google-credentials.json tidak ditemukan!');
        return;
    }
    const auth = new google.auth.GoogleAuth({
        keyFile,
        scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    });
    auth.getClient().then(checkRetension).catch(console.error);
}

// Jalankan sekali saat startup (untuk test)
runCheck();

// Schedule setiap hari jam 08:00
const cron = require('node-cron');
cron.schedule('0 8 * * *', runCheck, { timezone: 'Asia/Jakarta' });
console.log('Scheduler pengingat servis aktif: setiap jam 08:00 WIB.');
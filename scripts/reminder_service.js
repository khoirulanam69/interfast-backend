const { google } = require('googleapis');
const https = require('https');

const SPREADSHEET_ID = '1zRTZFgM2jOGAZwgoeyTrgwQlWdXbDVkCXXbfOzJgKDw';
const BOT_TOKEN = '8715486936:AAEySfsebwASpi_uPIroy9oiKUaN1td_xUE';
const CHAT_ID = '6472656050';

// Simulasikan pengiriman pesan ke Telegram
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

    // Skip header row, check last 100 entries
    rows.slice(-100).forEach(row => {
        const [dateStr, nama, noWa, motor, jasa, sparepart, biaya, mekanik] = row;
        const lastDate = new Date(dateStr);
        const diffDays = (today - lastDate) / (1000 * 60 * 60 * 24);

        // Notifikasi pengingat pada hari ke-45 sampai ke-50
        if (diffDays >= 45 && diffDays <= 50) {
            const waLink = `https://wa.me/${noWa}?text=${encodeURIComponent(`Halo ${nama}, sudah 1,5 bulan sejak servis ${motor} di Autopart69. Waktunya cek kondisi & ganti oli agar mesin tetap awet. Yuk mampir!`)}`;
            reminders.push(`👤 *${nama}* (${motor})\n🔗 [Kirim WA Pengingat](${waLink})`);
        }
    });

    if (reminders.length > 0) {
        notifyTelegram(`📅 *Pengingat Servis Pelanggan*:\n\n${reminders.join('\n\n')}`);
    }
}

// Tambahkan logika ini ke bot atau scheduler (pm2)
console.log('Reminder check running...');
// checkRetension(auth);

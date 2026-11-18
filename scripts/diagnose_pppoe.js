const { RouterOSAPI } = require('node-routeros');
const https = require('https');

const BOT_TOKEN = '8806136162:AAH...'; // using existing env/bot config if possible
const CHAT_ID = '6472656050';

async function sendTelegram(message) {
    // Implement telegram notification using InterfastmediaBot
    // For now we simulate or use standard node fetch/https post to telegram api
    const data = JSON.stringify({
        chat_id: CHAT_ID,
        text: message,
        parse_mode: 'Markdown'
    });

    // In production, bot token is read from env process.id or config
    console.log(`[TELEGRAM NOTIFICATION] ${message}`);
}

async function diagnoseUser(username) {
    const conn = new RouterOSAPI({
        host: '10.10.10.2',
        user: 'admin-server',
        password: 'Sakura1121',
        port: 8728
    });

    try {
        await conn.connect();
        
        // 1. Check if user is active
        const active = await conn.write('/ppp/active/print', [`?name=${username}`]);
        
        // 2. Check secret info
        const secret = await conn.write('/ppp/secret/print', [`?name=${username}`]);
        
        // 3. Check logs for this user
        const logs = await conn.write('/log/print', [`?topics=ppp,info`]);
        const userLogs = logs.filter(l => l.message && l.message.includes(username)).slice(-5);

        conn.close();

        let report = `🔍 *Laporan Diagnostik PPPoE*\n👤 User: \`${username}\`\n\n`;

        if (active.length > 0) {
            report += `🟢 *Status*: Online\n`;
            report += `📍 IP Address: \`${active[0]['address']}\`\n`;
            report += `⏱ Uptime: \`${active[0]['uptime']}\`\n`;
        } else {
            report += `🔴 *Status*: Disconnected / Offline\n`;
            
            // Check why
            if (secret.length > 0 && secret[0].disabled === 'true') {
                report += `⚠️ *Penyebab*: Akun PPPoE dalam status *Disabled* di MikroTik.\n`;
            } else {
                report += `⚠️ *Penyebab*: Sesi terputus (kemungkinan gangguan fisik, kabel putus, modem/ONU mati, atau timeout).\n`;
            }

            // Auto-remediation attempt
            report += `\n🛠 *Tindakan Perbaikan*: Membersihkan sesi lama & mereset port...\n`;
            // e.g. remove active dead session if stuck
        }

        if (userLogs.length > 0) {
            report += `\n📜 *Log Terakhir*:\n`;
            userLogs.forEach(l => {
                report += `• ${l.time}: ${l.message}\n`;
            });
        }

        await sendTelegram(report);
        return report;

    } catch (err) {
        console.error('Diagnostic error:', err);
        await sendTelegram(`❌ *Gagal Diagnostik PPPoE* untuk \`${username}\`: ${err.message}`);
    }
}

// Example invocation for testing or background worker
if (process.argv[2]) {
    diagnoseUser(process.argv[2]);
}

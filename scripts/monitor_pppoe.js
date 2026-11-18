const { RouterOSAPI } = require('node-routeros');
const { exec } = require('child_process');

const conn = new RouterOSAPI({
    host: '10.10.10.2',
    user: 'admin-server',
    password: 'Sakura1121',
    port: 8728
});

// Track active sessions to detect disconnects
let lastActiveSessions = new Set();

async function monitor() {
    try {
        await conn.connect();
        const active = await conn.write('/ppp/active/print');
        const currentSessions = new Set(active.map(s => s.name));

        // Detect Disconnects: Existed in last poll, but not now
        for (const user of lastActiveSessions) {
            if (!currentSessions.has(user)) {
                // User disconnected
                console.log(`[DISCONNECT DETECTED] ${user}`);
                exec(`node /home/khoirulanam69/deploy/interfast-backend/scripts/diagnose_pppoe.js ${user}`);
            }
        }

        lastActiveSessions = currentSessions;
        conn.close();
    } catch (err) {
        console.error('Monitor error:', err);
    }
}

// Poll every 30 seconds
setInterval(monitor, 30000);
console.log('PPPoE Monitor active...');
monitor();

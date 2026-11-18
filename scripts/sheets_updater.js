const https = require('https');

const WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbzkpRkgEokgMlfrt6I-GOJTnmqnenax4vtlI_-2S8ToOoqVk8qWGw-sYAG_yH_7Jal9Pw/exec';

async function sendToSheets(data) {
    const postData = JSON.stringify(data);
    const url = new URL(WEB_APP_URL);

    const options = {
        hostname: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Content-Length': postData.length
        }
    };

    return new Promise((resolve, reject) => {
        const req = https.request(options, (res) => {
            let response = '';
            res.on('data', (chunk) => { response += chunk; });
            res.on('end', () => { resolve(response); });
        });

        req.on('error', (e) => { reject(e); });
        req.write(postData);
        req.end();
    });
}

module.exports = { sendToSheets };

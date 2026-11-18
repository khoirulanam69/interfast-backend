module.exports = {
  apps: [{
    name: 'interfast-backend',
    script: 'server.js',
    cwd: '/home/khoirulanam69/deploy/interfast-backend',
    instances: 1,
    exec_mode: 'fork',
    watch: false,
    env: {
      NODE_ENV: 'production',
      PORT: 3001
    },
    error_file: '/home/khoirulanam69/deploy/interfast-backend/logs/pm2-error.log',
    out_file: '/home/khoirulanam69/deploy/interfast-backend/logs/pm2-out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    max_memory_restart: '300M',
    autorestart: true,
    restart_delay: 3000
  }]
};

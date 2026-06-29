// PM2 process definition.  Start with:  pm2 start ecosystem.config.js
module.exports = {
  apps: [{
    name: 'cashy',
    script: 'server.js',
    cwd: __dirname,
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '300M',
    env: { NODE_ENV: 'production', PORT: 4600 },
    out_file: 'logs/out.log',
    error_file: 'logs/error.log',
    time: true,
  }],
};

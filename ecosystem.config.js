module.exports = {
  apps: [
    {
      name: 'csrlsc-backend',
      cwd: '/home/ashish/csrlsc/backend',
      script: 'bin/run.js',
      instances: 1,
      exec_mode: 'cluster',
      watch: false,
      max_memory_restart: '512M',
      node_args: '--max-old-space-size=512',
      min_uptime: '10s',
      max_restarts: 10,
      env: {
        NODE_ENV: 'production',
        PORT: 5014,
        RUN_HTTP_SERVER: 'true',
        RUN_SCHEDULER: 'false',
        WARM_DMMF_ON_STARTUP: 'false'
      }
    },
    {
      name: 'csrlsc-backend-dev',
      cwd: '/home/ashish/csrlsc/development/backend',
      script: 'bin/run.js',
      instances: 1,
      exec_mode: 'cluster',
      watch: false,
      max_memory_restart: '512M',
      node_args: '--max-old-space-size=512',
      min_uptime: '10s',
      max_restarts: 10,
      env: {
        NODE_ENV: 'development',
        PORT: 5014,
        RUN_HTTP_SERVER: 'true',
        RUN_SCHEDULER: 'false',
        WARM_DMMF_ON_STARTUP: 'false'
      }
    }
  ]
};

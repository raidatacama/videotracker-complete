module.exports = {
  apps: [{
    name: 'videotracker-server',
    script: 'server.js',
    instances: 'max', // Usar todos los cores disponibles
    exec_mode: 'cluster',
    env: {
      NODE_ENV: 'production',
      PORT: 3001,
      MAX_CONNECTIONS: 2000, // Más conexiones para Google Cloud
      MAX_VIDEO_BUFFER_SIZE: 52428800 // 50MB
    },
    env_production: {
      NODE_ENV: 'production',
      PORT: process.env.PORT || 3001,
      MAX_CONNECTIONS: process.env.MAX_CONNECTIONS || 2000,
      MAX_VIDEO_BUFFER_SIZE: process.env.MAX_VIDEO_BUFFER_SIZE || 52428800
    },
    // Configuración de memoria para Google Cloud
    max_memory_restart: '2G', // Reiniciar si usa más de 2GB
    node_args: '--max-old-space-size=2048', // 2GB heap
    // Configuración de logs
    log_file: './logs/combined.log',
    out_file: './logs/out.log',
    error_file: './logs/error.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    // Configuración de reinicio
    autorestart: true,
    watch: false,
    max_restarts: 10,
    min_uptime: '10s',
    // Configuración de monitoreo
    pmx: true,
    // Configuración de cluster
    kill_timeout: 5000,
    listen_timeout: 8000,
    // Configuración de variables de entorno
    env_file: '.env'
  }]
};


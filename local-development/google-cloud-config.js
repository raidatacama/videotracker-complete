// Configuración específica para Google Cloud Compute Engine
module.exports = {
    // Configuración del proyecto
    project: 'videotracker-468023',
    zone: 'us-central1-a',
    instance: 'instance-20250805-000905',
    
    // Configuración de puertos
    httpPort: 3001,
    websocketPort: 3001,
    
    // Configuración de red
    externalIP: '34.30.65.93', // IP de tu instancia
    
    // Configuración de servicios
    services: {
        pm2: true,
        nginx: false, // No necesario en Compute Engine
        firewall: true
    },
    
    // Configuración de logs
    logging: {
        level: 'info',
        file: 'logs/server.log',
        maxSize: '10m',
        maxFiles: 5
    },
    
    // Configuración de seguridad
    security: {
        cors: true,
        rateLimit: 10000, // requests por minuto
        maxPayload: '10mb'
    }
};

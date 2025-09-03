const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const cors = require('cors');
const winston = require('winston');
const fs = require('fs');
const fsPromises = require('fs').promises;
const multer = require('multer');

// Configurar logging optimizado para Google Cloud
const logger = winston.createLogger({
    level: process.env.NODE_ENV === 'production' ? 'warn' : 'info', // Menos logging en producción
    format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.printf(({ timestamp, level, message }) => {
            return `${timestamp} [${level.toUpperCase()}]: ${message}`;
        })
    ),
    transports: [
        new winston.transports.Console(),
        // Solo archivo de logs en desarrollo
        ...(process.env.NODE_ENV !== 'production' ? [new winston.transports.File({ filename: 'logs/server.log' })] : [])
    ]
});

const app = express();
const server = http.createServer(app);

// Configuración optimizada para Google Cloud
const wss = new WebSocket.Server({ 
    server,
    maxPayload: 1024 * 1024 * 10, // 10MB max payload para video
    perMessageDeflate: false, // Deshabilitar compresión para video
    clientTracking: true
});

// Configuración de memoria para Google Cloud
const MAX_CONNECTIONS = process.env.MAX_CONNECTIONS || 1000;
const MAX_VIDEO_BUFFER_SIZE = 1024 * 1024 * 50; // 50MB max buffer por cliente

// DESHABILITADO TEMPORALMENTE: Limpieza automática de memoria cada 30 segundos
// setInterval(() => {
//     if (global.gc) {
//         global.gc();
//         logger.info('🧹 Limpieza automática de memoria ejecutada');
//     }
// }, 30000);

// DESHABILITADO TEMPORALMENTE: Limpieza automática de archivos antiguos cada 5 minutos
// setInterval(async () => {
//     try {
//         await cleanupOldFiles();
//     } catch (error) {
//         logger.error(`❌ Error en limpieza automática de archivos: ${error.message}`);
//     }
// }, 300000); // 5 minutos

// DESHABILITADO TEMPORALMENTE: Limpieza de conexiones WebSocket muertas cada 2 minutos
// setInterval(() => {
//     try {
//         let closedConnections = 0;
//         wss.clients.forEach((client) => {
//             if (client.readyState === WebSocket.CLOSED || client.readyState === WebSocket.CLOSING) {
//                 closedConnections++;
//             }
//         });
//         
//         if (closedConnections > 0) {
//             logger.info(`🧹 Limpieza de conexiones WebSocket: ${closedConnections} conexiones cerradas detectadas`);
//         }
//         
//         // Forzar garbage collection después de la limpieza
//         if (global.gc) {
//             global.gc();
//         }
//     } catch (error) {
//         logger.error(`❌ Error en limpieza de WebSocket: ${error.message}`);
//     }
// }, 120000); // 2 minutos

// Protección contra sobrecarga del servidor
let requestCount = 0;
let lastRequestReset = Date.now();
const MAX_REQUESTS_PER_MINUTE = 10000; // Aumentado para desarrollo

// === ALMACENAMIENTO DE TIEMPOS DE CARRERA ===
// Estructura para almacenar tiempos de carrera persistentes
let raceTimes = {
    stock: [],
    pro: [],
    crossCountry: []
};

// Archivo para persistencia de tiempos
const RACE_TIMES_FILE = 'data/race_times.json';

// Función para cargar tiempos desde archivo
async function loadRaceTimesFromFile() {
    try {
        if (fs.existsSync(RACE_TIMES_FILE)) {
            const data = await fsPromises.readFile(RACE_TIMES_FILE, 'utf8');
            raceTimes = JSON.parse(data);
            logger.info(`📂 Tiempos de carrera cargados desde archivo: ${raceTimes.stock.length + raceTimes.pro.length + raceTimes.crossCountry.length} tiempos totales`);
        } else {
            logger.info('📂 No se encontró archivo de tiempos, iniciando con estructura vacía');
        }
    } catch (error) {
        logger.error(`❌ Error cargando tiempos de carrera: ${error.message}`);
        // Mantener estructura por defecto si hay error
        raceTimes = { stock: [], pro: [], crossCountry: [] };
    }
}

// Función para guardar tiempos en archivo
async function saveRaceTimesToFile() {
    try {
        // Crear directorio si no existe
        const dir = path.dirname(RACE_TIMES_FILE);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        
        await fsPromises.writeFile(RACE_TIMES_FILE, JSON.stringify(raceTimes, null, 2));
        logger.info(`💾 Tiempos de carrera guardados en archivo: ${raceTimes.stock.length + raceTimes.pro.length + raceTimes.crossCountry.length} tiempos totales`);
    } catch (error) {
        logger.error(`❌ Error guardando tiempos de carrera: ${error.message}`);
    }
}

// Middleware para limitar requests
app.use((req, res, next) => {
    const now = Date.now();
    
    // Reset contador cada minuto
    if (now - lastRequestReset > 60000) {
        requestCount = 0;
        lastRequestReset = now;
    }
    
    requestCount++;
    
    if (requestCount > MAX_REQUESTS_PER_MINUTE) {
        logger.warn(`🚫 Demasiadas requests por minuto: ${requestCount}`);
        return res.status(429).json({ 
            error: 'Too many requests', 
            message: 'Please wait before making another request', 
            retryAfter: 1 
        });
    }
    
    next();
});

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Variables globales
const competitors = new Map();
const timers = new Map();
const heartbeats = new Map();
const videoLogTimers = new Map(); // Timers para logging de video optimizado

// Buffer de video para reconexión
const videoBuffers = new Map(); // Buffer de video por dispositivo
const lastVideoFrames = new Map(); // Último frame por dispositivo

// Sistema de persistencia de mensajes de emergencia
const EMERGENCY_MESSAGES_DIR = path.join(__dirname, 'mensajes_emergencia');

// Asegurar que el directorio existe
if (!fs.existsSync(EMERGENCY_MESSAGES_DIR)) {
    fs.mkdirSync(EMERGENCY_MESSAGES_DIR, { recursive: true });
    logger.info('📁 Directorio de mensajes de emergencia creado');
}

// Función para guardar mensaje de emergencia
async function saveEmergencyMessage(messageData) {
    try {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `emergency_${messageData.competitorNumber}_${timestamp}.json`;
        const filepath = path.join(EMERGENCY_MESSAGES_DIR, filename);
        
        const messageToSave = {
            ...messageData,
            savedAt: new Date().toISOString(),
            filename: filename
        };
        
        await fsPromises.writeFile(filepath, JSON.stringify(messageToSave, null, 2));
        logger.info(`💾 Mensaje de emergencia guardado: ${filename}`);
        return filename;
    } catch (error) {
        logger.error(`❌ Error guardando mensaje de emergencia: ${error.message}`);
        throw error;
    }
}

// Función para guardar mensaje de alerta
async function saveAlertMessage(messageData) {
    try {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `alert_${messageData.competitorNumber}_${timestamp}.json`;
        const filepath = path.join(EMERGENCY_MESSAGES_DIR, filename);
        
        const messageToSave = {
            ...messageData,
            savedAt: new Date().toISOString(),
            filename: filename
        };
        
        await fsPromises.writeFile(filepath, JSON.stringify(messageToSave, null, 2));
        logger.info(`💾 Mensaje de alerta guardado: ${filename}`);
        return filename;
    } catch (error) {
        logger.error(`❌ Error guardando mensaje de alerta: ${error.message}`);
        throw error;
    }
}

// Función para cargar todos los mensajes guardados (OPTIMIZADA)
async function loadSavedMessages() {
    try {
        const messages = {
            emergencies: [],
            alerts: []
        };
        
        if (!fs.existsSync(EMERGENCY_MESSAGES_DIR)) {
            return messages;
        }
        
        const files = await fsPromises.readdir(EMERGENCY_MESSAGES_DIR);
        
        // OPTIMIZACIÓN: Limitar a los últimos 50 archivos para evitar sobrecarga de memoria
        const recentFiles = files
            .filter(file => file.endsWith('.json'))
            .sort()
            .slice(-50); // Solo los últimos 50 archivos
        
        for (const file of recentFiles) {
            try {
                const filepath = path.join(EMERGENCY_MESSAGES_DIR, file);
                const content = await fsPromises.readFile(filepath, 'utf8');
                const messageData = JSON.parse(content);
                
                if (file.startsWith('emergency_')) {
                    messages.emergencies.push(messageData);
                } else if (file.startsWith('alert_')) {
                    messages.alerts.push(messageData);
                }
            } catch (fileError) {
                logger.warn(`⚠️ Error leyendo archivo ${file}: ${fileError.message}`);
                continue; // Continuar con el siguiente archivo
            }
        }
        
        logger.info(`📂 Cargados ${messages.emergencies.length} emergencias y ${messages.alerts.length} alertas guardadas (limitado a últimos 50 archivos)`);
        return messages;
    } catch (error) {
        logger.error(`❌ Error cargando mensajes guardados: ${error.message}`);
        return { emergencies: [], alerts: [] };
    }
}

// Función para eliminar mensaje guardado
async function deleteSavedMessage(filename) {
    try {
        const filepath = path.join(EMERGENCY_MESSAGES_DIR, filename);
        await fsPromises.unlink(filepath);
        logger.info(`🗑️ Mensaje eliminado: ${filename}`);
        return true;
    } catch (error) {
        logger.error(`❌ Error eliminando mensaje: ${error.message}`);
        return false;
    }
}

// ELIMINADA: Función para limpiar archivos antiguos automáticamente
// Esta función estaba causando problemas de memoria
// function cleanupOldFiles() { ... }

// Protección contra llamadas excesivas
let lastCompetitorsCall = 0;
const COMPETITORS_CALL_THROTTLE = 500; // 500ms mínimo entre llamadas - reducido para mejor respuesta

// Rutas API
app.get('/api/competitors', (req, res) => {
    const now = Date.now();
    
    // Throttling para evitar llamadas excesivas
    if (now - lastCompetitorsCall < COMPETITORS_CALL_THROTTLE) {
        logger.warn(`🚫 Llamada a /api/competitors bloqueada por throttling (última: ${now - lastCompetitorsCall}ms atrás)`);
        return res.status(429).json({ 
            error: 'Too many requests', 
            message: 'Please wait before making another request',
            retryAfter: Math.ceil((COMPETITORS_CALL_THROTTLE - (now - lastCompetitorsCall)) / 1000)
        });
    }
    
    lastCompetitorsCall = now;
    
    const competitorsList = Array.from(competitors.values()).map(competitor => ({
        ...competitor,
        // Asegurar que el estado de conexión sea preciso
        connected: competitor.connected && competitor.wsClientId !== null,
        lastSeen: competitor.timestamp,
        // Incluir información adicional para debugging
        hasActiveConnection: competitor.wsClientId !== null
    }));
    
    logger.info(`📡 API /api/competitors: ${competitorsList.length} competidores`);
    res.json(competitorsList);
});

app.get('/api/status', (req, res) => {
    res.json({
        status: 'online',
        competitors: competitors.size,
        timestamp: new Date().toISOString()
    });
});

app.get('/api/timers', (req, res) => {
    const timersList = Array.from(timers.values());
    res.json({
        timers: timersList,
        message: 'Timers API disponible',
        timestamp: new Date().toISOString()
    });
});

app.get('/api/devices', (req, res) => {
    const competitorsList = Array.from(competitors.values());
    res.json(competitorsList);
});

// Rutas para mensajes de emergencia guardados
app.get('/api/saved-messages', async (req, res) => {
    try {
        const messages = await loadSavedMessages();
        res.json(messages);
    } catch (error) {
        logger.error(`❌ Error obteniendo mensajes guardados: ${error.message}`);
        res.status(500).json({ error: 'Error cargando mensajes guardados' });
    }
});

app.delete('/api/saved-messages/:filename', async (req, res) => {
    try {
        const { filename } = req.params;
        const success = await deleteSavedMessage(filename);
        if (success) {
            res.json({ success: true, message: 'Mensaje eliminado correctamente' });
        } else {
            res.status(500).json({ error: 'Error eliminando mensaje' });
        }
    } catch (error) {
        logger.error(`❌ Error eliminando mensaje: ${error.message}`);
        res.status(500).json({ error: 'Error eliminando mensaje' });
    }
});

// Ruta para limpiar estado del servidor (solo para debugging)
app.post('/api/clear-state', (req, res) => {
    logger.info('🧹 Limpiando estado del servidor...');
    
    // Marcar todos los competidores como desconectados
    competitors.forEach(competitor => {
        competitor.connected = false;
        competitor.wsClientId = null;
    });
    
    // Limpiar heartbeats
    heartbeats.clear();
    
    logger.info('✅ Estado del servidor limpiado');
    res.json({ success: true, message: 'Estado del servidor limpiado' });
});

// Ruta para verificar estado del servidor
app.get('/api/debug-state', (req, res) => {
    const debugInfo = {
        totalCompetitors: competitors.size,
        connectedCompetitors: Array.from(competitors.values()).filter(c => c.connected).length,
        activeConnections: Array.from(competitors.values()).filter(c => c.wsClientId !== null).length,
        heartbeats: heartbeats.size,
        competitors: Array.from(competitors.values()).map(c => ({
            deviceId: c.deviceId,
            name: c.name,
            connected: c.connected,
            wsClientId: c.wsClientId,
            lastSeen: c.timestamp
        }))
    };
    
    res.json(debugInfo);
});

// WebSocket nativo optimizado para Google Cloud
wss.on('connection', (ws, req) => {
    // Mejorar identificación de clientes
    const userAgent = req.headers['user-agent'] || '';
    const isDashboard = userAgent.includes('Mozilla') || userAgent.includes('Chrome') || userAgent.includes('Safari');
    const isAndroidDevice = userAgent.includes('Android') || req.headers['x-device-type'] === 'android';
    
    let clientId;
    if (isAndroidDevice) {
        clientId = req.headers['x-device-id'] || `android_${Date.now()}`;
        ws.isCompetitorDevice = true;
        logger.info(`📱 Dispositivo Android conectado: ${clientId}`);
    } else if (isDashboard) {
        clientId = `dashboard_${Date.now()}`;
        ws.isCompetitorDevice = false;
        logger.info(`🖥️ Dashboard conectado: ${clientId}`);
    } else {
        clientId = `unknown_${Date.now()}`;
        ws.isCompetitorDevice = false;
        logger.warn(`❓ Cliente desconocido conectado: ${clientId} - User-Agent: ${userAgent}`);
    }
    
    // Verificar límite de conexiones para Google Cloud
    if (wss.clients.size > MAX_CONNECTIONS) {
        logger.warn(`⚠️ Límite de conexiones alcanzado: ${wss.clients.size}/${MAX_CONNECTIONS}`);
        ws.close(1013, 'Too many connections');
        return;
    }
    
    logger.info(`🔗 Cliente WebSocket conectado: ${clientId} (${wss.clients.size}/${MAX_CONNECTIONS})`);

    // Asignar clientId al objeto WebSocket para poder encontrarlo después
    ws.clientId = clientId;

    // Enviar mensaje de bienvenida
    ws.send(JSON.stringify({
        type: 'connection_established',
        clientId: clientId,
        timestamp: new Date().toISOString()
    }));
    
    // Enviar waypoints guardados automáticamente al conectar
    sendSavedWaypointsToClient(ws);
    
    // Enviar lista de competidores conectados a dashboards
    if (!ws.isCompetitorDevice) {
        logger.info(`📋 Enviando lista de competidores conectados a dashboard: ${clientId}`);
        const connectedCompetitors = Array.from(competitors.values()).filter(c => c.connected);
        ws.send(JSON.stringify({
            type: 'connected_competitors_list',
            data: connectedCompetitors,
            timestamp: new Date().toISOString()
        }));
    }

    ws.on('message', (message) => {
        try {
            // Manejar tanto mensajes JSON como binarios
            let data;
            let isBinary = false;
            
            // Log del tipo de mensaje para debugging
            logger.info(`📨 Mensaje recibido de ${clientId}: tipo=${typeof message}, esBuffer=${message instanceof Buffer}, longitud=${message.length || message.byteLength || 'N/A'}`);
            
            // Intentar procesar como JSON primero
            try {
                data = JSON.parse(message);
                // Logging optimizado: solo eventos importantes, no video_stream
                if (data.event !== 'video_stream') {
                    logger.info(`📨 Evento JSON recibido de ${clientId}: ${data.event}`);
                }
            } catch (parseError) {
                // Si falla JSON, intentar como binario
                if (message instanceof Buffer && message.length >= 8) {
                    isBinary = true;
                    
                    const metadataLength = message.readBigUInt64BE(0);
                    
                    // Verificar que la longitud sea razonable (menos de 1MB)
                    if (metadataLength > 1000000) {
                        logger.error(`❌ Longitud de metadatos demasiado grande: ${metadataLength}`);
                        return;
                    }
                    
                    const metadataBytes = message.slice(8, 8 + Number(metadataLength));
                    const videoData = message.slice(8 + Number(metadataLength));
                    
                    logger.info(`📨 Procesando mensaje binario: metadataLength=${metadataLength}, metadataBytes=${metadataBytes.length}, videoData=${videoData.length}`);
                    
                    const metadataJson = metadataBytes.toString('utf8');
                    const metadata = JSON.parse(metadataJson);
                    
                    data = {
                        event: metadata.event,
                        data: {
                            ...metadata,
                            videoData: videoData.toString('base64') // Convertir a Base64 para compatibility
                        }
                    };
                    
                                                 // Logging optimizado: solo cada 10 segundos para video
                             const now = Date.now();
                             const lastVideoLog = videoLogTimers.get(clientId) || 0;
                             if (now - lastVideoLog > 10000) {
                                 logger.info(`📨 Video BINARY de ${clientId}: ${videoData.length} bytes`);
                                 videoLogTimers.set(clientId, now);
                             }
                } else {
                    // Intentar mostrar el contenido del mensaje para debugging
                    let messageContent = '';
                    if (typeof message === 'string') {
                        messageContent = message.substring(0, 200);
                    } else if (message instanceof Buffer) {
                        messageContent = message.toString('utf8').substring(0, 200);
                    } else {
                        messageContent = 'Tipo de mensaje no reconocido';
                    }
                    
                    logger.error(`❌ Error parseando JSON de ${clientId}: ${messageContent}...`);
                    logger.error(`❌ Error completo: ${parseError.message}`);
                    
                    // Enviar respuesta de error al cliente
                    ws.send(JSON.stringify({
                        type: 'error',
                        message: 'Invalid JSON format',
                        timestamp: new Date().toISOString()
                    }));
                    return;
                }
            }

            // Log de todos los eventos para debugging
            const eventType = data.event || data.type;
            logger.info(`📨 Evento recibido de ${clientId}: ${eventType}`);
            
            // Log específico para cronómetro
            if (eventType === 'chronometer_start') {
                logger.info(`⏱️ CRONÓMETRO START RECIBIDO de ${clientId}: ${JSON.stringify(data)}`);
            }
            
            switch (eventType) {
                case 'connect':
                case 'connection':
                case 'init':
                case 'hello':
                    logger.info(`🤝 Mensaje de conexión inicial de ${clientId}: ${data.event}`);
                    // Enviar confirmación de conexión
                    ws.send(JSON.stringify({
                        type: 'connection_confirmed',
                        clientId: clientId,
                        timestamp: new Date().toISOString()
                    }));
                    
                    // Solicitar registro de competidor si no se ha registrado
                    setTimeout(() => {
                        ws.send(JSON.stringify({
                            type: 'request_competitor_register',
                            clientId: clientId,
                            timestamp: new Date().toISOString()
                        }));
                        logger.info(`📤 Solicitando registro de competidor a ${clientId}`);
                    }, 2000);
                    break;
                    
                case 'competitor_register':
                    logger.info(`✅ Registrando competidor: ${clientId}`);
                    handleCompetitorRegister(ws, data.data, clientId);
                    break;

                case 'stage_changed':
                    logger.info(`🔄 Cambio de etapa detectado: ${clientId} - Etapa ${data.data.oldStage} -> ${data.data.newStage}`);
                    handleStageChanged(ws, data.data, clientId);
                    break;

                case 'locationUpdate':
                case 'location_update':
                    logger.info(`📍 Actualización de ubicación de ${clientId}: ${JSON.stringify(data.data)}`);
                    handleLocationUpdate(ws, data.data, clientId);
                    break;

                case 'location_status':
                    logger.info(`📍 Estado de ubicación de ${clientId}: ${JSON.stringify(data.data)}`);
                    handleLocationStatus(ws, data.data, clientId);
                    break;

                case 'camera_status':
                    logger.info(`📹 Estado de cámara de ${clientId}: ${JSON.stringify(data.data)}`);
                    handleCameraStatus(ws, data.data, clientId);
                    break;

                case 'recording_status':
                    logger.info(`📝 Estado de grabación de ${clientId}: ${JSON.stringify(data.data)}`);
                    handleRecordingStatus(ws, data.data, clientId);
                    break;

                case 'video_stream':
                case 'video_frame':
                    logger.info(`📹 Video stream/frame de ${clientId}`);
                    handleVideoStream(ws, data.data, clientId);
                    break;

                case 'competitor_disconnect':
                    logger.info(`❌ Desconexión de competidor: ${clientId}`);
                    handleCompetitorDisconnect(ws, clientId);
                    break;

                case 'heartbeat':
                    logger.info(`💓 Heartbeat de ${clientId}`);
                    handleHeartbeat(ws, data.data, clientId);
                    break;

                case 'emergency_alert':
                    logger.warn(`🚨 Alerta de emergencia de ${clientId}: ${data.data?.type || 'unknown'}`);
                    handleEmergencyAlert(ws, data.data, clientId);
                    break;

                case 'emergency_audio':
                    logger.warn(`🎤 EMERGENCIA CON AUDIO de ${clientId}: Competidor ${data.data?.competitorNumber || 'unknown'}`);
                    handleEmergencyAudio(ws, data.data, clientId);
                    break;
                    
                case 'alert_message':
                    logger.warn(`⚠️ ALERTA Y AYUDA de ${clientId}: Competidor ${data.data?.competitorNumber || 'unknown'}`);
                    handleAlertMessage(ws, data.data, clientId);
                    break;
                    
                case 'alert_voice':
                    logger.warn(`🎤 ALERTA CON VOZ de ${clientId}: Competidor ${data.data?.competitorNumber || 'unknown'}`);
                    handleAlertVoice(ws, data.data, clientId);
                    break;
                    
                case 'stage_circle_update':
                    logger.info(`🔄 Actualización de círculo de etapa de ${clientId}: Etapa ${data.data?.stage || 'unknown'}`);
                    handleStageCircleUpdate(ws, data.data, clientId);
                    break;
                    
                case 'recording_heartbeat':
                    logger.info(`💓 Heartbeat de grabación de ${clientId}: ${JSON.stringify(data.data)}`);
                    handleRecordingHeartbeat(ws, data.data, clientId);
                    break;
                    
                case 'stage_info':
                    logger.info(`ℹ️ Información de etapa de ${clientId}: Etapa ${data.data?.stage || 'unknown'}`);
                    handleStageInfo(ws, data.data, clientId);
                    break;
                    
                case 'test_connection':
                    logger.info(`🧪 Test de conexión de ${clientId}: ${JSON.stringify(data.data)}`);
                    handleTestConnection(ws, data.data, clientId);
                    break;
                    
                case 'request_location_update':
                    logger.info(`📍 Solicitud de ubicación actual de ${clientId}: Dispositivo ${data.data?.deviceId || 'unknown'}`);
                    handleRequestLocationUpdate(ws, data.data, clientId);
                    break;
                    
                case 'request_location_states':
                    logger.info(`📍 Solicitud de estados de ubicación de ${clientId}`);
                    handleRequestLocationStates(ws, clientId);
                    break;
                    
                case 'stage_update':
                    logger.info(`🔄 Actualización de etapa de ${clientId}: Etapa ${data.data?.stage || 'unknown'}`);
                    handleStageUpdate(ws, data.data, clientId);
                    break;
                    
                case 'track_exported':
                    logger.info(`📤 Track exportado por ${clientId}: ${JSON.stringify(data.data)}`);
                    handleTrackExported(ws, data.data, clientId);
                    break;
                    
                case 'no_movement_signal':
                    logger.info(`🛑 Señal de sin movimiento de ${clientId}: ${JSON.stringify(data.data)}`);
                    handleNoMovementSignal(ws, data.data, clientId);
                    break;
                    
                case 'movement_signal':
                    logger.info(`🏃 Señal de movimiento de ${clientId}: ${JSON.stringify(data.data)}`);
                    handleMovementSignal(ws, data.data, clientId);
                    break;
                    
                case 'request_video_reconnect':
                    logger.info(`🔄 Solicitud de reconexión de video de ${clientId}: Dispositivo ${data.data?.deviceId || 'unknown'}, Monitor ${data.data?.monitorId || 'unknown'}`);
                    handleVideoReconnect(ws, data.data, clientId);
                    break;
                    
                case 'request_all_states':
                    logger.info(`📡 Solicitud de todos los estados de ${clientId}`);
                    handleRequestAllStates(ws, clientId);
                    break;
                    
                case 'camera_command':
                    logger.info(`📹 Comando de cámara de ${clientId}: Dispositivo ${data.data?.deviceId || 'unknown'}, Acción ${data.data?.action || 'unknown'}`);
                    logger.info(`📹 Datos completos del comando: ${JSON.stringify(data)}`);
                    logger.info(`🔍 Cliente que envía: ${clientId}, Tipo: ${ws.isCompetitorDevice ? 'Dispositivo' : 'Dashboard'}`);
                    logger.info(`🔍 Competidores disponibles: ${Array.from(competitors.keys()).join(', ')}`);
                    logger.info(`🔍 DeviceIds disponibles: ${Array.from(competitors.values()).map(c => c.deviceId).join(', ')}`);
                    logger.info(`📹 Iniciando handleCameraCommand...`);
                    handleCameraCommand(ws, data.data, clientId);
                    logger.info(`📹 handleCameraCommand completado`);
                    break;
                    
                case 'chronometer_start':
                    logger.info(`⏱️ Señal de inicio de cronómetro de ${clientId}: Dispositivo ${data.data?.deviceId || 'unknown'}, Etapa ${data.data?.stage || 'unknown'}`);
                    
                    // VERIFICAR SI EL DISPOSITIVO ESTÁ REGISTRADO
                    const startDeviceId = data.data?.deviceId;
                    if (startDeviceId) {
                        const existingStartCompetitor = Array.from(competitors.values()).find(c => c.deviceId === startDeviceId);
                        if (!existingStartCompetitor) {
                            logger.warn(`⚠️ Dispositivo ${startDeviceId} no registrado - registrando automáticamente`);
                            // Registrar automáticamente el dispositivo
                            const autoStartCompetitor = {
                                id: startDeviceId,
                                competitorId: startDeviceId,
                                deviceId: startDeviceId,
                                name: `Competidor ${startDeviceId}`,
                                number: startDeviceId,
                                category: 'Stock',
                                categoryColor: '#FF6B6B',
                                stage: data.data?.stage || 1,
                                connected: true,
                                timestamp: new Date(),
                                wsClientId: clientId
                            };
                            competitors.set(startDeviceId, autoStartCompetitor);
                            
                            // Broadcast conexión del dispositivo
                            broadcastToAll({
                                type: 'device_connected',
                                data: autoStartCompetitor
                            });
                            
                            logger.info(`✅ Dispositivo ${startDeviceId} registrado automáticamente`);
                        }
                    }
                    
                    // Reenviar evento de inicio de cronómetro a todos los dashboards
                    let dashboardCount = 0;
                    wss.clients.forEach(client => {
                        if (client !== ws && client.readyState === WebSocket.OPEN && !client.isCompetitorDevice) {
                            dashboardCount++;
                            logger.info(`⏱️ Reenviando chronometer_start a dashboard ${dashboardCount}: ${JSON.stringify(data.data)}`);
                            client.send(JSON.stringify({
                                type: 'chronometer_start',
                                data: data.data
                            }))
                        }
                    })
                    logger.info(`⏱️ Reenviado a ${dashboardCount} dashboards`);
                    break
                    
                case 'chronometer_stop':
                    logger.info(`⏱️ Detención de cronómetro de ${clientId}: Dispositivo ${data.data?.deviceId || 'unknown'}, Tiempo ${data.data?.elapsed || 'unknown'}`);
                    
                    // VERIFICAR SI EL DISPOSITIVO ESTÁ REGISTRADO
                    const deviceId = data.data?.deviceId;
                    if (deviceId) {
                        const existingCompetitor = Array.from(competitors.values()).find(c => c.deviceId === deviceId);
                        if (!existingCompetitor) {
                            logger.warn(`⚠️ Dispositivo ${deviceId} no registrado - registrando automáticamente`);
                            // Registrar automáticamente el dispositivo
                            const autoCompetitor = {
                                id: deviceId,
                                competitorId: deviceId,
                                deviceId: deviceId,
                                name: `Competidor ${deviceId}`,
                                number: deviceId,
                                category: 'Stock',
                                categoryColor: '#FF6B6B',
                                stage: data.data?.stage || 1,
                                connected: true,
                                timestamp: new Date(),
                                wsClientId: clientId
                            };
                            competitors.set(deviceId, autoCompetitor);
                            
                            // Broadcast conexión del dispositivo
                            broadcastToAll({
                                type: 'device_connected',
                                data: autoCompetitor
                            });
                            
                            logger.info(`✅ Dispositivo ${deviceId} registrado automáticamente`);
                        }
                    }
                    
                    // Reenviar evento de detención de cronómetro a todos los dashboards
                    wss.clients.forEach(client => {
                        if (client !== ws && client.readyState === WebSocket.OPEN && !client.isCompetitorDevice) {
                            client.send(JSON.stringify({
                                type: 'chronometer_stop',
                                data: data.data
                            }))
                        }
                    })
                    break
                    
                case 'chronometer_reset':
                    logger.info(`⏱️ Reset de cronómetro de ${clientId}: Dispositivo ${data.data?.deviceId || 'unknown'}, Etapa ${data.data?.stage || 'unknown'}`);
                    // Reenviar evento de reset de cronómetro a todos los dashboards
                    wss.clients.forEach(client => {
                        if (client !== ws && client.readyState === WebSocket.OPEN && !client.isCompetitorDevice) {
                            client.send(JSON.stringify({
                                type: 'chronometer_reset',
                                data: data.data
                            }))
                        }
                    })
                    break
                    

                    
                case 'request_video_for_monitor':
                    logger.info(`📹 Solicitud de video para monitor de ${clientId}: Dispositivo ${data.data?.deviceId || 'unknown'}, Monitor ${data.data?.monitorId || 'unknown'}`);
                    handleRequestVideoForMonitor(ws, data.data, clientId);
                    break;
                    

                    logger.info(`🔄 Actualización de etapa de ${clientId}: Etapa ${data.data?.stage || 'unknown'}`);
                    handleStageUpdate(ws, data.data, clientId);
                    break;
                    
                case 'camera_status_updated':
                    logger.info(`📹 Estado de cámara actualizado de ${clientId}: ${data.data?.cameraActive || false}`);
                    handleCameraStatusUpdated(ws, data.data, clientId);
                    break;
                    
                case 'location_status_updated':
                    logger.info(`📍 Estado de ubicación actualizado de ${clientId}: ${data.data?.locationActive || false}`);
                    handleLocationStatusUpdated(ws, data.data, clientId);
                    break;
                    
                case 'request_camera_states':
                    logger.info(`📡 Solicitud de estados de cámaras desde ${clientId}`);
                    handleRequestCameraStates(ws, clientId);
                    break;
                    
                case 'save_race_times':
                    logger.info(`💾 Guardando tiempos de carrera desde ${clientId}`);
                    handleSaveRaceTimes(ws, data.data, clientId);
                    break;
                    
                case 'request_race_times':
                    logger.info(`📡 Solicitud de tiempos de carrera desde ${clientId}`);
                    handleRequestRaceTimes(ws, clientId);
                    break;

                default:
                    logger.warn(`❓ Evento desconocido de ${clientId}: ${data.event}`);
            }
        } catch (error) {
            logger.error(`❌ Error procesando mensaje de ${clientId}: ${error.message}`);
        }
    });

    ws.on('close', () => {
        logger.info(`🔌 Cliente desconectado: ${clientId} (${wss.clients.size}/${MAX_CONNECTIONS})`);
        handleCompetitorDisconnect(ws, clientId);
        
        // Limpiar timers de video
        videoLogTimers.delete(clientId);
        
        // Verificar si hay otros clientes conectados para el mismo competidor
        const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
        if (competitor) {
            logger.info(`🔍 Verificando estado de competidor ${competitor.deviceId} después de desconexión`);
        }
        
        // Forzar garbage collection si hay muchas desconexiones
        if (wss.clients.size % 100 === 0 && global.gc) {
            global.gc();
            logger.info('🧹 Garbage collection forzado después de desconexiones');
        }
    });

    ws.on('error', (error) => {
        logger.error(`❌ Error en WebSocket de ${clientId}: ${error.message}`);
        // También manejar como desconexión en caso de error
        handleCompetitorDisconnect(ws, clientId);
    });

    ws.on('error', (error) => {
        logger.error(`❌ Error en WebSocket de ${clientId}: ${error.message}`);
    });
});

// Funciones de manejo de eventos
function handleCompetitorRegister(ws, data, clientId) {
    // Usar competitorId si está disponible, sino crear clave basada en número + evento
    const competitorKey = data.competitorId || `${data.competitorNumber}_${data.event?.name || 'DEFAULT'}_${data.event?.year || '2025'}`;
    
    // Verificar si ya existe un competidor con el mismo ID único
    const existingCompetitor = competitors.get(competitorKey);
    
    if (existingCompetitor) {
        // Si el competidor ya está conectado con otro WebSocket, desconectar el anterior
        if (existingCompetitor.wsClientId && existingCompetitor.wsClientId !== clientId) {
            logger.warn(`⚠️ Competidor ${competitorKey} (${data.competitorNumber}) ya conectado con ${existingCompetitor.wsClientId}, desconectando anterior`);
            
            // Buscar y cerrar la conexión anterior
            wss.clients.forEach(client => {
                if (client.readyState === WebSocket.OPEN) {
                    // Enviar mensaje de desconexión forzada al cliente anterior
                    client.send(JSON.stringify({
                        type: 'connection_terminated',
                        reason: 'new_connection',
                        deviceId: data.deviceId
                    }));
                }
            });
            
            // Limpiar heartbeat anterior
            heartbeats.delete(existingCompetitor.wsClientId);
        }
        
        // Actualizar el competidor existente
        logger.info(`🔄 Actualizando competidor existente: ${competitorKey} (${data.competitorNumber}) con nueva conexión ${clientId}`);
        existingCompetitor.name = data.pilotName || data.name; // Compatibilidad con ambos campos
        existingCompetitor.number = data.competitorNumber || data.number; // Compatibilidad con ambos campos
        existingCompetitor.category = data.category;
        existingCompetitor.categoryColor = data.categoryColor;
        existingCompetitor.stage = data.stage || 0; // Agregar información de etapa
        existingCompetitor.connected = true;
        existingCompetitor.timestamp = new Date();
        existingCompetitor.wsClientId = clientId; // Actualizar el clientId de WebSocket
        
        // Broadcast actualización
        broadcastToAll({
            type: 'device_connected',
            data: existingCompetitor
        });
    } else {
        // Crear nuevo competidor
        const competitor = {
            id: competitorKey, // Usar competitorKey como ID principal
            competitorId: competitorKey, // ID único del competidor
            deviceId: data.deviceId, // ID técnico del dispositivo
            name: data.pilotName || data.name, // Compatibilidad con ambos campos
            number: data.competitorNumber || data.number, // Compatibilidad con ambos campos
            category: data.category,
            categoryColor: data.categoryColor,
            stage: data.stage || 0, // Agregar información de etapa
            // NO asignar ubicación por defecto - esperar ubicación real
            connected: true,
            timestamp: new Date(),
            wsClientId: clientId
        };
        
        competitors.set(competitorKey, competitor); // Usar competitorKey como clave
        logger.info(`✅ Nuevo competidor registrado: ${competitorKey} (${data.competitorNumber}) con conexión ${clientId}`);
        
        // Broadcast a todos los clientes
        broadcastToAll({
            type: 'device_connected',
            data: competitor
        });
    }
}

function handleStageChanged(ws, data, clientId) {
    logger.info(`🔄 Cambio de etapa detectado: ${clientId} - Etapa ${data.oldStage} -> ${data.newStage}`);
    
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (competitor) {
        const oldStage = competitor.stage || 0;
        competitor.stage = data.newStage;
        competitor.timestamp = new Date();
        
        // Si es una reconexión, actualizar también el wsClientId por si cambió
        if (data.isReconnection) {
            competitor.wsClientId = clientId;
            logger.info(`🔄 Reconexión detectada - Actualizando wsClientId para competidor ${competitor.deviceId}`);
        }
        
        broadcastToAll({
            type: 'stage_changed',
            data: {
                deviceId: competitor.deviceId,
                oldStage: oldStage,
                newStage: data.newStage,
                isReconnection: data.isReconnection || false
            }
        });
        
        logger.info(`✅ Etapa actualizada para competidor ${competitor.deviceId}: ${oldStage} -> ${data.newStage}`);
    } else {
        logger.warn(`⚠️ No se encontró competidor para actualizar etapa con clientId: ${clientId}`);
        
        // Si es una reconexión y no se encuentra el competidor, intentar buscarlo por deviceId
        if (data.isReconnection && data.deviceId) {
            const competitorByDeviceId = Array.from(competitors.values()).find(c => c.deviceId === data.deviceId);
            if (competitorByDeviceId) {
                competitorByDeviceId.stage = data.newStage;
                competitorByDeviceId.wsClientId = clientId;
                competitorByDeviceId.timestamp = new Date();
                
                broadcastToAll({
                    type: 'stage_changed',
                    data: {
                        deviceId: data.deviceId,
                        oldStage: 0,
                        newStage: data.newStage,
                        isReconnection: true
                    }
                });
                
                logger.info(`✅ Competidor encontrado por deviceId - Etapa actualizada: ${data.deviceId} -> ${data.newStage}`);
            }
        }
    }
}

function handleLocationUpdate(ws, data, clientId) {
    logger.info(`📍 Actualización de ubicación recibida de ${clientId}: ${JSON.stringify(data)}`);
    
    // Buscar el competidor por wsClientId primero, luego por deviceId
    let competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (!competitor && data.deviceId) {
        competitor = Array.from(competitors.values()).find(c => c.deviceId === data.deviceId);
        if (competitor) {
            // Restaurar la conexión WebSocket
            competitor.wsClientId = clientId;
            competitor.connected = true;
            logger.info(`🔄 Restaurando conexión WebSocket para competidor ${competitor.deviceId}`);
        }
    }
    
    if (competitor) {
        // El teléfono envía latitude y longitude por separado
        competitor.location = {
            latitude: data.latitude,
            longitude: data.longitude,
            timestamp: data.timestamp
        };
        
        // NUEVO: Información de movimiento
        competitor.isMoving = data.isMoving !== undefined ? data.isMoving : true;
        competitor.speed = data.speed || 0;
        competitor.accuracy = data.accuracy || 0;
        competitor.timestamp = new Date();
        
        broadcastToAll({
            type: 'location_updated',
            data: {
                deviceId: competitor.deviceId,
                competitorId: competitor.competitorId, // Agregar competitorId para compatibilidad
                location: competitor.location,
                isMoving: competitor.isMoving,
                speed: competitor.speed,
                accuracy: competitor.accuracy
            }
        });
        
        const movementStatus = competitor.isMoving ? "EN MOVIMIENTO" : "DETENIDO";
        logger.info(`✅ Ubicación actualizada para competidor ${competitor.deviceId}: ${data.latitude}, ${data.longitude} - ${movementStatus}`);
    } else {
        logger.warn(`⚠️ No se encontró competidor para actualizar ubicación con clientId: ${clientId} o deviceId: ${data.deviceId}`);
    }
}

async function handleVideoStream(ws, data, clientId) {
    try {
        const frameSize = data.frame?.length || data.videoData?.length || 0;
        const codec = data.codec || 'h264';
        const format = data.format || 'h264';
        
        // Validar datos de entrada
        if (!data || (!data.frame && !data.videoData)) {
            logger.warn(`⚠️ Datos de video inválidos de ${clientId}`);
            return;
        }
        
        // Log optimizado para video H.264
        if (frameSize > 0 && Math.random() < 0.05) { // Solo 5% de los frames
            logger.info(`📹 Video ${codec.toUpperCase()} de ${clientId}, tamaño: ${frameSize} bytes, formato: ${format}`);
        }
    
        // Buscar el competidor por wsClientId primero, luego por deviceId
        let competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
        if (!competitor && data.deviceId) {
            competitor = Array.from(competitors.values()).find(c => c.deviceId === data.deviceId);
            if (competitor) {
                // Restaurar la conexión WebSocket
                competitor.wsClientId = clientId;
                competitor.connected = true;
                logger.info(`🔄 Restaurando conexión WebSocket para competidor ${competitor.deviceId} (video)`);
            }
        }
        
        if (competitor) {
            let videoData = data.frame || data.videoData;
            
            // STREAMING NATIVO H.264 1280x720 30 FPS (GALAXY A06 5G)
            const codec = data.codec || 'h264';
            const format = data.format || 'h264';
            const resolution = data.resolution || '1280x720';
            const fps = data.fps || 30;
            
            // Guardar el último frame para reconexión
            const videoFrame = {
                deviceId: competitor.deviceId,
                videoData: videoData,
                codec: codec,
                format: format,
                resolution: resolution,
                fps: fps,
                quality: 'high',
                timestamp: Date.now()
            };
            
            lastVideoFrames.set(competitor.deviceId, videoFrame);
            
            broadcastToAll({
                type: 'video_stream',
                data: videoFrame
            });
            
            // Optimización de memoria para video de alta calidad
            const activeClients = Array.from(wss.clients).filter(client => client.readyState === WebSocket.OPEN).length;
            if (frameSize > 50000 && activeClients > 0 && global.gc) {
                global.gc();
            }
        }
    } catch (error) {
        logger.error(`❌ Error procesando video stream de ${clientId}: ${error.message}`);
        
        // Manejo específico de errores de video
        if (error.message.includes('memory') || error.message.includes('allocation')) {
            logger.error('🚨 Error de memoria en procesamiento de video');
            // Limpiar buffers de video si es necesario
            if (videoBuffers.has(clientId)) {
                videoBuffers.delete(clientId);
                logger.info(`🧹 Buffer de video limpiado para ${clientId}`);
            }
        }
    }
}

function handleLocationStatus(ws, data, clientId) {
    logger.info(`📍 Estado de ubicación recibido de ${clientId}: ${JSON.stringify(data)}`);
    
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (competitor) {
        competitor.locationActive = data.active;
        competitor.timestamp = new Date();
        
        broadcastToAll({
            type: 'location_status_updated',
            data: {
                deviceId: competitor.deviceId,
                locationActive: data.active
            }
        });
    }
}

function handleCameraStatus(ws, data, clientId) {
    logger.info(`📹 Estado de cámara recibido de ${clientId}: ${JSON.stringify(data)}`);
    
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (competitor) {
        competitor.cameraActive = data.active;
        competitor.timestamp = new Date();
        
        broadcastToAll({
            type: 'camera_status_updated',
            data: {
                deviceId: competitor.deviceId,
                cameraActive: data.active
            }
        });
    }
}

function handleRecordingStatus(ws, data, clientId) {
    logger.info(`📝 Estado de grabación recibido de ${clientId}: ${JSON.stringify(data)}`);
    
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (competitor) {
        competitor.isRecording = data.recording;
        competitor.timestamp = new Date();
        
        broadcastToAll({
            type: 'recording_status',
            data: {
                deviceId: competitor.deviceId,
                recording: data.recording
            }
        });
    }
}

function handleCompetitorDisconnect(ws, clientId) {
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
        if (competitor) {
        logger.info(`❌ Desconectando competidor ${competitor.deviceId} (conexión ${clientId})`);
        
        competitor.connected = false;
        competitor.wsClientId = null;
        heartbeats.delete(clientId);
        
        broadcastToAll({
            type: 'device_disconnected',
            data: {
                deviceId: competitor.deviceId,
                name: competitor.name,
                reason: 'disconnect'
            }
        });
        
        logger.info(`✅ Competidor ${competitor.deviceId} marcado como desconectado`);
    } else {
        logger.warn(`⚠️ No se encontró competidor para desconectar con clientId: ${clientId}`);
    }
}

function handleHeartbeat(ws, data, clientId) {
    heartbeats.set(clientId, Date.now());
    
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (competitor) {
        competitor.timestamp = new Date();
        competitor.connected = true;
        
        // Broadcast heartbeat al dashboard para mantener LED de conexión activo
        broadcastToAll({
            type: 'heartbeat_received',
            data: {
                deviceId: competitor.deviceId,
                timestamp: new Date().toISOString()
            }
        });
        
        // CRÍTICO: También enviar device_connected para reactivar la ficha
        broadcastToAll({
            type: 'device_connected',
            data: {
                ...competitor,
                connected: true,
                timestamp: new Date().toISOString()
            }
        });
        
        logger.info(`💓 Heartbeat + device_connected enviado para ${competitor.deviceId}`);
    }
    
    // Responder al heartbeat
    ws.send(JSON.stringify({
        type: 'heartbeat_response',
        timestamp: new Date().toISOString()
    }));
}

function handleEmergencyAlert(ws, data, clientId) {
    const alertType = data.type || 'yellow';
    logger.warn(`🚨 ALERTA DE EMERGENCIA: ${alertType} desde ${clientId}`);
    
    // Broadcast a todos los clientes conectados
    broadcastToAll({
        type: 'emergency_alert',
        data: {
            type: alertType,
            timestamp: new Date().toISOString(),
            source: clientId
        }
    });
    
    logger.info(`✅ Alerta de emergencia ${alertType} broadcast a todos los clientes`);
}

function handleEmergencyAudio(ws, data, clientId) {
    logger.warn(`🎤 EMERGENCIA CON AUDIO: Competidor ${data.competitorNumber} desde ${clientId}`);
    
    // Verificar que audioData existe y es válido
    if (!data.audioData) {
        logger.error(`❌ audioData no encontrado en emergencia de ${clientId}`);
        return;
    }
    
    logger.info(`📊 Tamaño de audioData: ${data.audioData.length} caracteres`);
    logger.info(`📊 Primeros 50 caracteres: ${data.audioData.substring(0, 50)}`);
    
    const emergencyData = {
        competitorNumber: data.competitorNumber,
        pilotName: data.pilotName,
        category: data.category,
        audioData: data.audioData,
        latitude: data.latitude || 0,
        longitude: data.longitude || 0,
        timestamp: new Date().toISOString(),
        source: clientId,
        message: data.message
    };
    
    // Guardar mensaje de emergencia
    saveEmergencyMessage(emergencyData).then(filename => {
        logger.info(`💾 Emergencia guardada como: ${filename}`);
        emergencyData.filename = filename;
    }).catch(error => {
        logger.error(`❌ Error guardando emergencia: ${error.message}`);
    });
    
    // Broadcast a todos los clientes conectados
    broadcastToAll({
        type: 'emergency_audio_alert',
        data: emergencyData
    });
    
    logger.info(`✅ Emergencia con audio broadcast a todos los clientes`);
}

function handleAlertMessage(ws, data, clientId) {
    logger.warn(`⚠️ ALERTA Y AYUDA: Competidor ${data.competitorNumber} desde ${clientId}`);
    
    const alertData = {
        competitorNumber: data.competitorNumber,
        pilotName: data.pilotName,
        category: data.category,
        latitude: data.latitude || 0,
        longitude: data.longitude || 0,
        timestamp: new Date().toISOString(),
        source: clientId,
        messageType: data.messageType,
        message: data.message
    };
    
    // Guardar mensaje de alerta
    saveAlertMessage(alertData).then(filename => {
        logger.info(`💾 Alerta guardada como: ${filename}`);
        alertData.filename = filename;
    }).catch(error => {
        logger.error(`❌ Error guardando alerta: ${error.message}`);
    });
    
    // Broadcast a todos los clientes conectados
    broadcastToAll({
        type: 'alert_message',
        data: alertData
    });
    
    logger.info(`✅ Alerta y ayuda broadcast a todos los clientes`);
}

function handleAlertVoice(ws, data, clientId) {
    logger.warn(`🎤 ALERTA CON VOZ: Competidor ${data.competitorNumber} desde ${clientId}`);
    
    // Verificar que audioData existe y es válido
    if (!data.audioData) {
        logger.error(`❌ audioData no encontrado en alerta de voz de ${clientId}`);
        return;
    }
    
    logger.info(`📊 Tamaño de audioData: ${data.audioData.length} caracteres`);
    
    const alertVoiceData = {
        competitorNumber: data.competitorNumber,
        pilotName: data.pilotName,
        category: data.category,
        audioData: data.audioData,
        latitude: data.latitude || 0,
        longitude: data.longitude || 0,
        timestamp: new Date().toISOString(),
        source: clientId,
        message: data.message
    };
    
    // Guardar mensaje de alerta con voz
    saveAlertMessage(alertVoiceData).then(filename => {
        logger.info(`💾 Alerta con voz guardada como: ${filename}`);
        alertVoiceData.filename = filename;
    }).catch(error => {
        logger.error(`❌ Error guardando alerta con voz: ${error.message}`);
    });
    
    // Broadcast a todos los clientes conectados
    broadcastToAll({
        type: 'alert_voice',
        data: alertVoiceData
    });
    
    logger.info(`✅ Alerta con voz broadcast a todos los clientes`);
}

function handleStageCircleUpdate(ws, data, clientId) {
    logger.info(`🔄 Actualización de círculo de etapa: Competidor ${data.competitorNumber} Etapa ${data.stage} desde ${clientId}`);
    
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (competitor) {
        const oldStage = competitor.stage || 0;
        competitor.stage = data.stage;
        competitor.timestamp = new Date();
        
        // Broadcast a todos los clientes conectados
        broadcastToAll({
            type: 'stage_changed',
            data: {
                deviceId: competitor.deviceId,
                oldStage: oldStage,
                newStage: data.stage,
                competitorNumber: data.competitorNumber,
                pilotName: data.pilotName,
                category: data.category,
                isReconnection: true
            }
        });
        
        logger.info(`✅ Círculo de etapa actualizado para competidor ${competitor.deviceId}: ${oldStage} -> ${data.stage}`);
    } else {
        logger.warn(`⚠️ No se encontró competidor para actualizar círculo de etapa con clientId: ${clientId}`);
    }
}

function handleRecordingHeartbeat(ws, data, clientId) {
    logger.info(`💓 Heartbeat de grabación recibido de ${clientId}: ${JSON.stringify(data)}`);
    
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (competitor) {
        competitor.isRecording = data.recording;
        competitor.lastRecordingHeartbeat = Date.now();
        competitor.timestamp = new Date();
        
        // Broadcast a todos los clientes conectados
        broadcastToAll({
            type: 'recording_heartbeat',
            data: {
                deviceId: competitor.deviceId,
                recording: data.recording,
                timestamp: new Date().toISOString()
            }
        });
        
        logger.info(`✅ Heartbeat de grabación broadcast para competidor ${competitor.deviceId}`);
    } else {
        logger.warn(`⚠️ No se encontró competidor para heartbeat de grabación con clientId: ${clientId}`);
    }
}

function handleStageInfo(ws, data, clientId) {
    logger.info(`ℹ️ Información de etapa recibida de ${clientId}: ${JSON.stringify(data)}`);
    
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (competitor) {
        competitor.stage = data.stage || 0;
        competitor.timestamp = new Date();
        
        // Broadcast a todos los clientes conectados
        broadcastToAll({
            type: 'stage_info',
            data: {
                deviceId: competitor.deviceId,
                stage: data.stage,
                timestamp: new Date().toISOString()
            }
        });
        
        logger.info(`✅ Información de etapa broadcast para competidor ${competitor.deviceId}`);
    } else {
        logger.warn(`⚠️ No se encontró competidor para información de etapa con clientId: ${clientId}`);
    }
}

function handleTestConnection(ws, data, clientId) {
    logger.info(`🧪 Test de conexión recibido de ${clientId}: ${JSON.stringify(data)}`);
    
    // Responder al test de conexión
    ws.send(JSON.stringify({
        type: 'test_connection_response',
        data: {
            status: 'ok',
            timestamp: new Date().toISOString(),
            message: 'Conexión WebSocket funcionando correctamente'
        }
    }));
    
    logger.info(`✅ Respuesta de test de conexión enviada a ${clientId}`);
}

function handleStageUpdate(ws, data, clientId) {
    logger.info(`🔄 Actualización de etapa recibida de ${clientId}: ${JSON.stringify(data)}`);
    
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (competitor) {
        const oldStage = competitor.stage || 0;
        competitor.stage = data.stage || 0;
        competitor.timestamp = new Date();
        
        // Broadcast a todos los clientes conectados
        broadcastToAll({
            type: 'stage_changed',
            data: {
                deviceId: competitor.deviceId,
                oldStage: oldStage,
                newStage: data.stage,
                competitorNumber: data.competitorNumber,
                pilotName: data.pilotName,
                category: data.category,
                isReconnection: true
            }
        });
        
        logger.info(`✅ Actualización de etapa broadcast para competidor ${competitor.deviceId}: ${oldStage} -> ${data.stage}`);
    } else {
        logger.warn(`⚠️ No se encontró competidor para actualización de etapa con clientId: ${clientId}`);
    }
}

function handleCameraStatusUpdated(ws, data, clientId) {
    logger.info(`📹 Estado de cámara actualizado de ${clientId}: ${JSON.stringify(data)}`);
    
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (competitor) {
        competitor.cameraActive = data.cameraActive || false;
        competitor.timestamp = new Date();
        
        // Broadcast a todos los clientes conectados
        broadcastToAll({
            type: 'camera_status_updated',
            data: {
                deviceId: competitor.deviceId,
                competitorId: competitor.competitorId, // Agregar competitorId para compatibilidad
                cameraActive: data.cameraActive,
                timestamp: new Date().toISOString()
            }
        });
        
        logger.info(`✅ Estado de cámara broadcast para competidor ${competitor.deviceId} (${competitor.competitorId}): ${data.cameraActive}`);
    } else {
        logger.warn(`⚠️ No se encontró competidor para estado de cámara con clientId: ${clientId}`);
    }
}

function handleLocationStatusUpdated(ws, data, clientId) {
    logger.info(`📍 Estado de ubicación actualizado de ${clientId}: ${JSON.stringify(data)}`);
    
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (competitor) {
        competitor.locationActive = data.locationActive || false;
        competitor.timestamp = new Date();
        
        // Broadcast a todos los clientes conectados
        broadcastToAll({
            type: 'location_status_updated',
            data: {
                deviceId: competitor.deviceId,
                competitorId: competitor.competitorId, // Agregar competitorId para compatibilidad
                locationActive: data.locationActive,
                timestamp: new Date().toISOString()
            }
        });
        
        logger.info(`✅ Estado de ubicación broadcast para competidor ${competitor.deviceId} (${competitor.competitorId}): ${data.locationActive}`);
    } else {
        logger.warn(`⚠️ No se encontró competidor para estado de ubicación con clientId: ${clientId}`);
    }
}

function handleRequestCameraStates(ws, clientId) {
    logger.info(`📡 Enviando estados de cámaras a ${clientId}`);
    
    // Enviar estado actual de todas las cámaras
    competitors.forEach(competitor => {
        if (competitor.cameraActive !== undefined) {
            ws.send(JSON.stringify({
                type: 'camera_status_updated',
                data: {
                    deviceId: competitor.deviceId,
                    cameraActive: competitor.cameraActive
                }
            }));
        }
    });
    
    logger.info(`✅ Estados de cámaras enviados a ${clientId}`);
}

function handleTrackExported(ws, data, clientId) {
    logger.info(`📤 Track exportado por ${clientId}: ${JSON.stringify(data)}`);
    
    // Buscar el competidor por wsClientId
    const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
    if (competitor) {
        // Marcar que el competidor está en estado de espera (etapa reseteada)
        competitor.stage = 0;
        competitor.timestamp = new Date();
        
        // Broadcast a todos los clientes conectados
        broadcastToAll({
            type: 'track_exported',
            data: {
                deviceId: competitor.deviceId,
                competitorId: competitor.competitorId,
                stage: 0,
                timestamp: new Date().toISOString()
            }
        });
        
        logger.info(`✅ Track exportado broadcast para competidor ${competitor.deviceId} - Etapa reseteada a 0`);
    } else {
        logger.warn(`⚠️ No se encontró competidor para track exportado con clientId: ${clientId}`);
    }
}

// Función para manejar reconexión de video
function handleVideoReconnect(ws, data, clientId) {
    logger.info(`🔄 Procesando reconexión de video: Dispositivo ${data.deviceId}, Monitor ${data.monitorId}`);
    
    // Buscar el competidor por deviceId
    const competitor = competitors.get(data.deviceId);
    if (competitor && competitor.cameraActive) {
        logger.info(`✅ Competidor encontrado y cámara activa: ${data.deviceId}`);
        
        // Enviar confirmación de reconexión al dashboard
        ws.send(JSON.stringify({
            type: 'video_reconnect_confirmed',
            data: {
                deviceId: data.deviceId,
                monitorId: data.monitorId,
                cameraActive: true,
                timestamp: new Date().toISOString()
            }
        }));
        
        // Enviar el último frame disponible para restaurar el video inmediatamente
        const lastFrame = lastVideoFrames.get(data.deviceId);
        if (lastFrame) {
            logger.info(`📹 Enviando último frame para restaurar video: ${data.deviceId}`);
            ws.send(JSON.stringify({
                type: 'video_stream',
                data: lastFrame
            }));
        }
        
        // Broadcast a todos los clientes para reactivar el video
        broadcastToAll({
            type: 'video_reconnect_request',
            data: {
                deviceId: data.deviceId,
                monitorId: data.monitorId,
                cameraActive: true,
                timestamp: new Date().toISOString()
            }
        });
        
        logger.info(`✅ Reconexión de video confirmada para dispositivo ${data.deviceId} en monitor ${data.monitorId}`);
    } else {
        logger.warn(`⚠️ No se pudo reconectar video: Dispositivo ${data.deviceId} no encontrado o cámara inactiva`);
        
        // Enviar error de reconexión
        ws.send(JSON.stringify({
            type: 'video_reconnect_error',
            data: {
                deviceId: data.deviceId,
                monitorId: data.monitorId,
                error: 'Device not found or camera inactive',
                timestamp: new Date().toISOString()
            }
        }));
    }
}

// Función para enviar todos los estados actuales
function handleRequestAllStates(ws, clientId) {
    logger.info(`📡 Enviando todos los estados actuales a ${clientId}`);
    
    // Enviar estado de cada competidor
    competitors.forEach((competitor, deviceId) => {
        // Enviar evento de conexión del dispositivo primero
        ws.send(JSON.stringify({
            type: 'device_connected',
            data: {
                ...competitor,
                connected: true, // Forzar como conectado durante reconexión
                timestamp: new Date().toISOString()
            }
        }));
        
        logger.info(`📡 Enviando device_connected para reconexión: ${deviceId}`);
        // Enviar estado de cámara
        if (competitor.cameraActive !== undefined) {
            ws.send(JSON.stringify({
                type: 'camera_status_updated',
                data: {
                    deviceId: deviceId,
                    cameraActive: competitor.cameraActive,
                    timestamp: new Date().toISOString()
                }
            }));
        }
        
        // Enviar estado de ubicación
        if (competitor.locationActive !== undefined) {
            ws.send(JSON.stringify({
                type: 'location_status_updated',
                data: {
                    deviceId: deviceId,
                    locationActive: competitor.locationActive,
                    timestamp: new Date().toISOString()
                }
            }));
        }
        
        // Enviar estado de grabación
        if (competitor.recording !== undefined) {
            ws.send(JSON.stringify({
                type: 'recording_status_updated',
                data: {
                    deviceId: deviceId,
                    recording: competitor.recording,
                    timestamp: new Date().toISOString()
                }
            }));
        }
        
        // Enviar etapa actual
        if (competitor.stage !== undefined) {
            ws.send(JSON.stringify({
                type: 'stage_changed',
                data: {
                    deviceId: deviceId,
                    oldStage: 0,
                    newStage: competitor.stage,
                    competitorNumber: competitor.competitorNumber,
                    pilotName: competitor.pilotName,
                    category: competitor.category,
                    isReconnection: true,
                    timestamp: new Date().toISOString()
                }
            }));
        }
        
        // Enviar ubicación actual si existe
        if (competitor.latitude && competitor.longitude) {
            ws.send(JSON.stringify({
                type: 'location_update',
                data: {
                    deviceId: deviceId,
                    latitude: competitor.latitude,
                    longitude: competitor.longitude,
                    accuracy: competitor.accuracy || 0,
                    timestamp: new Date().toISOString()
                }
            }));
        }
        
        // Enviar último frame de video si existe y la cámara está activa
        if (competitor.cameraActive) {
            const lastFrame = lastVideoFrames.get(deviceId);
            if (lastFrame) {
                logger.info(`📹 Enviando último frame de video para ${deviceId}`);
                ws.send(JSON.stringify({
                    type: 'video_stream',
                    data: lastFrame
                }));
            }
        }
    });
    
    logger.info(`✅ Todos los estados enviados a ${clientId} (${competitors.size} dispositivos)`);
}

// Función para manejar solicitud de video para monitor específico
function handleRequestVideoForMonitor(ws, data, clientId) {
    logger.info(`📹 Procesando solicitud de video para monitor: Dispositivo ${data.deviceId}, Monitor ${data.monitorId}`);
    
    // Buscar el competidor por deviceId
    const competitor = competitors.get(data.deviceId);
    if (competitor && competitor.cameraActive) {
        logger.info(`✅ Competidor encontrado y cámara activa: ${data.deviceId}`);
        
        // Enviar confirmación de asignación de monitor
        ws.send(JSON.stringify({
            type: 'video_monitor_assigned',
            data: {
                deviceId: data.deviceId,
                monitorId: data.monitorId,
                cameraActive: true,
                timestamp: new Date().toISOString()
            }
        }));
        
        // Enviar el último frame disponible inmediatamente
        const lastFrame = lastVideoFrames.get(data.deviceId);
        if (lastFrame) {
            logger.info(`📹 Enviando último frame para monitor ${data.monitorId}: ${data.deviceId}`);
            const videoFrameWithMonitor = {
                ...lastFrame,
                monitorId: data.monitorId // Agregar monitorId al frame
            };
            logger.info(`📹 Frame enviado con monitorId: ${data.monitorId}`);
            ws.send(JSON.stringify({
                type: 'video_stream',
                data: videoFrameWithMonitor
            }));
        } else {
            logger.warn(`⚠️ No hay frame disponible para dispositivo: ${data.deviceId}`);
        }
        
        // Broadcast a todos los clientes para notificar la asignación
        broadcastToAll({
            type: 'video_monitor_assigned',
            data: {
                deviceId: data.deviceId,
                monitorId: data.monitorId,
                cameraActive: true,
                timestamp: new Date().toISOString()
            }
        });
        
        logger.info(`✅ Video asignado al monitor ${data.monitorId} para dispositivo ${data.deviceId}`);
    } else {
        logger.warn(`⚠️ No se pudo asignar video: Dispositivo ${data.deviceId} no encontrado o cámara inactiva`);
        
        // Enviar error de asignación
        ws.send(JSON.stringify({
            type: 'video_monitor_error',
            data: {
                deviceId: data.deviceId,
                monitorId: data.monitorId,
                error: 'Device not found or camera inactive',
                timestamp: new Date().toISOString()
            }
        }));
    }
}



function broadcastToAll(message) {
    // OPTIMIZACIÓN: Serializar el mensaje una sola vez
    let messageString;
    try {
        messageString = JSON.stringify(message);
    } catch (error) {
        logger.error(`❌ Error serializando mensaje: ${error.message}`);
        return;
    }
    
    // OPTIMIZACIÓN: Contar clientes activos para logging
    let activeClients = 0;
    
    wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
            try {
                client.send(messageString);
                activeClients++;
            } catch (error) {
                logger.warn(`⚠️ Error enviando mensaje a cliente: ${error.message}`);
            }
        }
    });
    
    // OPTIMIZACIÓN: Solo loggear cada 100 mensajes para reducir spam
    if (Math.random() < 0.01) {
        logger.info(`📡 Broadcast enviado a ${activeClients} clientes activos`);
    }
}

// DECODIFICADOR H.264 CON FFMPEG

// Manejar solicitud de estados de ubicación
function handleRequestLocationStates(ws, clientId) {
    try {
        logger.info(`📡 Enviando estados de ubicación a ${clientId}`);
        
        // Enviar estado actual de todos los competidores
        competitors.forEach(competitor => {
            if (competitor.locationActive !== undefined) {
                ws.send(JSON.stringify({
                    type: 'location_status_updated',
                    data: {
                        deviceId: competitor.deviceId,
                        competitorId: competitor.competitorId, // Agregar competitorId para compatibilidad
                        locationActive: competitor.locationActive,
                        timestamp: new Date().toISOString()
                    }
                }));
                logger.info(`📡 Estado de ubicación enviado para ${competitor.deviceId}: ${competitor.locationActive}`);
            }
        });
        
        logger.info(`✅ Estados de ubicación enviados a ${clientId}`);
        
    } catch (error) {
        logger.error(`❌ Error manejando solicitud de estados de ubicación: ${error.message}`);
    }
}

// Manejar solicitud de ubicación actual
function handleRequestLocationUpdate(ws, data, clientId) {
    try {
        const { deviceId } = data;
        
        if (!deviceId) {
            logger.error(`❌ Solicitud de ubicación inválida: deviceId=${deviceId}`);
            return;
        }
        
        // Buscar el competidor
        let competitor = competitors.get(deviceId);
        if (!competitor) {
            // Si no se encuentra por deviceId, buscar por competitorId
            competitor = Array.from(competitors.values()).find(c => c.deviceId === deviceId);
        }
        if (!competitor) {
            logger.error(`❌ Competidor no encontrado para solicitud de ubicación: ${deviceId}`);
            return;
        }
        
        // Buscar el WebSocket del dispositivo Android usando wsClientId
        const deviceWs = Array.from(wss.clients).find(client => {
            return client.clientId === competitor.wsClientId && client.readyState === WebSocket.OPEN;
        });
        
        if (!deviceWs) {
            logger.error(`❌ Dispositivo Android no encontrado para solicitud de ubicación: ${deviceId}`);
            return;
        }
        
        // Enviar solicitud de ubicación al dispositivo Android
        const command = {
            type: 'request_location_update',
            data: {
                timestamp: Date.now()
            }
        };
        
        deviceWs.send(JSON.stringify(command));
        logger.info(`📤 Solicitud de ubicación enviada a ${deviceId}`);
        
    } catch (error) {
        logger.error(`❌ Error manejando solicitud de ubicación: ${error.message}`);
    }
}

// Manejar comando de cámara remoto
function handleCameraCommand(ws, data, clientId) {
    try {
        const { deviceId, action } = data;
        
        if (!deviceId || !action) {
            logger.error(`❌ Comando de cámara inválido: deviceId=${deviceId}, action=${action}`);
            return;
        }
        
        // Buscar el competidor por deviceId en todos los competidores
        let competitor = Array.from(competitors.values()).find(c => c.deviceId === deviceId);
        logger.info(`🔍 Buscando competidor por deviceId: ${deviceId}`);
        logger.info(`🔍 Competidor encontrado por deviceId: ${competitor ? 'SÍ' : 'NO'}`);
        
        if (!competitor) {
            logger.error(`❌ Competidor no encontrado para comando de cámara: ${deviceId}`);
            logger.error(`🔍 Competidores disponibles: ${Array.from(competitors.keys()).join(', ')}`);
            logger.error(`🔍 Competidores con deviceId: ${Array.from(competitors.values()).map(c => c.deviceId).join(', ')}`);
            return;
        }
        
        logger.info(`✅ Competidor encontrado: ${competitor.deviceId}, wsClientId: ${competitor.wsClientId}`);
        
        // Buscar el WebSocket del dispositivo Android usando wsClientId
        logger.info(`🔍 Buscando WebSocket para wsClientId: ${competitor.wsClientId}`);
        logger.info(`🔍 Clientes conectados: ${wss.clients.size}`);
        
        let deviceWs = Array.from(wss.clients).find(client => {
            const found = client.clientId === competitor.wsClientId && client.readyState === WebSocket.OPEN;
            if (found) {
                logger.info(`✅ WebSocket encontrado: clientId=${client.clientId}, readyState=${client.readyState}`);
            }
            return found;
        });
        
        if (!deviceWs) {
            logger.error(`❌ Dispositivo Android no encontrado para comando de cámara: ${deviceId}`);
            logger.error(`🔍 Competidor encontrado: ${competitor ? 'SÍ' : 'NO'}`);
            logger.error(`🔍 wsClientId: ${competitor?.wsClientId || 'NO'}`);
            logger.error(`🔍 Clientes conectados: ${wss.clients.size}`);
            return;
        }
        
        // Enviar comando al dispositivo Android
        const command = {
            type: 'camera_command',
            data: {
                action: action,
                timestamp: Date.now()
            }
        };
        
        deviceWs.send(JSON.stringify(command));
        logger.info(`📤 Comando de cámara enviado a ${deviceId}: ${action}`);
        
        // NO actualizar estado inmediatamente - esperar confirmación del dispositivo Android
        // El estado se actualizará cuando el dispositivo Android envíe camera_status_updated
        
        logger.info(`⏳ Comando de cámara enviado a ${deviceId}, esperando confirmación del dispositivo`);
        
    } catch (error) {
        logger.error(`❌ Error manejando comando de cámara: ${error.message}`);
    }
}

// Crear directorio de waypoints si no existe
const waypointsDir = path.join(__dirname, 'uploads', 'waypoints');
if (!fs.existsSync(waypointsDir)) {
    fs.mkdirSync(waypointsDir, { recursive: true });
}

// Endpoint para subir archivos GPX de waypoints
app.post('/api/upload-waypoint', (req, res) => {
    try {
        // Usar multer para manejar la subida de archivos
        const upload = multer({
            storage: multer.diskStorage({
                destination: function (req, file, cb) {
                    cb(null, waypointsDir);
                },
                filename: function (req, file, cb) {
                    // Determinar el tipo basado en el nombre del campo
                    const fieldName = file.fieldname;
                    if (fieldName === 'start') {
                        cb(null, 'partida.gpx');
                    } else if (fieldName === 'finish') {
                        cb(null, 'meta.gpx');
                    } else {
                        // Fallback: usar el tipo del body si está disponible
                        const type = req.body.type;
                        if (type === 'start') {
                            cb(null, 'partida.gpx');
                        } else if (type === 'finish') {
                            cb(null, 'meta.gpx');
                        } else {
                            cb(null, `${type || 'unknown'}.gpx`);
                        }
                    }
                }
            })
        }).fields([
            { name: 'start', maxCount: 1 },
            { name: 'finish', maxCount: 1 }
        ]);

        upload(req, res, function(err) {
            if (err) {
                logger.error(`❌ Error subiendo archivo GPX: ${err.message}`);
                return res.status(500).json({ success: false, error: err.message });
            }

            // Verificar qué archivo se recibió
            let uploadedFile = null;
            let type = 'unknown';

            if (req.files && req.files.start && req.files.start[0]) {
                uploadedFile = req.files.start[0];
                type = 'start';
            } else if (req.files && req.files.finish && req.files.finish[0]) {
                uploadedFile = req.files.finish[0];
                type = 'finish';
            }

            if (!uploadedFile) {
                return res.status(400).json({ success: false, error: 'No se recibió archivo válido' });
            }

            logger.info(`✅ Archivo GPX guardado: ${uploadedFile.filename} (tipo: ${type})`);
            res.json({ 
                success: true, 
                filename: uploadedFile.filename,
                type: type,
                message: `Archivo GPX ${type} guardado correctamente`
            });
        });
    } catch (error) {
        logger.error(`❌ Error en endpoint upload-waypoint: ${error.message}`);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Servir dashboard
app.get('/racecontrol', (req, res) => {
    res.sendFile(path.join(__dirname, 'racecontrol.html'));
});

app.get('/dashboard.html', (req, res) => {
    res.sendFile(path.join(__dirname, 'racecontrol.html'));
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'racecontrol.html'));
});

// Verificar heartbeats cada 30 segundos (OPTIMIZADO)
setInterval(() => {
    const now = Date.now();
    const timeout = 15000; // 15 segundos sin heartbeat = desconectado
    
    // OPTIMIZACIÓN: Solo verificar si hay heartbeats activos
    if (heartbeats.size === 0) {
        return; // No hacer nada si no hay heartbeats
    }
    
    heartbeats.forEach((lastHeartbeat, clientId) => {
        if (now - lastHeartbeat > timeout) {
            logger.warn(`⏰ Timeout de heartbeat para: ${clientId} (${Math.round((now - lastHeartbeat) / 1000)}s sin respuesta)`);
            
            // Buscar el competidor por wsClientId
            const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
            if (competitor) {
                competitor.connected = false;
                competitor.wsClientId = null;
                
                broadcastToAll({
                    type: 'device_disconnected',
                    data: {
                        deviceId: competitor.deviceId,
                        name: competitor.name,
                        reason: 'timeout'
                    }
                });
                
                logger.info(`❌ Competidor ${competitor.deviceId} marcado como desconectado por timeout (${Math.round((now - lastHeartbeat) / 1000)}s)`);
            }
            
            heartbeats.delete(clientId);
        }
    });
}, 30000); // Verificar cada 30 segundos (menos frecuente)

// === FUNCIONES DE MANEJO DE TIEMPOS DE CARRERA ===

// Función para manejar guardado de tiempos de carrera
function handleSaveRaceTimes(ws, timesData, clientId) {
    try {
        // Actualizar tiempos en memoria
        raceTimes = timesData;
        
        // Guardar en archivo
        saveRaceTimesToFile();
        
        // Confirmar al cliente
        ws.send(JSON.stringify({
            type: 'race_times_saved',
            data: {
                success: true,
                timestamp: new Date().toISOString(),
                totalTimes: raceTimes.stock.length + raceTimes.pro.length + raceTimes.crossCountry.length
            }
        }));
        
        logger.info(`✅ Tiempos de carrera guardados exitosamente: ${raceTimes.stock.length + raceTimes.pro.length + raceTimes.crossCountry.length} tiempos totales`);
        
    } catch (error) {
        logger.error(`❌ Error guardando tiempos de carrera: ${error.message}`);
        
        // Enviar error al cliente
        ws.send(JSON.stringify({
            type: 'race_times_save_error',
            data: {
                success: false,
                error: error.message,
                timestamp: new Date().toISOString()
            }
        }));
    }
}

// Función para manejar solicitud de tiempos de carrera
function handleRequestRaceTimes(ws, clientId) {
    try {
        // Enviar tiempos actuales al cliente
        ws.send(JSON.stringify({
            type: 'race_times_loaded',
            data: raceTimes
        }));
        
        logger.info(`📡 Tiempos de carrera enviados a cliente ${clientId}: ${raceTimes.stock.length + raceTimes.pro.length + raceTimes.crossCountry.length} tiempos totales`);
        
    } catch (error) {
        logger.error(`❌ Error enviando tiempos de carrera: ${error.message}`);
        
        // Enviar error al cliente
        ws.send(JSON.stringify({
            type: 'race_times_load_error',
            data: {
                success: false,
                error: error.message,
                timestamp: new Date().toISOString()
            }
        }));
    }
}

// Función para manejar señal de sin movimiento
function handleNoMovementSignal(ws, data, clientId) {
    try {
        // Buscar el competidor por wsClientId
        const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
        if (competitor) {
            // Broadcast al dashboard
            broadcastToAll({
                type: 'no_movement_signal',
                data: {
                    deviceId: competitor.deviceId,
                    timestamp: data.timestamp || new Date().toISOString(),
                    isMoving: false
                }
            });
            
            logger.info(`🛑 Señal de sin movimiento broadcast para ${competitor.deviceId}`);
        } else {
            logger.warn(`⚠️ No se encontró competidor para señal de sin movimiento con clientId: ${clientId}`);
        }
    } catch (error) {
        logger.error(`❌ Error manejando señal de sin movimiento: ${error.message}`);
    }
}

// Función para manejar señal de movimiento
function handleMovementSignal(ws, data, clientId) {
    try {
        // Buscar el competidor por wsClientId
        const competitor = Array.from(competitors.values()).find(c => c.wsClientId === clientId);
        if (competitor) {
            // Broadcast al dashboard
            broadcastToAll({
                type: 'movement_signal',
                data: {
                    deviceId: competitor.deviceId,
                    timestamp: data.timestamp || new Date().toISOString(),
                    isMoving: true
                }
            });
            
            logger.info(`🏃 Señal de movimiento broadcast para ${competitor.deviceId}`);
        } else {
            logger.warn(`⚠️ No se encontró competidor para señal de movimiento con clientId: ${clientId}`);
        }
    } catch (error) {
        logger.error(`❌ Error manejando señal de movimiento: ${error.message}`);
    }
}

// Función para enviar waypoints guardados a un cliente
function sendSavedWaypointsToClient(ws) {
    try {
        const startWaypointPath = path.join(__dirname, 'uploads', 'waypoints', 'partida.gpx');
        const finishWaypointPath = path.join(__dirname, 'uploads', 'waypoints', 'meta.gpx');
        
        // Verificar si existen los archivos
        if (fs.existsSync(startWaypointPath) && fs.existsSync(finishWaypointPath)) {
            const startWaypointContent = fs.readFileSync(startWaypointPath, 'utf8');
            const finishWaypointContent = fs.readFileSync(finishWaypointPath, 'utf8');
            
            // Enviar waypoints al cliente
            ws.send(JSON.stringify({
                type: 'waypoints_auto_load',
                data: {
                    startWaypointGPX: startWaypointContent,
                    finishWaypointGPX: finishWaypointContent,
                    startFileName: 'partida.gpx',
                    finishFileName: 'meta.gpx',
                    timestamp: new Date().toISOString()
                }
            }));
            
            logger.info(`📡 Waypoints enviados automáticamente a cliente ${ws.clientId}`);
        }
    } catch (error) {
        logger.error(`❌ Error enviando waypoints automáticos: ${error.message}`);
    }
}

// ===== SISTEMA DE GESTIÓN DE CLAVES DEL SISTEMA =====

// Archivo para almacenar claves del sistema
const SYSTEM_KEYS_FILE = path.join(__dirname, 'data', 'system_keys.json');

// Claves por defecto del sistema
const DEFAULT_SYSTEM_KEYS = {
    config: '0707',
    clear: '0707',
    emergency: '0707',
    master: 'ce1fri'
};

// Función para cargar claves del sistema desde archivo
async function loadSystemKeysFromFile() {
    try {
        if (fs.existsSync(SYSTEM_KEYS_FILE)) {
            const keysData = await fsPromises.readFile(SYSTEM_KEYS_FILE, 'utf8');
            const keys = JSON.parse(keysData);
            logger.info(`🔑 Claves del sistema cargadas desde archivo`);
            return keys;
        } else {
            // Crear archivo con claves por defecto
            await fsPromises.writeFile(SYSTEM_KEYS_FILE, JSON.stringify(DEFAULT_SYSTEM_KEYS, null, 2));
            logger.info(`🔑 Archivo de claves del sistema creado con valores por defecto`);
            return DEFAULT_SYSTEM_KEYS;
        }
    } catch (error) {
        logger.error(`❌ Error cargando claves del sistema: ${error.message}`);
        return DEFAULT_SYSTEM_KEYS;
    }
}

// Función para guardar claves del sistema en archivo
async function saveSystemKeysToFile(keys) {
    try {
        // Asegurar que el directorio existe
        const dataDir = path.dirname(SYSTEM_KEYS_FILE);
        if (!fs.existsSync(dataDir)) {
            await fsPromises.mkdir(dataDir, { recursive: true });
        }
        
        await fsPromises.writeFile(SYSTEM_KEYS_FILE, JSON.stringify(keys, null, 2));
        logger.info(`🔑 Claves del sistema guardadas en archivo`);
        return true;
    } catch (error) {
        logger.error(`❌ Error guardando claves del sistema: ${error.message}`);
        return false;
    }
}

// Variable global para almacenar claves del sistema
let systemKeys = DEFAULT_SYSTEM_KEYS;

// Endpoint para obtener claves del sistema
app.get('/api/system-keys', async (req, res) => {
    try {
        res.json(systemKeys);
        logger.info(`📡 Claves del sistema enviadas a cliente`);
    } catch (error) {
        logger.error(`❌ Error enviando claves del sistema: ${error.message}`);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
});

// Endpoint para actualizar claves del sistema
app.post('/api/system-keys', async (req, res) => {
    try {
        const newKeys = req.body;
        
        // Validar que todas las claves estén presentes
        const requiredKeys = ['config', 'clear', 'emergency', 'master'];
        for (const key of requiredKeys) {
            if (!newKeys[key] || typeof newKeys[key] !== 'string') {
                return res.status(400).json({ error: `Clave '${key}' es requerida y debe ser una cadena` });
            }
        }
        
        // Guardar claves en archivo
        const success = await saveSystemKeysToFile(newKeys);
        if (success) {
            // Actualizar claves en memoria
            systemKeys = { ...newKeys };
            
            res.json({ 
                success: true, 
                message: 'Claves del sistema actualizadas exitosamente',
                timestamp: new Date().toISOString()
            });
            
            logger.info(`🔑 Claves del sistema actualizadas: ${JSON.stringify(newKeys)}`);
        } else {
            res.status(500).json({ error: 'Error al guardar claves en archivo' });
        }
    } catch (error) {
        logger.error(`❌ Error actualizando claves del sistema: ${error.message}`);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
});

// ===== SISTEMA DE PERSISTENCIA DE PENALIZACIONES =====

// Archivo para almacenar penalizaciones
const PENALTIES_FILE = path.join(__dirname, 'data', 'race_penalties.json');

// Función para cargar penalizaciones desde archivo
async function loadPenaltiesFromFile() {
    try {
        if (fs.existsSync(PENALTIES_FILE)) {
            const data = await fsPromises.readFile(PENALTIES_FILE, 'utf8');
            const penalties = JSON.parse(data);
            logger.info(`⚖️ Penalizaciones cargadas desde archivo: ${Object.keys(penalties).length} penalizaciones`);
            return penalties;
        } else {
            // Crear archivo vacío si no existe
            await fsPromises.writeFile(PENALTIES_FILE, JSON.stringify({}, null, 2));
            logger.info(`⚖️ Archivo de penalizaciones creado`);
            return {};
        }
    } catch (error) {
        logger.error(`❌ Error cargando penalizaciones: ${error.message}`);
        return {};
    }
}

// Función para guardar penalizaciones en archivo
async function savePenaltiesToFile(penalties) {
    try {
        // Asegurar que el directorio existe
        const dataDir = path.dirname(PENALTIES_FILE);
        if (!fs.existsSync(dataDir)) {
            await fsPromises.mkdir(dataDir, { recursive: true });
        }
        
        await fsPromises.writeFile(PENALTIES_FILE, JSON.stringify(penalties, null, 2));
        logger.info(`⚖️ Penalizaciones guardadas en archivo: ${Object.keys(penalties).length} penalizaciones`);
        return true;
    } catch (error) {
        logger.error(`❌ Error guardando penalizaciones: ${error.message}`);
        return false;
    }
}

// Variable global para almacenar penalizaciones
let racePenalties = {};

// Endpoint para obtener penalizaciones
app.get('/api/penalties', async (req, res) => {
    try {
        res.json(racePenalties);
        logger.info(`📡 Penalizaciones enviadas a cliente: ${Object.keys(racePenalties).length} penalizaciones`);
    } catch (error) {
        logger.error(`❌ Error enviando penalizaciones: ${error.message}`);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
});

// Endpoint para actualizar penalizaciones
app.post('/api/penalties', async (req, res) => {
    try {
        const newPenalties = req.body;
        
        // Validar que sea un objeto
        if (!newPenalties || typeof newPenalties !== 'object') {
            return res.status(400).json({ error: 'Datos de penalizaciones inválidos' });
        }
        
        // Guardar penalizaciones en archivo
        const success = await savePenaltiesToFile(newPenalties);
        if (success) {
            // Actualizar penalizaciones en memoria
            racePenalties = { ...newPenalties };
            
            res.json({ 
                success: true, 
                message: 'Penalizaciones actualizadas exitosamente',
                count: Object.keys(newPenalties).length,
                timestamp: new Date().toISOString()
            });
            
            logger.info(`⚖️ Penalizaciones actualizadas: ${Object.keys(newPenalties).length} penalizaciones`);
        } else {
            res.status(500).json({ error: 'Error al guardar penalizaciones en archivo' });
        }
    } catch (error) {
        logger.error(`❌ Error actualizando penalizaciones: ${error.message}`);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
});

// WebSocket server maneja upgrades automáticamente

// Configuración específica para Google Cloud Compute Engine
const PORT = process.env.PORT || 3001;
const GOOGLE_CLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT || 'videotracker-468023';
const INSTANCE_ZONE = process.env.INSTANCE_ZONE || 'us-central1-a';

// Configuración de puertos para Compute Engine
const HTTP_PORT = 3001;
const WEBSOCKET_PORT = 3001; // Mismo puerto para HTTP y WebSocket
server.listen(HTTP_PORT, '0.0.0.0', async () => {
    logger.info(`🚀 Servidor VideoTracker corriendo en Google Cloud Compute Engine`);
    logger.info(`📍 Proyecto: ${GOOGLE_CLOUD_PROJECT}`);
    logger.info(`📍 Zona: ${INSTANCE_ZONE}`);
    logger.info(`🌐 HTTP puerto: ${HTTP_PORT}`);
    logger.info(`🔌 WebSocket puerto: ${WEBSOCKET_PORT}`);
    logger.info(`📱 IP externa: ${process.env.EXTERNAL_IP || 'Configurar en Compute Engine'}`);
    logger.info(`📊 RaceControl: http://localhost:${PORT}`);
    logger.info(`🌐 Acceso externo: http://[TU_IP_LOCAL]:${PORT}`);
    logger.info(`🎬 Sistema de video HD configurado`);
    
    // Cargar tiempos de carrera al iniciar el servidor
    await loadRaceTimesFromFile();
    logger.info(`📂 Tiempos de carrera cargados al iniciar servidor`);
    
    // Cargar claves del sistema al iniciar el servidor
    systemKeys = await loadSystemKeysFromFile();
    logger.info(`🔑 Claves del sistema cargadas al iniciar servidor`);
    
    // Cargar penalizaciones al iniciar el servidor
    racePenalties = await loadPenaltiesFromFile();
    logger.info(`⚖️ Penalizaciones cargadas al iniciar servidor`);
});

module.exports = { app, wss, competitors, timers }; 
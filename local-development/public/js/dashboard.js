// Variables globales
let map;
let markers = new Map();

let selectedDevice = null;
let activeMonitors = new Map();
let emergencyMode = false;
let mapType = 'satellite';

// Array para mantener el orden de conexión de competidores
let connectedCompetitors = [];

// Variables globales para tracking de conexiones
let competitors = new Map(); // Competidores registrados
let wsClients = new Map(); // Clientes WebSocket conectados

// Decoder H.264 para video streaming
let h264Decoders = new Map(); // Un decoder por monitor
let webCodecsDecoders = new Map(); // Decoders WebCodecs por monitor
let videoBuffers = new Map(); // Buffer de video por dispositivo
let frameCounters = new Map(); // Contador de frames por monitor
let videoLogTimers = new Map(); // Timers para logging de video optimizado

// Variables para medición de FPS en tiempo real
let fpsCounters = new Map(); // Contador de FPS por monitor
let fpsTimers = new Map(); // Timer para calcular FPS
let lastFrameTimes = new Map(); // Último tiempo de frame por monitor
let selectedMonitorsForNext = new Map(); // monitorId -> deviceId (selección independiente por monitor)

// Sistema de persistencia de mensajes
let savedMessages = {
    emergencies: [],
    alerts: []
};

// Inicialización principal
console.log('🎯 DASHBOARD.JS CARGADO - VERSIÓN CON MENSAJES ELIMINADOS');
document.addEventListener('DOMContentLoaded', function() {
    console.log('🚀 DOM cargado, iniciando aplicación...');
    addDebugEntry('DOM cargado, iniciando aplicación...', 'info');
    
    // Cargar configuración de etapas al iniciar
    loadRaceConfig();
    
    // Cargar claves del sistema desde el servidor
    loadSystemKeys();
    
    // Cargar penalizaciones desde el servidor
    loadPenaltiesFromServer();
    
    initializeMap();
    initializeSocket();
    initializeMonitors(); // Inicializar monitores con pantalla negra
    updateStats();
    // Actualizar estadísticas cada 30 segundos
    setInterval(updateStats, 30000);
    setInterval(sendPing, 30000);
    
    // OPTIMIZACIÓN: Limpieza automática de memoria cada 5 minutos (reducido de 1 minuto)
    setInterval(() => {
        // Forzar garbage collection si está disponible
        if (window.gc) {
            window.gc();
        }
        
        // Limpiar caché de imágenes
        if ('caches' in window) {
            caches.keys().then(names => {
                names.forEach(name => {
                    caches.delete(name);
                });
            });
        }
        
        console.log('🧹 Limpieza automática de memoria del cliente ejecutada');
    }, 300000); // 5 minutos en lugar de 1 minuto
    
    // SISTEMA DE DETECCIÓN CRÍTICA AUTOMÁTICA - SOLO CUANDO HAY DESCONEXIONES
    // No ejecutar constantemente, solo cuando se detecta pérdida de conexión
    // setInterval(automaticConnectionCheck, 3000); // DESHABILITADO - Demasiadas solicitudes HTTP
    
    // VERIFICACIÓN DE SERVICIOS - DESHABILITADA (función no existe)
    // setInterval(verifyServicesStatus, 10000);
    
    // SISTEMA DE VERIFICACIÓN DE ESTADO - CADA 10 SEGUNDOS
    // Solo verifica estado local, NO hace solicitudes HTTP
    setInterval(checkCompetitorStatus, 10000);
    
    // GUARDADO PERIÓDICO DE CRONÓMETROS - CADA 30 SEGUNDOS
    setInterval(saveChronometersToStorage, 30000);
    
    // LIMPIEZA AUTOMÁTICA DE CRONÓMETROS EXPIRADOS - CADA 5 MINUTOS
    setInterval(cleanupExpiredChronometers, 300000);
    
    // Inicializar funcionalidad de búsqueda y generar indicadores LED
    const searchInput = document.getElementById('competitorSearch');
    if (searchInput) {
        searchInput.addEventListener('input', filterCompetitors);
        searchInput.addEventListener('keypress', function(e) {
            if (e.key === 'Enter') {
                scrollToCompetitor();
            }
        });
    }
    
    // SISTEMA DE RECONEXIÓN AUTOMÁTICA COMPLETA
    // Reconectar automáticamente al refrescar el dashboard
    setTimeout(() => {
        console.log('🔄 Iniciando reconexión automática completa...');
        performCompleteReconnection();
    }, 2000); // Esperar 2 segundos después de cargar
    
    // Generar indicadores LED para 40 competidores
    generateCompetitorIndicators();
    
    // Inicializar estado visual de los botones de monitor
    updateMonitorButtonStates();
    
    // Cargar números de competidores desde la base de datos
    loadCompetitorNumbers();
    
    // Cargar mensajes guardados
    loadSavedMessages();
    
    // Inicializar decodificadores H.264
    initializeH264Decoders();
    
    // Cargar Ruta Maestra automáticamente al iniciar
    loadRouteMasterOnStart();
    
    // Cargar tiempos guardados en memoria
    loadSavedTimes();
    
    // Cargar cronómetros guardados en localStorage
    loadChronometersFromStorage();
    
    // Solicitar tiempos de carrera al servidor
    requestRaceTimesFromServer();
    
    // Detectar recarga de página
    window.addEventListener('beforeunload', function() {
        console.log('🔄 Página se está recargando...');
        addDebugEntry('Página recargándose...', 'warning');
        
        // Guardar cronómetros antes de recargar
        saveChronometersToStorage();
    });
    
    // Detectar cuando la página vuelve a estar visible
    document.addEventListener('visibilitychange', function() {
        if (!document.hidden) {
            console.log('👁️ Página vuelve a estar visible, verificando conexión...');
            addDebugEntry('Página visible, verificando conexión...', 'info');
            
            // Si no hay conexión WebSocket, intentar reconectar
            if (!window.websocket || window.websocket.readyState !== WebSocket.OPEN) {
                console.log('🔌 WebSocket no conectado, intentando reconectar...');
                addDebugEntry('WebSocket desconectado, reconectando...', 'warning');
                setTimeout(initializeSocket, 1000);
            }
            
            // Verificar estado real inmediatamente
            setTimeout(syncRealConnectionState, 2000);
        }
    });
});

// Inicializar mapa
function initializeMap() {
    console.log('🗺️ Inicializando mapa...');
    console.log('🗺️ Leaflet disponible:', typeof L !== 'undefined');
    console.log('🗺️ Elemento map:', document.getElementById('map'));
    
    map = L.map('map').setView([19.4326, -99.1332], 10);
    
    // Capa de mapa satelital
    const satelliteLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
    });
    
    // Capa de mapa de calles
    const streetLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    });
    
    satelliteLayer.addTo(map);
    
    // Guardar referencias de capas
    map.satelliteLayer = satelliteLayer;
    map.streetLayer = streetLayer;
    
    console.log('🗺️ Mapa inicializado');
    addDebugEntry('Mapa inicializado correctamente', 'info');
    
    // Cargar waypoints guardados
    loadSavedWaypoints();
}

// Inicializar monitores con pantalla negra
function initializeMonitors() {
    for (let i = 1; i <= 4; i++) {
        const canvas = document.getElementById('videoCanvas' + i);
        if (canvas) {
            const ctx = canvas.getContext('2d');
            
            // Establecer dimensiones iniciales
            canvas.width = 640;
            canvas.height = 360;
            
            // Llenar con pantalla negra
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            
            // Actualizar información del monitor
            const monitorInfo = document.getElementById('monitorInfo' + i);
            if (monitorInfo) {
                monitorInfo.textContent = 'Sin señal';
            }
            
                // LIMPIAR INFORMACIÓN DEL COMPETIDOR EN EL MONITOR
    const competitorInfo = document.getElementById('competitorInfo' + i);
    if (competitorInfo) {
        competitorInfo.innerHTML = `
            <div class="competitor-number">Sin</div>
            <div class="competitor-name">asignar</div>
            <div class="competitor-category">N/A</div>
        `;
    }
        }
    }
    console.log('🖤 Monitores inicializados con pantalla negra');
    addDebugEntry('Monitores inicializados con pantalla negra', 'info');
}

// Limpiar monitor específico
function clearMonitor(monitorId) {
    const canvas = document.getElementById('videoCanvas' + monitorId);
    if (canvas) {
        const ctx = canvas.getContext('2d');
        
        // Limpiar canvas
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        
        // Actualizar información del monitor
        const monitorInfo = document.getElementById('monitorInfo' + monitorId);
        if (monitorInfo) {
            monitorInfo.textContent = 'Sin señal';
        }
        
        // LIMPIAR INFORMACIÓN DEL COMPETIDOR EN EL MONITOR
        const competitorInfo = document.getElementById('competitorInfo' + monitorId);
        if (competitorInfo) {
            competitorInfo.innerHTML = `
                <div class="competitor-number">Sin</div>
                <div class="competitor-name">asignar</div>
                <div class="competitor-category">N/A</div>
            `;
        }
        
        // Remover clase active del monitor
        const monitor = document.getElementById('monitor' + monitorId);
        if (monitor) {
            monitor.classList.remove('active');
        }
        
        console.log('🧹 Monitor limpiado:', monitorId);
    }
}

// Sincronizar estado de cámaras activas al cargar dashboard
function syncCameraStates() {
    console.log('🔄 Sincronizando estados de cámaras...');
    
    competitors.forEach((competitor, deviceId) => {
        if (competitor.cameraActive) {
            console.log('📹 Sincronizando cámara activa:', deviceId);
            
            // Verificar si ya tiene un monitor asignado (de sesión anterior)
            let monitorId = getMonitorForDevice(deviceId);
            
            if (!monitorId) {
                // NO asignar monitor automáticamente - debe ser seleccionado manualmente
                console.log('⚠️ Dispositivo', deviceId, 'sin monitor asignado - esperando selección manual');
            } else {
                console.log('🔄 Monitor ya asignado de sesión anterior:', monitorId, 'para dispositivo:', deviceId);
                // Mantener la asignación existente
                activeMonitors.set(monitorId, deviceId);
                const monitor = document.getElementById('monitor' + monitorId);
                if (monitor) {
                    monitor.classList.add('active');
                }
            }
        }
    });
    
    console.log('✅ Sincronización de cámaras completada');
}

// SISTEMA DE RECONEXIÓN AUTOMÁTICA COMPLETA
function performCompleteReconnection() {
    console.log('🔄 Iniciando reconexión automática completa...');
    
    // PASO 1: Solicitar estado actual de todos los dispositivos al servidor
    if (window.websocket && window.websocket.readyState === WebSocket.OPEN) {
        console.log('📡 Solicitando estado actual de dispositivos...');
        window.websocket.send(JSON.stringify({
            type: 'request_all_states',
                timestamp: new Date().toISOString()
        }));
    }
    
    // PASO 2: Reconectar videos activos
    reconnectAllActiveVideos();
    
    // PASO 3: Sincronizar estados de grabación
    syncRecordingStates();
    
    // PASO 4: Sincronizar ubicaciones
    syncLocationStates();
    
    // PASO 5: Solicitar estados de ubicación al servidor
    requestLocationStates();
    
    console.log('✅ Reconexión automática completa iniciada');
}

// Reconexión de videos activos
function reconnectAllActiveVideos() {
    console.log('🔄 Iniciando reconexión automática de todos los videos activos...');
    
    competitors.forEach((competitor, deviceId) => {
        if (competitor.cameraActive) {
            console.log('📹 Reconectando video para dispositivo:', deviceId);
            
            // Verificar si tiene monitor asignado
            const monitorId = getMonitorForDevice(deviceId);
            if (monitorId) {
                console.log('🎯 Reasignando monitor', monitorId, 'para dispositivo:', deviceId);
                
                // Reasignar monitor
                activeMonitors.set(monitorId, deviceId);
                
                // Activar monitor
                const monitor = document.getElementById('monitor' + monitorId);
                if (monitor) {
                    monitor.classList.add('active');
                }
                
                // Solicitar reactivación de video al servidor
                if (window.websocket && window.websocket.readyState === WebSocket.OPEN) {
                    window.websocket.send(JSON.stringify({
                        type: 'request_video_reconnect',
                        deviceId: deviceId,
                        monitorId: monitorId
                    }));
                    console.log('📡 Solicitud de reconexión de video enviada para:', deviceId);
                }
            }
        }
    });
    
    console.log('✅ Reconexión automática de video completada');
}

// Sincronizar estados de grabación
function syncRecordingStates() {
    console.log('🔄 Sincronizando estados de grabación...');
    
    competitors.forEach((competitor, deviceId) => {
        if (competitor.recording !== undefined) {
            console.log('📝 Sincronizando grabación para dispositivo:', deviceId, 'Estado:', competitor.recording);
            
            // Actualizar LED de grabación
            updateDeviceLED(deviceId, 'recording', competitor.recording);
            
            // Actualizar ficha del competidor
            const card = document.querySelector(`[data-device-id="${deviceId}"]`);
            if (card) {
                if (competitor.recording) {
                    card.classList.add('recording');
                } else {
                    card.classList.remove('recording');
                }
            }
        }
    });
    
    console.log('✅ Estados de grabación sincronizados');
}

// Sincronizar estados de ubicación
function syncLocationStates() {
    console.log('🔄 Sincronizando estados de ubicación...');
    console.log('🔍 Competidores disponibles:', Array.from(competitors.keys()));
    
    competitors.forEach((competitor, deviceId) => {
        console.log(`🔍 Competidor ${deviceId}:`, {
            locationActive: competitor.locationActive,
            connected: competitor.connected,
            name: competitor.name
        });
        
        if (competitor.locationActive !== undefined) {
            console.log('📍 Sincronizando ubicación para dispositivo:', deviceId, 'Estado:', competitor.locationActive);
            
            // Actualizar LED de ubicación
            updateDeviceLED(deviceId, 'location', competitor.locationActive);
            
            // Actualizar marcador en el mapa
            const marker = markers.get(deviceId);
            if (marker) {
                if (competitor.locationActive) {
                    marker.setOpacity(1.0);
                } else {
                    marker.setOpacity(0.5);
                }
            }
            
            // NUEVO: Solicitar ubicación actual al servidor si está activa
            if (competitor.locationActive && window.websocket && window.websocket.readyState === WebSocket.OPEN) {
                console.log('📡 Solicitando ubicación actual para dispositivo:', deviceId);
                window.websocket.send(JSON.stringify({
                    type: 'request_location_update',
                    data: {
                        deviceId: deviceId,
                        timestamp: new Date().toISOString()
                    }
                }));
            }
        } else {
            console.log('⚠️ Competidor sin estado de ubicación definido:', deviceId);
        }
    });
    
    console.log('✅ Estados de ubicación sincronizados');
}

// Solicitar estados de ubicación al servidor
function requestLocationStates() {
    console.log('📡 Solicitando estados de ubicación al servidor...');
    
    if (window.websocket && window.websocket.readyState === WebSocket.OPEN) {
        window.websocket.send(JSON.stringify({
            type: 'request_location_states',
            data: {
                timestamp: new Date().toISOString()
            }
        }));
        console.log('📡 Solicitud de estados de ubicación enviada al servidor');
    } else {
        console.log('⚠️ WebSocket no conectado, no se puede solicitar estados de ubicación');
    }
}

// Función para reconectar video específico
function reconnectVideoForDevice(deviceId, monitorId) {
    console.log('🔄 Reconectando video específico:', deviceId, 'en monitor:', monitorId);
    
    // Reasignar monitor
    activeMonitors.set(monitorId, deviceId);
    
    // Activar monitor
    const monitor = document.getElementById('monitor' + monitorId);
    if (monitor) {
        monitor.classList.add('active');
    }
    
    // Solicitar reactivación de video al servidor
    if (window.websocket && window.websocket.readyState === WebSocket.OPEN) {
        window.websocket.send(JSON.stringify({
            type: 'request_video_reconnect',
            deviceId: deviceId,
            monitorId: monitorId
        }));
        console.log('📡 Solicitud de reconexión de video enviada para:', deviceId);
    }
}

// Manejar confirmación de reconexión de video
function handleVideoReconnectConfirmed(data) {
    console.log('✅ Video reconectado exitosamente:', data.deviceId, 'en monitor:', data.monitorId);
    
    // Actualizar estado del monitor
    const monitor = document.getElementById('monitor' + data.monitorId);
    if (monitor) {
        monitor.classList.add('active');
        
        // Actualizar información del monitor
        const monitorInfo = document.getElementById('monitorInfo' + data.monitorId);
        if (monitorInfo) {
            monitorInfo.textContent = `Dispositivo ${data.deviceId} - Reconectado`;
        }
    }
    
    // Actualizar LED de video
    updateDeviceLED(data.deviceId, 'video', true);
    
    // Esperar un frame de video para confirmar que funciona
    setTimeout(() => {
        const monitorInfo = document.getElementById('monitorInfo' + data.monitorId);
        if (monitorInfo) {
            monitorInfo.textContent = `Dispositivo ${data.deviceId} - Video activo`;
        }
    }, 1000);
    
    console.log('✅ Monitor', data.monitorId, 'reconectado para dispositivo:', data.deviceId);
}

// Manejar error de reconexión de video
function handleVideoReconnectError(data) {
    console.log('❌ Error reconectando video:', data.deviceId, 'Error:', data.error);
    
    // Mostrar error en el monitor
    const monitor = document.getElementById('monitor' + data.monitorId);
    if (monitor) {
        monitor.classList.remove('active');
        
        // Mostrar mensaje de error
        const monitorInfo = document.getElementById('monitorInfo' + data.monitorId);
        if (monitorInfo) {
            monitorInfo.textContent = `Error: ${data.error}`;
        }
    }
    
    // Actualizar LED de video
    updateDeviceLED(data.deviceId, 'video', false);
    
    console.log('❌ No se pudo reconectar video para dispositivo:', data.deviceId);
}

// Manejar estado de grabación actualizado
function handleRecordingStatusUpdated(data) {
    console.log('📝 Actualizando estado de grabación:', data.deviceId, 'Estado:', data.recording);
    
    // Actualizar competidor en el mapa
    const competitor = competitors.get(data.deviceId);
    if (competitor) {
        competitor.recording = data.recording;
        competitor.isRecording = data.recording; // IMPORTANTE: Actualizar isRecording también
        competitor.timestamp = new Date();
    }
    
    // Actualizar LED de grabación
    updateDeviceLED(data.deviceId, 'recording', data.recording);
    
    // Reiniciar timeout de grabación si está grabando
    if (data.recording) {
        resetRecordingTimeout(data.deviceId);
        console.log('⏰ Timeout de grabación reiniciado por actualización de estado');
    }
    
    // Actualizar ficha del competidor
    const card = document.querySelector(`[data-device-id="${data.deviceId}"]`);
    if (card) {
        if (data.recording) {
            card.classList.add('recording');
        } else {
            card.classList.remove('recording');
        }
        
        // ACTUALIZAR TARJETA DEL COMPETIDOR PARA REFLEJAR ESTADO DE GRABACIÓN
        updateCompetitorCard(card, competitor);
    }
    
    console.log('✅ Estado de grabación actualizado para dispositivo:', data.deviceId);
}

// Manejar estado de ubicación actualizado
function handleLocationStatusUpdated(data) {
    console.log('📍 Actualizando estado de ubicación:', data.deviceId, 'Estado:', data.locationActive);
    
    // Actualizar competidor en el mapa
    const competitor = competitors.get(data.deviceId);
    if (competitor) {
        competitor.locationActive = data.locationActive;
        competitor.timestamp = new Date();
    }
    
    // Actualizar LED de ubicación
    updateDeviceLED(data.deviceId, 'location', data.locationActive);
    
    // Actualizar marcador en el mapa
    const marker = markers.get(data.deviceId);
    if (marker) {
        if (data.locationActive) {
            marker.setOpacity(1.0);
        } else {
            marker.setOpacity(0.5);
        }
    }
    
    console.log('✅ Estado de ubicación actualizado para dispositivo:', data.deviceId);
}

// Manejar video stream (incluyendo reconexión)
function handleVideoStream(data) {
    console.log('📹 Procesando video stream para dispositivo:', data.deviceId);
    console.log('🔍 Datos de video recibidos:', data);
    
    // DIAGNÓSTICO COMPLETO DEL VIDEO
    console.log('🔍 DIAGNÓSTICO VIDEO:', {
        deviceId: data.deviceId,
        hasVideoData: !!data.videoData,
        videoDataLength: data.videoData ? data.videoData.length : 0,
        codec: data.codec,
        format: data.format,
        resolution: data.resolution,
        fps: data.fps,
        timestamp: data.timestamp
    });
    
    // Verificar si la cámara está activa
    const competitor = competitors.get(data.deviceId);
    if (!competitor || !competitor.cameraActive) {
        console.log('⚠️ Video recibido pero cámara no está activa para dispositivo:', data.deviceId);
        return; // No procesar video si la cámara está apagada
    }
    
    // Verificar si el dispositivo tiene monitor asignado
    const monitorId = getMonitorForDevice(data.deviceId);
    console.log('🎯 Monitor asignado para dispositivo:', data.deviceId, '→ Monitor:', monitorId);
    
    if (monitorId) {
        console.log('🎯 Video para monitor:', monitorId);
        
        // Actualizar información del monitor
        const monitorInfo = document.getElementById('monitorInfo' + monitorId);
        if (monitorInfo) {
            monitorInfo.textContent = `Dispositivo ${data.deviceId} - Video activo`;
        }
        
        // ACTUALIZAR INFORMACIÓN DEL COMPETIDOR EN EL MONITOR
        const competitorInfo = document.getElementById('competitorInfo' + monitorId);
        if (competitorInfo) {
            if (competitor) {
                console.log(`🔍 handleVideoStream - Actualizando competitorInfo para monitor ${monitorId}`);
                console.log(`🔍 Competitor data:`, competitor);
                
                const categoryAbbr = getCategoryAbbreviation(competitor.category);
                console.log(`🔍 Category abbreviation: ${competitor.category} -> ${categoryAbbr}`);
                
                const htmlContent = `
                    <div class="competitor-number">${competitor.number || 'N/A'}</div>
                    <div class="competitor-name">${competitor.name || 'N/A'}</div>
                    <div class="competitor-category">${categoryAbbr}</div>
                `;
                
                console.log(`🔍 HTML content:`, htmlContent);
                competitorInfo.innerHTML = htmlContent;
                console.log('✅ Información del competidor actualizada en monitor:', monitorId, `${competitor.number} - ${competitor.name} (${categoryAbbr})`);
            } else {
                console.warn('⚠️ Competidor no encontrado para monitor:', monitorId);
                competitorInfo.innerHTML = `
                    <div class="competitor-number">Sin</div>
                    <div class="competitor-name">asignar</div>
                    <div class="competitor-category">N/A</div>
                `;
            }
        } else {
            console.error(`❌ No se encontró elemento competitorInfo${monitorId}`);
        }
        
        // Activar monitor
    const monitor = document.getElementById('monitor' + monitorId);
    if (monitor) {
        monitor.classList.add('active');
            console.log('✅ Monitor activado:', monitorId);
        } else {
            console.error('❌ Monitor no encontrado:', monitorId);
        }
        
        // Actualizar LED de video
        updateDeviceLED(data.deviceId, 'video', true);
        
        // Procesar el video en el monitor asignado
        console.log('🎬 Llamando a displayH264VideoFrameForMonitor para monitor:', monitorId);
        console.log('🎯 VIDEO ROUTING: Dispositivo', data.deviceId, '→ Monitor', monitorId);
        displayH264VideoFrameForMonitor(data, monitorId);
        
        console.log('✅ Video procesado para dispositivo:', data.deviceId, 'en monitor:', monitorId);
    } else {
        console.log('⚠️ No hay monitor asignado para video de dispositivo:', data.deviceId);
        
        // Verificar si hay monitor seleccionado para este dispositivo
        let targetMonitorId = null;
        
        // Buscar cualquier monitor seleccionado (null significa seleccionado para cualquier dispositivo)
        for (const [monitorId, deviceId] of selectedMonitorsForNext.entries()) {
            if (deviceId === null || deviceId === data.deviceId) {
                targetMonitorId = monitorId;
                break;
            }
        }
        
        if (!targetMonitorId) {
            console.log('⚠️ No hay monitor seleccionado para video de dispositivo:', data.deviceId);
            return;
        }
        
        console.log(`🎯 Usando monitor pre-seleccionado: ${targetMonitorId}`);
        
        // Limpiar monitor si tiene otro dispositivo
        const currentDevice = activeMonitors.get(targetMonitorId);
        if (currentDevice && currentDevice !== data.deviceId) {
            console.log(`🔄 Reemplazando dispositivo en monitor ${targetMonitorId}: ${currentDevice} → ${data.deviceId}`);
            clearMonitor(targetMonitorId);
        }
        
        // Asignar nuevo dispositivo
        activeMonitors.set(targetMonitorId, data.deviceId);
        
        // ACTUALIZAR INFORMACIÓN DEL COMPETIDOR EN EL MONITOR
        const competitorInfo = document.getElementById('competitorInfo' + targetMonitorId);
        if (competitorInfo) {
            if (competitor) {
                console.log(`🔍 handleVideoStream (pre-seleccionado) - Actualizando competitorInfo para monitor ${targetMonitorId}`);
                console.log(`🔍 Competitor data:`, competitor);
                
                const categoryAbbr = getCategoryAbbreviation(competitor.category);
                console.log(`🔍 Category abbreviation: ${competitor.category} -> ${categoryAbbr}`);
                
                const htmlContent = `
                    <div class="competitor-number">${competitor.number || 'N/A'}</div>
                    <div class="competitor-name">${competitor.name || 'N/A'}</div>
                    <div class="competitor-category">${categoryAbbr}</div>
                `;
                
                console.log(`🔍 HTML content:`, htmlContent);
                competitorInfo.innerHTML = htmlContent;
                console.log('✅ Información del competidor actualizada en monitor:', targetMonitorId, `${competitor.number} - ${competitor.name} (${categoryAbbr})`);
            } else {
                console.warn('⚠️ Competidor no encontrado para monitor:', targetMonitorId);
                competitorInfo.innerHTML = `
                    <div class="competitor-number">Sin</div>
                    <div class="competitor-name">asignar</div>
                    <div class="competitor-category">N/A</div>
                `;
            }
        } else {
            console.error(`❌ No se encontró elemento competitorInfo${targetMonitorId}`);
        }
        
        // Activar monitor y remover selección
        const monitor = document.getElementById('monitor' + targetMonitorId);
        if (monitor) {
            monitor.classList.add('active');
            monitor.classList.remove('selected-for-next');
        }
        
        const finalMonitorId = targetMonitorId;
        selectedMonitorsForNext.delete(targetMonitorId);
        
        // Actualizar estado visual de los botones
        updateMonitorButtonStates();
        
        // Procesar el video inmediatamente
        console.log('🎬 Procesando video después de asignación');
        displayH264VideoFrameForMonitor(data, finalMonitorId);
        
        // Asegurar que los controles estén visibles después de procesar el video
        setTimeout(() => {
            const monitorContainer = document.getElementById(`monitor${finalMonitorId}`);
            if (monitorContainer) {
                const controls = monitorContainer.querySelector('.monitor-controls');
                if (controls) {
                    controls.style.zIndex = '9999';
                    controls.style.position = 'absolute';
                    controls.style.display = 'flex';
                    controls.style.visibility = 'visible';
                    controls.style.opacity = '1';
                }
            }
        }, 100);
    }
}

// Manejar asignación exitosa de monitor para video
function handleVideoMonitorAssigned(data) {
    console.log('✅ Monitor asignado exitosamente:', data.deviceId, 'en monitor:', data.monitorId);
    
    // Actualizar estado del monitor
    const monitor = document.getElementById('monitor' + data.monitorId);
    if (monitor) {
        monitor.classList.add('active');
        console.log('✅ Monitor', data.monitorId, 'activado visualmente');
        
        // Actualizar información del monitor
        const monitorInfo = document.getElementById('monitorInfo' + data.monitorId);
        if (monitorInfo) {
            monitorInfo.textContent = `Dispositivo ${data.deviceId} - Video activo`;
            console.log('✅ Información del monitor actualizada');
        }
        
        // ACTUALIZAR INFORMACIÓN DEL COMPETIDOR EN EL MONITOR
        const competitorInfo = document.getElementById('competitorInfo' + data.monitorId);
        if (competitorInfo) {
            const competitor = competitors.get(data.deviceId);
            if (competitor) {
                console.log(`🔍 handleVideoMonitorAssigned - Actualizando competitorInfo para monitor ${data.monitorId}`);
                console.log(`🔍 Competitor data:`, competitor);
                
                const categoryAbbr = getCategoryAbbreviation(competitor.category);
                console.log(`🔍 Category abbreviation: ${competitor.category} -> ${categoryAbbr}`);
                
                const htmlContent = `
                    <div class="competitor-number">${competitor.number || 'N/A'}</div>
                    <div class="competitor-name">${competitor.name || 'N/A'}</div>
                    <div class="competitor-category">${categoryAbbr}</div>
                `;
                
                console.log(`🔍 HTML content:`, htmlContent);
                competitorInfo.innerHTML = htmlContent;
                console.log('✅ Información del competidor actualizada en monitor:', data.monitorId, `${competitor.number} - ${competitor.name} (${categoryAbbr})`);
            } else {
                console.warn('⚠️ Competidor no encontrado para monitor:', data.monitorId);
                competitorInfo.innerHTML = `
                    <div class="competitor-number">Sin</div>
                    <div class="competitor-name">asignar</div>
                    <div class="competitor-category">N/A</div>
                `;
            }
        } else {
            console.error(`❌ No se encontró elemento competitorInfo${data.monitorId}`);
        }
        
        // Verificar que el canvas esté visible
        const canvas = document.getElementById('videoCanvas' + data.monitorId);
    if (canvas) {
            console.log('🔍 Estado del canvas del monitor', data.monitorId, ':', {
                width: canvas.width,
                height: canvas.height,
                styleWidth: canvas.style.width,
                styleHeight: canvas.style.height,
                visible: canvas.style.display !== 'none',
                opacity: canvas.style.opacity,
                zIndex: canvas.style.zIndex
            });
        } else {
            console.error('❌ Canvas no encontrado para monitor:', data.monitorId);
        }
    } else {
        console.error('❌ Monitor no encontrado:', data.monitorId);
    }
    
    // Actualizar LED de video
    updateDeviceLED(data.deviceId, 'video', true);
    
    console.log('✅ Monitor', data.monitorId, 'asignado para dispositivo:', data.deviceId);
}

// Manejar error de asignación de monitor para video
function handleVideoMonitorError(data) {
    console.log('❌ Error asignando monitor:', data.deviceId, 'Error:', data.error);
    
    // Mostrar error en el monitor
    const monitor = document.getElementById('monitor' + data.monitorId);
    if (monitor) {
        monitor.classList.remove('active');
        
        // Mostrar mensaje de error
        const monitorInfo = document.getElementById('monitorInfo' + data.monitorId);
        if (monitorInfo) {
            monitorInfo.textContent = `Error: ${data.error}`;
        }
    }
    
    // Actualizar LED de video
    updateDeviceLED(data.deviceId, 'video', false);
    
    // Mostrar mensaje de error al usuario
            // showMessage(`Error asignando video: ${data.error}`, 'error');
    
    console.log('❌ No se pudo asignar monitor para dispositivo:', data.deviceId);
}

// Función para mostrar video H.264 en un monitor específico
function displayH264VideoFrameForMonitor(data, monitorId) {
    console.log('🎬 Displaying H.264 video frame for device:', data.deviceId, 'on monitor:', monitorId);
    console.log('📊 Resolución:', data.resolution);
    console.log('📊 FPS:', data.fps);
    console.log('🔍 Datos completos del video:', data);
    
    // DIAGNÓSTICO COMPLETO DEL MONITOR
    console.log('🔍 DIAGNÓSTICO MONITOR:', {
        monitorId: monitorId,
        monitorExists: !!document.getElementById('monitor' + monitorId),
        canvasExists: !!document.getElementById('videoCanvas' + monitorId),
        competitorExists: !!competitors.get(data.deviceId),
        cameraActive: competitors.get(data.deviceId)?.cameraActive
    });
    
    // Verificar que el monitor existe
    const monitor = document.getElementById('monitor' + monitorId);
    if (!monitor) {
        console.error('❌ Monitor no encontrado:', monitorId);
        return;
    }
    
    // Obtener el canvas específico del monitor
    const canvas = document.getElementById('videoCanvas' + monitorId);
    if (!canvas) {
        console.error('❌ Canvas no encontrado para monitor:', monitorId);
        return;
    }
    
    // Verificar que el dispositivo tiene cámara activa
    const competitor = competitors.get(data.deviceId);
    if (!competitor || !competitor.cameraActive) {
        console.warn('⚠️ Cámara no activa para dispositivo:', data.deviceId);
        return;
    }
    
    console.log('🎯 Usando monitor para H.264:', monitorId);
    console.log('✅ Canvas encontrado para H.264 en monitor:', monitorId);
    
            // Procesar el video usando WebCodecs
        try {
            console.log('🎬 Procesando H.264 para monitor:', monitorId);
            
            // Verificar que tenemos datos de video
            if (!data.videoData) {
                console.warn('⚠️ No hay datos de video en el frame');
                return;
            }
            
            console.log('📊 Datos de video recibidos:', data.videoData.length, 'bytes');
            
                    // Verificar estado visual del canvas
        console.log('🔍 Estado del canvas:', {
            width: canvas.width,
            height: canvas.height,
            styleWidth: canvas.style.width,
            styleHeight: canvas.style.height,
            visible: canvas.style.display !== 'none',
            opacity: canvas.style.opacity,
            zIndex: canvas.style.zIndex
        });
        

            
            // Usar WebCodecs para decodificar
            console.log('🎬 Usando WebCodecs para monitor:', monitorId);
            decodeH264Video(data, monitorId, canvas);
        
        } catch (error) {
        console.error('❌ Error procesando video para monitor', monitorId, ':', error);
    }
}

// Solicitar estado actual de cámaras al servidor
function requestCameraStates() {
    console.log('📡 Solicitando estados de cámaras al servidor...');
    
    if (window.websocket && window.websocket.readyState === WebSocket.OPEN) {
        window.websocket.send(JSON.stringify({
            type: 'request_camera_states',
            data: {
                timestamp: new Date().toISOString()
            }
        }));
    }
}

// Función de diagnóstico de video
function diagnoseVideoSystem() {
    console.log('🔍 DIAGNÓSTICO COMPLETO DEL SISTEMA DE VIDEO');
    console.log('==========================================');
    
    // Verificar WebSocket
    console.log('📡 WebSocket:', {
        exists: !!window.websocket,
        readyState: window.websocket?.readyState,
        connected: window.websocket?.readyState === WebSocket.OPEN
    });
    
    // Verificar decodificadores
    console.log('🎬 Decodificadores:', {
        webCodecs: 'VideoDecoder' in window,
        broadway: !!window.Player,
        h264Decoder: !!h264Decoder,
        decoderInitialized: decoderInitialized
    });
    
    // Verificar monitores
    for (let i = 1; i <= 4; i++) {
        const monitor = document.getElementById('monitor' + i);
        const canvas = document.getElementById('videoCanvas' + i);
        console.log(`📺 Monitor ${i}:`, {
            exists: !!monitor,
            canvasExists: !!canvas,
            canvasWidth: canvas?.width,
            canvasHeight: canvas?.height,
            styleDisplay: canvas?.style.display,
            styleVisibility: canvas?.style.visibility
        });
    }
    
    // Verificar competidores
    console.log('🏁 Competidores:', {
        total: competitors.size,
        withCamera: Array.from(competitors.values()).filter(c => c.cameraActive).length,
        connected: Array.from(competitors.values()).filter(c => c.connected).length
    });
    
    // Verificar monitores activos
    console.log('🎯 Monitores activos:', {
        activeMonitors: Array.from(activeMonitors.entries()),
        selectedMonitors: Array.from(selectedMonitorsForNext.entries())
    });
    
    console.log('==========================================');
}

// Función de análisis completo del sistema de FPS
function analyzeFPSSystem() {
    console.log('🎯 ANÁLISIS COMPLETO DEL SISTEMA DE FPS');
    console.log('==========================================');
    
    // 1. CONFIGURACIÓN ANDROID
    console.log('📱 CONFIGURACIÓN ANDROID:');
    console.log('   - Cámara configurada: 30 FPS');
    console.log('   - MediaCodec H.264: 30 FPS');
    console.log('   - Resolución: 1280x720');
    console.log('   - Bitrate: 2.0 Mbps');
    
    // 2. CONFIGURACIÓN SERVIDOR
    console.log('🖥️ CONFIGURACIÓN SERVIDOR:');
    console.log('   - FPS recibido: 30 (por defecto)');
    console.log('   - FPS transmitido: 30');
    console.log('   - Sin procesamiento de FPS');
    
    // 3. CONFIGURACIÓN DASHBOARD
    console.log('🌐 CONFIGURACIÓN DASHBOARD:');
    console.log('   - FPS esperado: 30');
    console.log('   - FPS medido en tiempo real');
    console.log('   - Decodificación: WebCodecs/Broadway');
    
    // 4. ANÁLISIS DE FPS REALES
    console.log('📊 FPS REALES MEDIDOS:');
    for (let i = 1; i <= 4; i++) {
        const fpsCounter = fpsCounters.get(i) || 0;
        const fpsTimer = fpsTimers.get(i);
        const lastFrameTime = lastFrameTimes.get(i);
        
        if (fpsTimer && lastFrameTime) {
            const timeSinceLastFPS = performance.now() - fpsTimer;
            const currentFPS = timeSinceLastFPS > 0 ? Math.round((fpsCounter / timeSinceLastFPS) * 1000) : 0;
            console.log(`   Monitor ${i}: ${currentFPS} FPS (${fpsCounter} frames en ${Math.round(timeSinceLastFPS)}ms)`);
        } else {
            console.log(`   Monitor ${i}: Sin datos de FPS`);
        }
    }
    
    // 5. POSIBLES PROBLEMAS DE FPS
    console.log('⚠️ POSIBLES PROBLEMAS:');
    
    // Verificar si hay diferencias significativas
    const fpsValues = [];
    for (let i = 1; i <= 4; i++) {
        const fpsCounter = fpsCounters.get(i) || 0;
        const fpsTimer = fpsTimers.get(i);
        if (fpsTimer) {
            const timeSinceLastFPS = performance.now() - fpsTimer;
            const currentFPS = timeSinceLastFPS > 0 ? Math.round((fpsCounter / timeSinceLastFPS) * 1000) : 0;
            fpsValues.push(currentFPS);
        }
    }
    
    if (fpsValues.length > 0) {
        const avgFPS = Math.round(fpsValues.reduce((a, b) => a + b, 0) / fpsValues.length);
        const maxFPS = Math.max(...fpsValues);
        const minFPS = Math.min(...fpsValues);
        const fpsVariation = maxFPS - minFPS;
        
        console.log(`   - FPS promedio: ${avgFPS}`);
        console.log(`   - FPS máximo: ${maxFPS}`);
        console.log(`   - FPS mínimo: ${minFPS}`);
        console.log(`   - Variación: ${fpsVariation} FPS`);
        
        if (fpsVariation > 5) {
            console.log('   ⚠️ ALERTA: Variación de FPS significativa detectada');
        }
        
        if (avgFPS < 25) {
            console.log('   ⚠️ ALERTA: FPS promedio bajo (< 25)');
        }
        
        if (minFPS < 20) {
            console.log('   ⚠️ ALERTA: FPS mínimo muy bajo (< 20)');
        }
    }
    
    // 6. RECOMENDACIONES
    console.log('💡 RECOMENDACIONES:');
    console.log('   - Mantener configuración de 30 FPS en Android');
    console.log('   - Verificar capacidad real de la cámara');
    console.log('   - Monitorear FPS en tiempo real');
    console.log('   - Optimizar decodificación si FPS < 25');
    
    console.log('==========================================');
}







// Preparar monitor para dispositivo al conectar (sin asignación automática)
function prepareMonitorForDevice(deviceId) {
    console.log('🔧 Dispositivo conectado:', deviceId, '- Esperando selección manual de monitor');
    
    // NO asignar monitor automáticamente - debe ser seleccionado manualmente
    // El video se mostrará cuando se active la cámara y haya un monitor seleccionado
}

// Mostrar mensaje temporal
function showMessage(message, type = 'info') {
    const messageDiv = document.createElement('div');
    messageDiv.className = `message-popup ${type}`;
    messageDiv.textContent = message;
    messageDiv.style.position = 'fixed';
    messageDiv.style.top = '20px';
    messageDiv.style.right = '20px';
    messageDiv.style.zIndex = '1001';
    messageDiv.style.padding = '10px 15px';
    messageDiv.style.borderRadius = '5px';
    messageDiv.style.color = 'white';
    messageDiv.style.fontWeight = 'bold';
    
    if (type === 'success') {
        messageDiv.style.backgroundColor = '#28a745';
    } else if (type === 'error') {
        messageDiv.style.backgroundColor = '#dc3545';
    } else if (type === 'warning') {
        messageDiv.style.backgroundColor = '#ffc107';
        messageDiv.style.color = '#000';
    } else {
        messageDiv.style.backgroundColor = '#17a2b8';
    }
    
    document.body.appendChild(messageDiv);
    
    // Remover después de 3 segundos
    setTimeout(() => {
        if (messageDiv.parentNode) {
            messageDiv.remove();
        }
    }, 3000);
}

// Inicializar WebSocket nativo
function initializeSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}`;
    
    const socket = new WebSocket(wsUrl);
    
    socket.onopen = function() {
        console.log('🟢 Conectado al servidor');
        updateConnectionStatus(true);
        addDebugEntry('Conectado al servidor', 'success');
        
        // Iniciar reconexión automática después de conectar
        setTimeout(() => {
            console.log('🔄 Iniciando reconexión automática después de conectar...');
            performCompleteReconnection();
        }, 500);
        
        // Marcar como dashboard (no dispositivo de competidor)
        socket.isCompetitorDevice = false;
        wsClients.set('dashboard', socket);
        
        // Cargar dispositivos existentes solo si no se han cargado antes
        if (!window.devicesLoaded) {
        loadDevices();
            window.devicesLoaded = true;
        }
        
        // Sincronizar estados de cámaras inmediatamente
        syncCameraStates();
        // Solicitar estado actual de cámaras al servidor
        requestCameraStates();
        
        // Verificar estado de conexiones después de 2 segundos
        setTimeout(() => {
            console.log('🔍 Verificando estado de conexiones después del inicio...');
            verifyConnectionStates();
        }, 2000);
        
        updateStats(); // Actualizar contadores
    };
    
    socket.onclose = function() {
        console.log('🔴 Desconectado del servidor');
        updateConnectionStatus(false);
        addDebugEntry('Desconectado del servidor', 'error');
        
        // Remover dashboard de la lista de clientes
        wsClients.delete('dashboard');
        
        // Limpiar TODOS los timeouts de conexión inmediatamente
        connectionTimers.forEach((timeoutId, deviceId) => {
            clearTimeout(timeoutId);
            console.log(`⏰ Timeout de conexión limpiado para ${deviceId}`);
        });
        connectionTimers.clear();
        
        // Limpiar estado de conexión de todos los dispositivos
        clearAllConnectionStates();
        
        // ACTIVAR VERIFICACIÓN AUTOMÁTICA SOLO CUANDO SE PIERDE CONEXIÓN
        console.log('🔄 Activando verificación automática de reconexión...');
        startAutomaticConnectionCheck();
        
        // Intentar reconectar después de 1 segundo (más rápido)
        setTimeout(initializeSocket, 1000);
        
        updateStats(); // Actualizar contadores
    };
    
    socket.onerror = function(error) {
        console.error('❌ Error de WebSocket:', error);
        addDebugEntry('Error de conexión: ' + error, 'error');
    };
    
    socket.onmessage = function(event) {
        try {
            const data = JSON.parse(event.data);
            // Logging optimizado: solo para eventos importantes
            if (data.type === 'video_stream') {
                // No loggear video_stream para evitar spam
            } else {
                console.log('📨 WebSocket:', data.type, data.data?.deviceId || '');
            }
            handleWebSocketMessage(data);
        } catch (error) {
            console.error('❌ Error parsing message:', error);
        }
    };
    
    // Guardar referencia global
    window.websocket = socket;
    window.raceWebSocket = socket; // Alias para compatibilidad
}

// Manejar mensajes de WebSocket
function handleWebSocketMessage(data) {
    // Logging optimizado: solo para eventos importantes
    if (data.type !== 'video_stream') {
        console.log('🔄 Procesando:', data.type, data.data?.deviceId || '');
    }
    
    switch(data.type) {
        case 'connected_competitors_list':
            console.log('📋 Lista de competidores conectados recibida:', data.data);
            // Procesar lista de competidores ya conectados
            data.data.forEach(competitor => {
                console.log('✅ Procesando competidor ya conectado:', competitor);
                competitor.isCompetitorDevice = true;
                competitors.set(competitor.deviceId || competitor.id, competitor);
                
                if (competitor.connected === true) {
                    addDevice(competitor);
                    updateDeviceLED(competitor.deviceId || competitor.id, 'connection', true);
                    resetConnectionTimeout(competitor.deviceId || competitor.id);
                    
                    // Agregar al indicador del header
                    addConnectedCompetitor(competitor);
                }
            });
            break;
            
        case 'device_connected':
            console.log('✅ Dispositivo conectado:', data.data);
            
            // Marcar como dispositivo de competidor y guardar en el Map
            data.data.isCompetitorDevice = true;
            competitors.set(data.data.deviceId || data.data.id, data.data);
            
            // Verificar que realmente esté conectado
            if (data.data.connected === true) {
                addDevice(data.data);
                addDebugEntry('Dispositivo conectado: ' + data.data.name, 'success');
                // Actualizar LED de conexión y reiniciar timeout
                updateDeviceLED(data.data.deviceId || data.data.id, 'connection', true);
                resetConnectionTimeout(data.data.deviceId || data.data.id);
                
                // Agregar al indicador del header
                addConnectedCompetitor(data.data);
                
                // ACTUALIZAR TARJETA DEL COMPETIDOR PARA REFLEJAR ESTADO DE CONEXIÓN
                const connectedCard = document.querySelector(`.competitor-card[data-device-id="${data.data.deviceId || data.data.id}"]`);
                if (connectedCard) {
                    updateCompetitorCard(connectedCard, data.data);
                }
                
                // PREPARAR MONITOR INMEDIATAMENTE AL CONECTARSE EL DISPOSITIVO
                const deviceId = data.data.deviceId || data.data.id;
                prepareMonitorForDevice(deviceId);
                
                // NO iniciar cronómetro automáticamente - debe iniciarse solo al pasar por waypoint de partida
                addDebugEntry(`Dispositivo ${data.data.name || data.data.number} conectado - esperando waypoint de partida`, 'info');
            } else {
                console.log('⚠️ Dispositivo marcado como desconectado:', data.data);
                addDebugEntry('Dispositivo desconectado: ' + data.data.name, 'warning');
                updateDeviceLED(data.data.deviceId || data.data.id, 'connection', false);
                markCompetitorDisconnected(data.data.deviceId || data.data.id);
                
                // ACTUALIZAR TARJETA DEL COMPETIDOR PARA REFLEJAR DESCONEXIÓN
                const disconnectedCard = document.querySelector(`.competitor-card[data-device-id="${data.data.deviceId || data.data.id}"]`);
                if (disconnectedCard) {
                    updateCompetitorCard(disconnectedCard, data.data);
                }
            }
            
            updateStats(); // Actualizar contadores
            break;
            
        case 'device_disconnected':
            console.log('❌ Dispositivo desconectado:', data.data);
            const deviceId = data.data.deviceId || data.data;
            
            // Actualizar estado en el Map de competidores
            const competitor = competitors.get(deviceId);
            if (competitor) {
                competitor.connected = false;
                competitor.wsClientId = null;
                competitor.cameraActive = false;
                
                // ACTUALIZAR TARJETA DEL COMPETIDOR PARA REFLEJAR DESCONEXIÓN
                const disconnectedCard = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
                if (disconnectedCard) {
                    updateCompetitorCard(disconnectedCard, competitor);
                }
            }
            
        removeDevice(deviceId);
        addDebugEntry('Dispositivo desconectado: ' + deviceId, 'warning');
        clearMonitorForDevice(deviceId);
            // Actualizar LED de conexión
            updateDeviceLED(deviceId, 'connection', false);
            
            // Marcar como desconectado en el indicador del header (solo apagar luz)
            markCompetitorDisconnected(deviceId);
            
            updateStats(); // Actualizar contadores
            break;
            
        case 'location_updated':
            console.log('📍 Actualización de ubicación recibida:', data.data);
            updateDeviceLocation(data.data);
            break;
            
        case 'chronometer_start':
            console.log('⏱️ Señal de inicio de cronómetro recibida:', data.data);
            console.log('🔍 DeviceId recibido:', data.data.deviceId);
            console.log('🔍 Stage recibido:', data.data.stage);
            console.log('🔍 NOTA: El dashboard usará su propio tiempo de inicio');
            handleChronometerStart(data.data);
            break;
            
        case 'chronometer_stop':
            console.log('⏱️ Detención de cronómetro recibido:', data.data);
            console.log('🔍 DeviceId recibido:', data.data.deviceId);
            console.log('🔍 Elapsed recibido:', data.data.elapsed);
            console.log('🔍 Stage recibido:', data.data.stage);
            console.log('🔍 Confirmed recibido:', data.data.confirmed);
            
            // Verificar si es una confirmación de tiempo final pendiente
            if (data.data.confirmed === true) {
                console.log('✅ Confirmación de tiempo final pendiente recibida');
                handleChronometerStopConfirmed(data.data);
            } else {
                console.log('⏱️ Detención normal de cronómetro');
            handleChronometerStop(data.data);
            }
            break;
            
        case 'chronometer_reset':
            console.log('⏱️ Reset de cronómetro recibido:', data.data);
            handleChronometerReset(data.data);
            break;
            
        case 'race_times_loaded':
            console.log('📊 Tiempos cargados desde servidor:', data.data);
            if (data.data && typeof data.data === 'object') {
                // Limpiar datos existentes antes de cargar nuevos
                raceTimes = {
                    stock: data.data.stock || [],
                    pro: data.data.pro || [],
                    crossCountry: data.data.crossCountry || []
                };
                
                // Limpiar contenedores antes de actualizar
                clearAllTimeContainers();
                
                updateTimesDisplay('stock');
                updateTimesDisplay('pro');
                updateTimesDisplay('crossCountry');
                console.log('✅ Tiempos sincronizados desde servidor');
                
                // Guardar en localStorage como respaldo
                saveTimesToMemory();
            }
            break;
            
        case 'race_times_saved':
            console.log('✅ Tiempos guardados exitosamente en servidor:', data.data);
            break;
            
        case 'race_times_save_error':
            console.error('❌ Error guardando tiempos en servidor:', data.data);
            break;
            

            
        case 'video_stream':
            const codec = data.data.codec || 'h264';
            // Logging optimizado: solo cada 5 segundos
            const now = Date.now();
            const lastVideoLog = videoLogTimers.get(data.data.deviceId) || 0;
            if (now - lastVideoLog > 5000) {
                console.log('📹 Video stream:', data.data.deviceId, 'Codec:', codec, 'FPS:', data.data.fps || 30);
                videoLogTimers.set(data.data.deviceId, now);
            }
            
            // Actualizar información del monitor con datos del video
            const monitorId = getMonitorForDevice(data.data.deviceId);
            if (monitorId) {
                const monitorInfo = document.getElementById('monitorInfo' + monitorId);
                if (monitorInfo) {
                    const resolution = data.data.resolution || '1280x720';
                    const fps = data.data.fps || 30;
                    monitorInfo.textContent = `${resolution} @ ${fps}fps`;
                }
            }
            
            // Usar la nueva función que respeta la asignación de monitor
            handleVideoStream(data.data);
            
            // Actualizar estado de video en el competidor
            const videoCompetitor = competitors.get(data.data.deviceId);
            if (videoCompetitor) {
                videoCompetitor.hasVideo = true;
                videoCompetitor.timestamp = new Date();
                
                // ACTUALIZAR TARJETA DEL COMPETIDOR PARA REFLEJAR ESTADO DE VIDEO
                const card = document.querySelector(`.competitor-card[data-device-id="${data.data.deviceId}"]`);
                if (card) {
                    updateCompetitorCard(card, videoCompetitor);
                }
            }
            
            // Actualizar LED de video y reiniciar timeout
            updateVideoStatus(data.data.deviceId, true);
            resetVideoTimeout(data.data.deviceId);
            break;
            
        case 'camera_status_updated':
            console.log('📹 Estado de cámara actualizado:', data.data);
            console.log('📹 Datos completos del mensaje:', data);
            
            // Actualizar estado de cámara en el Map de competidores
            const cameraCompetitor = competitors.get(data.data.deviceId);
            if (cameraCompetitor) {
                cameraCompetitor.cameraActive = data.data.cameraActive;
                cameraCompetitor.hasVideo = data.data.cameraActive; // IMPORTANTE: Actualizar hasVideo también
                
                // Limpiar flag de procesamiento
                cameraCompetitor._processingCommand = false;
                
                // Actualizar número en la ficha inmediatamente
                const numberCard = document.querySelector(`.competitor-card[data-device-id="${data.data.deviceId}"]`);
                if (numberCard) {
                    const numberElement = numberCard.querySelector('.competitor-number');
                    if (numberElement) {
                        numberElement.style.background = data.data.cameraActive ? '#4CAF50' : '#f44336';
                        numberElement.title = data.data.cameraActive ? '🔴 Click para apagar cámara' : '🟢 Click para encender cámara';
                    }
                }
                
                // Actualizar botón en la ficha si está abierta
                const cameraBtn = document.getElementById(`camera-btn-${data.data.deviceId}`);
                if (cameraBtn) {
                    cameraBtn.innerHTML = data.data.cameraActive ? '📹 🔴 Apagar Cámara' : '📹 🟢 Encender Cámara';
                }
                
                // Actualizar LED de cámara inmediatamente
                updateDeviceLED(data.data.deviceId, 'camera', data.data.cameraActive);
                
                // ACTUALIZAR TARJETA DEL COMPETIDOR PARA REFLEJAR ESTADO DE CÁMARA
                const cameraCard = document.querySelector(`.competitor-card[data-device-id="${data.data.deviceId}"]`);
                if (cameraCard) {
                    updateCompetitorCard(cameraCard, cameraCompetitor);
                }
            }
            
            updateVideoStatus(data.data.deviceId, data.data.cameraActive);
            
            // Actualizar estado visual de los botones de monitor
            updateMonitorButtonStates();
            
            if (data.data.cameraActive) {
                resetVideoTimeout(data.data.deviceId);
                console.log('📹 Cámara activada:', data.data.deviceId);
                console.log('🔍 Verificando si ya hay monitor asignado...');
                console.log('🔍 Competitor data:', cameraCompetitor);
                
                // Verificar si tiene monitor asignado
                let monitorId = getMonitorForDevice(data.data.deviceId);
                
                // Verificar si tiene monitor asignado
                if (!monitorId) {
                    console.log('⚠️ Dispositivo', data.data.deviceId, 'sin monitor asignado - esperando selección manual');
                    return;
                }
                
                // Preparar monitor para video inmediatamente (sin delay)
                    const monitor = document.getElementById('monitor' + monitorId);
                    if (monitor) {
                        monitor.classList.add('active');
                    }
                    
                    const canvas = document.getElementById('videoCanvas' + monitorId);
                    if (canvas) {
                        const ctx = canvas.getContext('2d');
                        ctx.fillStyle = '#000000';
                        ctx.fillRect(0, 0, canvas.width, canvas.height);
                        
                        const monitorInfo = document.getElementById('monitorInfo' + monitorId);
                        if (monitorInfo) {
                            monitorInfo.textContent = 'Esperando video...';
                        }
                        
                    // Limpiar decoders anteriores inmediatamente
                    console.log('🔧 Limpiando decoders anteriores para monitor:', monitorId);
                        try {
                            if (h264Decoders.has(monitorId)) {
                                const oldDecoder = h264Decoders.get(monitorId);
                                if (oldDecoder && oldDecoder.destroy) {
                                    oldDecoder.destroy();
                                }
                                h264Decoders.delete(monitorId);
                            }
                        
                        if (webCodecsDecoders.has(monitorId)) {
                            const oldDecoder = webCodecsDecoders.get(monitorId);
                            if (oldDecoder && oldDecoder.destroy) {
                                oldDecoder.destroy();
                            }
                            webCodecsDecoders.delete(monitorId);
                            }
                            
                            // Limpiar buffer anterior
                            videoBuffers.delete(monitorId);
                            
                            console.log('✅ Monitor preparado para video al activar cámara:', monitorId);
                        } catch (error) {
                            console.error('❌ Error preparando monitor al activar cámara:', error);
                        }
                    }
                
                // Mostrar mensaje informativo para el usuario (ELIMINADO - muy molesto)
                // const competitor = competitors.get(data.data.deviceId);
                // if (competitor) {
                //     const competitorNumber = competitor.number || competitor.competitorNumber || 'N/A';
                //     showMessage(`Cámara activada para competidor ${competitorNumber} en Monitor ${monitorId}. Haz doble click en la ficha para cambiar monitor.`, 'success');
                // }
            } else {
                // Si la cámara se desactiva, limpiar monitor y mostrar pantalla negra
                const monitorId = getMonitorForDevice(data.data.deviceId);
                if (monitorId) {
                    clearMonitor(monitorId);
                    activeMonitors.delete(monitorId);
                    console.log('📹 Monitor liberado al desactivar cámara:', monitorId, 'para dispositivo:', data.data.deviceId);
                }
                
                // Actualizar estado visual de los botones cuando se apaga la cámara
                updateMonitorButtonStates();
            }
            
            updateStats(); // Actualizar contadores
            break;
            
        case 'track_exported':
            console.log('📤 Track exportado:', data.data);
            
            // Actualizar estado del competidor
            const trackCompetitor = competitors.get(data.data.deviceId);
            if (trackCompetitor) {
                trackCompetitor.stage = 0;
                trackCompetitor.timestamp = new Date();
                trackCompetitor._waitingForNextStage = true; // Marcar como en espera de siguiente etapa
                
                // ACTUALIZAR TARJETA DEL COMPETIDOR PARA REFLEJAR ETAPA 0
                const card = document.querySelector(`.competitor-card[data-device-id="${data.data.deviceId}"]`);
                if (card) {
                    updateCompetitorCard(card, trackCompetitor);
                }
                
                // ACTUALIZAR HEADER BASADO EN ESTADO DE TARJETA (etapa 0)
                updateHeaderBasedOnCardStatus(data.data.deviceId);
                
                console.log(`📤 Competidor ${data.data.deviceId} en estado de espera - LED azul`);
            }
            break;
            
        case 'waypoints_auto_load':
            console.log('📡 Waypoints cargados automáticamente:', data.data);
            handleWaypointsAutoLoad(data.data);
            break;
            
        case 'location_status_updated':
            console.log('📍 Estado de ubicación actualizado:', data.data);
            
            // ACTUALIZAR ESTADO DEL COMPETIDOR EN EL MAP
            const locationCompetitor = competitors.get(data.data.deviceId);
            if (locationCompetitor) {
                locationCompetitor.hasLocation = data.data.locationActive;
                locationCompetitor.timestamp = new Date();
                console.log(`📍 Estado hasLocation actualizado para ${data.data.deviceId}: ${data.data.locationActive}`);
                
                // ACTUALIZAR TARJETA DEL COMPETIDOR
                const card = document.querySelector(`.competitor-card[data-device-id="${data.data.deviceId}"]`);
                if (card) {
                    updateCompetitorCard(card, locationCompetitor);
                }
            }
            
            // ACTUALIZAR LED DE UBICACIÓN
            updateDeviceLED(data.data.deviceId, 'location', data.data.locationActive);
            break;
            
        case 'recording_status':
            console.log('📝 Estado de grabación actualizado:', data.data);
            updateRecordingStatus(data.data.deviceId, data.data.recording);
            break;
            
        case 'recording_heartbeat':
            console.log('💓 Heartbeat de grabación recibido:', data.data);
            // Reiniciar timeout de grabación cuando se recibe un heartbeat
            resetRecordingTimeout(data.data.deviceId);
            break;
            
        case 'heartbeat_received':
            console.log('💓 Heartbeat recibido:', data.data);
            // Reiniciar timeout de conexión cuando se recibe un heartbeat
            resetConnectionTimeout(data.data.deviceId);
            
            // FORZAR activación del LED de conexión
            updateDeviceLED(data.data.deviceId, 'connection', true);
            
            // También actualizar la ficha como conectada
            const heartbeatCard = document.querySelector(`.competitor-card[data-device-id="${data.data.deviceId}"]`);
            if (heartbeatCard) {
                heartbeatCard.classList.remove('disconnected');
                heartbeatCard.classList.add('connected');
                console.log(`✅ Ficha reactivada por heartbeat: ${data.data.deviceId}`);
            }
            
            // ACTUALIZAR HEADER BASADO EN ESTADO DE TARJETA
            updateHeaderBasedOnCardStatus(data.data.deviceId);
            break;
            
        // ELIMINADAS: Señales de movimiento - ahora usamos velocidad directamente desde location_update
        // case 'no_movement_signal': y case 'movement_signal' eliminados
            
        case 'stage_changed':
            console.log('🔄 Cambio de etapa recibido:', data.data);
            
            // ACTUALIZAR ESTADO DEL COMPETIDOR EN EL MAP
            const stageCompetitor = competitors.get(data.data.deviceId);
            if (stageCompetitor) {
                stageCompetitor.stage = data.data.newStage;
                stageCompetitor.timestamp = new Date();
                
                // ACTUALIZAR TARJETA DEL COMPETIDOR PARA REFLEJAR NUEVA ETAPA
                const card = document.querySelector(`.competitor-card[data-device-id="${data.data.deviceId}"]`);
                if (card) {
                    updateCompetitorCard(card, stageCompetitor);
                }
            }
            
            updateCompetitorStage(data.data.deviceId, data.data.newStage);
            
            // IMPORTANTE: Si se cambia a una nueva etapa (diferente de 0), volver al estado normal del LED
            if (data.data.newStage > 0) {
                console.log(`🔄 Cambio a etapa ${data.data.newStage} - Volviendo LED de conexión al estado normal para ${data.data.deviceId}`);
                
                // Eliminar flag de espera
                if (stageCompetitor) {
                    stageCompetitor._waitingForNextStage = false;
                    console.log(`🔄 Competidor ${data.data.deviceId} ya no está en espera - etapa ${data.data.newStage}`);
                }
                
                // ACTUALIZAR HEADER BASADO EN ESTADO DE TARJETA (nueva etapa)
                updateHeaderBasedOnCardStatus(data.data.deviceId);
                
                // Volver al estado normal de conexión (verde)
                updateDeviceLED(data.data.deviceId, 'connection', true);
            }
            
            // Si es una reconexión, reactivar la conexión
            if (data.data.isReconnection) {
                console.log('🔄 Reactivando conexión después de cambio de etapa:', data.data.deviceId);
                
                // Buscar y reactivar la ficha del competidor
                const card = document.querySelector(`.competitor-card[data-device-id="${data.data.deviceId}"]`);
                if (card) {
                    // Reactivar la ficha
                    card.classList.remove('disconnected');
                    card.classList.add('connected');
                    
                    // Reactivar el LED de conexión
                    updateDeviceLED(data.data.deviceId, 'connection', true);
                    resetConnectionTimeout(data.data.deviceId);
                    
                    // Reactivar el marcador en el mapa
                    const marker = markers.get(data.data.deviceId);
                    if (marker) {
                        marker.setOpacity(1.0);
                    }
                    
                    console.log('✅ Ficha completamente reactivada para:', data.data.deviceId);
                } else {
                    console.log('⚠️ No se encontró ficha para reactivar:', data.data.deviceId);
                }
            }
            break;
            
        case 'video_reconnect_confirmed':
            console.log('✅ Reconexión de video confirmada:', data.data);
            handleVideoReconnectConfirmed(data.data);
            break;
            
        case 'video_reconnect_error':
            console.log('❌ Error en reconexión de video:', data.data);
            handleVideoReconnectError(data.data);
            break;
            
        case 'recording_status_updated':
            console.log('📝 Estado de grabación actualizado:', data.data);
            handleRecordingStatusUpdated(data.data);
            break;
            
        case 'location_status_updated':
            console.log('📍 Estado de ubicación actualizado:', data.data);
            handleLocationStatusUpdated(data.data);
            break;
            
        case 'video_stream':
            console.log('📹 Video stream recibido:', data.data.deviceId);
            handleVideoStream(data.data);
            break;
            
        case 'video_monitor_assigned':
            console.log('✅ Monitor asignado para video:', data.data);
            handleVideoMonitorAssigned(data.data);
            break;
            
                            case 'video_monitor_error':
                        console.log('❌ Error asignando monitor para video:', data.data);
                        handleVideoMonitorError(data.data);
                        break;
                        

            
        case 'audio_level':
            console.log('🔊 Audio level recibido:', data.data);
            updateAudioLevel(data.data);
            break;
            
        case 'emergency_alert':
            console.log('🚨 Alerta de emergencia recibida:', data.data);
            handleEmergencyAlert(data.data);
            break;
            
        case 'emergency_audio_alert':
            console.log('🎤 Alerta de emergencia con audio recibida:', data.data);
            handleEmergencyAudioAlert(data.data);
            break;
            
        case 'alert_message':
            console.log('⚠️ Alerta y ayuda recibida:', data.data);
            handleAlertMessage(data.data);
            break;
            
        case 'alert_voice':
            console.log('🎤 Alerta con voz recibida:', data.data);
            handleAlertVoice(data.data);
            break;
            
        default:
            console.log('❓ Tipo de mensaje desconocido:', data.type, data);
    }
}

// DECODIFICADOR H.264 NATIVO PROFESIONAL
let h264Decoder = null;
let decoderInitialized = false;
let broadwayDecoder = null;
let customH264Decoder = null;

// Inicializar decodificador H.264
async function initializeH264Decoder() {
    try {
        if (!('VideoDecoder' in window)) {
            console.warn('⚠️ WebCodecs API no disponible, usando fallback');
            return false;
        }

        const config = {
            codec: 'avc1.640028', // H.264 High Profile
            codedWidth: 1080,
            codedHeight: 720,
            description: new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xFF, 0xE1, 0x00, 0x1B, 0x67, 0x64, 0x00, 0x28, 0xAC, 0x2B, 0x40, 0x1E, 0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x00, 0x03, 0x00, 0x30, 0x3C, 0x95, 0x98, 0x01, 0x00, 0x05, 0x68, 0xEB, 0xEC, 0xB2, 0x2C])
        };

        h264Decoder = new VideoDecoder({
            output: (frame) => {
                // Renderizar frame decodificado
                renderDecodedFrame(frame, canvas, ctx);
                frame.close();
            },
            error: (error) => {
                console.error('❌ Error decodificador H.264:', error);
                // Intentar reinicializar el decodificador en caso de error
                setTimeout(() => {
                    console.log('🔄 Intentando reinicializar decodificador H.264...');
                    decoderInitialized = false;
                    h264Decoder = null;
                    // No intentar reinicializar inmediatamente para evitar loops
                }, 5000);
            }
        });

        await h264Decoder.configure(config);
        decoderInitialized = true;
        console.log('✅ Decodificador H.264 inicializado');
        return true;
    } catch (error) {
        console.error('❌ Error inicializando decodificador H.264:', error);
        return false;
    }
}

// Renderizar frame decodificado
function renderDecodedFrame(frame, canvas, ctx) {
    try {
        // Dibujar el frame en el canvas
        ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
        console.log('✅ Frame renderizado en canvas');
    } catch (error) {
        console.error('❌ Error renderizando frame:', error);
    }
}

// Inicializar decodificadores H.264
function initializeH264Decoders() {
    console.log('🔧 Inicializando decodificadores H.264...');
    
    // Verificar disponibilidad de decodificadores
    console.log('📋 Decodificadores disponibles:', {
        webCodecs: 'VideoDecoder' in window,
        broadway: !!window.Player,
        mediaSource: !!window.MediaSource,
        h264Decoder: !!window.H264Decoder
    });
    
    // Inicializar WebCodecs si está disponible
    if ('VideoDecoder' in window) {
        try {
        initializeH264Decoder().then(success => {
            if (success) {
                console.log('✅ WebCodecs inicializado correctamente');
            } else {
                console.log('⚠️ WebCodecs no pudo inicializarse');
            }
            }).catch(error => {
                console.warn('⚠️ Error inicializando WebCodecs:', error);
        });
        } catch (error) {
            console.warn('⚠️ WebCodecs no disponible en este navegador:', error);
        }
    }
    
    // Verificar Broadway.js
    if (window.Player) {
        console.log('✅ Broadway.js disponible');
            } else {
        console.log('⚠️ Broadway.js no disponible');
    }
    
    console.log('🔧 Inicialización de decodificadores completada');
}

// Decodificar frame H.264 - OPTIMIZADO para rendimiento máximo
async function decodeH264Frame(h264Data, canvas, ctx, monitorId) {
    try {
        // Verificar si WebCodecs está disponible y funcionando
        if (!decoderInitialized || !h264Decoder || h264Decoder.state === 'closed') {
            await initializeH264Decoder();
        }

        // Solo usar WebCodecs para máxima eficiencia
        if (h264Decoder && h264Decoder.state === 'configured') {
            // Convertir base64 a ArrayBuffer de manera optimizada
        const binaryString = atob(h264Data);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }

            // Crear EncodedVideoChunk con timestamp preciso
        const chunk = new EncodedVideoChunk({
                type: bytes[4] & 0x1F === 5 ? 'key' : 'delta', // Detectar tipo de frame
            timestamp: performance.now() * 1000,
            duration: 0,
            data: bytes
        });

            // Decodificar frame
            h264Decoder.decode(chunk);
            
            // Actualizar contador de FPS
            updateFPS(monitorId);
            
            return true;
        } else {
            // Fallback simple si WebCodecs no está disponible
            console.warn('⚠️ WebCodecs no disponible, mostrando información del video');
            displayH264Info({ deviceId: monitorId, videoData: h264Data, resolution: '1280x720', fps: 30 }, monitorId, canvas);
            return false;
        }
    } catch (error) {
        console.error('❌ Error decodificando frame H.264:', error);
        return false;
    }
}

// Función para actualizar FPS en tiempo real - OPTIMIZADA
function updateFPS(monitorId) {
    const now = performance.now();
    
    if (!fpsCounters.has(monitorId)) {
        fpsCounters.set(monitorId, 0);
        fpsTimers.set(monitorId, now);
        lastFrameTimes.set(monitorId, now);
    }
    
    const counter = fpsCounters.get(monitorId) + 1;
    fpsCounters.set(monitorId, counter);
    
    // Calcular FPS cada segundo
    if (now - fpsTimers.get(monitorId) >= 1000) {
        const fps = Math.round(counter);
        const fpsElement = document.getElementById(`fps-${monitorId}`);
        if (fpsElement) {
            fpsElement.textContent = `${fps} FPS`;
        }
        
        // Reset contadores
        fpsCounters.set(monitorId, 0);
        fpsTimers.set(monitorId, now);
        
        // Log cada 10 segundos (reducido de 5 segundos)
        if (Math.floor(now / 10000) % 2 === 0) {
            console.log(`📊 Monitor ${monitorId}: ${fps} FPS`);
        }
    }
    
    lastFrameTimes.set(monitorId, now);
}

// Renderizar frame decodificado
function renderDecodedFrame(frame, canvas, ctx) {
    try {
        // Configurar canvas para el frame
        canvas.width = frame.displayWidth;
        canvas.height = frame.displayHeight;

        // Limpiar canvas
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // Dibujar frame
        ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);

        // Optimización de memoria
        if (global.gc) {
            global.gc();
        }
    } catch (error) {
        console.error('❌ Error renderizando frame:', error);
    }
}

// Inicializar decodificador Broadway.js como fallback
function initializeBroadwayDecoder() {
    try {
        if (window.Player) {
            console.log('✅ Broadway.js Player disponible');
        } else {
            console.warn('⚠️ Broadway.js Player no disponible');
        }
    } catch (error) {
        console.error('❌ Error inicializando Broadway:', error);
    }
}

// Inicializar decodificador H.264 personalizado
function initializeCustomH264Decoder() {
    try {
        if (window.H264Decoder) {
            console.log('✅ H.264 Decoder personalizado disponible');
        } else {
            console.warn('⚠️ H.264 Decoder personalizado no disponible');
        }
    } catch (error) {
        console.error('❌ Error inicializando H.264 Decoder personalizado:', error);
    }
}

// Inicializar decodificador al cargar la página
document.addEventListener('DOMContentLoaded', () => {
    initializeH264Decoder();
    initializeBroadwayDecoder();
    initializeCustomH264Decoder();
});

// Actualizar estado de conexión
function updateConnectionStatus(connected) {
    const statusIndicator = document.getElementById('connectionStatus');
    const statusText = document.getElementById('connectionText');
    
    if (connected) {
        statusIndicator.className = 'status-indicator connected';
        statusText.textContent = 'C';
    } else {
        statusIndicator.className = 'status-indicator';
        statusText.textContent = 'C';
    }
}

// Cargar dispositivos desde API
async function loadDevices() {
    try {
        console.log('🔄 Cargando dispositivos desde API...');
        const response = await fetch('/api/competitors');
        const result = await response.json();
        
        console.log('📡 Respuesta de API:', result);
        
        if (result && Array.isArray(result)) {
            console.log('📱 Dispositivos encontrados:', result.length);
            
            // Buscar el primer dispositivo con ubicación válida para centrar el mapa
            let firstValidLocation = null;
            
            result.forEach(device => {
                console.log('📱 Agregando dispositivo:', device);
            addDevice(device);
                
                // Si es el primer dispositivo con ubicación válida, guardar para centrar el mapa
                if (!firstValidLocation && device.location && device.location.latitude && device.location.longitude) {
                    firstValidLocation = [device.location.latitude, device.location.longitude];
                }
            });
            
            // Centrar el mapa en la primera ubicación válida encontrada
            if (firstValidLocation) {
                console.log('🗺️ Centrando mapa en ubicación del dispositivo:', firstValidLocation);
                map.setView(firstValidLocation, 15); // Zoom 15 para mejor vista
                addDebugEntry('Mapa centrado en ubicación del dispositivo', 'success');
            }
            
            console.log('✅ Dispositivos cargados:', result.length);
            addDebugEntry('Dispositivos cargados: ' + result.length, 'info');
        } else {
            console.warn('⚠️ No se encontraron dispositivos o respuesta inválida');
            addDebugEntry('No se encontraron dispositivos', 'warning');
        }
    } catch (error) {
        console.error('❌ Error cargando dispositivos:', error);
        addDebugEntry('Error cargando dispositivos: ' + error.message, 'error');
    }
}

// Cargar dispositivos y sincronizar estado
async function loadDevicesAndSync() {
    try {
        console.log('🔄 Cargando dispositivos y sincronizando estado...');
        addDebugEntry('Cargando dispositivos y sincronizando estado...', 'info');
        
        const response = await fetch('/api/competitors');
        console.log('📡 Respuesta de fetch:', response.status, response.statusText);
        
        const result = await response.json();
        
        console.log('📡 Respuesta de API para sincronización:', result);
        
        if (result && Array.isArray(result)) {
            console.log('📱 Dispositivos encontrados para sincronización:', result.length);
            
            // Limpiar solo estados de conexión (no eliminar elementos)
            clearAllConnectionStates();
            
            // Buscar el primer dispositivo con ubicación válida para centrar el mapa
            let firstValidLocation = null;
            
            result.forEach(device => {
                console.log('📱 Sincronizando dispositivo:', device);
                
                // Verificar estado real de conexión
                const isActuallyConnected = device.connected === true && device.hasActiveConnection === true;
                console.log(`📊 Estado de conexión para ${device.deviceId || device.id}: connected=${device.connected}, hasActiveConnection=${device.hasActiveConnection}, isActuallyConnected=${isActuallyConnected}`);
                
                // Crear o actualizar dispositivo
                addDevice(device);
                
                // Sincronizar estado de conexión basado en la realidad
                if (isActuallyConnected) {
                    console.log(`✅ Dispositivo ${device.deviceId || device.id} realmente conectado`);
                    updateDeviceLED(device.deviceId || device.id, 'connection', true);
                    addConnectedCompetitor(device);
                } else {
                    console.log(`❌ Dispositivo ${device.deviceId || device.id} realmente desconectado`);
                    updateDeviceLED(device.deviceId || device.id, 'connection', false);
                    markCompetitorDisconnected(device.deviceId || device.id);
                }
                
                // Si es el primer dispositivo con ubicación válida, guardar para centrar el mapa
                if (!firstValidLocation && device.location && device.location.latitude && device.location.longitude) {
                    firstValidLocation = [device.location.latitude, device.location.longitude];
                }
            });
            
            // Centrar el mapa en la primera ubicación válida encontrada
            if (firstValidLocation) {
                console.log('🗺️ Centrando mapa en ubicación del dispositivo:', firstValidLocation);
                map.setView(firstValidLocation, 15);
                addDebugEntry('Mapa centrado en ubicación del dispositivo', 'success');
            }
            
            console.log('✅ Sincronización completada:', result.length, 'dispositivos');
            addDebugEntry('Sincronización completada: ' + result.length + ' dispositivos', 'success');
        } else {
            console.warn('⚠️ No se encontraron dispositivos para sincronización');
            addDebugEntry('No se encontraron dispositivos para sincronización', 'warning');
        }
    } catch (error) {
        console.error('❌ Error en sincronización:', error);
        addDebugEntry('Error en sincronización: ' + error.message, 'error');
    }
}

// Limpiar estado de conexión de todos los dispositivos
function clearAllConnectionStates() {
    console.log('🧹 Limpiando estados de conexión temporalmente...');
    
    // Limpiar LEDs de conexión en las fichas (temporal)
    const ledIndicators = document.querySelectorAll('.led-indicator');
    ledIndicators.forEach(led => {
        led.classList.remove('active');
    });
    
    // NO tocar los indicadores del header - permanecen hasta eliminación manual
    // Solo apagar las luces si están conectadas
    const headerIndicators = document.querySelectorAll('.indicator-led.connected');
    headerIndicators.forEach(indicator => {
        indicator.classList.remove('connected');
        indicator.classList.add('disconnected');
    });
    
    // Marcar fichas como desconectadas temporalmente (se reactivarán en reconexión)
    const competitorCards = document.querySelectorAll('.competitor-card');
    competitorCards.forEach(card => {
        card.classList.remove('connected');
        card.classList.add('disconnected');
    });
    
    addDebugEntry('Estados de conexión limpiados temporalmente - esperando reconexión', 'warning');
}

// Agregar dispositivo
function addDevice(device) {
    console.log('📱 Agregando dispositivo:', device);
    console.log('📱 Device ID:', device.deviceId || device.id);
    console.log('📱 Device Name:', device.name);
    console.log('📱 Device Category:', device.category || device.vehicle?.category);
    console.log('📱 Device Connected:', device.connected);
    
    const deviceId = device.deviceId || device.id;
    
    // Asegurar que la propiedad cameraActive esté definida
    if (device.cameraActive === undefined) {
        device.cameraActive = false;
        console.log('📹 Inicializando cameraActive = false para:', deviceId);
    }
    
    // Asegurar que la propiedad locationActive esté definida
    if (device.locationActive === undefined) {
        device.locationActive = false;
        console.log('📍 Inicializando locationActive = false para:', deviceId);
    }
    
    // Verificar si el dispositivo ya existe
    const existingDevice = getDeviceById(deviceId);
    if (existingDevice) {
        console.log('🔄 Dispositivo ya existe, actualizando:', deviceId);
        // Actualizar el dispositivo existente en lugar de crear uno nuevo
        updateExistingDevice(device);
        return;
    }
    
    // NO crear marcador inmediatamente - esperar a que llegue la ubicación
    // El marcador se creará en updateDeviceLocation cuando llegue la primera ubicación real
    console.log('🗺️ Marcador no creado inmediatamente - esperando ubicación para:', deviceId);
    
    // Agregar al mapa de competidores para preservar estado
    competitors.set(deviceId, device);
    console.log('📋 Competidor agregado al mapa:', deviceId, 'Estado locationActive:', device.locationActive);
    
    // Agregar a la lista de competidores
    addCompetitorToList(device);
    
    // Agregar al indicador del header (solo si no existe)
    addConnectedCompetitor(device);
    
    // Manejar estado de conexión
    if (device.connected) {
        console.log('✅ Dispositivo conectado:', deviceId);
        updateDeviceLED(deviceId, 'connection', true);
        // El indicador del header ya se maneja en addConnectedCompetitor
    } else {
        console.log('❌ Dispositivo desconectado:', deviceId);
        updateDeviceLED(deviceId, 'connection', false);
        markCompetitorDisconnected(deviceId);
    }
    
    // Actualizar estadísticas
    updateStats();
}

// Actualizar dispositivo existente
function updateExistingDevice(device) {
    const deviceId = device.deviceId || device.id;
    
    // Preservar el estado de cámara si existe
    const existingCompetitor = competitors.get(deviceId);
    if (existingCompetitor && device.cameraActive === undefined) {
        device.cameraActive = existingCompetitor.cameraActive || false;
        console.log('📹 Preservando cameraActive =', device.cameraActive, 'para:', deviceId);
    } else if (device.cameraActive === undefined) {
        device.cameraActive = false;
        console.log('📹 Inicializando cameraActive = false para:', deviceId);
    }
    
    // Preservar el estado de ubicación si existe
    if (existingCompetitor && device.locationActive === undefined) {
        device.locationActive = existingCompetitor.locationActive || false;
        console.log('📍 Preservando locationActive =', device.locationActive, 'para:', deviceId);
    } else if (device.locationActive === undefined) {
        device.locationActive = false;
        console.log('📍 Inicializando locationActive = false para:', deviceId);
    }
    
    // Actualizar el competidor en el mapa
    competitors.set(deviceId, device);
    
    // Actualizar marcador en el mapa
    updateMapMarker(device);
    
    // Actualizar estado de conexión
    if (device.connected) {
        console.log('✅ Dispositivo reconectado:', deviceId);
        updateDeviceLED(deviceId, 'connection', true);
        addConnectedCompetitor(device);
    } else {
        console.log('❌ Dispositivo desconectado:', deviceId);
        updateDeviceLED(deviceId, 'connection', false);
        markCompetitorDisconnected(deviceId);
    }
    
    // Actualizar estadísticas
    updateStats();
}

// Crear marcador en el mapa
function createMapMarker(device) {
    console.log('🗺️ Creando marcador para dispositivo:', device);
    console.log('🗺️ Map object:', map);
    console.log('🗺️ Markers Map:', markers);
    
    const deviceId = device.deviceId || device.id;
    
    if (markers.has(deviceId)) {
        console.log('🗺️ Removiendo marcador existente para:', deviceId);
        markers.get(deviceId).remove();
    }
    
    const category = device.vehicle?.category || device.category || 'PRO';
    const categoryClass = category.toLowerCase().replace(' ', '-');
    const markerColor = getCategoryColor(category);
    const markerHtml = '<div class="custom-marker marker-' + categoryClass + '">' + 
                      (device.vehicle?.number || device.number || '?') + '</div>';
    
    const marker = L.divIcon({
        html: markerHtml,
        className: 'custom-marker-container',
        iconSize: [20, 20],
        iconAnchor: [10, 10],
        iconUrl: 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAiIGhlaWdodD0iMjAiIHZpZXdCb3g9IjAgMCAyMCAyMCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48L3N2Zz4=' // SVG transparente para eliminar el cuadrado
    });
    
    // SOLUCIÓN: Solo crear marcador si hay ubicación real válida
    const hasRealLocation = device.lastLocation && 
                           device.lastLocation.latitude && 
                           device.lastLocation.longitude &&
                           device.lastLocation.latitude !== 0 && 
                           device.lastLocation.longitude !== 0;
    
    if (!hasRealLocation) {
        console.log('⚠️ No se crea marcador para:', device.name, '- Sin ubicación real válida');
        console.log('⚠️ Ubicación recibida:', device.lastLocation);
        addDebugEntry('Marcador NO creado para: ' + device.name + ' - Sin ubicación real válida', 'warning');
        return; // No crear marcador hasta tener ubicación real válida
    }
    
    const position = [device.lastLocation.latitude, device.lastLocation.longitude];
    console.log('🗺️ Posición del marcador (ubicación real):', position);
    
    const mapMarker = L.marker(position, { icon: marker }).addTo(map);
    
    // Tooltip al hacer hover - INFORMACIÓN COMPLETA
    const tooltipContent = createDetailedTooltip(device);
    mapMarker.bindTooltip(tooltipContent, { 
        permanent: false, 
        direction: 'top',
        className: 'detailed-tooltip'
    });
    
    // Doble click para seleccionar competidor y hacer scroll a la ficha
    mapMarker.on('dblclick', function() {
        console.log('🎯 Doble click en marcador para:', deviceId);
        selectDevice(deviceId);
        scrollToCompetitorCard(deviceId);
    });
    

    
    markers.set(deviceId, mapMarker);
    console.log('✅ Marcador creado para:', device.name, 'en posición:', position);
    addDebugEntry('Marcador creado para: ' + device.name, 'info');
}

// Actualizar marcador existente en el mapa
function updateMapMarker(device) {
    const deviceId = device.deviceId || device.id;
    
    if (markers.has(deviceId)) {
        const marker = markers.get(deviceId);
        
        // Actualizar posición si hay nueva ubicación
        if (device.location && device.location.latitude && device.location.longitude) {
            const newPosition = [device.location.latitude, device.location.longitude];
            marker.setLatLng(newPosition);
        }
        
        // Actualizar tooltip con información completa
        const updatedTooltipContent = createDetailedTooltip(device);
        marker.getTooltip().setContent(updatedTooltipContent);
        
        console.log('🗺️ Marcador actualizado para:', deviceId);
    }
}

// Función para obtener color de etapa
function getStageColor(stage) {
    switch(stage) {
        case 1: return '#FFFFFF'; // Blanco
        case 2: return '#000000'; // Negro
        case 3: return '#FFFF00'; // Amarillo
        case 4: return '#800080'; // Morado
        case 5: return '#4CAF50'; // Verde
        default: return '#333333'; // Gris para etapa 0 o desconocida
    }
}

// Función para crear tooltip detallado del competidor
function createDetailedTooltip(device) {
    const deviceId = device.deviceId || device.id;
    const competitor = competitors.get(deviceId);
    
    // Información básica
    const number = device.vehicle?.number || device.competitorNumber || device.number || 'N/A';
    const pilotName = device.vehicle?.pilot || device.pilotName || device.name || 'N/A';
    const category = device.vehicle?.category || device.category || 'N/A';
    const stage = device.stage || device.currentStage || 'N/A';
    
    // Estado de conexión
    const isConnected = device.connected !== false;
    const connectionStatus = isConnected ? '🟢 Conectado' : '🔴 Desconectado';
    
    // Estado de cámara
    const isCameraActive = device.cameraActive || false;
    const cameraStatus = isCameraActive ? '📹 Activa' : '📹 Inactiva';
    
    // Estado de ubicación
    const hasLocation = device.location && device.location.latitude && device.location.longitude;
    const locationStatus = hasLocation ? '📍 Activa' : '📍 Sin señal';
    
    // Estado de movimiento
    const isMoving = device.isMoving !== undefined ? device.isMoving : true;
    const movementStatus = isMoving ? '🟢 En movimiento' : '🔴 DETENIDO';
    
    // Velocidad y precisión
    const speed = device.speed || 0;
    const accuracy = device.accuracy || 0;
    const speedKmh = (speed * 3.6).toFixed(1); // Convertir m/s a km/h
    
    // Última actualización
    const lastUpdate = device.timestamp || device.lastUpdate;
    const updateTime = lastUpdate ? new Date(lastUpdate).toLocaleTimeString() : 'N/A';
    
    // Crear tooltip HTML
    return `
        <div class="tooltip-content">
            <div class="tooltip-header">
                <strong style="font-size: 24px; color: #ffffff;">${number}</strong>
            </div>
            <div class="tooltip-body">
                <div class="tooltip-row">
                    <span class="tooltip-label">👤 Piloto:</span>
                    <span class="tooltip-value">${pilotName}</span>
                </div>
                <div class="tooltip-row">
                    <span class="tooltip-label">🏆 Categoría:</span>
                    <span class="tooltip-value">${category}</span>
                </div>
                <div class="tooltip-row">
                    <span class="tooltip-label">🎯 Etapa:</span>
                    <span class="tooltip-value">${stage}</span>
                </div>
                <div class="tooltip-row">
                    <span class="tooltip-label">🔗 Conexión:</span>
                    <span class="tooltip-value">${connectionStatus}</span>
                </div>
                <div class="tooltip-row">
                    <span class="tooltip-label">📹 Cámara:</span>
                    <span class="tooltip-value">${cameraStatus}</span>
                </div>
                <div class="tooltip-row">
                    <span class="tooltip-label">📍 GPS:</span>
                    <span class="tooltip-value">${locationStatus}</span>
                </div>
                <div class="tooltip-row">
                    <span class="tooltip-label">🚗 Movimiento:</span>
                    <span class="tooltip-value">${movementStatus}</span>
                </div>
                <div class="tooltip-row">
                    <span class="tooltip-label">⚡ Velocidad:</span>
                    <span class="tooltip-value">${speedKmh} km/h</span>
                </div>
                <div class="tooltip-row">
                    <span class="tooltip-label">🕐 Última actualización:</span>
                    <span class="tooltip-value">${updateTime}</span>
                </div>
            </div>
        </div>
    `;
}



// Variables globales para la ruta maestra
let routeMasterData = null;
let routeMasterLayer = null;
let routeMasterBounds = null;
let routeMasterVisibility = 'visible'; // 'visible', 'semitransparent', 'hidden'

// Función para cargar Ruta Maestra
function loadRouteMaster() {
    const code = prompt('Ingrese el código de Ruta Maestra:');
    
    if (code === systemKeys.emergency) {
        console.log('🗺️ Abriendo selector de archivo de Ruta Maestra...');
        addDebugEntry('Seleccionando archivo de Ruta Maestra...', 'info');
        
        // Crear input file oculto
        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = '.gpx,.kml,.kmz';
        fileInput.style.display = 'none';
        
        fileInput.onchange = function(event) {
            const file = event.target.files[0];
            if (file) {
                console.log('📁 Archivo seleccionado:', file.name);
                addDebugEntry(`Archivo seleccionado: ${file.name}`, 'info');
                
                // Leer y procesar el archivo
                const reader = new FileReader();
                reader.onload = function(e) {
                    const content = e.target.result;
                    processRouteFile(content, file.name);
                };
                reader.readAsText(file);
            }
        };
        
        document.body.appendChild(fileInput);
        fileInput.click();
        document.body.removeChild(fileInput);
        
    } else if (code !== null) {
        // Solo mostrar error si el usuario ingresó algo (no si canceló)
        console.log('❌ Código de Ruta Maestra incorrecto');
        addDebugEntry('Código de Ruta Maestra incorrecto', 'error');
        showNotification('Código incorrecto', 'error');
    }
}

// Función para procesar archivo de ruta (GPX/KML)
function processRouteFile(content, fileName) {
    try {
        console.log('🔄 Procesando archivo de ruta:', fileName);
        addDebugEntry(`Procesando ${fileName}...`, 'info');
        
        let routeData = null;
        
        if (fileName.toLowerCase().endsWith('.gpx')) {
            routeData = parseGPXFile(content);
        } else if (fileName.toLowerCase().endsWith('.kml') || fileName.toLowerCase().endsWith('.kmz')) {
            routeData = parseKMLFile(content);
        } else {
            throw new Error('Formato de archivo no soportado');
        }
        
        if (routeData) {
            // Limpiar ruta maestra anterior
            if (routeMasterLayer) {
                map.removeLayer(routeMasterLayer);
                routeMasterLayer = null;
            }
            
            // Guardar datos de la nueva ruta maestra (sobrescribir)
            routeMasterData = routeData;
            routeMasterVisibility = 'visible';
            
            // Resetear botón de toggle
            const toggleButton = document.querySelector('.btn-route-toggle');
            if (toggleButton) {
                toggleButton.classList.remove('hidden');
            }
            
            // Visualizar en el mapa
            displayRouteMaster(routeData);
            
            // Guardar en localStorage (sobrescribir)
            localStorage.setItem('routeMasterData', JSON.stringify(routeData));
            localStorage.setItem('routeMasterFileName', fileName);
            
            console.log('✅ Nueva Ruta Maestra cargada (sobrescribiendo anterior)');
            addDebugEntry(`Nueva Ruta Maestra cargada: ${fileName}`, 'success');
            showNotification(`Nueva Ruta Maestra cargada: ${fileName}`, 'success');
        }
        
    } catch (error) {
        console.error('❌ Error procesando archivo:', error);
        addDebugEntry(`Error procesando archivo: ${error.message}`, 'error');
        showNotification('Error procesando archivo', 'error');
    }
}

// Función para parsear archivo GPX
function parseGPXFile(content) {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(content, 'text/xml');
    
    const routeData = {
        type: 'gpx',
        waypoints: [],
        tracks: [],
        routes: []
    };
    
    // Parsear waypoints
    const waypoints = xmlDoc.getElementsByTagName('wpt');
    for (let i = 0; i < waypoints.length; i++) {
        const wpt = waypoints[i];
        const lat = parseFloat(wpt.getAttribute('lat'));
        const lon = parseFloat(wpt.getAttribute('lon'));
        const name = wpt.getElementsByTagName('name')[0]?.textContent || `WP${i + 1}`;
        const desc = wpt.getElementsByTagName('desc')[0]?.textContent || '';
        
        routeData.waypoints.push({
            lat: lat,
            lng: lon,
            name: name,
            description: desc
        });
    }
    
    // Ordenar waypoints por nombre
    routeData.waypoints.sort((a, b) => {
        // Extraer números del nombre para ordenamiento natural
        const aNum = parseInt(a.name.match(/\d+/)?.[0] || '0');
        const bNum = parseInt(b.name.match(/\d+/)?.[0] || '0');
        
        if (aNum !== bNum) {
            return aNum - bNum; // Ordenar por número
        }
        
        return a.name.localeCompare(b.name); // Si no hay números, ordenar alfabéticamente
    });
    
    // Log del ordenamiento de waypoints
    console.log('📍 Waypoints ordenados:');
    routeData.waypoints.forEach((wp, index) => {
        console.log(`  ${index + 1}. ${wp.name} (${wp.lat}, ${wp.lng})`);
    });
    
    // Parsear rutas dibujadas (rte - routes)
    const routes = xmlDoc.getElementsByTagName('rte');
    for (let i = 0; i < routes.length; i++) {
        const route = routes[i];
        const routePoints = [];
        const routeSegments = route.getElementsByTagName('rtept');
        
        for (let j = 0; j < routeSegments.length; j++) {
            const pt = routeSegments[j];
            const lat = parseFloat(pt.getAttribute('lat'));
            const lon = parseFloat(pt.getAttribute('lon'));
            const name = pt.getElementsByTagName('name')[0]?.textContent || `R${i + 1}P${j + 1}`;
            const desc = pt.getElementsByTagName('desc')[0]?.textContent || '';
            
            routePoints.push({
                lat: lat,
                lng: lon,
                name: name,
                description: desc
            });
        }
        
        const routeName = route.getElementsByTagName('name')[0]?.textContent || `Ruta ${i + 1}`;
        const routeDesc = route.getElementsByTagName('desc')[0]?.textContent || '';
        
        routeData.routes.push({
            name: routeName,
            description: routeDesc,
            points: routePoints
        });
        
        console.log(`🗺️ Ruta dibujada encontrada: ${routeName} con ${routePoints.length} puntos`);
    }
    
    // Parsear tracks (para compatibilidad)
    const tracks = xmlDoc.getElementsByTagName('trk');
    for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        const trackPoints = [];
        const trackSegments = track.getElementsByTagName('trkseg');
        
        for (let j = 0; j < trackSegments.length; j++) {
            const segment = trackSegments[j];
            const points = segment.getElementsByTagName('trkpt');
            
            for (let k = 0; k < points.length; k++) {
                const pt = points[k];
                const lat = parseFloat(pt.getAttribute('lat'));
                const lon = parseFloat(pt.getAttribute('lon'));
                const ele = pt.getElementsByTagName('ele')[0]?.textContent;
                const time = pt.getElementsByTagName('time')[0]?.textContent;
                
                trackPoints.push({
                    lat: lat,
                    lng: lon,
                    elevation: ele ? parseFloat(ele) : null,
                    time: time
                });
            }
        }
        
        const trackName = track.getElementsByTagName('name')[0]?.textContent || `Track ${i + 1}`;
        routeData.tracks.push({
            name: trackName,
            points: trackPoints
        });
    }
    
    return routeData;
}

// Función para parsear archivo KML
function parseKMLFile(content) {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(content, 'text/xml');
    
    const routeData = {
        type: 'kml',
        waypoints: [],
        tracks: [],
        routes: []
    };
    
    // Parsear Placemarks (waypoints y tracks)
    const placemarks = xmlDoc.getElementsByTagName('Placemark');
    for (let i = 0; i < placemarks.length; i++) {
        const placemark = placemarks[i];
        const name = placemark.getElementsByTagName('name')[0]?.textContent || `PM${i + 1}`;
        const description = placemark.getElementsByTagName('description')[0]?.textContent || '';
        
        // Verificar si es un Point (waypoint)
        const point = placemark.getElementsByTagName('Point')[0];
        if (point) {
            const coordinates = point.getElementsByTagName('coordinates')[0]?.textContent;
            if (coordinates) {
                const coords = coordinates.trim().split(',');
                const lng = parseFloat(coords[0]);
                const lat = parseFloat(coords[1]);
                
                routeData.waypoints.push({
                    lat: lat,
                    lng: lng,
                    name: name,
                    description: description
                });
            }
        }
        
        // Verificar si es un LineString (track/ruta)
        const lineString = placemark.getElementsByTagName('LineString')[0];
        if (lineString) {
            const coordinates = lineString.getElementsByTagName('coordinates')[0]?.textContent;
            if (coordinates) {
                const trackPoints = [];
                const coordLines = coordinates.trim().split(' ');
                
                for (let j = 0; j < coordLines.length; j++) {
                    const coords = coordLines[j].split(',');
                    if (coords.length >= 2) {
                        const lng = parseFloat(coords[0]);
                        const lat = parseFloat(coords[1]);
                        const ele = coords[2] ? parseFloat(coords[2]) : null;
                        
                        trackPoints.push({
                            lat: lat,
                            lng: lng,
                            elevation: ele
                        });
                    }
                }
                
                routeData.tracks.push({
                    name: name,
                    points: trackPoints
                });
            }
        }
    }
    
    return routeData;
}

// Función para visualizar la ruta maestra en el mapa
function displayRouteMaster(routeData) {
    // Limpiar ruta anterior si existe
    if (routeMasterLayer) {
        map.removeLayer(routeMasterLayer);
    }
    
    // Resetear estado de centrado para nueva ruta maestra (ELIMINADO - ahora centra cada click)
    
    // Crear grupo de capas para la ruta maestra
    routeMasterLayer = L.layerGroup();
    const bounds = [];
    
    // Agregar waypoints ordenados
    routeData.waypoints.forEach((waypoint, index) => {
        const marker = L.marker([waypoint.lat, waypoint.lng], {
            icon: L.divIcon({
                html: `<div style="background: white; color: black; border-radius: 50%; width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; font-size: 10px; font-weight: bold; border: 2px solid #333;">${index + 1}</div>`,
                className: 'waypoint-marker',
                iconSize: [20, 20],
                iconAnchor: [10, 10]
            })
        });
        

        
        routeMasterLayer.addLayer(marker);
        bounds.push([waypoint.lat, waypoint.lng]);
    });
    
    // Agregar rutas dibujadas (prioridad)
    routeData.routes.forEach((route, routeIndex) => {
        if (route.points.length > 1) {
            const routeCoords = route.points.map(point => [point.lat, point.lng]);
            const polyline = L.polyline(routeCoords, {
                color: '#0066cc',
                weight: 4,
                opacity: 0.8
            });
            

            
            routeMasterLayer.addLayer(polyline);
            
            // Agregar puntos de la ruta a los bounds
            route.points.forEach(point => {
                bounds.push([point.lat, point.lng]);
            });
            
            console.log(`🗺️ Ruta dibujada agregada: ${route.name} con ${route.points.length} puntos`);
        }
    });
    
    // Agregar tracks (para compatibilidad)
    routeData.tracks.forEach((track, trackIndex) => {
        if (track.points.length > 1) {
            const trackCoords = track.points.map(point => [point.lat, point.lng]);
            const polyline = L.polyline(trackCoords, {
                color: '#0066cc',
                weight: 3,
                opacity: 0.6,
                dashArray: '5, 5'
            });
            

            
            routeMasterLayer.addLayer(polyline);
            
            // Agregar puntos del track a los bounds
            track.points.forEach(point => {
                bounds.push([point.lat, point.lng]);
            });
            
            console.log(`🗺️ Track agregado: ${track.name} con ${track.points.length} puntos`);
        }
    });
    
    // Agregar la capa al mapa
    routeMasterLayer.addTo(map);
    
    // Calcular bounds y centrar el mapa
    if (bounds.length > 0) {
        routeMasterBounds = L.latLngBounds(bounds);
        map.fitBounds(routeMasterBounds, { padding: [20, 20] });
        
        console.log('🗺️ Mapa centrado en Ruta Maestra');
        addDebugEntry(`Ruta Maestra cargada: ${routeData.waypoints.length} waypoints, ${routeData.routes.length} rutas, ${routeData.tracks.length} tracks`, 'success');
    }
}

// Función para alternar visibilidad de la ruta maestra
function toggleRouteMaster() {
    console.log('🔘 Botón de toggle de ruta maestra presionado');
    console.log('📊 Estado actual:', routeMasterVisibility);
    console.log('🗺️ routeMasterLayer existe:', !!routeMasterLayer);
    console.log('📁 routeMasterData existe:', !!routeMasterData);
    
    if (!routeMasterLayer || !routeMasterData) {
        console.log('⚠️ No hay ruta maestra cargada para alternar');
        showNotification('No hay ruta maestra cargada', 'warning');
        return;
    }
    
    const toggleButton = document.querySelector('.btn-route-toggle');
    console.log('🔘 Botón encontrado:', !!toggleButton);
    console.log('🔘 Clases del botón:', toggleButton ? toggleButton.className : 'N/A');
    
    // Simple toggle: visible/invisible
    if (routeMasterVisibility === 'visible') {
        // Ocultar ruta
        console.log('🔄 Cambiando de visible a oculta');
        routeMasterVisibility = 'hidden';
        
        // Remover la capa del mapa para ocultarla completamente
        map.removeLayer(routeMasterLayer);
        
        toggleButton.classList.add('hidden');
        console.log('🚫 Ruta Maestra oculta (removida del mapa)');
        showNotification('Ruta Maestra oculta', 'info');
    } else {
        // Mostrar ruta
        console.log('🔄 Cambiando de oculta a visible');
        routeMasterVisibility = 'visible';
        
        // Agregar la capa de vuelta al mapa
        routeMasterLayer.addTo(map);
        
        toggleButton.classList.remove('hidden');
        console.log('👁️ Ruta Maestra visible (agregada al mapa)');
        showNotification('Ruta Maestra visible', 'success');
    }
}

// Función para limpiar ruta maestra
function clearRouteMaster() {
    if (routeMasterLayer) {
        map.removeLayer(routeMasterLayer);
        routeMasterLayer = null;
    }
    routeMasterData = null;
    routeMasterBounds = null;
    routeMasterVisibility = 'visible';
    
    // Resetear estado de centrado (ELIMINADO - ahora centra cada click)
    
    // Resetear botón de toggle
    const toggleButton = document.querySelector('.btn-route-toggle');
    if (toggleButton) {
        toggleButton.classList.remove('hidden');
    }
    
    // Limpiar localStorage
    localStorage.removeItem('routeMasterData');
    localStorage.removeItem('routeMasterFileName');
    
    console.log('🗑️ Ruta Maestra eliminada');
    addDebugEntry('Ruta Maestra eliminada', 'warning');
    showNotification('Ruta Maestra eliminada', 'info');
}

// Función para cargar ruta maestra automáticamente al iniciar
function loadRouteMasterOnStart() {
    const savedRouteData = localStorage.getItem('routeMasterData');
    const savedFileName = localStorage.getItem('routeMasterFileName');
    
    if (savedRouteData && savedFileName) {
        try {
            console.log('🔄 Cargando Ruta Maestra guardada:', savedFileName);
            addDebugEntry(`Cargando Ruta Maestra: ${savedFileName}`, 'info');
            
            const routeData = JSON.parse(savedRouteData);
            routeMasterData = routeData;
            
            // Resetear estado de centrado para nueva ruta maestra (ELIMINADO - ahora centra cada click)
            
            // Esperar a que el mapa esté listo
            setTimeout(() => {
                displayRouteMaster(routeData);
                console.log('✅ Ruta Maestra cargada automáticamente');
                addDebugEntry('Ruta Maestra cargada automáticamente', 'success');
            }, 1000);
            
        } catch (error) {
            console.error('❌ Error cargando Ruta Maestra guardada:', error);
            addDebugEntry('Error cargando Ruta Maestra guardada', 'error');
        }
    }
}

// Función para mostrar notificaciones
function showNotification(message, type = 'info') {
    const notification = document.createElement('div');
    notification.className = `notification notification-${type}`;
    notification.textContent = message;
    
    // Estilos de la notificación
    notification.style.cssText = `
        position: fixed;
        top: 80px;
        right: 20px;
        background: ${type === 'success' ? '#48bb78' : type === 'error' ? '#f56565' : '#4299e1'};
        color: white;
        padding: 12px 16px;
        border-radius: 6px;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
        z-index: 10001;
        font-weight: bold;
        font-size: 14px;
        animation: slideIn 0.3s ease-out;
    `;
    
    document.body.appendChild(notification);
    
    // Remover después de 3 segundos
    setTimeout(() => {
        if (notification.parentNode) {
            notification.parentNode.removeChild(notification);
        }
    }, 3000);
}

// Función para centrar el mapa en un dispositivo específico
function centerMapOnDevice(deviceId) {
    const marker = markers.get(deviceId);
    if (marker) {
        const position = marker.getLatLng();
        map.setView(position, 15);
        console.log(`🗺️ Mapa centrado en dispositivo: ${deviceId}`);
    }
}

// Función para obtener color de texto de etapa
function getStageTextColor(stage) {
    switch(stage) {
        case 1: return '#000000'; // Negro para fondo blanco
        case 2: return '#FFFFFF'; // Blanco para fondo negro
        case 3: return '#000000'; // Negro para fondo amarillo
        case 4: return '#FFFFFF'; // Blanco para fondo morado
        case 5: return '#000000'; // Negro para fondo verde
        default: return '#FFFFFF'; // Blanco para fondo gris
    }
}

// Función para abreviar categorías
function getCategoryAbbreviation(category) {
    const abbreviations = {
        'CROSS COUNTRY': 'CC',
        'CROSS COUNTRY PRO': 'CCP',
        'CROSS COUNTRY AMATEUR': 'CCA',
        'ENDURO': 'END',
        'ENDURO PRO': 'ENDP',
        'ENDURO AMATEUR': 'ENDA',
        'MOTOCROSS': 'MX',
        'MOTOCROSS PRO': 'MXP',
        'MOTOCROSS AMATEUR': 'MXA',
        'SUPERMOTO': 'SM',
        'SUPERMOTO PRO': 'SMP',
        'SUPERMOTO AMATEUR': 'SMA',
        'TRIAL': 'TRI',
        'TRIAL PRO': 'TRIP',
        'TRIAL AMATEUR': 'TRIA'
    };
    
    return abbreviations[category?.toUpperCase()] || category?.substring(0, 3)?.toUpperCase() || 'N/A';
}

// Obtener color de categoría
function getCategoryColor(category) {
    // Colores específicos para cada categoría
    const colors = {
        // Cross Country
        'CROSS COUNTRY': '#2E7D32',           // Verde normal
        'CROSS COUNTRY PRO': '#1B5E20',      // Verde oscuro
        'CROSS COUNTRY AMATEUR': '#4CAF50',  // Verde claro
        
        // Enduro
        'ENDURO': '#6A1B9A',                 // Morado
        'ENDURO PRO': '#4A148C',             // Morado oscuro
        'ENDURO AMATEUR': '#8E24AA',         // Morado claro
        
        // Motocross
        'MOTOCROSS': '#D32F2F',              // Rojo
        'MOTOCROSS PRO': '#B71C1C',          // Rojo oscuro
        'MOTOCROSS AMATEUR': '#F44336',      // Rojo claro
        
        // Supermoto
        'SUPERMOTO': '#FF9800',              // Naranja
        'SUPERMOTO PRO': '#E65100',          // Naranja oscuro
        'SUPERMOTO AMATEUR': '#FFB74D',      // Naranja claro
        
        // Trial
        'TRIAL': '#795548',                  // Marrón
        'TRIAL PRO': '#5D4037',              // Marrón oscuro
        'TRIAL AMATEUR': '#8D6E63',          // Marrón claro
        
        // Categorías generales (fallback)
        'PRO': '#1976D2',                    // Azul
        'STOCK': '#FF9800',                  // Naranja
        'AMATEUR': '#4CAF50'                 // Verde
    };
    
    // Normalizar la categoría (mayúsculas y trim)
    const normalizedCategory = category?.toString()?.trim()?.toUpperCase();
    
    // Si no hay categoría o está vacía, usar color por defecto
    if (!normalizedCategory || normalizedCategory === 'N/A') {
        return '#9E9E9E'; // Gris por defecto
    }
    
    // Buscar color específico
    const specificColor = colors[normalizedCategory];
    if (specificColor) {
        return specificColor;
    }
    
    // Si no hay color específico, generar uno basado en el texto
    return generateColorFromText(normalizedCategory);
}

// Función para generar color basado en el texto de la categoría
function generateColorFromText(text) {
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
        hash = text.charCodeAt(i) + ((hash << 5) - hash);
    }
    
    // Generar colores vibrantes pero legibles
    const hue = Math.abs(hash) % 360;
    const saturation = 70 + (Math.abs(hash) % 20); // 70-90%
    const lightness = 45 + (Math.abs(hash) % 15);  // 45-60%
    
    return `hsl(${hue}, ${saturation}%, ${lightness}%)`;
}



// Agregar competidor a la lista
function addCompetitorToList(device) {
    console.log('📝 Agregando competidor a la lista:', device);
    const competitorsList = document.getElementById('competitorsList');
    console.log('📝 Competitors list element:', competitorsList);
    if (!competitorsList) {
        console.error('❌ ERROR: No se encontró el elemento competitorsList');
        return;
    }
    console.log('📝 Competitors list encontrado, agregando ficha...');
    
    // Usar deviceId como identificador principal
    const deviceId = device.deviceId || device.id;
    const competitorNumber = device.number || device.vehicle?.number;
    
    // Verificar si ya existe por deviceId (solo en tarjetas de competidores)
    let existingCard = document.querySelector('.competitor-card[data-device-id="' + deviceId + '"]');
    console.log('🔍 Buscando tarjeta existente para deviceId:', deviceId);
    console.log('🔍 Tarjeta encontrada:', existingCard);
    if (existingCard) {
        console.log('🔍 Clase de la tarjeta encontrada:', existingCard.className);
        console.log('🔍 Contenido de la tarjeta:', existingCard.innerHTML.substring(0, 100) + '...');
    }
    
    // Si no existe por deviceId, verificar por número de competidor
    if (!existingCard && competitorNumber) {
        const allCards = document.querySelectorAll('.competitor-card');
        for (let card of allCards) {
            const numberElement = card.querySelector('.competitor-number');
            if (numberElement && numberElement.textContent === competitorNumber.toString()) {
                existingCard = card;
                console.log('🔄 Encontrada ficha existente por número:', competitorNumber);
                break;
            }
        }
    }
    
    if (existingCard) {
        console.log('🔄 Actualizando ficha existente para:', deviceId, 'número:', competitorNumber);
        // Actualizar la ficha existente en lugar de crear una nueva
        updateCompetitorCard(existingCard, device);
        return;
    }
    
    console.log('📝 Creando nueva ficha para:', deviceId, 'número:', competitorNumber);
    
    const card = document.createElement('div');
    card.className = 'competitor-card ' + (device.connected ? 'connected' : 'disconnected');
    card.setAttribute('data-device-id', deviceId);
    card.onclick = function() { selectDevice(deviceId); };
    

    
    // Obtener color de categoría
    const categoryColor = device.categoryColor || getCategoryColor(device.category || device.vehicle?.category);
    
    // Determinar estados (estos se actualizarán dinámicamente)
    const isConnected = device.connected || false;
    const hasVideo = device.hasVideo || false;
    const hasLocation = device.hasLocation || (device.location && device.location.latitude && device.location.longitude);
    const isRecording = device.isRecording || false;
    const isCameraActive = device.cameraActive || false;
    
    card.innerHTML = `
        <div class="competitor-content">
            <div class="competitor-left">
                <div class="competitor-number camera-control" 
                     data-device-id="${deviceId}"
                     style="cursor: pointer; background: ${isCameraActive ? '#4CAF50' : '#f44336'}; color: white; border-radius: 8px; padding: 4px 8px; transition: all 0.3s ease;"
                     title="${isCameraActive ? '🔴 Click para apagar cámara' : '🟢 Click para encender cámara'}">
                    ${device.number || device.vehicle?.number || 'N/A'}
                </div>
                <div class="competitor-name">${device.name || device.vehicle?.pilot || 'N/A'}</div>
                <div class="competitor-category" style="color: ${categoryColor}; font-weight: bold;">${device.category || device.vehicle?.category || 'N/A'}</div>
            </div>
            <div class="competitor-right">
                <div class="competitor-leds">
                    <div class="led-indicator ${isConnected ? 'active' : 'inactive'}" title="Conexión">
                        <span class="led-dot"></span>
                        <span class="led-label">C</span>
                    </div>
                    <div class="led-indicator ${hasLocation ? 'active' : 'inactive'}" title="Ubicación en Tiempo Real">
                        <span class="led-dot"></span>
                        <span class="led-label">U</span>
                    </div>
                    <div class="led-indicator ${hasVideo ? 'active' : 'inactive'}" title="Video Disponible">
                        <span class="led-dot"></span>
                        <span class="led-label">V</span>
                    </div>
                    <div class="led-indicator ${isRecording ? 'active' : 'inactive'}" title="Grabando Track">
                        <span class="led-dot"></span>
                        <span class="led-label">G</span>
                    </div>
                    <div class="competitor-stage" style="
                        width: 24px;
                        height: 24px;
                        border-radius: 50%;
                        background: ${getStageColor(device.stage || 0)};
                        color: ${getStageTextColor(device.stage || 0)};
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        font-size: 12px;
                        font-weight: bold;
                        border: 2px solid #666;
                        box-shadow: 0 2px 4px rgba(0,0,0,0.3);
                        margin-left: 8px;
                    ">${device.stage || 0}</div>
                </div>
                <div class="competitor-timer">
                    <span class="timer-value" id="timer-${deviceId}">00:00:00.00</span>
                </div>
            </div>
        </div>
    `;
    
    competitorsList.appendChild(card);
    console.log('✅ Ficha creada para:', deviceId, 'número:', competitorNumber);
    console.log('✅ Ficha agregada al DOM, verificando...');
    console.log('✅ Total de fichas de competidores:', document.querySelectorAll('.competitor-card').length);
    console.log('✅ Ficha recién creada:', card);
    console.log('✅ Clase de la ficha:', card.className);
    
    // Agregar event listener para control de cámara
    const numberElement = card.querySelector('.competitor-number');
    if (numberElement) {
        numberElement.addEventListener('click', function(e) {
            console.log('🎯 Click en número detectado para:', deviceId);
            e.stopPropagation();
            toggleRemoteCamera(deviceId);
        });
    }
}

// Actualizar ficha de competidor existente
function updateCompetitorCard(card, device) {
    const deviceId = device.deviceId || device.id;
    
    // Actualizar clase de conexión
    card.className = 'competitor-card ' + (device.connected ? 'connected' : 'disconnected');
    
    // Obtener color de categoría
    const categoryColor = device.categoryColor || getCategoryColor(device.category || device.vehicle?.category);
    
    // Determinar estados actualizados
    const isConnected = device.connected || false;
    const hasVideo = device.hasVideo || false;
    const hasLocation = device.hasLocation || (device.location && device.location.latitude && device.location.longitude);
    const isRecording = device.isRecording || false;
    const isCameraActive = device.cameraActive || false;
    
    // Actualizar contenido
    const numberElement = card.querySelector('.competitor-number');
    const nameElement = card.querySelector('.competitor-name');
    const categoryElement = card.querySelector('.competitor-category');
    
    if (numberElement) {
        numberElement.textContent = device.number || device.vehicle?.number || 'N/A';
        
        // Actualizar estado de cámara en el número
        numberElement.style.background = isCameraActive ? '#4CAF50' : '#f44336';
        numberElement.title = isCameraActive ? '🔴 Click para apagar cámara' : '🟢 Click para encender cámara';
        
        // Asegurar que tenga el event listener para control de cámara
        numberElement.removeEventListener('click', numberElement._cameraClickHandler);
        numberElement._cameraClickHandler = function(e) {
            console.log('🎯 Click en número detectado para:', deviceId);
            e.stopPropagation();
            toggleRemoteCamera(deviceId);
        };
        numberElement.addEventListener('click', numberElement._cameraClickHandler);
    }
    
    if (nameElement) nameElement.textContent = device.name || device.vehicle?.pilot || 'N/A';
    if (categoryElement) {
        categoryElement.textContent = device.category || device.vehicle?.category || 'N/A';
        // NO cambiar el color de la categoría al actualizar - mantener el color original
        categoryElement.style.fontWeight = 'bold';
    }
    
    // ACTUALIZAR LEDS DE LA TARJETA
    const ledIndicators = card.querySelectorAll('.led-indicator');
    if (ledIndicators.length >= 4) {
        // LED de Conexión (C)
        const connectionLED = ledIndicators[0];
        connectionLED.className = `led-indicator ${isConnected ? 'active' : 'inactive'}`;
        connectionLED.title = "Conexión";
        
        // LED de Ubicación (U)
        const locationLED = ledIndicators[1];
        locationLED.className = `led-indicator ${hasLocation ? 'active' : 'inactive'}`;
        locationLED.title = "Ubicación en Tiempo Real";
        
        // LED de Video (V)
        const videoLED = ledIndicators[2];
        videoLED.className = `led-indicator ${hasVideo ? 'active' : 'inactive'}`;
        videoLED.title = "Video Disponible";
        
        // LED de Grabación (G)
        const recordingLED = ledIndicators[3];
        recordingLED.className = `led-indicator ${isRecording ? 'active' : 'inactive'}`;
        recordingLED.title = "Grabando Track";
    }
    
    // Actualizar etapa
    const stageElement = card.querySelector('.competitor-stage');
    if (stageElement) {
        stageElement.textContent = device.stage || 0;
        stageElement.style.background = getStageColor(device.stage || 0);
        stageElement.style.color = getStageTextColor(device.stage || 0);
    }
    
    console.log('✅ Ficha actualizada para:', deviceId, 'Estado:', {
        connected: isConnected,
        hasVideo: hasVideo,
        hasLocation: hasLocation,
        isRecording: isRecording,
        cameraActive: isCameraActive
    });
}

// Control remoto de cámara
function toggleRemoteCamera(deviceId) {
    const competitor = competitors.get(deviceId);
    if (!competitor) {
        console.error('❌ Competidor no encontrado:', deviceId);
        return;
    }
    
    // Evitar comandos duplicados
    if (competitor._processingCommand) {
        console.log('⏳ Comando ya en proceso para:', deviceId);
        return;
    }
    
    competitor._processingCommand = true;
    
    // Resetear flag después de 2 segundos
    setTimeout(() => {
        competitor._processingCommand = false;
    }, 2000);
    
    const newCameraState = !competitor.cameraActive;
    console.log(`📹 Cambiando estado de cámara para ${deviceId}: ${newCameraState ? 'ON' : 'OFF'}`);
    console.log(`📹 Estado actual de cámara: ${competitor.cameraActive}`);
    console.log(`📹 Competidor encontrado:`, competitor);
    
    // Enviar comando al dispositivo Android
    console.log('🔍 Estado del WebSocket:', {
        exists: !!window.raceWebSocket,
        readyState: window.raceWebSocket?.readyState,
        isOpen: window.raceWebSocket?.readyState === WebSocket.OPEN
    });
    
    if (window.raceWebSocket && window.raceWebSocket.readyState === WebSocket.OPEN) {
        const command = {
            type: 'camera_command',
            data: {
                deviceId: deviceId,
                action: newCameraState ? 'start_camera' : 'stop_camera',
                timestamp: Date.now()
            }
        };
        
        window.raceWebSocket.send(JSON.stringify(command));
        console.log(`📤 Comando de cámara enviado: ${command.data.action}`);
        console.log(`📤 Comando completo enviado:`, command);
        
        // Mostrar indicador visual de que el comando se envió
        const cameraCard = document.querySelector(`[data-device-id="${deviceId}"]`);
        if (cameraCard) {
            const numberElement = cameraCard.querySelector('.competitor-number');
            if (numberElement) {
                numberElement.style.background = '#FFA500'; // Naranja = procesando
                numberElement.title = '⏳ Procesando comando...';
                
                // Restaurar después de 2 segundos
                setTimeout(() => {
                    if (numberElement) {
                        const competitor = competitors.get(deviceId);
                        if (competitor) {
                            numberElement.style.background = competitor.cameraActive ? '#4CAF50' : '#f44336';
                            numberElement.title = competitor.cameraActive ? '🔴 Click para apagar cámara' : '🟢 Click para encender cámara';
                        }
                    }
                }, 2000);
            }
        }
        
        // NO actualizar estado local inmediatamente - esperar confirmación del servidor
        // El estado se actualizará cuando llegue camera_status_updated
        
        // Mostrar indicador de "procesando"
        const card = document.querySelector(`[data-device-id="${deviceId}"]`);
        if (card) {
            const numberElement = card.querySelector('.competitor-number');
            if (numberElement) {
                numberElement.style.background = '#FFA500'; // Naranja = procesando
                numberElement.title = '⏳ Procesando comando...';
            }
        }
        
        // Actualizar botón en popup (si existe)
        const cameraBtn = document.getElementById(`camera-btn-${deviceId}`);
        if (cameraBtn) {
            cameraBtn.innerHTML = '⏳ Procesando...';
        }
        

        

        
        // Mostrar notificación - COMENTADA
        // const status = newCameraState ? 'encendida' : 'apagada';
        // showNotification(`Cámara ${status} para ${competitor.name || deviceId}`, 'success');
        
    } else {
        console.error('❌ WebSocket no disponible para enviar comando de cámara');
        // showNotification('Error: No se puede enviar comando de cámara', 'error');
    }
}

// Seleccionar dispositivo
function selectDevice(deviceId) {
    console.log('🎯 Click en ficha detectado para:', deviceId);
    console.log('🎯 Estado actual de marcadores:', Array.from(markers.keys()));
    console.log('🎯 Competidor existe:', competitors.has(deviceId));
    
    selectedDevice = deviceId;
    
    // Actualizar UI
    document.querySelectorAll('.competitor-card').forEach(card => {
        card.classList.remove('selected');
    });
    
    const selectedCard = document.querySelector('.competitor-card[data-device-id="' + deviceId + '"]');
    if (selectedCard) {
        selectedCard.classList.add('selected');
    }
    
    // document.getElementById('selectedCompetitor').textContent = 
    //     'Competidor ' + (getDeviceById(deviceId)?.vehicle?.number || deviceId);
    
    // Centrar mapa en el competidor seleccionado UNA SOLA VEZ
    const marker = markers.get(deviceId);
    if (marker) {
        const position = marker.getLatLng();
        console.log('🗺️ Marcador encontrado para:', deviceId, '- Posición:', position);
        
        // Centrar mapa con animación suave
        map.flyTo(position, 15, {
            duration: 1.0,
            easeLinearity: 0.25
        });
        
        console.log('🗺️ Mapa centrado en competidor seleccionado:', deviceId);
        addDebugEntry('Mapa centrado en competidor seleccionado: ' + deviceId, 'info');
    } else {
        // Si no hay marcador, verificar si el competidor tiene ubicación real
        const competitor = competitors.get(deviceId);
        if (competitor && competitor.lastLocation && 
            competitor.lastLocation.latitude && 
            competitor.lastLocation.longitude &&
            competitor.lastLocation.latitude !== 0 && 
            competitor.lastLocation.longitude !== 0) {
            // Crear marcador solo si tiene ubicación real válida
            console.log('🗺️ Creando marcador faltante para centrar mapa:', deviceId);
            console.log('🗺️ Ubicación válida:', competitor.lastLocation);
            createMapMarker(competitor);
            
            // Intentar centrar nuevamente
            const newMarker = markers.get(deviceId);
            if (newMarker) {
                const position = newMarker.getLatLng();
                map.setView(position, 15);
                console.log('🗺️ Mapa centrado en competidor seleccionado (marcador creado):', deviceId);
                addDebugEntry('Mapa centrado en competidor seleccionado (marcador creado): ' + deviceId, 'info');
            }
        } else {
            console.log('⚠️ No se puede centrar mapa: competidor sin ubicación real válida:', deviceId);
            addDebugEntry('No se puede centrar mapa: competidor sin ubicación real válida: ' + deviceId, 'warning');
        }
    }
    
    addDebugEntry('Dispositivo seleccionado: ' + deviceId, 'info');
}

// Obtener dispositivo por ID
function getDeviceById(deviceId) {
    // Buscar en los marcadores del mapa
    if (markers.has(deviceId)) {
        return { id: deviceId, exists: true };
    }
    
    // Buscar en las fichas de competidores
    const card = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
    if (card) {
        return { id: deviceId, exists: true };
    }
    
    return null;
}

// Actualizar ubicación del dispositivo
function updateDeviceLocation(data) {
    // SOLUCIÓN: Crear marcador si no existe y hay ubicación real
    let marker = markers.get(data.deviceId);
    
    if (!marker && data.location) {
        // Primera ubicación real - crear marcador
        console.log('🎯 Primera ubicación real recibida para:', data.deviceId, '- Creando marcador');
        console.log('🎯 Ubicación recibida:', data.location);
        // Buscar competidor por deviceId (compatibilidad) o por competitorId
        let competitor = competitors.get(data.deviceId);
        if (!competitor && data.competitorId) {
            competitor = competitors.get(data.competitorId);
        }
        if (!competitor) {
            // Buscar por deviceId en todos los valores
            competitor = Array.from(competitors.values()).find(c => c.deviceId === data.deviceId);
        }
        
        if (competitor) {
            // Actualizar ubicación antes de crear marcador
            competitor.lastLocation = data.location;
            createMapMarker(competitor);
            marker = markers.get(data.deviceId);
            console.log('🎯 Marcador creado exitosamente:', !!marker);
        } else {
            console.log('⚠️ Competidor no encontrado para crear marcador:', data.deviceId);
        }
    }
    
    if (marker && data.location) {
        const newPosition = [data.location.latitude, data.location.longitude];
        marker.setLatLng(newPosition);
        addDebugEntry('Ubicación actualizada: ' + data.deviceId + ' - Lat: ' + data.location.latitude.toFixed(6) + ', Lng: ' + data.location.longitude.toFixed(6), 'info');
        
        // NO centrar automáticamente - permitir navegación libre del mapa
        // El centrado solo ocurre cuando se hace click en la ficha (selectDevice)
        
        // NUEVO: Manejar estado de movimiento
        const isMoving = data.isMoving !== undefined ? data.isMoving : true;
        const speed = data.speed || 0;
        const accuracy = data.accuracy || 0;
        
        // Actualizar marcador según estado de movimiento
        updateMarkerMovementStatus(data.deviceId, isMoving, speed, accuracy);
        
        // Actualizar tooltip con nueva información
        // Buscar competidor por deviceId (compatibilidad) o por competitorId
        let competitor = competitors.get(data.deviceId);
        if (!competitor && data.competitorId) {
            competitor = competitors.get(data.competitorId);
        }
        if (!competitor) {
            // Buscar por deviceId en todos los valores
            competitor = Array.from(competitors.values()).find(c => c.deviceId === data.deviceId);
        }
        
        if (competitor) {
            // Actualizar datos del competidor con nueva información
            competitor.isMoving = isMoving;
            competitor.speed = speed;
            competitor.accuracy = accuracy;
            competitor.location = data.location;
            competitor.hasLocation = true; // IMPORTANTE: Marcar que tiene ubicación
            competitor.timestamp = new Date();
            
                    // ACTUALIZAR HEADER LED BASADO EN VELOCIDAD Y ESTADO DE TARJETA
        updateHeaderAndMarkerBasedOnSpeedAndCard(data.deviceId, speed);
            
            // Actualizar tooltip del marcador
            const marker = markers.get(data.deviceId);
            if (marker) {
                const updatedTooltipContent = createDetailedTooltip(competitor);
                marker.getTooltip().setContent(updatedTooltipContent);
            }
            
            // ACTUALIZAR TARJETA DEL COMPETIDOR PARA REFLEJAR NUEVOS ESTADOS
            const card = document.querySelector(`.competitor-card[data-device-id="${data.deviceId}"]`);
            if (card) {
                updateCompetitorCard(card, competitor);
            }
            
            // ACTUALIZAR VELOCIDAD EN EL MONITOR SI ESTÁ ASIGNADO
            const monitorId = getMonitorForDevice(data.deviceId);
            if (monitorId) {
                const speedInfo = document.getElementById('speedInfo' + monitorId);
                if (speedInfo) {
                    const speedKmh = (speed * 3.6).toFixed(1); // Convertir m/s a km/h
                    speedInfo.textContent = `${speedKmh} km/h`;
                    console.log(`✅ Velocidad actualizada en monitor ${monitorId}: ${speedKmh} km/h`);
                }
                
                // ACTUALIZAR INFORMACIÓN DEL COMPETIDOR EN EL MONITOR
                const competitorInfo = document.getElementById('competitorInfo' + monitorId);
                if (competitorInfo && competitor) {
                    console.log(`🔍 Actualizando competitorInfo en actualización de ubicación para monitor ${monitorId}`);
                    
                    const categoryAbbr = getCategoryAbbreviation(competitor.category);
                    const htmlContent = `
                        <div class="competitor-number">${competitor.number || 'N/A'}</div>
                        <div class="competitor-name">${competitor.name || 'N/A'}</div>
                        <div class="competitor-category">${categoryAbbr}</div>
                    `;
                    
                    competitorInfo.innerHTML = htmlContent;
                    console.log('✅ Información del competidor actualizada en monitor:', monitorId, `${competitor.number} - ${competitor.name} (${categoryAbbr})`);
                }
            }
        }
        
        // Actualizar LED de ubicación y reiniciar timeout
        updateDeviceLED(data.deviceId, 'location', true);
        resetLocationTimeout(data.deviceId);
    }
}

// Función para actualizar el estado visual del marcador según movimiento
function updateMarkerMovementStatus(deviceId, isMoving, speed, accuracy) {
    console.log(`🔄 Actualizando estado de movimiento para ${deviceId}: ${isMoving ? 'MOVIÉNDOSE' : 'DETENIDO'}`);
    
    const marker = markers.get(deviceId);
    if (!marker) {
        console.log(`⚠️ No se encontró marcador para ${deviceId}`);
        return;
    }
    
    // Obtener el elemento del círculo del marcador
    const circleElement = marker.getElement();
    if (!circleElement) {
        console.log(`⚠️ No se encontró circleElement para ${deviceId}`);
        return;
    }
    
    // Buscar el elemento custom-marker dentro del contenedor
    const customMarker = circleElement.querySelector('.custom-marker');
    if (!customMarker) {
        console.log(`⚠️ No se encontró custom-marker para ${deviceId}`);
        return;
    }
    
    // ACTUALIZAR HEADER Y MARCADOR BASADO EN VELOCIDAD Y ESTADO DE TARJETA
    updateHeaderAndMarkerBasedOnSpeedAndCard(deviceId, speed);
}

// FUNCIÓN UNIFICADA: Actualizar header LED y marcador basado en velocidad y estado de tarjeta
function updateHeaderAndMarkerBasedOnSpeedAndCard(deviceId, speed) {
    if (window.debugMode) { console.log(`🔄 ACTUALIZANDO HEADER Y MARCADOR ${deviceId}: velocidad=${speed} m/s`); }
    
    // Obtener estado de la tarjeta del competidor
    const card = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
    if (!card) {
        if (window.debugMode) { console.log(`⚠️ No se encontró tarjeta para ${deviceId}`); }
        return;
    }
    
    // Verificar si la tarjeta está desconectada
    if (card.classList.contains('disconnected')) {
        updateCompetitorStatus(deviceId, 'disconnected');
        if (window.debugMode) console.log(`⚫ Header y Marcador ${deviceId}: DESCONECTADO (GRIS)`);
        return;
    }
    
    // Verificar si la etapa es 0
    const stageElement = card.querySelector('.competitor-stage');
    if (stageElement && stageElement.textContent.trim() === '0') {
        updateCompetitorStatus(deviceId, 'waiting');
        if (window.debugMode) console.log(`🔵 Header y Marcador ${deviceId}: SIN ETAPA (AZUL)`);
        return;
    }
    
    // Verificar velocidad
    const speedKmh = speed * 3.6; // convertir m/s a km/h
    if (speedKmh === 0) {
        updateCompetitorStatus(deviceId, 'stopped');
        if (window.debugMode) console.log(`🟠 Header y Marcador ${deviceId}: VELOCIDAD 0 (NARANJA)`);
    } else {
        updateCompetitorStatus(deviceId, 'moving');
        if (window.debugMode) console.log(`🟢 Header y Marcador ${deviceId}: VELOCIDAD ${speedKmh.toFixed(1)} km/h (VERDE)`);
    }
}

// FUNCIÓN PARA CASOS SIN INFORMACIÓN DE VELOCIDAD: Actualizar header LED y marcador basado solo en estado de tarjeta
function updateHeaderBasedOnCardStatus(deviceId) {
    if (window.debugMode) { console.log(`🔄 ACTUALIZANDO HEADER Y MARCADOR ${deviceId}: solo estado de tarjeta`); }
    
    // Obtener estado de la tarjeta del competidor
    const card = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
    if (!card) {
        if (window.debugMode) { console.log(`⚠️ No se encontró tarjeta para ${deviceId}`); }
        return;
    }
    
    // Verificar si la tarjeta está desconectada
    if (card.classList.contains('disconnected')) {
        updateCompetitorStatus(deviceId, 'disconnected');
        if (window.debugMode) console.log(`⚫ Header y Marcador ${deviceId}: DESCONECTADO (GRIS)`);
        return;
    }
    
    // Verificar si la etapa es 0
    const stageElement = card.querySelector('.competitor-stage');
    if (stageElement && stageElement.textContent.trim() === '0') {
        updateCompetitorStatus(deviceId, 'waiting');
        if (window.debugMode) console.log(`🔵 Header y Marcador ${deviceId}: SIN ETAPA (AZUL)`);
        return;
    }
    
    // Si no está desconectado y no tiene etapa 0, usar velocidad del competidor si está disponible
    const competitor = competitors.get(deviceId);
    if (competitor && competitor.speed !== undefined) {
        const speedKmh = competitor.speed * 3.6; // convertir m/s a km/h
        if (speedKmh === 0) {
            updateCompetitorStatus(deviceId, 'stopped');
            if (window.debugMode) console.log(`🟠 Header y Marcador ${deviceId}: VELOCIDAD 0 (NARANJA) - desde competidor`);
        } else {
            updateCompetitorStatus(deviceId, 'moving');
            if (window.debugMode) console.log(`🟢 Header y Marcador ${deviceId}: VELOCIDAD ${speedKmh.toFixed(1)} km/h (VERDE) - desde competidor`);
        }
    } else {
        // Si no hay información de velocidad, asumir que está en movimiento (verde)
        updateCompetitorStatus(deviceId, 'moving');
        if (window.debugMode) console.log(`🟢 Header y Marcador ${deviceId}: SIN INFO DE VELOCIDAD - ASUMIENDO VERDE`);
    }
}

// Función para mostrar alerta de dispositivo detenido - COMENTADA
// function showMovementAlert(deviceId) {
//     // Buscar el competidor
//     const competitor = Array.from(competitors.values()).find(c => c.deviceId === deviceId);
//     if (!competitor) return;
//     
//     // Obtener número y nombre del competidor
//     const competitorNumber = competitor.competitorNumber || competitor.vehicle?.number || competitor.number || '?';
//     const competitorName = competitor.pilotName || competitor.vehicle?.pilot || competitor.name || 'Desconocido';
//     
//     // Crear o actualizar alerta visual
//     let alertElement = document.getElementById(`movement-alert-${deviceId}`);
//     if (!alertElement) {
//         alertElement = document.createElement('div');
//         alertElement.id = `movement-alert-${deviceId}`;
//         alertElement.className = 'movement-alert';
//         alertElement.innerHTML = `
//             <div class="alert-content">
//                 <span class="alert-icon">🚨</span>
//                 <span class="alert-text">${competitorNumber} - ${competitorName}</span>
//                 <span class="alert-time">${new Date().toLocaleTimeString()}</span>
//             </div>
//         `;
//         document.body.appendChild(alertElement);
//     }
//     
//     // Hacer la alerta visible
//     alertElement.style.display = 'block';
//     
//     // Ocultar alerta después de 10 segundos
//     setTimeout(() => {
//         if (alertElement) {
//             alertElement.style.display = 'none';
//         }
//     }, 10000);
// }

// Función para reiniciar el timeout de ubicación
function resetLocationTimeout(deviceId) {
    // Limpiar timeout existente si hay uno
    if (locationTimers.has(deviceId)) {
        clearTimeout(locationTimers.get(deviceId));
    }
    
    // Hacer el marcador completamente visible cuando hay señal
    const marker = markers.get(deviceId);
    if (marker) {
        marker.setOpacity(1.0);
    }
    
    // Crear nuevo timeout
    const timeoutId = setTimeout(() => {
        console.log(`⏰ Timeout de ubicación para ${deviceId} - Marcador semitransparente`);
        updateDeviceLED(deviceId, 'location', false);
        
        // Hacer el marcador semitransparente
        const marker = markers.get(deviceId);
        if (marker) {
            marker.setOpacity(0.5);
        }
        
        locationTimers.delete(deviceId);
    }, LOCATION_TIMEOUT);
    
    locationTimers.set(deviceId, timeoutId);
    console.log(`⏰ Timeout de ubicación reiniciado para ${deviceId} (${LOCATION_TIMEOUT/1000}s)`);
}

// Función para reiniciar el timeout de conexión
function resetConnectionTimeout(deviceId) {
    // Limpiar timeout existente si hay uno
    if (connectionTimers.has(deviceId)) {
        clearTimeout(connectionTimers.get(deviceId));
    }
    
    // Crear nuevo timeout
    const timeoutId = setTimeout(() => {
        console.log(`⏰ Timeout de conexión para ${deviceId} - Apagando LED de conexión`);
        updateDeviceLED(deviceId, 'connection', false);
        
        // También marcar la ficha como desconectada
        const card = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
        if (card) {
            card.classList.remove('connected');
            card.classList.add('disconnected');
        }
        
        connectionTimers.delete(deviceId);
    }, CONNECTION_TIMEOUT);
    
    connectionTimers.set(deviceId, timeoutId);
    console.log(`⏰ Timeout de conexión reiniciado para ${deviceId} (${CONNECTION_TIMEOUT/1000}s)`);
}

// Función para reiniciar el timeout de video
function resetVideoTimeout(deviceId) {
    // Limpiar timeout existente si hay uno
    if (videoTimers.has(deviceId)) {
        clearTimeout(videoTimers.get(deviceId));
    }
    
    // Crear nuevo timeout
    const timeoutId = setTimeout(() => {
        console.log(`⏰ Timeout de video para ${deviceId} - Apagando LED de video`);
        updateDeviceLED(deviceId, 'video', false);
        videoTimers.delete(deviceId);
    }, VIDEO_TIMEOUT);
    
    videoTimers.set(deviceId, timeoutId);
    console.log(`⏰ Timeout de video reiniciado para ${deviceId} (${VIDEO_TIMEOUT/1000}s)`);
}

// Función para reiniciar el timeout de grabación
function resetRecordingTimeout(deviceId) {
    // Limpiar timeout existente si hay uno
    if (recordingTimers.has(deviceId)) {
        clearTimeout(recordingTimers.get(deviceId));
    }
    
    // Crear nuevo timeout
    const timeoutId = setTimeout(() => {
        console.log(`⏰ Timeout de grabación para ${deviceId} - Apagando LED de grabación`);
        updateDeviceLED(deviceId, 'recording', false);
        recordingTimers.delete(deviceId);
    }, RECORDING_TIMEOUT);
    
    recordingTimers.set(deviceId, timeoutId);
    console.log(`⏰ Timeout de grabación reiniciado para ${deviceId} (${RECORDING_TIMEOUT/1000}s)`);
}

// Actualizar LED de dispositivo
function updateDeviceLED(deviceId, ledType, isActive) {
    console.log(`💡 Actualizando LED ${ledType} para ${deviceId}: ${isActive === 'waiting' ? 'WAITING' : (isActive ? 'ON' : 'OFF')}`);
    
    // Buscar la ficha por deviceId (solo tarjetas de competidores)
    let card = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
    
    // Si no se encuentra por deviceId, buscar por número de competidor
    if (!card) {
        const allCards = document.querySelectorAll('.competitor-card');
        for (let c of allCards) {
            const numberElement = c.querySelector('.competitor-number');
            if (numberElement) {
                // Buscar en el array de competidores conectados para encontrar el deviceId
                const competitor = connectedCompetitors.find(comp => comp.number.toString() === numberElement.textContent);
                if (competitor && competitor.deviceId === deviceId) {
                    card = c;
                    break;
                }
            }
        }
    }
    
    if (card) {
        // Buscar el LED por la letra correspondiente
        const ledLetters = {
            'connection': 'C',
            'video': 'V',
            'location': 'U',
            'recording': 'G'
        };
        const letter = ledLetters[ledType];
        
        if (letter) {
            const ledLabels = card.querySelectorAll('.led-label');
            for (let label of ledLabels) {
                if (label.textContent === letter) {
                    const ledIndicator = label.closest('.led-indicator');
                    if (ledIndicator) {
                        ledIndicator.classList.remove('active', 'inactive', 'waiting');
                        
                        if (isActive === 'waiting') {
                            ledIndicator.classList.add('waiting');
                            console.log(`✅ LED ${letter} en estado de espera (azul) para ${deviceId}`);
                        } else {
                            ledIndicator.classList.add(isActive ? 'active' : 'inactive');
                            console.log(`✅ LED ${letter} ${isActive ? 'encendido' : 'apagado'} para ${deviceId}`);
                            
                            // Si es el LED de conexión, también actualizar la clase de la ficha
                            if (ledType === 'connection') {
                                if (isActive) {
                                    card.classList.remove('disconnected');
                                    card.classList.add('connected');
                                } else {
                                    card.classList.remove('connected');
                                    card.classList.add('disconnected');
                                }
                            }
                        }
                    }
                    break;
                }
            }
        }
        
        // NO ACTUALIZAR HEADER AQUÍ - Se maneja por eventos específicos
    } else {
        console.log(`⚠️ No se encontró ficha para deviceId: ${deviceId}`);
    }
}

// Función para actualizar la etapa del competidor
function updateCompetitorStage(deviceId, newStage) {
    console.log(`🔄 Actualizando etapa para ${deviceId}: ${newStage}`);
    
    // Buscar la ficha por deviceId (solo tarjetas de competidores)
    let card = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
    
    // Si no se encuentra por deviceId, buscar por número de competidor
    if (!card) {
        const allCards = document.querySelectorAll('.competitor-card');
        for (let c of allCards) {
            const numberElement = c.querySelector('.competitor-number');
            if (numberElement) {
                // Buscar en el array de competidores conectados para encontrar el deviceId
                const competitor = connectedCompetitors.find(comp => comp.number.toString() === numberElement.textContent);
                if (competitor && competitor.deviceId === deviceId) {
                    card = c;
                    break;
                }
            }
        }
    }
    
    if (card) {
        // Buscar el elemento de etapa
        let stageElement = card.querySelector('.competitor-stage');
        if (!stageElement) {
            // Crear el elemento de etapa si no existe
            const competitorLeds = card.querySelector('.competitor-leds');
            if (competitorLeds) {
                stageElement = document.createElement('div');
                stageElement.className = 'competitor-stage';
                stageElement.style.cssText = `
                    width: 24px;
                    height: 24px;
                    border-radius: 50%;
                    background: ${getStageColor(newStage)};
                    color: ${getStageTextColor(newStage)};
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-size: 12px;
                    font-weight: bold;
                    border: 2px solid #666;
                    box-shadow: 0 2px 4px rgba(0,0,0,0.3);
                    margin-left: 8px;
                `;
                competitorLeds.appendChild(stageElement);
            }
        }
        
        if (stageElement) {
            stageElement.textContent = newStage;
            stageElement.style.background = getStageColor(newStage);
            stageElement.style.color = getStageTextColor(newStage);
            console.log(`✅ Etapa actualizada para ${deviceId}: ${newStage}`);
        }
        
        // IMPORTANTE: Si se cambia a una nueva etapa (diferente de 0), volver al estado normal del LED
        if (newStage > 0) {
            console.log(`🔄 Cambio a etapa ${newStage} - Volviendo LED de conexión al estado normal para ${deviceId}`);
            
            // Eliminar flag de espera
            const stageCompetitor = competitors.get(deviceId);
            if (stageCompetitor) {
                stageCompetitor._waitingForNextStage = false;
                console.log(`🔄 Competidor ${deviceId} ya no está en espera - etapa ${newStage}`);
            }
            
            // Volver al estado normal de conexión
            updateDeviceLED(deviceId, 'connection', true);
            // NO ACTUALIZAR HEADER AQUÍ - Se maneja por eventos específicos
        }
    } else {
        console.log(`⚠️ No se encontró ficha para deviceId: ${deviceId}`);
    }
}

// FUNCIÓN UNIFICADA: Actualizar estado del competidor (header + marcador)
function updateCompetitorStatus(deviceId, status) {
    console.log(`🔄 Actualizando estado unificado para ${deviceId}: ${status}`);
    
    // Obtener elementos
    const headerIndicator = document.getElementById(`indicator-${deviceId}`);
    const headerLED = headerIndicator?.querySelector('.indicator-led');
    const marker = markers.get(deviceId);
    const customMarker = marker?.getElement()?.querySelector('.custom-marker');
    
    // Definir colores unificados
    const statusColors = {
        'moving': { header: 'connected', marker: '#00ff00', name: 'VERDE FLUOR' },
        'stopped': { header: 'stopped', marker: '#ff6600', name: 'NARANJA' },
        'waiting': { header: 'waiting', marker: '#0066ff', name: 'AZUL' },
        'disconnected': { header: 'disconnected', marker: '#808080', name: 'GRIS' }
    };
    
    const statusConfig = statusColors[status];
    if (!statusConfig) {
        console.warn(`⚠️ Estado desconocido: ${status}`);
        return;
    }
    
    // Actualizar LED del header
    if (headerLED) {
        headerLED.classList.remove('connected', 'stopped', 'waiting', 'disconnected');
        headerLED.classList.add(statusConfig.header);
        console.log(`🟢 Header ${deviceId}: ${statusConfig.name}`);
    }
    
    // Actualizar borde del marcador
    if (customMarker) {
        customMarker.style.borderColor = statusConfig.marker;
        
        // Actualizar clases CSS
        customMarker.classList.remove('stopped', 'disconnected', 'waiting');
        if (status === 'stopped') customMarker.classList.add('stopped');
        if (status === 'disconnected') customMarker.classList.add('disconnected');
        if (status === 'waiting') customMarker.classList.add('waiting');
        
        console.log(`🟢 Marcador ${deviceId}: ${statusConfig.name}`);
    }
    
    console.log(`✅ Estado unificado aplicado: ${deviceId} - ${statusConfig.name}`);
}

// SISTEMA SIMPLIFICADO DE ESTADOS DEL HEADER
// Basado en estado de tarjeta y señales directas del dispositivo

// FUNCIÓN SIMPLIFICADA: Actualizar estado del header (OPTIMIZADA)
function updateHeaderStatus(deviceId, status) {
    // Solo log en modo debug
    if (window.debugMode) {
        console.log(`🔄 ACTUALIZANDO HEADER ${deviceId}: ${status}`);
    }
    
    const headerIndicator = document.getElementById(`indicator-${deviceId}`);
    const headerLED = headerIndicator?.querySelector('.indicator-led');
    
    if (!headerLED) {
        if (window.debugMode) {
            console.log(`⚠️ No se encontró LED del header para ${deviceId}`);
        }
        return;
    }
    
    // Limpiar todas las clases
    headerLED.classList.remove('connected', 'stopped', 'waiting', 'disconnected');
    
    // Aplicar estado específico
    switch (status) {
        case 'disconnected':
            headerLED.classList.add('disconnected');
            if (window.debugMode) console.log(`⚫ Header ${deviceId}: DESCONECTADO (GRIS)`);
            break;
        case 'connected':
            headerLED.classList.add('connected');
            if (window.debugMode) console.log(`🟢 Header ${deviceId}: CONECTADO (VERDE)`);
            break;
        case 'no_movement':
            headerLED.classList.add('stopped');
            if (window.debugMode) console.log(`🟠 Header ${deviceId}: SIN MOVIMIENTO (NARANJA)`);
            break;
        case 'no_stage':
            headerLED.classList.add('waiting');
            if (window.debugMode) console.log(`🔵 Header ${deviceId}: SIN ETAPA (AZUL)`);
            break;
        default:
            if (window.debugMode) console.warn(`⚠️ Estado desconocido: ${status}`);
    }
}

// ELIMINADAS: Funciones y cache de señales de movimiento - ahora usamos velocidad directamente
// const movementSignalCache = new Map(); // deviceId -> lastMovementSignal
// function checkCardStatusAndUpdateHeader(deviceId) { ... }
// function getCurrentCardStatus(deviceId) { ... }

// ELIMINADAS: Funciones de manejo de señales de movimiento - ahora usamos velocidad directamente
// function handleNoMovementSignal(deviceId) { ... }
// function handleMovementSignal(deviceId) { ... }



// Obtener título del LED
function getLEDTitle(ledType) {
    const titles = {
        'connection': 'Conexión',
        'video': 'Video Disponible',
        'location': 'Ubicación en Tiempo Real',
        'recording': 'Grabando Track'
    };
    return titles[ledType] || ledType;
}

// Actualizar estado de video
function updateVideoStatus(deviceId, hasVideo) {
    updateDeviceLED(deviceId, 'video', hasVideo);
    
    // Actualizar estado de cámara en el Map de competidores
    const competitor = competitors.get(deviceId);
    if (competitor) {
        competitor.cameraActive = hasVideo;
    }
    
    updateStats(); // Actualizar contadores
}

// Actualizar estado de grabación
function updateRecordingStatus(deviceId, isRecording) {
    updateDeviceLED(deviceId, 'recording', isRecording);
    
    // ACTUALIZAR TARJETA DEL COMPETIDOR PARA REFLEJAR ESTADO DE GRABACIÓN
    const competitor = competitors.get(deviceId);
    if (competitor) {
        competitor.isRecording = isRecording;
        competitor.timestamp = new Date();
        
        const card = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
        if (card) {
            updateCompetitorCard(card, competitor);
        }
    }
    
    if (isRecording) {
        // Iniciar timeout de grabación cuando se activa
        resetRecordingTimeout(deviceId);
    } else {
        // Limpiar timeout cuando se detiene la grabación
        if (recordingTimers.has(deviceId)) {
            clearTimeout(recordingTimers.get(deviceId));
            recordingTimers.delete(deviceId);
        }
    }
}

// Variables para manejar los cronómetros
// SISTEMA DE CRONÓMETRO ANTIGUO ELIMINADO - SOLO USAMOS activeChronometers

// Variables para manejar timeouts de ubicación
const locationTimers = new Map();
const LOCATION_TIMEOUT = 30000; // 30 segundos (aumentado para mayor tolerancia)

// Variables para manejar timeouts de conexión, video y grabación
const connectionTimers = new Map();
const videoTimers = new Map();
const recordingTimers = new Map();
const CONNECTION_TIMEOUT = 5000; // 5 segundos (más rápido para detectar desconexiones)
const VIDEO_TIMEOUT = 10000; // 10 segundos
const RECORDING_TIMEOUT = 70000; // 70 segundos (1 minuto + 10 segundos de tolerancia)

// FUNCIONES DE CRONÓMETRO ANTIGUAS ELIMINADAS - AHORA USAMOS SISTEMA SINCRONIZADO
// El cronómetro se inicia solo cuando el dispositivo pasa por waypoint de partida

// Función para formatear el tiempo en HH:MM:SS.CC
function formatTime(milliseconds) {
    const totalSeconds = Math.floor(milliseconds / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const centiseconds = Math.floor((milliseconds % 1000) / 10);
    
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}.${centiseconds.toString().padStart(2, '0')}`;
}

// FUNCIONES DE CRONÓMETRO ANTIGUAS ELIMINADAS - AHORA USAMOS SISTEMA SINCRONIZADO





// Mostrar frame de video H.264 nativo
function displayH264VideoFrame(data) {
    console.log('🎬 Displaying H.264 video frame for device:', data.deviceId);
    console.log('📊 Resolución:', data.resolution || '1920x1080');
    console.log('📊 FPS:', data.fps || 30);
    console.log('🔍 Verificando estado de cámara para:', data.deviceId);
    
    const competitor = competitors.get(data.deviceId);
    console.log('🔍 Competitor camera status:', competitor?.cameraActive);
    console.log('🔍 Current monitor assignment:', getMonitorForDevice(data.deviceId));
    
    let monitorId = getMonitorForDevice(data.deviceId);
    
    // Verificar si hay monitor seleccionado para este dispositivo
    if (!monitorId) {
        console.log('⚠️ No hay monitor seleccionado para video de dispositivo:', data.deviceId);
        return;
    }
    
    if (monitorId) {
        console.log('🎯 Usando monitor para H.264:', monitorId);
        const canvas = document.getElementById('videoCanvas' + monitorId);
        if (canvas) {
            console.log('✅ Canvas encontrado para H.264 en monitor:', monitorId);
            
            // Asegurar que el monitor esté activo
            const monitor = document.getElementById('monitor' + monitorId);
            if (monitor && !monitor.classList.contains('active')) {
                monitor.classList.add('active');
                console.log('🎯 Monitor activado para H.264:', monitorId);
            }
            
            // Actualizar información del monitor
            const monitorInfo = document.getElementById('monitorInfo' + monitorId);
            if (monitorInfo) {
                const resolution = data.resolution || '1280x720';
                const fps = data.fps || 30;
                monitorInfo.textContent = `${resolution} @ ${fps}fps`;
            }
            
            // Decodificar video H.264 inmediatamente
            decodeH264Video(data, monitorId, canvas);
            
        } else {
            console.error('❌ Canvas no encontrado para H.264 en monitor:', monitorId);
        }
    } else {
        console.log('⚠️ No hay monitor asignado para H.264 del dispositivo:', data.deviceId);
    }
}

// Decodificar video H.264 - Versión simplificada y optimizada
function decodeH264Video(data, monitorId, canvas) {
    try {
        console.log('🎬 Procesando H.264 para monitor:', monitorId);
        
        // Verificar si tenemos datos de video
        if (!data.videoData || data.videoData.length === 0) {
            console.log('⚠️ No hay datos de video, mostrando info');
            displayH264Info(data, monitorId, canvas);
            return;
        }
        
        console.log('📊 Datos de video recibidos:', data.videoData.length, 'bytes');
        
                        // Usar WebCodecs como decodificador principal (más moderno y confiable)
                if (window.VideoDecoder && window.VideoDecoder.isConfigSupported) {
                    try {
                        console.log('🎬 Usando WebCodecs para monitor:', monitorId);
                        decodeWithWebCodecs(data, monitorId, canvas);
                        return;
                    } catch (error) {
                        console.log('⚠️ Error con WebCodecs:', error.message);
                    }
                }

                // Fallback a Broadway.js si WebCodecs no está disponible
                if (window.Player) {
                    try {
                        console.log('🎬 Intentando Broadway.js como fallback para monitor:', monitorId);
                        decodeWithBroadway(data, monitorId, canvas);
                        return;
                    } catch (error) {
                        console.log('⚠️ Error con Broadway:', error.message);
                    }
                }
        
        // Fallback: mostrar información del video
        displayH264Info(data, monitorId, canvas);
        
    } catch (error) {
        console.error('❌ Error procesando H.264:', error);
        displayH264Info(data, monitorId, canvas);
    }
}

// Decodificar con WebCodecs API (más moderno y confiable)
function decodeWithWebCodecs(data, monitorId, canvas) {
    console.log('🎬 Decodificando con WebCodecs para monitor:', monitorId);
    
    try {
        // Convertir datos Base64 a Uint8Array
        const binaryString = atob(data.videoData);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        
        // Crear o reutilizar decoder WebCodecs
        let webCodecsDecoder = webCodecsDecoders.get(monitorId);
        if (!webCodecsDecoder) {
            console.log('🔄 Creando nuevo decoder WebCodecs para monitor:', monitorId);
            
            // Configurar decoder H.264
            const config = {
                codec: 'avc1.42E01E',
                codedWidth: 1280,
                codedHeight: 720,
                description: bytes // Usar el primer frame como descripción
            };
            
            // Crear decoder
            webCodecsDecoder = new VideoDecoder({
                output: (frame) => {
                    try {
                        // Dibujar frame en canvas
                        const ctx = canvas.getContext('2d');
                        ctx.clearRect(0, 0, canvas.width, canvas.height);
                        ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
                        
                        // Frame decodificado exitosamente
                        console.log('🎬 Frame WebCodecs decodificado:', frame.displayWidth, 'x', frame.displayHeight);
                        
                        // Calcular FPS
                        updateFPS(monitorId);
                        
                        // Liberar frame
                        frame.close();
                        
                    } catch (error) {
                        console.error('❌ Error dibujando frame WebCodecs:', error);
                        frame.close();
                    }
                },
                error: (error) => {
                    console.error('❌ Error en decoder WebCodecs:', error);
                }
            });
            
            // Configurar decoder
            webCodecsDecoder.configure(config);
            webCodecsDecoders.set(monitorId, webCodecsDecoder);
            console.log('✅ Decoder WebCodecs creado para monitor:', monitorId);
        }
        
        // Enviar datos al decoder
        const chunk = new EncodedVideoChunk({
            type: 'key',
            timestamp: performance.now() * 1000,
            duration: 0,
            data: bytes
        });
        
        webCodecsDecoder.decode(chunk);
        console.log('✅ Frame enviado a WebCodecs decoder, tamaño:', bytes.length, 'bytes');
        
        // Logging optimizado: solo cada 30 frames
        const frameCount = frameCounters.get(monitorId) || 0;
        if (frameCount % 30 === 0) {
            console.log('🎬 Frame #', frameCount, 'enviado a WebCodecs, tamaño:', bytes.length, 'bytes');
        }
        
    } catch (error) {
        console.error('❌ Error con WebCodecs:', error);
        throw error;
    }
}

// Decodificar con MediaSource Extensions
function decodeWithMediaSource(data, monitorId, canvas) {
    console.log('🎬 Decodificando con MediaSource para monitor:', monitorId);
    
    try {
        // Convertir datos Base64 a Blob
        const binaryString = atob(data.videoData);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        
        // Crear blob con tipo MIME H.264
        const blob = new Blob([bytes], { type: 'video/mp4; codecs="avc1.42E01E"' });
        const videoUrl = URL.createObjectURL(blob);
        
        // Crear video element temporal
        const videoElement = document.createElement('video');
        videoElement.style.display = 'none';
        videoElement.autoplay = true;
        videoElement.muted = true;
        videoElement.playsInline = true;
        videoElement.width = 640;
        videoElement.height = 360;
        videoElement.src = videoUrl;
        
        // Dibujar video en canvas cuando esté listo
        videoElement.addEventListener('loadeddata', () => {
            try {
            const ctx = canvas.getContext('2d');
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(videoElement, 0, 0, canvas.width, canvas.height);
                
                // Frame de video dibujado exitosamente
                
                console.log('✅ Frame de video dibujado en canvas con MediaSource');
                console.log('🎨 Canvas actualizado con frame MediaSource');
                
                // Calcular FPS para este monitor
                updateFPS(monitorId);
                
                // Limpiar recursos
                URL.revokeObjectURL(videoUrl);
                document.body.removeChild(videoElement);
                
            } catch (error) {
                console.error('❌ Error dibujando frame MediaSource:', error);
            }
        });
        
        // Manejar errores
        videoElement.addEventListener('error', (error) => {
            console.error('❌ Error en video MediaSource:', error);
            URL.revokeObjectURL(videoUrl);
            document.body.removeChild(videoElement);
        });
        
        // Agregar video al DOM para que se cargue
        document.body.appendChild(videoElement);
        
        console.log('✅ Video enviado a MediaSource, tamaño:', bytes.length, 'bytes');
        
    } catch (error) {
        console.error('❌ Error con MediaSource:', error);
        throw error;
    }
}

// Decodificar con WebCodecs API
async function decodeWithWebCodecs(data, monitorId, canvas) {
    console.log('🎬 Decodificando con WebCodecs para monitor:', monitorId);
    
    // Crear o reutilizar decoder WebCodecs
    let webCodecsDecoder = h264Decoders.get(`webcodecs-${monitorId}`);
    
    // Verificar si el decoder existe y está activo
    if (!webCodecsDecoder || webCodecsDecoder.state === 'closed') {
        try {
            // Si existe pero está cerrado, limpiarlo
            if (webCodecsDecoder) {
                h264Decoders.delete(`webcodecs-${monitorId}`);
            }
            
            const config = {
                codec: 'avc1.42E01E', // H.264 Baseline Profile - más compatible
                codedWidth: 1280,
                codedHeight: 720
            };

            webCodecsDecoder = new VideoDecoder({
                output: (frame) => {
                    console.log('🎬 Callback output ejecutado, frame recibido:', frame.displayWidth, 'x', frame.displayHeight);
                    
                    try {
                        // Renderizar frame decodificado en el canvas
                        const ctx = canvas.getContext('2d');
                        
                        // Limpiar canvas
                        ctx.clearRect(0, 0, canvas.width, canvas.height);
                        
                        // Dibujar frame con escalado apropiado y mejor calidad
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                        
                        // Calcular relación de aspecto para evitar distorsión
                        const frameAspect = frame.displayWidth / frame.displayHeight;
                        const canvasAspect = canvas.width / canvas.height;
                        
                        let drawWidth = canvas.width;
                        let drawHeight = canvas.height;
                        let offsetX = 0;
                        let offsetY = 0;
                        
                        if (frameAspect > canvasAspect) {
                            // Frame más ancho que canvas
                            drawHeight = canvas.width / frameAspect;
                            offsetY = (canvas.height - drawHeight) / 2;
                        } else {
                            // Frame más alto que canvas
                            drawWidth = canvas.height * frameAspect;
                            offsetX = (canvas.width - drawWidth) / 2;
                        }
                        
                        ctx.drawImage(frame, offsetX, offsetY, drawWidth, drawHeight);
                        
                        // Asegurar que el canvas mantenga su posición original
                        canvas.style.position = 'relative';
                        canvas.style.zIndex = '1';
                        
                        // Marcar canvas como actualizado y mantener controles visibles
                        canvas.style.border = '3px solid blue';
                        
                        // Asegurar que los controles del monitor estén visibles
                        const monitorContainer = document.getElementById(`monitor${monitorId}`);
                        if (monitorContainer) {
                            const controls = monitorContainer.querySelector('.monitor-controls');
                            if (controls) {
                                controls.style.zIndex = '9999';
                                controls.style.position = 'absolute';
                                controls.style.display = 'flex';
                                controls.style.visibility = 'visible';
                                controls.style.opacity = '1';
                            }
                        }
                        
                        frame.close();
                        console.log('✅ Frame WebCodecs renderizado en canvas');
                        console.log('🎨 Canvas actualizado con frame WebCodecs');
                        
                        // Calcular FPS para este monitor
                        updateFPS(monitorId);
                        
                    } catch (error) {
                        console.error('❌ Error renderizando frame WebCodecs:', error);
                        frame.close();
                    }
                },
                error: (error) => {
                    console.error('❌ Error decodificador WebCodecs:', error);
                    console.error('❌ Detalles del error:', {
                        name: error.name,
                        message: error.message,
                        stack: error.stack
                    });
                    // Si hay error, limpiar el decoder
                    h264Decoders.delete(`webcodecs-${monitorId}`);
                }
            });

            await webCodecsDecoder.configure(config);
            h264Decoders.set(`webcodecs-${monitorId}`, webCodecsDecoder);
            console.log('✅ Decoder WebCodecs creado para monitor:', monitorId, 'Estado:', webCodecsDecoder.state);
            console.log('🔧 Configuración del decoder:', config);
            
            // Pequeño delay para asegurar que el decoder esté completamente configurado
            await new Promise(resolve => setTimeout(resolve, 100));
            console.log('⏳ Delay completado, decoder listo para usar');
            
        } catch (error) {
            console.error('❌ Error creando decoder WebCodecs:', error);
            throw error;
        }
                }
                
                try {
        // Verificar estado del decoder
        console.log('🔍 Estado del decoder antes de decodificar:', webCodecsDecoder.state);
        if (webCodecsDecoder.state !== 'configured') {
            console.log('⚠️ Decoder no está configurado, estado:', webCodecsDecoder.state);
            throw new Error('Decoder no está configurado');
        }
        
        // Convertir base64 a ArrayBuffer
        const binaryString = atob(data.videoData);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        
        // Detectar tipo de frame H.264
        let frameType = 'delta';
        if (bytes.length > 4) {
            // Buscar NAL unit type (byte 5 después del start code)
            const nalType = bytes[4] & 0x1F;
            if (nalType === 5) { // IDR frame
                frameType = 'key';
            } else if (nalType === 1) { // P frame
                frameType = 'delta';
            }
        }
        
        // Crear EncodedVideoChunk
        const chunk = new EncodedVideoChunk({
            type: frameType,
            data: bytes,
            timestamp: Date.now() * 1000
        });
        
        console.log('🎬 Frame tipo:', frameType, 'NAL type:', bytes.length > 4 ? (bytes[4] & 0x1F) : 'unknown');
        
        // Decodificar
        await webCodecsDecoder.decode(chunk);
        console.log('✅ Frame enviado a WebCodecs decoder, tamaño:', bytes.length, 'bytes');
        
        // Verificar si el callback output se ejecuta
        setTimeout(() => {
            console.log('🔍 Verificando si WebCodecs callback se ejecutó...');
            const canvas = document.querySelector(`#monitor${monitorId} canvas`);
            if (canvas && canvas.width > 0 && canvas.height > 0) {
                console.log('🎉 ¡WebCodecs está funcionando correctamente!');
            } else {
                console.log('⚠️ WebCodecs no está funcionando correctamente');
            }
        }, 100);
        
                } catch (error) {
        console.error('❌ Error con WebCodecs:', error);
        // Si hay error, limpiar el decoder para que se recree
        h264Decoders.delete(`webcodecs-${monitorId}`);
        throw error;
    }
}

// Decodificar con Broadway.js - Versión simplificada y optimizada
function decodeWithBroadway(data, monitorId, canvas) {
    console.log('🎬 Decodificando con Broadway para monitor:', monitorId);
    
    // Crear o reutilizar decoder Broadway
    let broadwayDecoder = h264Decoders.get(monitorId);
    if (!broadwayDecoder) {
        try {
            // Crear contenedor para Broadway
            const monitorContainer = document.getElementById(`monitor${monitorId}`);
            if (monitorContainer) {
                // Ocultar canvas original
                canvas.style.display = 'none';
                
                // Crear decoder Broadway con configuración optimizada para 1280x720
                broadwayDecoder = new window.Player({
                    useWorker: true,
                    workerFile: '/js/Decoder.js',
                    webgl: 'auto',
                    size: {
                        width: 1280,
                        height: 720
                    },
                    preload: 'auto',
                    autoplay: true,
                    loop: false
                });
                
                // Callback simplificado para cuando se decodifique un frame
                broadwayDecoder.onPictureDecoded = function(canvas, width, height) {
                    console.log('🎬 Frame decodificado por Broadway:', width, 'x', height, 'para monitor:', monitorId);
                    
                    // Verificar que el canvas esté visible
                    if (canvas) {
                        canvas.style.display = 'block';
                        canvas.style.visibility = 'visible';
                        console.log('🎨 Canvas Broadway visible:', canvas.style.display, canvas.style.visibility);
                    }
                    
                    // Calcular FPS para este monitor (optimizado)
                    updateFPS(monitorId);
                };
                
                // Callback para cuando Broadway reciba datos
                broadwayDecoder.onData = function(data) {
                    console.log('📥 Broadway recibió datos, tamaño:', data.length, 'bytes');
                };
                
                // Agregar callback para errores
                broadwayDecoder.onError = function(error) {
                    console.error('❌ Error en Broadway decoder:', error);
                    console.error('❌ Detalles del error:', {
                        name: error.name,
                        message: error.message,
                        stack: error.stack
                    });
                };

                // Agregar callback para cuando termine de decodificar
                broadwayDecoder.onEnded = function() {
                    console.log('🏁 Broadway decoder terminó de procesar');
                };
                
                // Agregar canvas de Broadway al monitor
                monitorContainer.appendChild(broadwayDecoder.canvas);
                broadwayDecoder.canvas.style.width = '100%';
                broadwayDecoder.canvas.style.height = '100%';
                broadwayDecoder.canvas.style.position = 'absolute';
                broadwayDecoder.canvas.style.top = '0';
                broadwayDecoder.canvas.style.left = '0';
                broadwayDecoder.canvas.style.zIndex = '1';
                broadwayDecoder.canvas.style.border = '3px solid red'; // Debug: borde rojo temporal
                broadwayDecoder.canvas.style.display = 'block';
                broadwayDecoder.canvas.style.visibility = 'visible';
                
                h264Decoders.set(monitorId, broadwayDecoder);
                console.log('✅ Decoder Broadway creado para monitor:', monitorId);
                console.log('🎨 Canvas Broadway agregado al monitor:', monitorId, 'Tamaño:', broadwayDecoder.canvas.width, 'x', broadwayDecoder.canvas.height);
                console.log('🎨 Canvas Broadway estilos:', {
                    display: broadwayDecoder.canvas.style.display,
                    visibility: broadwayDecoder.canvas.style.visibility,
                    position: broadwayDecoder.canvas.style.position,
                    zIndex: broadwayDecoder.canvas.style.zIndex,
                    border: broadwayDecoder.canvas.style.border
                });
                    }
                } catch (error) {
            console.error('❌ Error creando decoder Broadway:', error);
            throw error;
        }
    }
    
                    try {
                        // Convertir base64 a Uint8Array
                        const binaryString = atob(data.videoData);
                        const bytes = new Uint8Array(binaryString.length);
                        for (let i = 0; i < binaryString.length; i++) {
                            bytes[i] = binaryString.charCodeAt(i);
                        }

                        // Contar frames
                        let frameCount = frameCounters.get(monitorId) || 0;
                        frameCount++;
                        frameCounters.set(monitorId, frameCount);

                        // Logging optimizado: solo cada 30 frames (1 vez por segundo)
                        if (frameCount % 30 === 0) {
                            console.log('🎬 Frame #', frameCount, 'enviando a Broadway, tamaño:', bytes.length, 'bytes');
                        }

                        // Acumular datos en buffer para Broadway (necesita SPS/PPS)
                        let buffer = videoBuffers.get(monitorId) || new Uint8Array(0);
                        const newBuffer = new Uint8Array(buffer.length + bytes.length);
                        newBuffer.set(buffer);
                        newBuffer.set(bytes, buffer.length);
                        videoBuffers.set(monitorId, newBuffer);
                        
                        // Enviar buffer acumulado a Broadway
                        broadwayDecoder.decode(newBuffer);
                        
                        // Logging optimizado: solo cada 30 frames
                        if (frameCount % 30 === 0) {
                            console.log('✅ Buffer enviado a Broadway decoder, tamaño total:', newBuffer.length, 'bytes');
                        }
                        
                        // Limpiar buffer después de enviar (mantener solo los últimos 10KB)
                        if (newBuffer.length > 10000) {
                            videoBuffers.set(monitorId, newBuffer.slice(-5000));
                            console.log('🧹 Buffer Broadway limpiado, manteniendo últimos 5KB');
                        }
                        
                                                // Verificar si Broadway está funcionando después de 1 segundo
                        setTimeout(() => {
                            const canvas = broadwayDecoder.canvas;
                            if (canvas && canvas.width > 0 && canvas.height > 0) {
                                console.log('🎉 ¡Broadway está funcionando correctamente!');
                            } else {
                                console.log('⚠️ Broadway no está funcionando correctamente');
                                console.log('🎨 Estado del canvas:', {
                                    width: canvas?.width,
                                    height: canvas?.height,
                                    display: canvas?.style.display
                                });
                            }
                        }, 1000);



                        // Verificar si Broadway está funcionando después de 500ms
                        setTimeout(() => {
                            const canvas = broadwayDecoder.canvas;
                            if (canvas && canvas.width > 0 && canvas.height > 0) {
                                console.log('🎉 ¡Broadway está funcionando correctamente!');
                            } else {
                                console.log('⚠️ Broadway no está funcionando correctamente');
                            }
                        }, 500);

                    } catch (error) {
                        console.error('❌ Error con Broadway:', error);
                        throw error;
                    }
}

// Mostrar información del video (fallback)
function displayH264Info(data, monitorId, canvas) {
    const ctx = canvas.getContext('2d');
    const canvasWidth = canvas.width;
    const canvasHeight = canvas.height;
    
    // Fondo negro
    ctx.fillStyle = '#0D0E1B';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
    
    // Información del video
    ctx.fillStyle = '#00FF00';
    ctx.font = 'bold 20px Arial';
    ctx.textAlign = 'center';
    
    const centerX = canvasWidth / 2;
    const centerY = canvasHeight / 2;
    
    // Mostrar información del streaming H.264
    ctx.fillText('🎬 STREAMING H.264 ACTIVO', centerX, centerY - 60);
    ctx.fillText(`📱 Dispositivo: ${data.deviceId}`, centerX, centerY - 30);
    ctx.fillText(`📐 Resolución: ${data.resolution || '1280x720'}`, centerX, centerY);
    ctx.fillText(`🎯 FPS: ${data.fps || 30}`, centerX, centerY + 30);
    ctx.fillText(`📊 Frame: ${data.videoData ? data.videoData.length : 0} bytes`, centerX, centerY + 60);
    ctx.fillText(`⏰ ${new Date().toLocaleTimeString()}`, centerX, centerY + 90);
    
    // Indicador de actividad
    const timestamp = Date.now();
    const pulse = Math.sin(timestamp / 500) * 0.5 + 0.5;
    ctx.fillStyle = `rgba(0, 255, 0, ${pulse})`;
    ctx.beginPath();
    ctx.arc(centerX, centerY + 120, 10, 0, 2 * Math.PI);
    ctx.fill();
    
    // Log cada 30 frames (1 segundo)
    if (Math.random() < 0.03) {
        console.log('✅ Frame H.264 mostrado en monitor:', monitorId, 'Tamaño:', data.videoData ? data.videoData.length : 0, 'bytes');
    }
}

// Obtener monitor para dispositivo
function getMonitorForDevice(deviceId) {
    for (let [monitorId, device] of activeMonitors) {
        if (device === deviceId) {
            return monitorId;
        }
    }
    return null;
}

// Limpiar monitor para dispositivo (pantalla negra)
function clearMonitorForDevice(deviceId) {
    const monitorId = getMonitorForDevice(deviceId);
    if (monitorId) {
        const canvas = document.getElementById('videoCanvas' + monitorId);
        if (canvas) {
            const ctx = canvas.getContext('2d');
            
            // Limpiar canvas y poner pantalla negra
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            
                         // Actualizar información del monitor
             const speedInfo = document.getElementById('speedInfo' + monitorId);
             if (speedInfo) {
                 speedInfo.textContent = '0 km/h';
             }
             
             // LIMPIAR INFORMACIÓN DEL COMPETIDOR EN EL MONITOR
             const competitorInfo = document.getElementById('competitorInfo' + monitorId);
             if (competitorInfo) {
                 competitorInfo.innerHTML = `
                     <div class="competitor-number">Sin</div>
                     <div class="competitor-name">asignar</div>
                     <div class="competitor-category">N/A</div>
                 `;
             }
            
            // Remover del mapa de monitores activos
            activeMonitors.delete(monitorId);
            
            // Remover clase activa del monitor
            const monitor = document.getElementById('monitor' + monitorId);
            if (monitor) {
                monitor.classList.remove('active');
            }
            
            console.log('🖤 Monitor ' + monitorId + ' limpiado - Pantalla negra');
            // addDebugEntry('Monitor ' + monitorId + ' limpiado - Pantalla negra', 'info');
        }
    }
}

// Actualizar nivel de audio
function updateAudioLevel(data) {
    const audioLevel = document.getElementById('audioLevel');
    const level = Math.min(100, Math.max(0, data.level || 0));
    audioLevel.style.width = level + '%';
}

// Activar cámara
function activateCamera(deviceId) {
    const availableMonitor = getAvailableMonitor();
    if (availableMonitor) {
        activeMonitors.set(availableMonitor, deviceId);
        
        const monitor = document.getElementById('monitor' + availableMonitor);
        monitor.classList.add('active');
        
                 const speedInfo = document.getElementById('speedInfo' + availableMonitor);
         speedInfo.textContent = '0 km/h';
        
        // Enviar comando al servidor
        if (window.websocket && window.websocket.readyState === WebSocket.OPEN) {
            window.websocket.send(JSON.stringify({
                event: 'activate_camera',
                data: { deviceId: deviceId, monitorId: availableMonitor }
            }));
        }
        
        // addDebugEntry('Cámara activada en monitor ' + availableMonitor + ' para dispositivo ' + deviceId, 'success');
    } else {
        // addDebugEntry('No hay monitores disponibles', 'warning');
    }
}

// Obtener monitor disponible
function getAvailableMonitor() {
    for (let i = 1; i <= 4; i++) {
        if (!activeMonitors.has(i)) {
            return i;
        }
    }
    return null;
}

// Función de test para mostrar un frame de prueba
function displayTestFrame(deviceId) {
    console.log('🧪 Displaying test frame for device:', deviceId);
    let monitorId = getMonitorForDevice(deviceId);
    
    // NO asignar monitor automáticamente en test - debe ser seleccionado manualmente
    if (!monitorId) {
        console.log('⚠️ No hay monitor asignado para test frame del dispositivo:', deviceId, '- Esperando selección manual');
        return;
    }
    
    if (monitorId) {
        const canvas = document.getElementById('videoCanvas' + monitorId);
        if (canvas) {
            const ctx = canvas.getContext('2d');
            
            // Crear un frame de prueba (patrón de colores)
            canvas.width = 720;
            canvas.height = 480;
            
            // Fondo negro
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            
            // Texto de prueba
            ctx.fillStyle = '#00FF00';
            ctx.font = '48px Arial';
            ctx.textAlign = 'center';
            ctx.fillText('TEST FRAME', canvas.width / 2, canvas.height / 2);
            ctx.fillText('Device: ' + deviceId.substring(0, 8), canvas.width / 2, canvas.height / 2 + 60);
            
            console.log('✅ Test frame mostrado en monitor:', monitorId);
        }
    }
}



// Cambiar tipo de mapa
function toggleMapType() {
    const mapButton = document.querySelector('.btn-map-overlay');
    
    if (mapType === 'satellite') {
        map.removeLayer(map.satelliteLayer);
        map.streetLayer.addTo(map);
        mapType = 'street';
        if (mapButton) mapButton.innerHTML = '<i class="fas fa-satellite"></i>';
        addDebugEntry('Cambiado a mapa de calles', 'info');
    } else {
        map.removeLayer(map.streetLayer);
        map.satelliteLayer.addTo(map);
        mapType = 'satellite';
        if (mapButton) mapButton.innerHTML = '<i class="fas fa-map"></i>';
        addDebugEntry('Cambiado a mapa satelital', 'info');
    }
}

// Pantalla completa del mapa
function toggleMapFullscreen() {
    const mapContainer = document.querySelector('.map-container');
    const fullscreenButton = document.querySelector('.btn-map-fullscreen i');
    
    if (!document.fullscreenElement) {
        // Entrar en pantalla completa
        if (mapContainer.requestFullscreen) {
            mapContainer.requestFullscreen();
        } else if (mapContainer.webkitRequestFullscreen) {
            mapContainer.webkitRequestFullscreen();
        } else if (mapContainer.msRequestFullscreen) {
            mapContainer.msRequestFullscreen();
        }
        
        if (fullscreenButton) {
            fullscreenButton.className = 'fas fa-compress';
        }
        addDebugEntry('Mapa en pantalla completa', 'info');
    } else {
        // Salir de pantalla completa
        if (document.exitFullscreen) {
            document.exitFullscreen();
        } else if (document.webkitExitFullscreen) {
            document.webkitExitFullscreen();
        } else if (document.msExitFullscreen) {
            document.msExitFullscreen();
        }
        
        if (fullscreenButton) {
            fullscreenButton.className = 'fas fa-expand';
        }
        addDebugEntry('Mapa salió de pantalla completa', 'info');
    }
}

// Escuchar cambios de pantalla completa
document.addEventListener('fullscreenchange', handleFullscreenChange);
document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
document.addEventListener('msfullscreenchange', handleFullscreenChange);

function handleFullscreenChange() {
    const fullscreenButton = document.querySelector('.btn-map-fullscreen i');
    if (fullscreenButton) {
        if (document.fullscreenElement) {
            fullscreenButton.className = 'fas fa-compress';
        } else {
            fullscreenButton.className = 'fas fa-expand';
        }
    }
    
    // Solo invalidar el tamaño del mapa, NO centrar automáticamente
    setTimeout(() => {
        if (map) {
            map.invalidateSize();
            // NO centrar automáticamente - mantener la posición actual
        }
    }, 100);
}

// Pantalla completa
function toggleFullscreen(monitorId) {
    const monitor = document.getElementById('monitor' + monitorId);
    monitor.classList.toggle('fullscreen');
    
    if (monitor.classList.contains('fullscreen')) {
        // addDebugEntry('Monitor ' + monitorId + ' en pantalla completa', 'info');
    } else {
        // addDebugEntry('Monitor ' + monitorId + ' salió de pantalla completa', 'info');
    }
}

// Mostrar modal de emergencia
function showEmergencyModal() {
    document.getElementById('emergencyModal').style.display = 'block';
}

// Cerrar modal de emergencia
function closeEmergencyModal() {
    document.getElementById('emergencyModal').style.display = 'none';
    document.getElementById('emergencyPassword').value = '';
}



// Enviar alerta de emergencia
function sendEmergencyAlert(type) {
    const password = document.getElementById('emergencyPassword').value;
    
    if (password !== systemKeys.emergency) {
        addDebugEntry('Clave de emergencia incorrecta', 'error');
        return;
    }
    
    if (window.websocket && window.websocket.readyState === WebSocket.OPEN) {
        window.websocket.send(JSON.stringify({
            event: 'emergency_alert',
            data: { type: type }
        }));
        console.log('🚨 Alerta de emergencia enviada al servidor:', type);
    } else {
        console.error('❌ WebSocket no conectado, no se puede enviar alerta de emergencia');
        addDebugEntry('Error: WebSocket no conectado para enviar alerta', 'error');
    }
    
    emergencyMode = type;
    closeEmergencyModal();
    
    addDebugEntry('Alerta de emergencia enviada: ' + type, 'warning');
}

// Manejar alerta de emergencia
function handleEmergencyAlert(data) {
    console.log('🚨 Procesando alerta de emergencia:', data);
    
    const alertType = data.type || 'yellow';
    emergencyMode = alertType;
    
    // Solo hacer parpadear el botón de emergencia
    const emergencyButton = document.getElementById('emergencyButton');
    if (emergencyButton) {
        // Remover clases anteriores
        emergencyButton.classList.remove('emergency-yellow', 'emergency-red');
        
        // Aplicar clase de parpadeo
        const emergencyClass = 'emergency-' + alertType;
        emergencyButton.classList.add(emergencyClass);
        
        console.log('🎨 Botón de emergencia parpadeando:', emergencyClass);
        
        // Duración de la alerta - 30 segundos para ambos tipos
        const duration = 30000; // 30 segundos
    
    setTimeout(() => {
            emergencyButton.classList.remove('emergency-yellow', 'emergency-red');
        emergencyMode = false;
            addDebugEntry(`✅ Alerta de emergencia ${alertType} finalizada`, 'info');
            console.log('✅ Parpadeo del botón de emergencia finalizado');
        }, duration);
    }
}

// Manejar alerta de emergencia con audio
function handleEmergencyAudioAlert(data) {
    console.log('🎤 Procesando emergencia con audio:', data);
    
    // Crear diálogo de emergencia con audio
    createEmergencyAudioDialog(data);
    
    // Activar luz roja de emergencia para el competidor
    activateCompetitorRedLight(data.competitorNumber);
    
    // Crear indicador de emergencia en el header
    createEmergencyHeaderIndicator(data);
}

function createEmergencyAudioDialog(data, allEmergencies = null) {
    // Remover diálogo anterior si existe
    removeEmergencyAudioDialog();
    
    // Crear overlay de emergencia
    const overlay = document.createElement('div');
    overlay.id = 'emergencyAudioOverlay';
    overlay.className = 'emergency-audio-overlay';
    
    // Información sobre emergencias acumuladas
    const emergencyCount = allEmergencies ? allEmergencies.length : 1;
    const emergencyCountInfo = emergencyCount > 1 ? 
        `<div class="emergency-count-info">
            <span class="emergency-count-badge">${emergencyCount}</span>
            <span class="emergency-count-text">emergencias acumuladas</span>
        </div>` : '';
    
    // Crear contenido del diálogo
    overlay.innerHTML = `
        <div class="emergency-audio-dialog">
            <div class="emergency-audio-header">
                <div class="emergency-icon">🚨</div>
                <div class="emergency-title">ALERTA DE EMERGENCIA</div>
                ${emergencyCountInfo}
            </div>
            
            <div class="emergency-audio-content">
                <div class="competitor-info">
                    <div class="info-row">
                        <span class="label">Competidor:</span>
                        <span class="value">${data.competitorNumber}</span>
                    </div>
                    <div class="info-row">
                        <span class="label">Piloto:</span>
                        <span class="value">${data.pilotName}</span>
                    </div>
                    <div class="info-row">
                        <span class="label">Categoría:</span>
                        <span class="value">${data.category}</span>
                    </div>
                </div>
                
                                    <div class="audio-controls">
                        <button id="playAudioBtn" class="audio-btn-full">
                            <span class="audio-icon">▶️</span>
                            REPRODUCIR AUDIO
                        </button>
                    </div>
                
                <div class="emergency-actions">
                    <button id="copyMessageBtn" class="action-btn copy-btn">
                        <span class="action-icon">📋</span>
                        COPIAR MENSAJE
                    </button>
                    <button id="goToMapBtn" class="action-btn map-btn">
                        <span class="action-icon">🗺️</span>
                        VER EN MAPA
                    </button>
                    <button id="closeEmergencyBtn" class="action-btn close-btn">
                        <span class="action-icon">❌</span>
                        CERRAR
                    </button>
                </div>
            </div>
        </div>
    `;
    
    document.body.appendChild(overlay);
    
    // Agregar event listeners
    document.getElementById('playAudioBtn').addEventListener('click', () => {
        playEmergencyAudio(data.audioData);
    });
    

    
    document.getElementById('copyMessageBtn').addEventListener('click', () => {
        showMapSelectionDialog(data);
    });
    
    document.getElementById('goToMapBtn').addEventListener('click', () => {
        goToEmergencyLocation(data);
    });
    
    document.getElementById('closeEmergencyBtn').addEventListener('click', () => {
        removeEmergencyAudioDialog();
    });
}

function removeEmergencyAudioDialog() {
    const overlay = document.getElementById('emergencyAudioOverlay');
    if (overlay) {
        overlay.remove();
        console.log('✅ Diálogo de emergencia removido');
    }
}

function handleAlertMessage(data) {
    console.log('⚠️ Procesando alerta y ayuda:', data);
    createAlertDialog(data);
    createAlertHeaderIndicator(data);
}

function createAlertDialog(data, allAlerts = null) {
    // Remover diálogo existente si hay uno
    const existingOverlay = document.getElementById('alertOverlay');
    if (existingOverlay) {
        existingOverlay.remove();
    }
    
    const overlay = document.createElement('div');
    overlay.id = 'alertOverlay';
    overlay.className = 'alert-overlay';
    
    const messageTypeText = {
        'abandono': '🚶 Abandono y salgo solo',
        'falla_mecanica': '🔧 Falla mecánica y salgo solo',
        'rescate_equipo': '🚑 Necesito rescate de mi equipo',
        'accidente_ayuda': '🚨 Accidente y necesito ayuda',
        'mensaje_voz': '🎤 Mensaje de voz'
    };
    
    // Información sobre alertas acumuladas
    const alertCount = allAlerts ? allAlerts.length : 1;
    const alertCountInfo = alertCount > 1 ? 
        `<div class="alert-count-info">
            <span class="alert-count-badge">${alertCount}</span>
            <span class="alert-count-text">alertas acumuladas</span>
        </div>` : '';
    
    overlay.innerHTML = `
        <div class="alert-dialog">
            <div class="alert-header">
                <span class="alert-icon">⚠️</span>
                <h2>ALERTA Y AYUDA</h2>
                ${alertCountInfo}
            </div>
            <div class="alert-content">
                <div class="alert-info">
                    <div class="info-row">
                        <span class="info-label">Competidor:</span>
                        <span class="info-value">${data.competitorNumber}</span>
                    </div>
                    <div class="info-row">
                        <span class="info-label">Piloto:</span>
                        <span class="info-value">${data.pilotName}</span>
                    </div>
                    <div class="info-row">
                        <span class="info-label">Categoría:</span>
                        <span class="info-value">${data.category}</span>
                    </div>
                    <div class="info-row">
                        <span class="info-label">Tipo:</span>
                        <span class="info-value">${messageTypeText[data.messageType] || 'Alerta'}</span>
                    </div>
                    <div class="info-row">
                        <span class="info-label">Ubicación:</span>
                        <span class="info-value">${data.latitude.toFixed(6)}, ${data.longitude.toFixed(6)}</span>
                    </div>
                    <div class="info-row">
                        <span class="info-label">Hora:</span>
                        <span class="info-value">${new Date(data.timestamp).toLocaleString()}</span>
                    </div>
                </div>
            </div>
            <div class="alert-actions">
                <button id="copyAlertMessageBtn" class="action-btn copy-btn">
                    <span class="action-icon">📋</span>
                    COPIAR MENSAJE Y UBICACIÓN
                </button>
                <button id="goToAlertMapBtn" class="action-btn map-btn">
                    <span class="action-icon">🗺️</span>
                    VER EN MAPA
                </button>
                <button id="closeAlertBtn" class="action-btn close-btn">
                    <span class="action-icon">❌</span>
                    CERRAR
                </button>
            </div>
        </div>
    `;
    
    document.body.appendChild(overlay);
    
    // Event Listeners
    document.getElementById('copyAlertMessageBtn').addEventListener('click', () => {
        copyAlertMessage(data);
    });
    document.getElementById('goToAlertMapBtn').addEventListener('click', () => {
        goToAlertLocation(data);
    });
    document.getElementById('closeAlertBtn').addEventListener('click', () => {
        removeAlertDialog();
    });
}

function createAlertHeaderIndicator(data) {
    // Inicializar el sistema de alertas acumuladas si no existe
    if (!window.activeAlerts) {
        window.activeAlerts = new Map();
    }
    
    // Obtener alertas existentes para este competidor
    let competitorAlerts = window.activeAlerts.get(data.competitorNumber);
    if (!competitorAlerts) {
        competitorAlerts = [];
    }
    
    // Agregar nueva alerta con timestamp
    const alertWithTimestamp = {
        ...data,
        timestamp: data.timestamp || Date.now(),
        alertId: (data.timestamp || Date.now()) + '_' + Date.now() // ID único para la alerta
    };
    competitorAlerts.push(alertWithTimestamp);
    
    // Guardar alertas actualizadas
    window.activeAlerts.set(data.competitorNumber, competitorAlerts);
    
    // Usar el mismo contenedor único para todos los indicadores (emergencias y alertas)
    let container = document.querySelector('.emergency-indicators-container');
    if (!container) {
        container = document.createElement('div');
        container.className = 'emergency-indicators-container';
        
        // Buscar el elemento del mapa (Leaflet)
        const mapElement = document.getElementById('map');
        if (!mapElement) {
            console.error('❌ No se encontró el elemento del mapa');
            return;
        }
        
        // Agregar al elemento del mapa
        mapElement.appendChild(container);
    }
    
    // Crear nuevo indicador individual
    const indicator = document.createElement('div');
    indicator.className = 'alert-map-indicator';
    indicator.setAttribute('data-alert-id', alertWithTimestamp.alertId);
    indicator.setAttribute('data-competitor-number', data.competitorNumber);
    
    // Contenido del indicador con número de secuencia
    const alertIndex = competitorAlerts.length;
    indicator.innerHTML = `
        <div class="alert-sequence-number">${alertIndex}</div>
        <span class="alert-number">${data.competitorNumber}</span>
        <div class="alert-close-btn">❌</div>
    `;
    
    // Agregar al contenedor
    container.appendChild(indicator);
    
    // Event listeners
    indicator.addEventListener('click', () => {
        showAlertDialog(data.competitorNumber, alertWithTimestamp.alertId);
    });
    
    const closeBtn = indicator.querySelector('.alert-close-btn');
    closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        // Solo remover del dashboard, no eliminar archivo
        removeAlertFromDashboard(data.competitorNumber, alertWithTimestamp.alertId);
    });
    
    // Mostrar/ocultar botón de cerrar
    indicator.addEventListener('mouseenter', () => {
        closeBtn.style.opacity = '1';
    });
    indicator.addEventListener('mouseleave', () => {
        closeBtn.style.opacity = '0';
    });
}

function copyAlertMessage(data) {
    console.log('🔘 Botón COPIAR MENSAJE Y UBICACIÓN presionado para alerta:', data);
    // Mostrar diálogo de selección de mapa
    showAlertMapSelectionDialog(data);
}

function showAlertMapSelectionDialog(data) {
    console.log('🗺️ Mostrando diálogo de selección de mapa para alerta:', data);
    
    const mapOptions = [
        { name: 'Google Maps', url: `https://www.google.com/maps?q=${data.latitude},${data.longitude}` },
        { name: 'Google Earth', url: `https://earth.google.com/web/@${data.latitude},${data.longitude},100a,1000d,35y,0h,0t,0r` },
        { name: 'OpenStreetMap', url: `https://www.openstreetmap.org/?mlat=${data.latitude}&mlon=${data.longitude}&zoom=15` },
        { name: 'Bing Maps', url: `https://www.bing.com/maps?cp=${data.latitude}~${data.longitude}&lvl=15` },
        { name: 'Solo Coordenadas', url: `${data.latitude}, ${data.longitude}` }
    ];
    
    const mapList = mapOptions.map((map, index) => 
        `${index + 1}. ${map.name}`
    ).join('\n');
    
    console.log('🗺️ Opciones de mapa disponibles:', mapOptions);
    console.log('🗺️ Mostrando prompt con opciones...');
    
    const selection = prompt(`Selecciona el tipo de mapa para las coordenadas:\n\n${mapList}\n\nIngresa el número (1-5):`);
    
    if (selection && selection >= 1 && selection <= 5) {
        const selectedMap = mapOptions[selection - 1];
        copyAlertMessageWithMap(data, selectedMap);
    } else if (selection !== null) {
        alert('Selección inválida');
    }
}



function copyAlertMessageWithMap(data, mapOption) {
    const messageTypeText = {
        'abandono': 'Abandono y salgo solo',
        'falla_mecanica': 'Falla mecánica y salgo solo',
        'rescate_equipo': 'Necesito rescate de mi equipo',
        'accidente_ayuda': 'Accidente y necesito ayuda',
        'mensaje_voz': 'Mensaje de voz'
    };
    
    // Asegurar que el número del competidor esté presente
    const competitorNumber = data.competitorNumber || 'N/A';
    
    // Determinar si es alerta con voz o alerta normal
    const isVoiceAlert = data.audioData;
    const alertType = isVoiceAlert ? '🎤 Mensaje de voz' : (messageTypeText[data.messageType] || 'Alerta');
    const alertPrefix = isVoiceAlert ? '🎤 ALERTA CON VOZ' : '⚠️ ALERTA Y AYUDA';
    
    const message = `${alertPrefix} - Competidor ${competitorNumber}
👤 Piloto: ${data.pilotName || 'N/A'}
🏁 Categoría: ${data.category || 'N/A'}
🚨 Tipo: ${alertType}
📍 Ubicación: ${mapOption.url}
⏰ Hora: ${new Date(data.timestamp).toLocaleString()}`;
    
    console.log('📋 Mensaje a copiar:', message);
    console.log('📊 Datos de alerta:', data);
    
    navigator.clipboard.writeText(message).then(() => {
        alert(`Mensaje de alerta copiado al portapapeles\n\n📍 Las coordenadas abrirán en ${mapOption.name}`);
    }).catch(err => {
        console.error('Error copiando mensaje:', err);
        alert('Error copiando mensaje');
    });
}

function goToAlertLocation(data) {
    console.log('🗺️ Navegando a ubicación de alerta:', data.latitude, data.longitude);
    
    // Verificar que el mapa existe y las coordenadas son válidas
    if (!map) {
        console.error('❌ Mapa no está disponible');
        alert('Error: Mapa no está disponible');
        return;
    }
    
    if (!data.latitude || !data.longitude || data.latitude === 0 || data.longitude === 0) {
        console.error('❌ Coordenadas de alerta inválidas:', data.latitude, data.longitude);
        alert('Error: No se pudo obtener la ubicación de la alerta');
        return;
    }
    
    // Centrar mapa en ubicación de alerta
        map.setView([data.latitude, data.longitude], 15);
        
        // Agregar marcador temporal
        const alertMarker = L.marker([data.latitude, data.longitude], {
            icon: L.divIcon({
                className: 'alert-marker',
                html: '⚠️',
                iconSize: [30, 30]
            })
        }).addTo(map);
        
        // Popup con información
        alertMarker.bindPopup(`
            <div class="alert-popup">
                <h3>⚠️ ALERTA - Competidor ${data.competitorNumber}</h3>
                <p><strong>Piloto:</strong> ${data.pilotName}</p>
                <p><strong>Categoría:</strong> ${data.category}</p>
                <p><strong>Hora:</strong> ${new Date(data.timestamp).toLocaleString()}</p>
            </div>
        `).openPopup();
        
        // Remover marcador después de 30 segundos
        setTimeout(() => {
        if (map && alertMarker) {
            map.removeLayer(alertMarker);
        }
        }, 30000);
        
        // Cerrar diálogo
        removeAlertDialog();
    
    console.log('✅ Mapa centrado en ubicación de alerta');
}

function removeAlertDialog() {
    const overlay = document.getElementById('alertOverlay');
    if (overlay) {
        overlay.remove();
        console.log('✅ Diálogo de alerta removido');
    }
}

function removeAlertHeaderIndicator(competitorNumber) {
    console.log('⚠️ Removiendo indicador de alerta del header para competidor:', competitorNumber);
    
    // Eliminar todas las alertas del competidor (incluyendo archivos)
    deleteAllCompetitorAlerts(competitorNumber);
}

function showAlertDialog(competitorNumber, alertId = null) {
    if (window.activeAlerts && window.activeAlerts.has(competitorNumber)) {
        const alertDataArray = window.activeAlerts.get(competitorNumber);
        
        let alertToShow;
        if (alertId) {
            // Mostrar alerta específica
            alertToShow = alertDataArray.find(alert => alert.alertId === alertId);
        } else {
            // Mostrar la alerta más reciente
            alertToShow = alertDataArray[alertDataArray.length - 1];
        }
        
        if (alertToShow) {
            createAlertDialog(alertToShow, alertDataArray);
        }
    }
}

function handleAlertVoice(data) {
    console.log('🎤 Procesando alerta con voz:', data);
    createAlertVoiceDialog(data);
    createAlertHeaderIndicator(data);
}

function createAlertVoiceDialog(data) {
    // Remover diálogo existente si hay uno
    const existingOverlay = document.getElementById('alertVoiceOverlay');
    if (existingOverlay) {
        existingOverlay.remove();
    }
    
    const overlay = document.createElement('div');
    overlay.id = 'alertVoiceOverlay';
    overlay.className = 'alert-overlay';
    
    overlay.innerHTML = `
        <div class="alert-dialog">
            <div class="alert-header">
                <span class="alert-icon">🎤</span>
                <h2>ALERTA CON MENSAJE DE VOZ</h2>
            </div>
            <div class="alert-content">
                <div class="alert-info">
                    <div class="info-row">
                        <span class="info-label">Competidor:</span>
                        <span class="info-value">${data.competitorNumber}</span>
                    </div>
                    <div class="info-row">
                        <span class="info-label">Piloto:</span>
                        <span class="info-value">${data.pilotName}</span>
                    </div>
                    <div class="info-row">
                        <span class="info-label">Categoría:</span>
                        <span class="info-value">${data.category}</span>
                    </div>
                    <div class="info-row">
                        <span class="info-label">Tipo:</span>
                        <span class="info-value">🎤 Mensaje de voz</span>
                    </div>
                    <div class="info-row">
                        <span class="info-label">Ubicación:</span>
                        <span class="info-value">${data.latitude.toFixed(6)}, ${data.longitude.toFixed(6)}</span>
                    </div>
                    <div class="info-row">
                        <span class="info-label">Hora:</span>
                        <span class="info-value">${new Date(data.timestamp).toLocaleString()}</span>
                    </div>
                </div>
                <div class="audio-controls">
                    <button id="playAlertAudioBtn" class="audio-btn-full">
                        <span class="audio-icon">▶️</span>
                        REPRODUCIR MENSAJE DE VOZ
                    </button>
                </div>
            </div>
            <div class="alert-actions">
                <button id="copyAlertVoiceMessageBtn" class="action-btn copy-btn">
                    <span class="action-icon">📋</span>
                    COPIAR MENSAJE
                </button>
                <button id="goToAlertVoiceMapBtn" class="action-btn map-btn">
                    <span class="action-icon">🗺️</span>
                    VER EN MAPA
                </button>
                <button id="closeAlertVoiceBtn" class="action-btn close-btn">
                    <span class="action-icon">❌</span>
                    CERRAR
                </button>
            </div>
        </div>
    `;
    
    document.body.appendChild(overlay);
    
    // Event Listeners
    document.getElementById('playAlertAudioBtn').addEventListener('click', () => {
        playEmergencyAudio(data.audioData);
    });
    document.getElementById('copyAlertVoiceMessageBtn').addEventListener('click', () => {
        copyAlertMessage(data); // Usar la misma función que las alertas normales
    });
    document.getElementById('goToAlertVoiceMapBtn').addEventListener('click', () => {
        goToAlertLocation(data);
    });
    document.getElementById('closeAlertVoiceBtn').addEventListener('click', () => {
        removeAlertVoiceDialog();
    });
}



function removeAlertVoiceDialog() {
    const overlay = document.getElementById('alertVoiceOverlay');
    if (overlay) {
        overlay.remove();
        console.log('✅ Diálogo de alerta con voz removido');
    }
}

function playEmergencyAudio(audioData) {
    try {
        console.log('🎤 Intentando reproducir audio de emergencia...');
        console.log('📊 Tipo de audioData:', typeof audioData);
        console.log('📊 Tamaño de audioData:', audioData ? audioData.length : 'null');
        
        if (!audioData) {
            throw new Error('audioData es null o undefined');
        }
        
        // Verificar si es base64 válido
        if (typeof audioData !== 'string') {
            throw new Error('audioData no es una cadena de texto');
        }
        
        // Verificar formato base64
        if (!audioData.match(/^[A-Za-z0-9+/]*={0,2}$/)) {
            console.warn('⚠️ audioData no parece ser base64 válido, intentando procesar de todas formas...');
        }
        
        // El audioData viene como base64 desde Android
        // Convertir base64 a blob
        const binaryString = atob(audioData);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        
        console.log('🎤 Bytes convertidos:', bytes.length);
        
        const audioBlob = new Blob([bytes], { type: 'audio/mp4' });
        const audioUrl = URL.createObjectURL(audioBlob);
        
        console.log('🎤 Audio blob creado, URL:', audioUrl);
        console.log('🎤 Tamaño del blob:', audioBlob.size);
        
        const audio = new Audio(audioUrl);
        audio.addEventListener('canplaythrough', () => {
            console.log('🎤 Audio listo para reproducir');
            audio.play().then(() => {
                console.log('🎤 Audio reproduciéndose correctamente');
            }).catch(error => {
                console.error('❌ Error reproduciendo audio:', error);
                alert('Error reproduciendo audio: ' + error.message);
            });
        });
        
        audio.addEventListener('error', (e) => {
            console.error('❌ Error cargando audio:', e);
            console.error('❌ Error details:', audio.error);
            alert('Error cargando audio de emergencia: ' + (audio.error ? audio.error.message : 'Error desconocido'));
        });
        
    } catch (error) {
        console.error('❌ Error procesando audio de emergencia:', error);
        console.error('❌ Stack trace:', error.stack);
        alert('Error procesando audio: ' + error.message);
    }
}

function activateCompetitorRedLight(competitorNumber) {
    console.log('🔴 Activando luz roja para competidor:', competitorNumber);
    
    // Buscar el indicador LED en el header del competidor
    const competitorIndicator = document.querySelector(`[data-competitor="${competitorNumber}"] .indicator-led`);
    if (competitorIndicator) {
        competitorIndicator.classList.remove('connected');
        competitorIndicator.classList.add('emergency-red');
        console.log('✅ Luz roja activada en header para competidor:', competitorNumber);
    } else {
        console.warn('⚠️ No se encontró indicador LED para competidor:', competitorNumber);
    }
}

function unlockCompetitorRedLight(competitorNumber) {
    console.log('🔓 Desbloqueando luz roja para competidor:', competitorNumber);
    
    // Buscar el indicador LED en el header del competidor
    const competitorIndicator = document.querySelector(`[data-competitor="${competitorNumber}"] .indicator-led`);
    if (competitorIndicator) {
        competitorIndicator.classList.remove('emergency-red');
        competitorIndicator.classList.add('connected');
        console.log('✅ Luz roja desbloqueada para competidor:', competitorNumber);
    } else {
        console.warn('⚠️ No se encontró indicador LED para competidor:', competitorNumber);
    }
}

function copyEmergencyMessage(data) {
    // Crear enlace de Google Maps con las coordenadas
    const googleMapsUrl = `https://www.google.com/maps?q=${data.latitude},${data.longitude}`;
    
    const message = `🚨 EMERGENCIA - Competidor ${data.competitorNumber}
👤 Piloto: ${data.pilotName}
🏁 Categoría: ${data.category}
📍 Ubicación: ${googleMapsUrl}
⏰ Hora: ${new Date(data.timestamp).toLocaleString()}`;
    
    navigator.clipboard.writeText(message).then(() => {
        console.log('✅ Mensaje de emergencia copiado al portapapeles');
        console.log('📋 Contenido copiado:', message);
        alert('Mensaje de emergencia copiado al portapapeles\n\n📍 Las coordenadas son clickeables y abrirán Google Maps');
    }).catch(err => {
        console.error('❌ Error copiando mensaje:', err);
        alert('Error copiando mensaje de emergencia');
    });
}



function showMapSelectionDialog(data) {
    const mapOptions = [
        { name: 'Google Maps', url: `https://www.google.com/maps?q=${data.latitude},${data.longitude}` },
        { name: 'Google Earth', url: `https://earth.google.com/web/@${data.latitude},${data.longitude},100a,1000d,35y,0h,0t,0r` },
        { name: 'OpenStreetMap', url: `https://www.openstreetmap.org/?mlat=${data.latitude}&mlon=${data.longitude}&zoom=15` },
        { name: 'Bing Maps', url: `https://www.bing.com/maps?cp=${data.latitude}~${data.longitude}&lvl=15` },
        { name: 'Solo Coordenadas', url: `${data.latitude}, ${data.longitude}` }
    ];
    
    const mapList = mapOptions.map((map, index) => 
        `${index + 1}. ${map.name}`
    ).join('\n');
    
    const selection = prompt(`Selecciona el tipo de mapa para las coordenadas:\n\n${mapList}\n\nIngresa el número (1-5):`);
    
    if (selection && selection >= 1 && selection <= 5) {
        const selectedMap = mapOptions[selection - 1];
        copyEmergencyMessageWithMap(data, selectedMap);
    } else if (selection !== null) {
        alert('Selección inválida');
    }
}

function copyEmergencyMessageWithMap(data, mapOption) {
    const message = `🚨 EMERGENCIA - Competidor ${data.competitorNumber}
👤 Piloto: ${data.pilotName}
🏁 Categoría: ${data.category}
📍 Ubicación: ${mapOption.url}
⏰ Hora: ${new Date(data.timestamp).toLocaleString()}`;
    
    navigator.clipboard.writeText(message).then(() => {
        console.log('✅ Mensaje de emergencia copiado al portapapeles');
        console.log('📋 Contenido copiado:', message);
        alert(`Mensaje de emergencia copiado al portapapeles\n\n📍 Las coordenadas abrirán en ${mapOption.name}`);
    }).catch(err => {
        console.error('❌ Error copiando mensaje:', err);
        alert('Error copiando mensaje de emergencia');
    });
}

function goToEmergencyLocation(data) {
    console.log('🗺️ Navegando a ubicación de emergencia:', data.latitude, data.longitude);
    
    if (data.latitude && data.longitude && data.latitude !== 0 && data.longitude !== 0) {
        // Centrar mapa en la ubicación de emergencia
        map.setView([data.latitude, data.longitude], 18);
        
        // Crear marcador temporal de emergencia
        const emergencyMarker = L.marker([data.latitude, data.longitude], {
            icon: L.divIcon({
                className: 'emergency-marker',
                html: '🚨',
                iconSize: [30, 30],
                iconAnchor: [15, 15]
            })
        }).addTo(map);
        
        // Agregar popup con información
        emergencyMarker.bindPopup(`
            <div class="emergency-popup">
                <h3>🚨 EMERGENCIA</h3>
                <p><strong>Competidor:</strong> ${data.competitorNumber}</p>
                <p><strong>Piloto:</strong> ${data.pilotName}</p>
                <p><strong>Categoría:</strong> ${data.category}</p>
                <p><strong>Hora:</strong> ${new Date(data.timestamp).toLocaleString()}</p>
            </div>
        `).openPopup();
        
        // Remover marcador después de 30 segundos
        setTimeout(() => {
            map.removeLayer(emergencyMarker);
        }, 30000);
        
        // Cerrar diálogo de emergencia
        removeEmergencyAudioDialog();
        
        console.log('✅ Mapa centrado en ubicación de emergencia');
    } else {
        alert('No se pudo obtener la ubicación de emergencia');
    }
}

// Almacenar datos de emergencias activas
let activeEmergencies = new Map();

function createEmergencyHeaderIndicator(data) {
    console.log('🚨 Creando indicador de emergencia en header para competidor:', data.competitorNumber);
    
    // Inicializar el sistema de emergencias acumuladas si no existe
    if (!window.activeEmergencies) {
        window.activeEmergencies = new Map();
    }
    
    // Obtener emergencias existentes para este competidor
    let competitorEmergencies = window.activeEmergencies.get(data.competitorNumber);
    if (!competitorEmergencies) {
        competitorEmergencies = [];
    }
    
    // Agregar nueva emergencia con timestamp
    const emergencyWithTimestamp = {
        ...data,
        timestamp: data.timestamp || Date.now(),
        emergencyId: (data.timestamp || Date.now()) + '_' + Date.now() // ID único para la emergencia
    };
    competitorEmergencies.push(emergencyWithTimestamp);
    
    // Guardar emergencias actualizadas
    window.activeEmergencies.set(data.competitorNumber, competitorEmergencies);
    
    // Usar un contenedor único para todos los indicadores (emergencias y alertas)
    let container = document.querySelector('.emergency-indicators-container');
    if (!container) {
        container = document.createElement('div');
        container.className = 'emergency-indicators-container';
        
        // Buscar el elemento del mapa (Leaflet)
        const mapElement = document.getElementById('map');
        if (!mapElement) {
            console.error('❌ No se encontró el elemento del mapa');
            return;
        }
        
        // Agregar al elemento del mapa
        mapElement.appendChild(container);
    }
    
    // Crear nuevo indicador individual
    const emergencyIndicator = document.createElement('div');
    emergencyIndicator.className = 'emergency-map-indicator';
    emergencyIndicator.setAttribute('data-emergency-id', emergencyWithTimestamp.emergencyId);
    emergencyIndicator.setAttribute('data-competitor-number', data.competitorNumber);
    
    // Contenido del indicador con número de secuencia
    const emergencyIndex = competitorEmergencies.length;
    emergencyIndicator.innerHTML = `
        <div class="emergency-sequence-number">${emergencyIndex}</div>
        <div class="emergency-number">${data.competitorNumber}</div>
        <div class="emergency-close-btn" style="display: none;">❌</div>
    `;
    
    // Agregar al contenedor
    container.appendChild(emergencyIndicator);
    
    // Event listeners
    emergencyIndicator.addEventListener('click', () => {
        showEmergencyDialog(data.competitorNumber, emergencyWithTimestamp.emergencyId);
    });
    
    // Mostrar X al hacer hover
    emergencyIndicator.addEventListener('mouseenter', () => {
        const closeBtn = emergencyIndicator.querySelector('.emergency-close-btn');
        if (closeBtn) {
            closeBtn.style.display = 'block';
        }
    });
    
    // Ocultar X al salir del hover
    emergencyIndicator.addEventListener('mouseleave', () => {
        const closeBtn = emergencyIndicator.querySelector('.emergency-close-btn');
        if (closeBtn) {
            closeBtn.style.display = 'none';
        }
    });
    
    // Event listener para eliminar solo del dashboard
    const closeBtn = emergencyIndicator.querySelector('.emergency-close-btn');
    if (closeBtn) {
        closeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            // Solo remover del dashboard, no eliminar archivo
            removeEmergencyFromDashboard(data.competitorNumber, emergencyWithTimestamp.emergencyId);
        });
    }
    
    // Animar el indicador
    emergencyIndicator.style.animation = 'emergencyHeaderBlink 1s infinite';
    
    console.log('✅ Indicador de emergencia creado en header');
}

function showEmergencyDialog(competitorNumber, emergencyId = null) {
    console.log('🚨 Mostrando diálogo de emergencia para competidor:', competitorNumber);
    
    const emergencyDataArray = window.activeEmergencies.get(competitorNumber);
    if (emergencyDataArray && emergencyDataArray.length > 0) {
        // Remover diálogo anterior si existe
        removeEmergencyAudioDialog();
        
        let emergencyToShow;
        if (emergencyId) {
            // Mostrar emergencia específica
            emergencyToShow = emergencyDataArray.find(emergency => emergency.emergencyId === emergencyId);
        } else {
            // Mostrar la emergencia más reciente
            emergencyToShow = emergencyDataArray[emergencyDataArray.length - 1];
        }
        
        if (emergencyToShow) {
            createEmergencyAudioDialog(emergencyToShow, emergencyDataArray);
        } else {
            console.error('❌ No se encontró la emergencia específica para competidor:', competitorNumber);
        }
    } else {
        console.error('❌ No se encontraron datos de emergencia para competidor:', competitorNumber);
    }
}

function removeEmergencyHeaderIndicator(competitorNumber) {
    console.log('🚨 Removiendo indicador de emergencia del header para competidor:', competitorNumber);
    
    // Eliminar todas las emergencias del competidor (incluyendo archivos)
    deleteAllCompetitorEmergencies(competitorNumber);
}

function showEmergencyCodeDialog(onSuccess) {
    const code = prompt('Ingrese el código de emergencia:');
    if (code === systemKeys.emergency) {
        onSuccess();
    } else {
        alert('Código incorrecto');
    }
}

// Crear overlay de emergencia
function createEmergencyOverlay(alertType) {
    // Remover overlay anterior si existe
    removeEmergencyOverlay();
    
    const overlay = document.createElement('div');
    overlay.id = 'emergencyOverlay';
    overlay.className = `emergency-overlay emergency-${alertType}`;
    
    let title, message;
    if (alertType === 'red') {
        title = '🚨 ALERTA ROJA';
        message = 'CARRERA SUSPENDIDA<br>COMUNICARSE CON ORGANIZACIÓN<br>PARA RECIBIR INSTRUCCIONES';
    } else {
        title = '⚠️ ALERTA AMARILLA';
        message = 'PRECAUCIÓN<br>ACCIDENTE EN LA PISTA';
    }
    
    overlay.innerHTML = `
        <div class="emergency-content">
            <div class="emergency-title">${title}</div>
            <div class="emergency-message">${message}</div>
        </div>
    `;
    
    document.body.appendChild(overlay);
    
    // Mostrar en debug
    const debugMessage = alertType === 'red' ? 
        '🚨 ALERTA ROJA: CARRERA SUSPENDIDA - COMUNICARSE CON ORGANIZACIÓN PARA RECIBIR INSTRUCCIONES' :
        '⚠️ ALERTA AMARILLA: PRECAUCIÓN - ACCIDENTE EN LA PISTA';
    addDebugEntry(debugMessage, alertType === 'red' ? 'error' : 'warning');
}

// Remover overlay de emergencia
function removeEmergencyOverlay() {
    const overlay = document.getElementById('emergencyOverlay');
    if (overlay) {
        overlay.remove();
    }
}

// Actualizar estadísticas en tiempo real
function updateStats() {
    // 1. COMPETIDORES CONECTADOS: Solo dispositivos realmente conectados
    const connectedCompetitors = Array.from(competitors.values()).filter(competitor => 
        competitor.connected === true && competitor.wsClientId !== null
    ).length;
    
    // 2. CÁMARAS CONECTADAS: Solo dispositivos con video activo
    const activeCameras = Array.from(competitors.values()).filter(competitor => 
        competitor.connected === true && 
        competitor.wsClientId !== null && 
        competitor.cameraActive === true
    ).length;
    
    // 3. CONECTADOS: Solo dashboards conectados (no dispositivos de competidores)
    // En el dashboard, solo contamos este dashboard como conectado
    const dashboardConnections = window.websocket && window.websocket.readyState === WebSocket.OPEN ? 1 : 0;
    
    // Actualizar contadores en el header
    document.getElementById('connectedCompetitors').textContent = connectedCompetitors;
    document.getElementById('activeCameras').textContent = activeCameras;
    document.getElementById('connectedDashboards').textContent = dashboardConnections;
    
    // Log para debugging
    console.log(`📊 Stats actualizadas: Conectados=${connectedCompetitors}, Cámaras=${activeCameras}, Dashboards=${dashboardConnections}`);
}

// Remover dispositivo
function removeDevice(deviceId) {
    console.log('❌ Apagando dispositivo:', deviceId);
    
    // Limpiar timeout de ubicación si existe
    if (locationTimers.has(deviceId)) {
        clearTimeout(locationTimers.get(deviceId));
        locationTimers.delete(deviceId);
        console.log(`⏰ Timeout de ubicación limpiado para ${deviceId}`);
    }
    
    // Limpiar timeout de conexión si existe
    if (connectionTimers.has(deviceId)) {
        clearTimeout(connectionTimers.get(deviceId));
        connectionTimers.delete(deviceId);
        console.log(`⏰ Timeout de conexión limpiado para ${deviceId}`);
    }
    
    // Limpiar timeout de video si existe
    if (videoTimers.has(deviceId)) {
        clearTimeout(videoTimers.get(deviceId));
        videoTimers.delete(deviceId);
        console.log(`⏰ Timeout de video limpiado para ${deviceId}`);
    }
    
    // Limpiar timeout de grabación si existe
    if (recordingTimers.has(deviceId)) {
        clearTimeout(recordingTimers.get(deviceId));
        recordingTimers.delete(deviceId);
        console.log(`⏰ Timeout de grabación limpiado para ${deviceId}`);
    }
    
    // Actualizar estado en el Map de competidores
    const competitor = competitors.get(deviceId);
    if (competitor) {
        competitor.connected = false;
        competitor.wsClientId = null;
        competitor.cameraActive = false;
    }
    
    // Apagar marcador en el mapa (no eliminar)
    const marker = markers.get(deviceId);
    if (marker) {
        // Cambiar el marcador a estado desconectado (opcional)
        marker.setOpacity(0.5);
    }
    
    // Apagar la ficha (no eliminar)
    const card = document.querySelector('[data-device-id="' + deviceId + '"]');
    if (card) {
        card.classList.remove('connected');
        card.classList.add('disconnected');
        
        // Apagar todos los LEDs de la ficha
        const ledIndicators = card.querySelectorAll('.led-indicator');
        ledIndicators.forEach(led => {
            led.classList.remove('active');
        });
        
        console.log('✅ Ficha apagada para:', deviceId);
    }
    
    updateStats();
}

// Enviar ping
function sendPing() {
    if (window.websocket && window.websocket.readyState === WebSocket.OPEN) {
        window.websocket.send(JSON.stringify({
            event: 'ping',
            data: { timestamp: Date.now() }
        }));
    }
}

// Variable para controlar centrado de ruta maestra (ELIMINADA - ahora centra cada click)

// Centrar mapa en dispositivos conectados localmente
// NOTA: Esta función solo se ejecuta cuando se llama explícitamente (botón "Centrar en dispositivos")
function centerMapOnDevices() {
    // Prioridad 1: Centrar en ruta maestra si está cargada (cada click)
    if (routeMasterData && routeMasterBounds) {
        console.log('🗺️ Centrando mapa en ruta maestra');
        map.fitBounds(routeMasterBounds, { padding: [20, 20] });
        addDebugEntry('Mapa centrado en ruta maestra', 'info');
        return;
    }
    
    // Prioridad 2: Centrar en dispositivos conectados si no hay ruta maestra
    const connectedDevices = [];
    
    // Buscar en las fichas de competidores conectados
    const connectedCards = document.querySelectorAll('.competitor-card.connected');
    connectedCards.forEach(card => {
        const deviceId = card.getAttribute('data-device-id');
        const marker = markers.get(deviceId);
        if (marker) {
            const position = marker.getLatLng();
            connectedDevices.push(position);
            console.log(`📍 Dispositivo conectado encontrado: ${deviceId} en ${position.lat}, ${position.lng}`);
        }
    });
    
    if (connectedDevices.length === 0) {
        addDebugEntry('No hay ruta maestra ni dispositivos conectados para centrar el mapa', 'warning');
        return;
    }
    
    if (connectedDevices.length === 1) {
        // Si solo hay un dispositivo conectado, centrar en él
        map.setView(connectedDevices[0], 15);
        addDebugEntry('Mapa centrado en dispositivo conectado único', 'info');
    } else {
        // Si hay múltiples dispositivos conectados, crear bounds que los incluya a todos
        const bounds = L.latLngBounds(connectedDevices);
        map.fitBounds(bounds, { padding: [20, 20] });
        addDebugEntry(`Mapa centrado en ${connectedDevices.length} dispositivos conectados`, 'info');
    }
}

// Agregar entrada de debug (COMENTADO - Debug container eliminado)
function addDebugEntry(message, type) {
    // const debugInfo = document.getElementById('debugInfo');
    // const entry = document.createElement('div');
    // entry.className = 'debug-entry ' + type;
    // entry.textContent = new Date().toLocaleTimeString() + ': ' + message;
    
    // debugInfo.appendChild(entry);
    
    // // Mantener solo las últimas 50 entradas
    // while (debugInfo.children.length > 50) {
    //     debugInfo.removeChild(debugInfo.firstChild);
    // }
    
    // // Auto-scroll al final
    // debugInfo.scrollTop = debugInfo.scrollHeight;
    
    // Solo log en consola
    console.log(`[${type.toUpperCase()}] ${message}`);
}

// Cerrar modal al hacer click fuera
window.onclick = function(event) {
    const emergencyModal = document.getElementById('emergencyModal');
    const raceResultsModal = document.getElementById('raceResultsModal');
    const configAuthModal = document.getElementById('configAuthModal');
    
    if (event.target === emergencyModal) {
        closeEmergencyModal();
    }
    
    if (event.target === raceResultsModal) {
        closeRaceResultsWindow();
    }
    
    if (event.target === configAuthModal) {
        closeConfigAuthModal();
    }
}



// Función para limpiar todos los indicadores (solo para uso administrativo)
function clearAllIndicators() {
    const indicatorsContainer = document.getElementById('competitorIndicators');
    if (indicatorsContainer) {
        indicatorsContainer.innerHTML = '';
        connectedCompetitors = [];
        console.log('🧹 Todos los indicadores eliminados');
        addDebugEntry('Todos los indicadores eliminados', 'warning');
    }
}

// Función para limpiar fichas duplicadas (solo para uso administrativo)
function cleanDuplicateCards() {
    const allCards = document.querySelectorAll('.competitor-card');
    const cardMap = new Map(); // Map para agrupar por número de competidor
    
    allCards.forEach(card => {
        const numberElement = card.querySelector('.competitor-number');
        const deviceId = card.getAttribute('data-device-id');
        
        if (numberElement) {
            const number = numberElement.textContent;
            
            if (cardMap.has(number)) {
                // Si ya existe una ficha con este número, eliminar la duplicada
                console.log(`🗑️ Eliminando ficha duplicada para número ${number}, deviceId: ${deviceId}`);
                card.remove();
                
                // También eliminar el marcador si existe
                const marker = markers.get(deviceId);
                if (marker) {
                    marker.remove();
                    markers.delete(deviceId);
                }
            } else {
                // Primera ficha con este número, mantenerla
                cardMap.set(number, card);
            }
        }
    });
    
    const duplicatesRemoved = allCards.length - cardMap.size;
    console.log(`🧹 Limpieza completada: ${duplicatesRemoved} fichas duplicadas eliminadas`);
    addDebugEntry(`Limpieza completada: ${duplicatesRemoved} fichas duplicadas eliminadas`, 'warning');
}

// Función para limpiar indicadores duplicados del header (solo para uso administrativo)
function cleanDuplicateIndicators() {
    console.log('🔍 Iniciando limpieza de indicadores duplicados...');
    
    // Buscar todos los indicadores del header
    const indicatorsContainer = document.getElementById('competitorIndicators');
    if (!indicatorsContainer) {
        console.log('❌ No se encontró el contenedor de indicadores');
        return;
    }
    
    const allIndicators = indicatorsContainer.querySelectorAll('.competitor-indicator');
    console.log(`📊 Encontrados ${allIndicators.length} indicadores en total`);
    
    const indicatorMap = new Map(); // Map para agrupar por número de competidor
    let duplicatesFound = 0;
    
    allIndicators.forEach((indicator, index) => {
        const numberElement = indicator.querySelector('.indicator-number');
        const deviceId = indicator.id.replace('indicator-', '');
        
        console.log(`🔍 Revisando indicador ${index + 1}:`, {
            id: indicator.id,
            deviceId: deviceId,
            number: numberElement ? numberElement.textContent : 'N/A'
        });
        
        if (numberElement) {
            const number = numberElement.textContent;
            
            if (indicatorMap.has(number)) {
                // Si ya existe un indicador con este número, eliminar el duplicado
                console.log(`🗑️ ELIMINANDO indicador duplicado para número ${number}, deviceId: ${deviceId}`);
                indicator.remove();
                duplicatesFound++;
                
                // Remover del array de competidores conectados
                connectedCompetitors = connectedCompetitors.filter(c => c.deviceId !== deviceId);
            } else {
                // Primer indicador con este número, mantenerlo
                console.log(`✅ Manteniendo primer indicador para número ${number}`);
                indicatorMap.set(number, indicator);
            }
        } else {
            console.log(`⚠️ Indicador sin número encontrado:`, indicator.id);
        }
    });
    
    console.log(`🧹 Limpieza de indicadores completada: ${duplicatesFound} indicadores duplicados eliminados`);
    addDebugEntry(`Limpieza de indicadores completada: ${duplicatesFound} indicadores duplicados eliminados`, 'warning');
    
    // Verificar resultado final
    const finalIndicators = indicatorsContainer.querySelectorAll('.competitor-indicator');
    console.log(`📊 Indicadores restantes: ${finalIndicators.length}`);
}

// Función para limpiar todo (fichas e indicadores duplicados)
function cleanAllDuplicates() {
    console.log('🧹 Iniciando limpieza completa de duplicados...');
    cleanDuplicateCards();
    cleanDuplicateIndicators();
    console.log('✅ Limpieza completa finalizada');
    addDebugEntry('Limpieza completa de duplicados finalizada', 'success');
}

// Función para eliminar manualmente indicadores específicos (para casos problemáticos)
function removeSpecificIndicators() {
    console.log('🔧 Eliminación manual de indicadores...');
    
    const indicatorsContainer = document.getElementById('competitorIndicators');
    if (!indicatorsContainer) {
        console.log('❌ No se encontró el contenedor de indicadores');
        return;
    }
    
    // Listar todos los indicadores actuales
    const allIndicators = indicatorsContainer.querySelectorAll('.competitor-indicator');
    console.log(`📋 Indicadores actuales (${allIndicators.length}):`);
    
    allIndicators.forEach((indicator, index) => {
        const numberElement = indicator.querySelector('.indicator-number');
        const deviceId = indicator.id.replace('indicator-', '');
        const number = numberElement ? numberElement.textContent : 'N/A';
        
        console.log(`${index + 1}. ID: ${indicator.id}, Número: ${number}, DeviceId: ${deviceId}`);
    });
    
    // Eliminar todos los indicadores del competidor 309
    const indicators309 = Array.from(allIndicators).filter(indicator => {
        const numberElement = indicator.querySelector('.indicator-number');
        return numberElement && numberElement.textContent === '309';
    });
    
    console.log(`🗑️ Eliminando ${indicators309.length} indicadores del competidor 309...`);
    
    indicators309.forEach((indicator, index) => {
        if (index > 0) { // Mantener solo el primero, eliminar los demás
            const deviceId = indicator.id.replace('indicator-', '');
            console.log(`🗑️ Eliminando indicador duplicado: ${indicator.id}`);
            indicator.remove();
            
            // Remover del array de competidores conectados
            connectedCompetitors = connectedCompetitors.filter(c => c.deviceId !== deviceId);
        }
    });
    
    console.log('✅ Eliminación manual completada');
    addDebugEntry('Eliminación manual de indicadores duplicados completada', 'success');
}

// Función para borrar TODAS las fichas e indicadores LED del header
function clearAllCompetitors() {
    // Verificar autenticación
    if (!authenticateWithKey()) {
        return;
    }
    console.log('🧹 Iniciando limpieza completa de todos los competidores...');
    
    // 1. Borrar todas las fichas de competidores
    const allCards = document.querySelectorAll('.competitor-card');
    console.log(`🗑️ Eliminando ${allCards.length} fichas de competidores...`);
    
    allCards.forEach(card => {
        const deviceId = card.getAttribute('data-device-id');
        const numberElement = card.querySelector('.competitor-number');
        const number = numberElement ? numberElement.textContent : 'N/A';
        
        console.log(`🗑️ Eliminando ficha: ${number} (${deviceId})`);
        card.remove();
        
        // También eliminar el marcador del mapa
        const marker = markers.get(deviceId);
        if (marker) {
            marker.remove();
            markers.delete(deviceId);
        }
    });
    
    // 2. Borrar todos los indicadores LED del header
    const indicatorsContainer = document.getElementById('competitorIndicators');
    if (indicatorsContainer) {
        const allIndicators = indicatorsContainer.querySelectorAll('.competitor-indicator');
        console.log(`🗑️ Eliminando ${allIndicators.length} indicadores LED del header...`);
        
        allIndicators.forEach(indicator => {
            const numberElement = indicator.querySelector('.indicator-number');
            const deviceId = indicator.id.replace('indicator-', '');
            const number = numberElement ? numberElement.textContent : 'N/A';
            
            console.log(`🗑️ Eliminando indicador LED: ${number} (${deviceId})`);
            indicator.remove();
        });
    }
    
    // 3. Limpiar arrays y variables
    connectedCompetitors = [];
    selectedDevice = null;
    
    // 4. Limpiar monitores de video
    for (let i = 1; i <= 4; i++) {
        const canvas = document.getElementById('videoCanvas' + i);
        if (canvas) {
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            
            const monitorInfo = document.getElementById('monitorInfo' + i);
            if (monitorInfo) {
                monitorInfo.textContent = 'Sin señal';
            }
        }
    }
    
    console.log('✅ Limpieza completa finalizada');
    addDebugEntry('Limpieza completa: todas las fichas e indicadores eliminados', 'warning');
}

// Función para verificar y corregir el estado actual
function checkAndFixCurrentState() {
    console.log('🔍 Verificando estado actual del sistema...');
    
    // Verificar fichas
    const allCards = document.querySelectorAll('.competitor-card');
    console.log(`📋 Fichas encontradas: ${allCards.length}`);
    
    allCards.forEach((card, index) => {
        const deviceId = card.getAttribute('data-device-id');
        const numberElement = card.querySelector('.competitor-number');
        const number = numberElement ? numberElement.textContent : 'N/A';
        console.log(`  ${index + 1}. Ficha: ${number} (${deviceId})`);
    });
    
    // Verificar indicadores del header
    const indicatorsContainer = document.getElementById('competitorIndicators');
    if (indicatorsContainer) {
        const allIndicators = indicatorsContainer.querySelectorAll('.competitor-indicator');
        console.log(`📊 Indicadores del header encontrados: ${allIndicators.length}`);
        
        allIndicators.forEach((indicator, index) => {
            const numberElement = indicator.querySelector('.indicator-number');
            const deviceId = indicator.id.replace('indicator-', '');
            const number = numberElement ? numberElement.textContent : 'N/A';
            console.log(`  ${index + 1}. Indicador: ${number} (${deviceId})`);
        });
    }
    
    // Verificar array de competidores conectados
    console.log(`👥 Competidores en array: ${connectedCompetitors.length}`);
    connectedCompetitors.forEach((comp, index) => {
        console.log(`  ${index + 1}. ${comp.number} (${comp.deviceId}) - ${comp.connected ? 'Conectado' : 'Desconectado'}`);
    });
    
    addDebugEntry('Estado del sistema verificado', 'info');
}

// ELIMINADA: Sincronización de estado real con llamadas a API
// Ahora el estado se maneja localmente sin llamadas al servidor
// function syncRealConnectionState() { ... }

// Función para forzar desconexión de todos los dispositivos
function forceDisconnectAll() {
    console.log('🔌 Forzando desconexión de todos los dispositivos...');
    
    // Marcar todos los dispositivos como desconectados
    const allCards = document.querySelectorAll('.competitor-card');
    allCards.forEach(card => {
        const deviceId = card.getAttribute('data-device-id');
        console.log(`🔌 Forzando desconexión de: ${deviceId}`);
        
        // Apagar LED de conexión
        updateDeviceLED(deviceId, 'connection', false);
        
        // Marcar ficha como desconectada
        card.classList.remove('connected');
        card.classList.add('disconnected');
        
        // Marcar indicador del header como desconectado
        markCompetitorDisconnected(deviceId);
    });
    
    // Limpiar array de competidores conectados
    connectedCompetitors.forEach(comp => {
        comp.connected = false;
    });
    
    console.log('✅ Todos los dispositivos marcados como desconectados');
    addDebugEntry('Todos los dispositivos forzados a desconectado', 'warning');
}

// ELIMINADA: Verificación de estado del servidor con llamadas a API
// Ahora el estado se maneja localmente
// function checkServerState() { ... }

// ELIMINADA: Verificación inmediata de desconexión con llamadas a API
// Ahora el estado se maneja localmente sin llamadas al servidor
// function checkDisconnectionNow() { ... }

// Función para probar colores de emergencia
function testEmergencyColors() {
    console.log('🧪 Probando colores de emergencia...');
    
    // Probar amarilla
    document.body.classList.remove('emergency-yellow', 'emergency-red');
    document.body.classList.add('emergency-yellow');
    addDebugEntry('🧪 Probando alerta AMARILLA (3 segundos)', 'warning');
    
    setTimeout(() => {
        document.body.classList.remove('emergency-yellow');
        document.body.classList.add('emergency-red');
        addDebugEntry('🧪 Probando alerta ROJA (3 segundos)', 'error');
        
        setTimeout(() => {
            document.body.classList.remove('emergency-red');
            addDebugEntry('✅ Prueba de colores completada', 'info');
        }, 3000);
    }, 3000);
}

// Función para limpiar memoria manualmente
function clearMemory() {
    console.log('🧹 Limpiando memoria manualmente...');
    
    // Forzar garbage collection si está disponible
    if (window.gc) {
        window.gc();
    }
    
    // Limpiar caché de imágenes
    if ('caches' in window) {
        caches.keys().then(names => {
            names.forEach(name => {
                caches.delete(name);
            });
        });
    }
    
    // Limpiar todos los canvas de video
    for (let i = 1; i <= 4; i++) {
        const canvas = document.getElementById('videoCanvas' + i);
        if (canvas) {
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
    }
    
    // Limpiar variables de video
    if (window.videoFrames) {
        window.videoFrames = [];
    }
    
    addDebugEntry('🧹 Memoria limpiada manualmente', 'success');
    console.log('✅ Memoria limpiada manualmente');
}

// Función para verificar y corregir LEDs del header
function checkHeaderLEDs() {
    console.log('🔍 Verificando estado de LEDs del header...');
    
    connectedCompetitors.forEach(competitor => {
        if (competitor.number) {
            const indicator = document.getElementById(`indicator-${competitor.number}`);
            if (indicator) {
                const ledElement = indicator.querySelector('.indicator-led');
                if (ledElement) {
                    const isConnected = ledElement.classList.contains('connected');
                    const shouldBeConnected = competitor.connected === true;
                    
                    console.log(`📱 Competidor ${competitor.number}: connected=${isConnected}, shouldBe=${shouldBeConnected}`);
                    
                    if (isConnected !== shouldBeConnected) {
                        console.log(`⚠️ Corrigiendo LED del header para competidor ${competitor.number}`);
                        if (shouldBeConnected) {
                            ledElement.classList.remove('disconnected');
                            ledElement.classList.add('connected');
                        } else {
                            ledElement.classList.remove('connected');
                            ledElement.classList.add('disconnected');
                        }
                    }
                }
            }
        }
    });
    
    console.log('✅ Verificación de LEDs del header completada');
}

// SISTEMA DE DETECCIÓN DE RECONEXIÓN AUTOMÁTICA - INTELIGENTE
let automaticCheckInterval = null; // Variable para controlar el intervalo

// Función para iniciar verificación automática (solo cuando hay desconexiones)
function startAutomaticConnectionCheck() {
    // Si ya hay un intervalo activo, no crear otro
    if (automaticCheckInterval) {
        console.log('🔄 Verificación automática ya activa');
        return;
    }
    
    console.log('🔄 Iniciando verificación automática de reconexión...');
    addDebugEntry('Iniciando verificación automática de reconexión', 'info');
    
    // Verificar cada 10 segundos cuando hay desconexiones
    automaticCheckInterval = setInterval(automaticConnectionCheck, 10000);
}

// Función para detener verificación automática (cuando todo está conectado)
function stopAutomaticConnectionCheck() {
    if (automaticCheckInterval) {
        console.log('🛑 Deteniendo verificación automática de reconexión...');
        clearInterval(automaticCheckInterval);
        automaticCheckInterval = null;
        addDebugEntry('Verificación automática detenida - Todo conectado', 'success');
    }
}

// Función para verificar reconexiones automáticamente
function automaticConnectionCheck() {
    // Solo verificar si el WebSocket del dashboard está conectado
    if (!window.websocket || window.websocket.readyState !== WebSocket.OPEN) {
        console.log('🔌 Dashboard WebSocket desconectado, intentando reconectar...');
        addDebugEntry('Dashboard WebSocket desconectado, reconectando...', 'warning');
        initializeSocket();
        return;
    }
    
    // Verificar dispositivos que parecen desconectados pero podrían estar reconectados
    const disconnectedCards = document.querySelectorAll('.competitor-card.disconnected');
    if (disconnectedCards.length > 0) {
        console.log(`🔍 Verificando ${disconnectedCards.length} dispositivos aparentemente desconectados...`);
        
        // Hacer una verificación rápida del estado real
        syncRealConnectionState();
    } else {
        // Si no hay dispositivos desconectados, detener la verificación automática
        console.log('✅ Todos los dispositivos conectados, deteniendo verificación automática');
        stopAutomaticConnectionCheck();
    }
}

// Función para verificar estados de conexión después del inicio
function verifyConnectionStates() {
    console.log('🔍 Verificando estados de conexión después del inicio...');
    
    // Verificar que todos los competidores en el Map tengan su tarjeta correspondiente
    competitors.forEach((competitor, deviceId) => {
        const card = document.querySelector(`[data-device-id="${deviceId}"]`);
        if (!card) {
            console.log(`⚠️ Competidor ${deviceId} en Map pero sin tarjeta, agregando...`);
            addDevice(competitor);
        }
        
        // Verificar estado de conexión
        if (competitor.connected === true) {
            updateDeviceLED(deviceId, 'connection', true);
            resetConnectionTimeout(deviceId);
        }
    });
    
    // Verificar que todas las tarjetas tengan su competidor correspondiente
    const cards = document.querySelectorAll('.competitor-card');
    cards.forEach(card => {
        const deviceId = card.getAttribute('data-device-id');
        if (deviceId && !competitors.has(deviceId)) {
            console.log(`⚠️ Tarjeta ${deviceId} sin competidor en Map, removiendo...`);
            card.remove();
        }
    });
}

// Función para sincronizar el estado real de conexión con el servidor
// DESHABILITADA - El estado debe venir por WebSocket, no por HTTP
async function syncRealConnectionState() {
    console.log('🔄 Sincronización HTTP deshabilitada - Estado por WebSocket');
    // El estado real debe venir por WebSocket, no por solicitudes HTTP
    // Los dispositivos envían su estado directamente al servidor
    // y el servidor lo reenvía al dashboard por WebSocket
    return;
}

// Función para limpiar estado del servidor
async function clearServerState() {
    console.log('🧹 Limpiando estado del servidor...');
    
    try {
        const response = await fetch('/api/clear-state', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            }
        });
        
        const result = await response.json();
        
        if (result.success) {
            console.log('✅ Estado del servidor limpiado');
            addDebugEntry('Estado del servidor limpiado', 'success');
            
            // También limpiar el dashboard
            forceDisconnectAll();
        } else {
            console.log('❌ Error limpiando estado del servidor');
            addDebugEntry('Error limpiando estado del servidor', 'error');
        }
    } catch (error) {
        console.error('❌ Error limpiando estado del servidor:', error);
        addDebugEntry('Error limpiando servidor: ' + error.message, 'error');
    }
}

// Función para forzar reconexión manual (para testing)
function forceReconnectDevice(deviceId) {
    console.log(`🔧 Forzando reconexión manual para ${deviceId}`);
    
    // Forzar activación de LED de conexión
    updateDeviceLED(deviceId, 'connection', true);
    
    // Forzar activación de la ficha
    const card = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
    if (card) {
        card.classList.remove('disconnected');
        card.classList.add('connected');
        console.log(`✅ Ficha forzada como conectada: ${deviceId}`);
    }
    
    // Reiniciar timeout
    resetConnectionTimeout(deviceId);
    
    addDebugEntry(`Reconexión manual forzada para ${deviceId}`, 'info');
}

// Función para obtener información detallada del servidor (COMENTADO - Debug container eliminado)
async function getServerDebugInfo() {
    console.log('🔍 Obteniendo información detallada del servidor...');
    
    try {
        const response = await fetch('/api/debug-state');
        const result = await response.json();
        
        console.log('📊 Información detallada del servidor:');
        console.log(`  - Total competidores: ${result.totalCompetitors}`);
        console.log(`  - Competidores conectados: ${result.connectedCompetitors}`);
        console.log(`  - Conexiones activas: ${result.activeConnections}`);
        console.log(`  - Heartbeats activos: ${result.heartbeats}`);
        
        if (result.competitors && result.competitors.length > 0) {
            console.log('  - Detalles de competidores:');
            result.competitors.forEach(comp => {
                console.log(`    📱 ${comp.deviceId} (${comp.name}):`);
                console.log(`      - Conectado: ${comp.connected}`);
                console.log(`      - wsClientId: ${comp.wsClientId}`);
                console.log(`      - Última vez: ${comp.lastSeen}`);
            });
        }
        
        // addDebugEntry('Información detallada del servidor obtenida', 'info');
    } catch (error) {
        console.error('❌ Error obteniendo información del servidor:', error);
        // addDebugEntry('Error obteniendo info del servidor: ' + error.message, 'error');
    }
}



// Generar indicadores LED para competidores
function generateCompetitorIndicators() {
    const indicatorsContainer = document.getElementById('competitorIndicators');
    if (!indicatorsContainer) return;
    
    // NO limpiar los indicadores existentes al inicializar
    // Los indicadores permanecen hasta que se eliminen manualmente con la X
    console.log('📊 Indicadores LED inicializados (manteniendo existentes)');
}

// Agregar competidor conectado al indicador
function addConnectedCompetitor(device) {
    const indicatorsContainer = document.getElementById('competitorIndicators');
    if (!indicatorsContainer) return;
    
    const deviceId = device.deviceId || device.id;
    const competitorNumber = parseInt(device.number);
    
    // Verificar si ya existe el indicador por número de competidor (no por deviceId)
    const allIndicators = indicatorsContainer.querySelectorAll('.competitor-indicator');
    let existingIndicator = null;
    
    for (let indicator of allIndicators) {
        const numberElement = indicator.querySelector('.indicator-number');
        if (numberElement && numberElement.textContent === competitorNumber.toString().padStart(3, '0')) {
            existingIndicator = indicator;
            break;
        }
    }
    
    if (existingIndicator) {
        // Si ya existe el indicador, solo encender la luz (reconexión)
        const ledElement = existingIndicator.querySelector('.indicator-led');
        if (ledElement) {
            ledElement.classList.add('connected');
            ledElement.classList.remove('disconnected');
        }
        
        // Actualizar el deviceId en el indicador existente
        existingIndicator.id = `indicator-${deviceId}`;
        existingIndicator.querySelector('.indicator-close').setAttribute('onclick', `removeCompetitor('${deviceId}')`);
        
        // Actualizar en el array
        const existingCompetitor = connectedCompetitors.find(c => c.number === competitorNumber);
        if (existingCompetitor) {
            existingCompetitor.deviceId = deviceId;
            existingCompetitor.connected = true;
        } else {
            connectedCompetitors.push({
                deviceId: deviceId,
                number: competitorNumber,
                name: device.name,
                connected: true
            });
        }
        
        // NO ACTUALIZAR HEADER AQUÍ - Se maneja por eventos específicos
        
        console.log(`🔄 Competidor ${competitorNumber} reconectado (indicador existente)`);
        return;
    }
    
    // Agregar al array de competidores conectados
    connectedCompetitors.push({
        deviceId: deviceId,
        number: competitorNumber,
        name: device.name,
        connected: true
    });
    
    // Crear el indicador (solo si no existe)
    const indicator = document.createElement('div');
    indicator.className = 'competitor-indicator';
    indicator.id = `indicator-${deviceId}`;
    
    indicator.innerHTML = `
        <div class="indicator-led connected" id="led-${deviceId}"></div>
        <div class="indicator-close" onclick="removeCompetitor('${deviceId}')">×</div>
        <div class="indicator-number">${competitorNumber ? competitorNumber.toString().padStart(3, '0') : '000'}</div>
    `;
    
    // Insertar al final (derecha)
    indicatorsContainer.appendChild(indicator);
    
    console.log(`✅ Competidor ${competitorNumber} agregado al indicador (nuevo)`);
}

// Remover competidor del indicador (eliminación manual con X)
function removeCompetitor(deviceId) {
    // Verificar autenticación
    if (!authenticateWithKey()) {
        return;
    }
    const indicator = document.getElementById(`indicator-${deviceId}`);
    if (indicator) {
        // Obtener el número del competidor antes de eliminar el indicador
        const numberElement = indicator.querySelector('.indicator-number');
        const competitorNumber = numberElement ? numberElement.textContent : null;
        
        // Eliminar completamente el indicador del DOM
        indicator.remove();
        
        // Remover del array de competidores conectados
        connectedCompetitors = connectedCompetitors.filter(c => c.deviceId !== deviceId);
        
        // Eliminar completamente la ficha correspondiente
        let card = document.querySelector(`[data-device-id="${deviceId}"]`);
        
        // Si no se encuentra por deviceId, buscar por número de competidor
        if (!card && competitorNumber) {
            const allCards = document.querySelectorAll('.competitor-card');
            for (let c of allCards) {
                const numberEl = c.querySelector('.competitor-number');
                if (numberEl && numberEl.textContent === competitorNumber) {
                    card = c;
                    break;
                }
            }
        }
        
        if (card) {
            // Eliminar completamente la ficha
            card.remove();
            console.log(`✅ Ficha eliminada para competidor ${deviceId} (número: ${competitorNumber})`);
        }
        
        // También eliminar el marcador del mapa
        const marker = markers.get(deviceId);
        if (marker) {
            marker.remove();
            markers.delete(deviceId);
            console.log(`🗺️ Marcador eliminado para competidor ${deviceId}`);
        }
        
        console.log(`❌ Competidor eliminado manualmente del indicador: ${deviceId} (número: ${competitorNumber})`);
        addDebugEntry(`Competidor ${deviceId} (número: ${competitorNumber}) eliminado manualmente`, 'warning');
    }
}

// Marcar competidor como desconectado (apagar la luz y cambiar borde del marcador)
function markCompetitorDisconnected(deviceId) {
    console.log(`🔍 Buscando indicador para desconectar: ${deviceId}`);
    
    // ACTUALIZAR HEADER BASADO EN ESTADO DE TARJETA (desconectado)
    updateHeaderBasedOnCardStatus(deviceId);
    
    // Buscar el competidor en el array para obtener su número
    const competitor = connectedCompetitors.find(c => c.deviceId === deviceId);
    if (competitor && competitor.number) {
        const competitorNumber = competitor.number;
        console.log(`📱 Encontrado competidor ${deviceId} con número: ${competitorNumber}`);
        
        // Buscar el indicador por deviceId (ya que se actualiza al conectar)
        let indicator = document.getElementById(`indicator-${deviceId}`);
        
        // Si no se encuentra por deviceId, buscar por número
        if (!indicator) {
            const allIndicators = document.querySelectorAll('.competitor-indicator');
            for (let ind of allIndicators) {
                const numberElement = ind.querySelector('.indicator-number');
                if (numberElement && numberElement.textContent === competitorNumber.toString().padStart(3, '0')) {
                    indicator = ind;
                    break;
                }
            }
        }
        
        if (indicator) {
            const ledElement = indicator.querySelector('.indicator-led');
            if (ledElement) {
                ledElement.classList.remove('connected');
                ledElement.classList.add('disconnected');
                console.log(`✅ LED del header apagado para competidor ${competitorNumber}`);
            }
            
            // Actualizar el estado en el array
            competitor.connected = false;
            
            console.log(`⚠️ Competidor marcado como desconectado: ${deviceId} (número: ${competitorNumber})`);
        } else {
            console.log(`❌ No se encontró indicador para competidor ${deviceId} (número: ${competitorNumber})`);
        }
    } else {
        console.log(`❌ No se encontró competidor con deviceId: ${deviceId}`);
        
        // Intentar buscar por deviceId como fallback
        const indicator = document.getElementById(`indicator-${deviceId}`);
        if (indicator) {
            const ledElement = indicator.querySelector('.indicator-led');
            if (ledElement) {
                ledElement.classList.remove('connected');
                ledElement.classList.add('disconnected');
                console.log(`✅ LED del header apagado (fallback) para: ${deviceId}`);
            }
        }
    }
}

// Función para actualizar el estado de conexión del marcador en el mapa
function updateMarkerConnectionStatus(deviceId, isConnected) {
    const marker = markers.get(deviceId);
    if (!marker) return;
    
    // Obtener el elemento del círculo del marcador
    const circleElement = marker.getElement();
    if (!circleElement) return;
    
    // Buscar el elemento custom-marker dentro del contenedor
    const customMarker = circleElement.querySelector('.custom-marker');
    if (!customMarker) return;
    
    // USAR FUNCIÓN UNIFICADA
    if (isConnected) {
        updateCompetitorStatus(deviceId, 'moving'); // Reconectado = en movimiento
    } else {
        updateCompetitorStatus(deviceId, 'disconnected'); // Desconectado = gris
    }
}

// ELIMINADA: Sincronización de LEDs del header con llamadas a API
// Ahora los LEDs del header son espejo directo del estado de las fichas
// function syncHeaderLEDsWithConnectionState() { ... }

// ELIMINADA: Sincronización de fichas con llamadas a API
// Ahora el estado se maneja localmente sin llamadas al servidor
// function syncCompetitorCardsWithConnectionState(competitors) { ... }

// Función de prueba para verificar el sistema de LEDs del header
function testHeaderLEDs() {
    console.log('🧪 Probando sistema de LEDs del header...');
    
    // Simular conexión de un competidor
    const testDevice = {
        deviceId: 'test-device-001',
        number: 15,
        name: 'Test Competitor',
        connected: true
    };
    
    addConnectedCompetitor(testDevice);
    
    // Simular desconexión después de 3 segundos
    setTimeout(() => {
        console.log('🧪 Simulando desconexión...');
        markCompetitorDisconnected('test-device-001');
    }, 3000);
    
    // Simular reconexión después de 6 segundos
    setTimeout(() => {
        console.log('🧪 Simulando reconexión...');
        addConnectedCompetitor(testDevice);
    }, 6000);
}

// Cargar números de competidores desde la base de datos
function loadCompetitorNumbers() {
    // Por ahora, simular datos de la base de datos
    // En el futuro, esto vendrá del dashboard del backend
    const competitorData = [
        { position: 1, number: 15 },
        { position: 2, number: 23 },
        { position: 3, number: 7 },
        { position: 4, number: 42 },
        { position: 5, number: 11 },
        // ... más datos vendrán del backend
    ];
    
    // Esta función se mantiene para futuras implementaciones del backend
    console.log('📊 Datos de competidores cargados:', competitorData.length);
}

// Filtrar competidores por número
function filterCompetitors() {
    const searchTerm = document.getElementById('competitorSearch').value.toLowerCase();
    const competitorCards = document.querySelectorAll('.competitor-card');
    
    competitorCards.forEach(card => {
        const numberElement = card.querySelector('.competitor-number');
        const nameElement = card.querySelector('.competitor-name');
        
        if (numberElement && nameElement) {
            const number = numberElement.textContent.toLowerCase();
            const name = nameElement.textContent.toLowerCase();
            
            if (number.includes(searchTerm) || name.includes(searchTerm)) {
                card.style.display = 'block';
            } else {
                card.style.display = 'none';
            }
        }
    });
}

// Scroll automático al competidor buscado
function scrollToCompetitor() {
    const searchTerm = document.getElementById('competitorSearch').value.toLowerCase();
    const competitorCards = document.querySelectorAll('.competitor-card');

    for (let card of competitorCards) {
        const numberElement = card.querySelector('.competitor-number');
        const nameElement = card.querySelector('.competitor-name');

        if (numberElement && nameElement) {
            const number = numberElement.textContent.toLowerCase();
            const name = nameElement.textContent.toLowerCase();

            if (number.includes(searchTerm) || name.includes(searchTerm)) {
                // Scroll suave al competidor encontrado
                card.scrollIntoView({
                    behavior: 'smooth',
                    block: 'center'
                });

                // Resaltar temporalmente la tarjeta
                card.style.backgroundColor = 'rgba(66, 153, 225, 0.3)';
                setTimeout(() => {
                    card.style.backgroundColor = '';
                }, 2000);

                addDebugEntry(`Competidor encontrado: ${numberElement.textContent}`, 'success');
                break;
            }
        }
    }
}

// Scroll a la ficha específica del competidor por deviceId
function scrollToCompetitorCard(deviceId) {
    console.log('📜 Haciendo scroll a ficha del competidor:', deviceId);
    
    // Buscar la ficha del competidor por deviceId
    const competitorCard = document.querySelector(`[data-device-id="${deviceId}"]`);
    const competitorsList = document.querySelector('.competitors-list');
    
    if (competitorCard && competitorsList) {
        // Calcular la posición del elemento dentro del contenedor
        const containerRect = competitorsList.getBoundingClientRect();
        const cardRect = competitorCard.getBoundingClientRect();
        
        // Calcular el offset necesario para centrar la tarjeta
        const cardTop = cardRect.top - containerRect.top;
        const cardHeight = cardRect.height;
        const containerHeight = containerRect.height;
        const scrollOffset = cardTop - (containerHeight / 2) + (cardHeight / 2);
        
        // Hacer scroll suave dentro del contenedor
        const currentScrollTop = competitorsList.scrollTop;
        const targetScrollTop = currentScrollTop + scrollOffset;
        
        // Animación suave de scroll
        const startTime = performance.now();
        const duration = 500; // 500ms para la animación
        
        function animateScroll(currentTime) {
            const elapsed = currentTime - startTime;
            const progress = Math.min(elapsed / duration, 1);
            
            // Función de easing (suavizado)
            const easeOutCubic = 1 - Math.pow(1 - progress, 3);
            
            competitorsList.scrollTop = currentScrollTop + (scrollOffset * easeOutCubic);
            
            if (progress < 1) {
                requestAnimationFrame(animateScroll);
            }
        }
        
        requestAnimationFrame(animateScroll);

        // Resaltar temporalmente la tarjeta
        competitorCard.style.backgroundColor = 'rgba(66, 153, 225, 0.3)';
        setTimeout(() => {
            competitorCard.style.backgroundColor = '';
        }, 2000);

        console.log('✅ Scroll completado a ficha del competidor:', deviceId);
        addDebugEntry(`Scroll a ficha del competidor: ${deviceId}`, 'success');
    } else {
        console.warn('⚠️ No se encontró ficha del competidor o contenedor para:', deviceId);
        addDebugEntry(`No se encontró ficha del competidor: ${deviceId}`, 'warning');
    }
}

// Variable para evitar llamadas simultáneas
let isUpdatingCompetitorStates = false;

// ELIMINADA: Actualización de estado de conexión con llamadas a API
// Ahora el estado se maneja localmente sin llamadas al servidor
// function updateAllCompetitorConnectionStates() { ... }

// ===== SISTEMA DE PERSISTENCIA DE MENSAJES =====

// Cargar mensajes guardados del servidor
async function loadSavedMessages() {
    try {
        console.log('📂 Cargando mensajes guardados...');
        const response = await fetch('/api/saved-messages');
        const messages = await response.json();
        
        savedMessages = messages;
        console.log(`📂 Cargados ${messages.emergencies.length} emergencias y ${messages.alerts.length} alertas guardadas`);
        
        // Restaurar indicadores de emergencia
        messages.emergencies.forEach(emergency => {
            if (!window.activeEmergencies) {
                window.activeEmergencies = new Map();
            }
            
            let competitorEmergencies = window.activeEmergencies.get(emergency.competitorNumber);
            if (!competitorEmergencies) {
                competitorEmergencies = [];
            }
            
            // Usar timestamp + filename como ID único
            if (!emergency.emergencyId) {
                emergency.emergencyId = emergency.timestamp + '_' + (emergency.filename || Date.now());
            }
            
            competitorEmergencies.push(emergency);
            window.activeEmergencies.set(emergency.competitorNumber, competitorEmergencies);
            
            // Crear indicador en el header
            createEmergencyHeaderIndicator(emergency);
        });
        
        // Restaurar indicadores de alerta
        messages.alerts.forEach(alert => {
            if (!window.activeAlerts) {
                window.activeAlerts = new Map();
            }
            
            let competitorAlerts = window.activeAlerts.get(alert.competitorNumber);
            if (!competitorAlerts) {
                competitorAlerts = [];
            }
            
            // Usar timestamp + filename como ID único
            if (!alert.alertId) {
                alert.alertId = alert.timestamp + '_' + (alert.filename || Date.now());
            }
            
            competitorAlerts.push(alert);
            window.activeAlerts.set(alert.competitorNumber, competitorAlerts);
            
            // Crear indicador en el header
            createAlertHeaderIndicator(alert);
        });
        
        console.log('✅ Mensajes guardados restaurados correctamente');
        
    } catch (error) {
        console.error('❌ Error cargando mensajes guardados:', error);
    }
}

// Eliminar mensaje guardado del servidor
async function deleteSavedMessage(filename) {
    try {
        const response = await fetch(`/api/saved-messages/${filename}`, {
            method: 'DELETE'
        });
        
        if (response.ok) {
            console.log(`🗑️ Mensaje eliminado: ${filename}`);
            return true;
        } else {
            console.error(`❌ Error eliminando mensaje: ${filename}`);
            return false;
        }
    } catch (error) {
        console.error('❌ Error eliminando mensaje:', error);
        return false;
    }
}

// Función de autenticación con clave
function authenticateWithKey(requiredKey = null) {
    const userKey = prompt('🔐 Ingrese la clave de seguridad para esta acción:');
    
    // Si no se especifica clave requerida, usar la clave de emergencia del sistema
    const keyToCheck = requiredKey || systemKeys.emergency;
    
    if (userKey === keyToCheck) {
        return true;
    } else {
        alert('❌ Clave incorrecta. Acción cancelada.');
        return false;
    }
}

// Función para remover emergencia solo del dashboard (no eliminar archivo)
function removeEmergencyFromDashboard(competitorNumber, emergencyId) {
    // Verificar autenticación
    if (!authenticateWithKey()) {
        return;
    }
    try {
        // Remover del estado local
        const competitorEmergencies = window.activeEmergencies.get(competitorNumber);
        if (competitorEmergencies) {
            const updatedEmergencies = competitorEmergencies.filter(e => e.emergencyId !== emergencyId);
            
            if (updatedEmergencies.length === 0) {
                // Si no quedan emergencias, eliminar del Map
                window.activeEmergencies.delete(competitorNumber);
                
                // Eliminar contenedor completo
                const container = document.querySelector(`[data-emergency-container="${competitorNumber}"]`);
                if (container) {
                    container.remove();
                }
            } else {
                // Actualizar el Map con las emergencias restantes
                window.activeEmergencies.set(competitorNumber, updatedEmergencies);
                
                // Remover solo el indicador específico
                const indicator = document.querySelector(`[data-emergency-id="${emergencyId}"]`);
                if (indicator) {
                    indicator.remove();
                }
                
                // Renumerar los indicadores restantes
                const container = document.querySelector(`[data-emergency-container="${competitorNumber}"]`);
                if (container) {
                    const indicators = container.querySelectorAll('.emergency-header-indicator');
                    indicators.forEach((ind, index) => {
                        const sequenceNumber = ind.querySelector('.emergency-sequence-number');
                        if (sequenceNumber) {
                            sequenceNumber.textContent = index + 1;
                        }
                    });
                }
            }
        }
        
        console.log(`✅ Emergencia ${emergencyId} removida del dashboard (archivo preservado)`);
        
    } catch (error) {
        console.error(`❌ Error removiendo emergencia del dashboard:`, error);
    }
}

// Función para remover alerta solo del dashboard (no eliminar archivo)
function removeAlertFromDashboard(competitorNumber, alertId) {
    // Verificar autenticación
    if (!authenticateWithKey()) {
        return;
    }
    try {
        // Remover del estado local
        const competitorAlerts = window.activeAlerts.get(competitorNumber);
        if (competitorAlerts) {
            const updatedAlerts = competitorAlerts.filter(a => a.alertId !== alertId);
            
            if (updatedAlerts.length === 0) {
                // Si no quedan alertas, eliminar del Map
                window.activeAlerts.delete(competitorNumber);
                
                // Eliminar contenedor completo
                const container = document.querySelector(`[data-alert-container="${competitorNumber}"]`);
                if (container) {
                    container.remove();
                }
            } else {
                // Actualizar el Map con las alertas restantes
                window.activeAlerts.set(competitorNumber, updatedAlerts);
                
                // Remover solo el indicador específico
                const indicator = document.querySelector(`[data-alert-id="${alertId}"]`);
                if (indicator) {
                    indicator.remove();
                }
                
                // Renumerar los indicadores restantes
                const container = document.querySelector(`[data-alert-container="${competitorNumber}"]`);
                if (container) {
                    const indicators = container.querySelectorAll('.alert-header-indicator');
                    indicators.forEach((ind, index) => {
                        const sequenceNumber = ind.querySelector('.alert-sequence-number');
                        if (sequenceNumber) {
                            sequenceNumber.textContent = index + 1;
                        }
                    });
                }
            }
        }
        
        console.log(`✅ Alerta ${alertId} removida del dashboard (archivo preservado)`);
        
    } catch (error) {
        console.error(`❌ Error removiendo alerta del dashboard:`, error);
    }
}

// Función para eliminar todas las emergencias de un competidor (con código)
async function deleteAllCompetitorEmergencies(competitorNumber) {
    try {
        const competitorEmergencies = window.activeEmergencies.get(competitorNumber);
        if (competitorEmergencies) {
            // Eliminar archivos del servidor
            for (const emergency of competitorEmergencies) {
                if (emergency.filename) {
                    await deleteSavedMessage(emergency.filename);
                }
            }
            
            // Eliminar del estado local
            window.activeEmergencies.delete(competitorNumber);
            
            // Eliminar contenedor del header
            const container = document.querySelector(`[data-emergency-container="${competitorNumber}"]`);
            if (container) {
                container.remove();
            }
            
            console.log(`✅ Todas las emergencias del competidor ${competitorNumber} eliminadas completamente`);
        }
    } catch (error) {
        console.error(`❌ Error eliminando emergencias del competidor ${competitorNumber}:`, error);
    }
}

// Función para eliminar todas las alertas de un competidor (con código)
async function deleteAllCompetitorAlerts(competitorNumber) {
    try {
        const competitorAlerts = window.activeAlerts.get(competitorNumber);
        if (competitorAlerts) {
            // Eliminar archivos del servidor
            for (const alert of competitorAlerts) {
                if (alert.filename) {
                    await deleteSavedMessage(alert.filename);
                }
            }
            
            // Eliminar del estado local
            window.activeAlerts.delete(competitorNumber);
            
            // Eliminar contenedor del header
            const container = document.querySelector(`[data-alert-container="${competitorNumber}"]`);
            if (container) {
                container.remove();
            }
            
            console.log(`✅ Todas las alertas del competidor ${competitorNumber} eliminadas completamente`);
        }
    } catch (error) {
        console.error(`❌ Error eliminando alertas del competidor ${competitorNumber}:`, error);
    }
}

// Función para calcular y mostrar FPS en tiempo real
function updateFPS(monitorId) {
    const now = performance.now();
    const lastTime = lastFrameTimes.get(monitorId) || now;
    const deltaTime = now - lastTime;
    
    // Throttling: solo procesar cada 2 frames para mejorar rendimiento
    let currentFrameCount = fpsCounters.get(monitorId) || 0;
    if (currentFrameCount % 2 !== 0) {
        fpsCounters.set(monitorId, currentFrameCount + 1);
        return;
    }
    
    // Actualizar contador de frames
    let frameCount = currentFrameCount;
    frameCount++;
    fpsCounters.set(monitorId, frameCount);
    
    // Calcular FPS cada segundo
    if (!fpsTimers.get(monitorId)) {
        fpsTimers.set(monitorId, now);
    }
    
    const timeSinceLastFPS = now - fpsTimers.get(monitorId);
    if (timeSinceLastFPS >= 1000) { // Cada segundo
        const fps = Math.round((frameCount / timeSinceLastFPS) * 1000);
        
                    // Logging optimizado para Google Cloud
            console.log(`📊 Monitor ${monitorId}: ${fps} FPS`);
        
        // Resetear contadores
        fpsCounters.set(monitorId, 0);
        fpsTimers.set(monitorId, now);
    }
    
    lastFrameTimes.set(monitorId, now);
} 

// Función para mostrar el estado actual de todos los monitores (útil para debugging)
function showMonitorStatus() {
    console.log('📺 Estado actual de monitores:');
    console.log('========================');
    
    for (let i = 1; i <= 4; i++) {
        const deviceId = activeMonitors.get(i);
        if (deviceId) {
            const competitor = competitors.get(deviceId);
            const deviceName = competitor?.name || competitor?.pilotName || `Dispositivo ${deviceId.substring(0, 8)}`;
            const deviceNumber = competitor?.number || competitor?.competitorNumber || 'N/A';
            const cameraActive = competitor?.cameraActive ? '🟢 ON' : '🔴 OFF';
            
            console.log(`Monitor ${i}: ${deviceName} (Nº ${deviceNumber}) - Cámara: ${cameraActive}`);
        } else {
            console.log(`Monitor ${i}: Libre`);
        }
    }
    console.log('========================');
}

// ===== FUNCIONES DE CONTROL DE MONITORES =====

// Función de doble acción: apagar cámara o seleccionar monitor
function toggleMonitorAction(monitorId) {
    console.log(`🎯 Acción en monitor ${monitorId}`);
    
    const deviceId = activeMonitors.get(monitorId);
    
    if (deviceId) {
        // Monitor tiene video - APAGAR CÁMARA
        console.log(`📹 Apagando cámara del dispositivo ${deviceId} en monitor ${monitorId}`);
        
        console.log(`🔍 Estado antes de apagar: Monitor ${monitorId}, Device: ${deviceId}, Active: ${activeMonitors.has(monitorId)}`);
        
        // Usar la misma función que el botón del número de la ficha
        toggleRemoteCamera(deviceId);
        
        // Limpiar monitor inmediatamente para feedback visual rápido
        clearMonitor(monitorId);
        
        // Verificar que se limpió correctamente
        console.log(`🔍 Estado después de limpiar: Monitor ${monitorId}, Active: ${activeMonitors.has(monitorId)}`);
        
        // Actualizar estado visual de los botones inmediatamente
        updateMonitorButtonStates();
        
        // Mostrar mensaje específico del monitor
        // showMessage(`Apagando cámara del dispositivo en Monitor ${monitorId}`, 'info');
    } else {
        // Monitor libre - SELECCIONAR PARA PRÓXIMO VIDEO
        console.log(`🎯 Seleccionando monitor ${monitorId} para próximo video`);
        
        // Verificar si hay un dispositivo seleccionado
        if (selectedDevice) {
            console.log(`🎯 Dispositivo seleccionado: ${selectedDevice}`);
            
            // Obtener información del competidor seleccionado
            const competitor = competitors.get(selectedDevice);
            if (competitor) {
                console.log(`🎯 Competidor seleccionado:`, competitor);
                
                // Enviar solicitud de video al servidor con información del competidor
                if (window.raceWebSocket && window.raceWebSocket.readyState === WebSocket.OPEN) {
                    const request = {
                        type: 'request_video_for_monitor',
                        data: {
                            deviceId: selectedDevice,
                            monitorId: monitorId,
                            competitorInfo: {
                                number: competitor.number,
                                name: competitor.name,
                                category: competitor.category
                            },
                            timestamp: Date.now()
                        }
                    };
                    
                    window.raceWebSocket.send(JSON.stringify(request));
                    console.log(`📤 Solicitud de video enviada para monitor ${monitorId}:`, request);
                    
                    // Actualizar información del competidor en el monitor inmediatamente
                    const competitorInfo = document.getElementById('competitorInfo' + monitorId);
                    if (competitorInfo) {
                        console.log(`🔍 Actualizando competitorInfo para monitor ${monitorId}`);
                        console.log(`🔍 Competitor data:`, competitor);
                        
                        const categoryAbbr = getCategoryAbbreviation(competitor.category);
                        console.log(`🔍 Category abbreviation: ${competitor.category} -> ${categoryAbbr}`);
                        
                        const htmlContent = `
                            <div class="competitor-number">${competitor.number || 'N/A'}</div>
                            <div class="competitor-name">${competitor.name || 'N/A'}</div>
                            <div class="competitor-category">${categoryAbbr}</div>
                        `;
                        
                        console.log(`🔍 HTML content:`, htmlContent);
                        competitorInfo.innerHTML = htmlContent;
                        console.log(`✅ Información del competidor actualizada en monitor ${monitorId}: ${competitor.number} - ${competitor.name} (${categoryAbbr})`);
                    } else {
                        console.error(`❌ No se encontró elemento competitorInfo${monitorId}`);
                    }
                } else {
                    console.error('❌ WebSocket no disponible para enviar solicitud de video');
                }
            } else {
                console.warn('⚠️ No se encontró información del competidor seleccionado');
            }
        } else {
            console.log(`🎯 No hay dispositivo seleccionado, monitor ${monitorId} en espera`);
        }
        
        // Remover selección anterior de este monitor
        if (selectedMonitorsForNext.has(monitorId)) {
            const prevMonitor = document.getElementById('monitor' + monitorId);
            if (prevMonitor) {
                prevMonitor.classList.remove('selected-for-next');
            }
            
            const prevBtn = document.querySelector(`#monitor${monitorId} .btn-monitor-select`);
            if (prevBtn) {
                prevBtn.classList.remove('selected');
            }
        }
        
        // Seleccionar este monitor para el próximo video que llegue
        selectedMonitorsForNext.set(monitorId, selectedDevice); // Ahora guardamos el deviceId seleccionado
        
        const monitor = document.getElementById('monitor' + monitorId);
        if (monitor) {
            monitor.classList.add('selected-for-next');
        }
        
        // showMessage(`Monitor ${monitorId} seleccionado para próximo video`, 'success');
        console.log(`✅ Monitor ${monitorId} seleccionado para próximo video`);
        
        // Actualizar estado visual de los botones
        updateMonitorButtonStates();
    }
}

// Limpiar monitor (pantalla negra)
function clearMonitor(monitorId) {
    console.log(`🧹 Limpiando monitor ${monitorId}`);
    
    // Limpiar canvas
    const canvas = document.getElementById('videoCanvas' + monitorId);
    if (canvas) {
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    
    // Limpiar decoders de forma asíncrona para no bloquear la UI
    setTimeout(() => {
        if (h264Decoders.has(monitorId)) {
            const decoder = h264Decoders.get(monitorId);
            if (decoder && decoder.destroy) {
                decoder.destroy();
            }
            h264Decoders.delete(monitorId);
        }
        
        if (webCodecsDecoders.has(monitorId)) {
            const decoder = webCodecsDecoders.get(monitorId);
            if (decoder && decoder.destroy) {
                decoder.destroy();
            }
            webCodecsDecoders.delete(monitorId);
        }
    }, 0);
    
    // Limpiar buffers
    videoBuffers.delete(monitorId);
    
    // Remover dispositivo del monitor
    const deviceId = activeMonitors.get(monitorId);
    if (deviceId) {
        activeMonitors.delete(monitorId);
        console.log(`✅ Monitor ${monitorId} liberado del dispositivo: ${deviceId}`);
    } else {
        console.log(`🔍 Monitor ${monitorId} ya estaba libre`);
    }
    
    // Limpiar selección de este monitor
    selectedMonitorsForNext.delete(monitorId);
    
    // Desactivar monitor
    const monitor = document.getElementById('monitor' + monitorId);
    if (monitor) {
        monitor.classList.remove('active');
        monitor.classList.remove('selected-for-next');
    }
    
    // Actualizar información del monitor
    const speedInfo = document.getElementById('speedInfo' + monitorId);
    if (speedInfo) {
        speedInfo.textContent = '0 km/h';
    }
    
    // Limpiar información del competidor
    const competitorInfo = document.getElementById('competitorInfo' + monitorId);
    if (competitorInfo) {
        competitorInfo.innerHTML = `
            <div class="competitor-number">Sin</div>
            <div class="competitor-name">asignar</div>
            <div class="competitor-category">N/A</div>
        `;
    }
    
    // Resetear contadores
    frameCounters.delete(monitorId);
    fpsCounters.delete(monitorId);
    lastFrameTimes.delete(monitorId);
    fpsTimers.delete(monitorId);
    
    // Actualizar estado visual de los botones
    updateMonitorButtonStates();
    
    // Verificar que el monitor esté completamente limpio
    console.log(`🔍 Verificación final - Monitor ${monitorId}:`, {
        activeMonitors: activeMonitors.has(monitorId),
        selectedMonitors: selectedMonitorsForNext.has(monitorId),
        h264Decoders: h264Decoders.has(monitorId),
        webCodecsDecoders: webCodecsDecoders.has(monitorId)
    });
    
            // showMessage(`Monitor ${monitorId} limpiado`, 'success');
    console.log(`✅ Monitor ${monitorId} limpiado completamente`);
}

// Función para actualizar el estado visual de los botones de monitor
function updateMonitorButtonStates() {
    for (let i = 1; i <= 4; i++) {
        const btn = document.querySelector(`#monitor-btn-${i}`);
        if (btn) {
            const deviceId = activeMonitors.get(i);
            
            // Asegurar que el botón siempre esté visible
            btn.style.display = 'flex';
            btn.style.visibility = 'visible';
            btn.style.opacity = '1';
            btn.style.zIndex = '9999';
            
            if (deviceId) {
                // Monitor tiene video - mostrar como "apagar cámara"
                btn.classList.add('has-video');
                btn.classList.remove('selected');
                btn.title = 'Apagar Cámara del Dispositivo';
                btn.innerHTML = '<i class="fas fa-video-slash"></i>';
            } else if (selectedMonitorsForNext.has(i)) {
                // Monitor seleccionado para próximo video
                btn.classList.add('selected');
                btn.classList.remove('has-video');
                btn.title = 'Monitor Seleccionado para Próximo Video';
                btn.innerHTML = '<i class="fas fa-hand-pointer"></i>';
            } else {
                // Monitor libre
                btn.classList.remove('has-video', 'selected');
                btn.title = 'Seleccionar para Próximo Video';
                btn.innerHTML = '<i class="fas fa-hand-pointer"></i>';
            }
        }
    }
} 

// === SISTEMA DE WAYPOINTS GPS ===

// Variables globales para waypoints
let startWaypoint = null;
let finishWaypoint = null;

// Función para cargar archivo GPX de partida
function setStartWaypoint() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.gpx';
    input.onchange = function(e) {
        const file = e.target.files[0];
        if (file) {
            // Leer el contenido del archivo GPX
            const reader = new FileReader();
            reader.onload = function(e) {
                const gpxContent = e.target.result;
                
                // Guardar en localStorage
                localStorage.setItem('startWaypointGPX', gpxContent);
                localStorage.setItem('startWaypointFileName', file.name);
                
                // Agregar marcador al mapa
                updateWaypointMarker('start', gpxContent);
                
                // Subir al servidor
                const formData = new FormData();
                formData.append('start', file);
                formData.append('type', 'start');
                
                fetch('/api/upload-waypoint', {
                    method: 'POST',
                    body: formData
                })
                .then(response => response.json())
                .then(data => {
                    if (data.success) {
                        console.log('🏁 Archivo GPX de partida guardado en servidor:', file.name);
                        showMessage(`Archivo GPX de partida guardado: ${file.name}`, 'success');
                    } else {
                        showMessage('Error al guardar archivo GPX de partida', 'error');
                    }
                })
                .catch(error => {
                    console.error('Error:', error);
                    showMessage('Error al guardar archivo GPX de partida', 'error');
                });
            };
            reader.readAsText(file);
        }
    };
    input.click();
}

// Función para cargar archivo GPX de meta
function setFinishWaypoint() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.gpx';
    input.onchange = function(e) {
        const file = e.target.files[0];
        if (file) {
            // Leer el contenido del archivo GPX
            const reader = new FileReader();
            reader.onload = function(e) {
                const gpxContent = e.target.result;
                
                // Guardar en localStorage
                localStorage.setItem('finishWaypointGPX', gpxContent);
                localStorage.setItem('finishWaypointFileName', file.name);
                
                // Agregar marcador al mapa
                updateWaypointMarker('finish', gpxContent);
                
                // Subir al servidor
                const formData = new FormData();
                formData.append('finish', file);
                formData.append('type', 'finish');
                
                fetch('/api/upload-waypoint', {
                    method: 'POST',
                    body: formData
                })
                .then(response => response.json())
                .then(data => {
                    if (data.success) {
                        console.log('🎯 Archivo GPX de meta guardado en servidor:', file.name);
                        showMessage(`Archivo GPX de meta guardado: ${file.name}`, 'success');
                    } else {
                        showMessage('Error al guardar archivo GPX de meta', 'error');
                    }
                })
                .catch(error => {
                    console.error('Error:', error);
                    showMessage('Error al guardar archivo GPX de meta', 'error');
                });
            };
            reader.readAsText(file);
        }
    };
    input.click();
}



// Función para extraer coordenadas de archivo GPX
function extractCoordinatesFromGPX(gpxContent) {
    try {
        // Buscar coordenadas en el formato GPX
        const latMatch = gpxContent.match(/lat="([^"]+)"/);
        const lonMatch = gpxContent.match(/lon="([^"]+)"/);
        
        if (latMatch && lonMatch) {
            const lat = parseFloat(latMatch[1]);
            const lon = parseFloat(lonMatch[1]);
            return { latitude: lat, longitude: lon };
        }
        return null;
    } catch (error) {
        console.error('Error extrayendo coordenadas del GPX:', error);
        return null;
    }
}

// Función para actualizar marcadores de waypoints en el mapa
function updateWaypointMarker(type, gpxContent) {
    const markerId = type === 'start' ? 'start-waypoint-marker' : 'finish-waypoint-marker';
    
    // Remover marcador existente
    if (markers.has(markerId)) {
        map.removeLayer(markers.get(markerId));
        markers.delete(markerId);
    }
    
    // Extraer coordenadas del GPX
    const coordinates = extractCoordinatesFromGPX(gpxContent);
    if (!coordinates) {
        console.error(`No se pudieron extraer coordenadas del GPX de ${type}`);
        return;
    }
    
    // Crear icono elegante
    const icon = L.divIcon({
        className: 'waypoint-marker',
        html: type === 'start' ? 
            '<div style="background: linear-gradient(45deg, #4CAF50, #45a049); border: 3px solid #fff; border-radius: 50%; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px rgba(0,0,0,0.3);"><span style="color: white; font-size: 16px; font-weight: bold;">🏁</span></div>' :
            '<div style="background: linear-gradient(45deg, #FF5722, #E64A19); border: 3px solid #fff; border-radius: 50%; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px rgba(0,0,0,0.3);"><span style="color: white; font-size: 16px; font-weight: bold;">🎯</span></div>',
        iconSize: [30, 30],
        iconAnchor: [15, 15]
    });
    
    // Crear marcador con popup informativo
    const marker = L.marker([coordinates.latitude, coordinates.longitude], { icon: icon })
        .addTo(map)
        .bindPopup(`
            <div style="text-align: center; min-width: 150px;">
                <h4 style="margin: 0 0 8px 0; color: ${type === 'start' ? '#4CAF50' : '#FF5722'};">
                    ${type === 'start' ? '🏁 PARTIDA' : '🎯 META'}
                </h4>
                <p style="margin: 0; font-size: 12px; color: #666;">
                    Lat: ${coordinates.latitude.toFixed(6)}<br>
                    Lon: ${coordinates.longitude.toFixed(6)}
                </p>
            </div>
        `);
    
    markers.set(markerId, marker);
    console.log(`📍 Marcador de ${type} agregado en: ${coordinates.latitude}, ${coordinates.longitude}`);
}

// Función para cargar waypoints guardados al iniciar
function loadSavedWaypoints() {
    try {
        const savedStartGPX = localStorage.getItem('startWaypointGPX');
        const savedFinishGPX = localStorage.getItem('finishWaypointGPX');
        const startFileName = localStorage.getItem('startWaypointFileName');
        const finishFileName = localStorage.getItem('finishWaypointFileName');
        
        if (savedStartGPX) {
            console.log('🏁 Archivo GPX de partida cargado:', startFileName);
            // Agregar marcador de partida al mapa
            updateWaypointMarker('start', savedStartGPX);
        }
        
        if (savedFinishGPX) {
            console.log('🎯 Archivo GPX de meta cargado:', finishFileName);
            // Agregar marcador de meta al mapa
            updateWaypointMarker('finish', savedFinishGPX);
        }
    } catch (error) {
        console.error('Error cargando archivos GPX guardados:', error);
    }
}

// Función para manejar waypoints cargados automáticamente
function handleWaypointsAutoLoad(data) {
    try {
        // Guardar los waypoints recibidos
        startWaypoint = data.startWaypointGPX;
        finishWaypoint = data.finishWaypointGPX;
        
        // Guardar en localStorage
        localStorage.setItem('startWaypointGPX', data.startWaypointGPX);
        localStorage.setItem('finishWaypointGPX', data.finishWaypointGPX);
        localStorage.setItem('startWaypointFileName', data.startFileName);
        localStorage.setItem('finishWaypointFileName', data.finishFileName);
        
        // Agregar marcadores al mapa
        updateWaypointMarker('start', data.startWaypointGPX);
        updateWaypointMarker('finish', data.finishWaypointGPX);
        
        console.log('🏁 Waypoints cargados automáticamente:');
        console.log('- Partida:', data.startFileName);
        console.log('- Meta:', data.finishFileName);
        
        showMessage(`Waypoints cargados: ${data.startFileName}, ${data.finishFileName}`, 'success');
        
    } catch (error) {
        console.error('❌ Error procesando waypoints automáticos:', error);
        showMessage('Error cargando waypoints automáticos', 'error');
    }
}

// Función para mostrar mensajes al usuario
function showMessage(message, type = 'info') {
    // Crear elemento de mensaje
    const messageDiv = document.createElement('div');
    messageDiv.className = `message ${type}`;
    messageDiv.textContent = message;
    messageDiv.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        padding: 10px 15px;
        border-radius: 5px;
        color: white;
        font-weight: bold;
        z-index: 10000;
        background: ${type === 'success' ? '#38a169' : type === 'error' ? '#e53e3e' : '#3182ce'};
        box-shadow: 0 2px 10px rgba(0,0,0,0.3);
    `;
    
    document.body.appendChild(messageDiv);
    
    // Remover después de 3 segundos
    setTimeout(() => {
        if (messageDiv.parentNode) {
            messageDiv.parentNode.removeChild(messageDiv);
        }
    }, 3000);
}

// === FUNCIONES DE CRONÓMETRO SINCRONIZADO ===

// Map para almacenar cronómetros activos por dispositivo
const activeChronometers = new Map();

// === PERSISTENCIA DE CRONÓMETROS ===

// Función para guardar cronómetros en localStorage
function saveChronometersToStorage() {
    try {
        const chronometersData = {};
        activeChronometers.forEach((chronometer, deviceId) => {
            chronometersData[deviceId] = {
                deviceId: chronometer.deviceId,
                startTime: chronometer.startTime,
                stage: chronometer.stage,
                isRunning: chronometer.isRunning,
                lastSyncTime: chronometer.lastSyncTime || chronometer.startTime
            };
        });
        
        localStorage.setItem('activeChronometers', JSON.stringify(chronometersData));
        console.log(`💾 Cronómetros guardados en localStorage: ${Object.keys(chronometersData).length} cronómetros`);
    } catch (error) {
        console.error('❌ Error guardando cronómetros:', error);
    }
}

// Función para cargar cronómetros desde localStorage
function loadChronometersFromStorage() {
    try {
        const savedData = localStorage.getItem('activeChronometers');
        if (savedData) {
            const chronometersData = JSON.parse(savedData);
            console.log(`📂 Cronómetros encontrados en localStorage: ${Object.keys(chronometersData).length} cronómetros`);
            
            Object.keys(chronometersData).forEach(deviceId => {
                const data = chronometersData[deviceId];
                
                // Verificar si el cronómetro debería seguir corriendo
                if (data.isRunning) {
                    const currentTime = Date.now();
                    const elapsedSinceStart = currentTime - data.startTime;
                    
                    // Si han pasado más de 2 horas, asumir que ya terminó
                    if (elapsedSinceStart > 7200000) { // 2 horas en ms
                        console.log(`⏰ Cronómetro de ${deviceId} expirado (más de 2 horas), no restaurando`);
                        return;
                    }
                    
                    console.log(`🔄 Restaurando cronómetro para ${deviceId}, tiempo transcurrido: ${formatTime(elapsedSinceStart)}`);
                    
                    // Recrear el cronómetro
                    const chronometer = {
                        deviceId: data.deviceId,
                        startTime: data.startTime,
                        stage: data.stage,
                        isRunning: true,
                        interval: null,
                        lastSyncTime: data.lastSyncTime
                    };
                    
                    activeChronometers.set(deviceId, chronometer);
                    
                    // Iniciar actualización del cronómetro
                    updateChronometerDisplay(deviceId);
                    
                    // Reiniciar intervalo
                    chronometer.interval = setInterval(() => {
                        if (chronometer.isRunning) {
                            updateChronometerDisplay(deviceId);
                        }
                    }, 100);
                    
                    console.log(`✅ Cronómetro restaurado para ${deviceId}`);
                }
            });
        }
    } catch (error) {
        console.error('❌ Error cargando cronómetros:', error);
    }
}

// Función para limpiar cronómetros del localStorage
function clearChronometersFromStorage() {
    try {
        localStorage.removeItem('activeChronometers');
        console.log('🧹 Cronómetros limpiados del localStorage');
    } catch (error) {
        console.error('❌ Error limpiando cronómetros:', error);
    }
}

// Función para solicitar tiempos de carrera al servidor
function requestRaceTimesFromServer() {
    try {
        if (window.websocket && window.websocket.readyState === WebSocket.OPEN) {
            console.log('📡 Solicitando tiempos de carrera al servidor...');
            window.websocket.send(JSON.stringify({
                type: 'request_race_times',
                data: {
                    timestamp: new Date().toISOString()
                }
            }));
        } else {
            console.log('⚠️ WebSocket no conectado, no se pueden solicitar tiempos del servidor');
        }
    } catch (error) {
        console.error('❌ Error solicitando tiempos del servidor:', error);
    }
}

// Función para limpiar cronómetros expirados automáticamente
function cleanupExpiredChronometers() {
    try {
        const currentTime = Date.now();
        let expiredCount = 0;
        
        activeChronometers.forEach((chronometer, deviceId) => {
            if (chronometer.isRunning) {
                const elapsedSinceStart = currentTime - chronometer.startTime;
                
                // Si han pasado más de 2 horas, limpiar el cronómetro
                if (elapsedSinceStart > 7200000) { // 2 horas en ms
                    console.log(`⏰ Limpiando cronómetro expirado de ${deviceId} (más de 2 horas)`);
                    
                    if (chronometer.interval) {
                        clearInterval(chronometer.interval);
                    }
                    activeChronometers.delete(deviceId);
                    expiredCount++;
                }
            }
        });
        
        if (expiredCount > 0) {
            saveChronometersToStorage();
            console.log(`🧹 Limpieza automática: ${expiredCount} cronómetros expirados eliminados`);
        }
    } catch (error) {
        console.error('❌ Error limpiando cronómetros expirados:', error);
    }
}

// Función para manejar inicio de cronómetro
function handleChronometerStart(data) {
    const deviceId = data.deviceId;
    const stage = data.stage;
    
        console.log(`⏱️ Iniciando cronómetro para ${deviceId}, etapa ${stage}`);
        console.log(`🔍 Datos recibidos - deviceId: ${deviceId}, stage: ${stage}`);
    
        // Usar el tiempo actual del dashboard como tiempo de inicio (NO el del dispositivo)
        const dashboardStartTime = Date.now();
    
        console.log(`⏱️ Iniciando cronómetro del dashboard para ${deviceId} en tiempo: ${dashboardStartTime}`);
    
    // Crear objeto de cronómetro
    const chronometer = {
        deviceId: deviceId,
        startTime: dashboardStartTime,
        stage: stage,
        isRunning: true,
        interval: null,
        lastSyncTime: dashboardStartTime
    };
    
    // Guardar en el Map
    activeChronometers.set(deviceId, chronometer);
    
    // Guardar en localStorage para persistencia
    saveChronometersToStorage();
    
    // Iniciar actualización del cronómetro en la UI
    updateChronometerDisplay(deviceId);
    
    // Iniciar intervalo de actualización (cada 100ms para centésimas)
    chronometer.interval = setInterval(() => {
        if (chronometer.isRunning) {
            updateChronometerDisplay(deviceId);
        }
    }, 100);
    
    console.log(`⏱️ Intervalo iniciado para ${deviceId} - actualización cada 100ms`);
    
    console.log(`⏱️ Cronómetro iniciado para ${deviceId} con compensación de latencia`);
}

// Función para manejar detención de cronómetro
function handleChronometerStop(data) {
    const deviceId = data.deviceId;
    const finishTime = data.finishTime;
    const elapsed = data.elapsed;
    const stage = data.stage;
    
    console.log(`⏱️ Deteniendo cronómetro para ${deviceId}, tiempo final del dispositivo: ${formatTime(elapsed)}`);
    console.log(`🔍 Buscando cronómetro activo para: ${deviceId}`);
    console.log(`🔍 Cronómetros activos: ${activeChronometers.size}`);
    
    const chronometer = activeChronometers.get(deviceId);
    if (chronometer) {
        console.log(`✅ Cronómetro encontrado para ${deviceId}, deteniendo...`);
        // Detener el intervalo
        if (chronometer.interval) {
            clearInterval(chronometer.interval);
        }
        
        // Marcar como detenido
        chronometer.isRunning = false;
        chronometer.finishTime = finishTime;
        chronometer.elapsed = elapsed;
        
        // Guardar estado actualizado en localStorage
        saveChronometersToStorage();
        
        // Usar el tiempo exacto del dispositivo (sin modificaciones)
        updateChronometerDisplay(deviceId, elapsed);
        
        console.log(`⏱️ Cronómetro detenido para ${deviceId}: ${formatTime(elapsed)} (tiempo exacto del dispositivo)`);
        
        // AGREGAR AL RESUMEN DE TIEMPOS
        const competitor = competitors.get(deviceId);
        if (competitor) {
            addRaceTime(
                deviceId,
                competitor.number || '000',
                competitor.name || 'Sin nombre',
                competitor.category || 'Stock',
                stage || 1,
                elapsed
            );
        }
        
        // Mostrar mensaje de sincronización
        const competitorCard = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
        if (competitorCard) {
            const syncMessage = document.createElement('div');
            syncMessage.className = 'sync-message';
            syncMessage.style.cssText = `
                position: absolute;
                top: 50px;
                left: 10px;
                background: rgba(0, 255, 0, 0.9);
                color: white;
                padding: 4px 8px;
                border-radius: 4px;
                font-size: 10px;
                font-weight: bold;
                z-index: 10;
            `;
            syncMessage.textContent = `Tiempo exacto del dispositivo: ${formatTime(elapsed)}`;
            competitorCard.appendChild(syncMessage);
            
            // Remover mensaje después de 3 segundos
            setTimeout(() => {
                if (syncMessage.parentNode) {
                    syncMessage.remove();
                }
            }, 3000);
        }
    } else {
        console.log(`⚠️ Cronómetro NO encontrado para ${deviceId}, pero procesando tiempo final`);
        console.log(`🔍 Cronómetros disponibles: ${Array.from(activeChronometers.keys()).join(', ')}`);
        
        // PROCESAR TIEMPO FINAL AUNQUE EL CRONÓMETRO NO EXISTA
        // Mostrar el tiempo final en la ficha del competidor
        updateChronometerDisplay(deviceId, elapsed);
        
        // AGREGAR AL RESUMEN DE TIEMPOS
        const competitor = competitors.get(deviceId);
        if (competitor) {
            addRaceTime(
                deviceId,
                competitor.number || '000',
                competitor.name || 'Sin nombre',
                competitor.category || 'Stock',
                stage || 1,
                elapsed
            );
            console.log(`📊 Tiempo final agregado al resumen: ${formatTime(elapsed)}`);
        }
        
        // Mostrar mensaje de tiempo final
        const competitorCard = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
        if (competitorCard) {
            const finalMessage = document.createElement('div');
            finalMessage.className = 'final-message';
            finalMessage.style.cssText = `
                position: absolute;
                top: 50px;
                left: 10px;
                background: rgba(0, 255, 0, 0.9);
                color: white;
                padding: 4px 8px;
                border-radius: 4px;
                font-size: 10px;
                font-weight: bold;
                z-index: 10;
            `;
            finalMessage.textContent = `Tiempo final: ${formatTime(elapsed)}`;
            competitorCard.appendChild(finalMessage);
            
            // Remover mensaje después de 3 segundos
            setTimeout(() => {
                if (finalMessage.parentNode) {
                    finalMessage.remove();
                }
            }, 3000);
        }
        
        console.log(`✅ Tiempo final procesado para ${deviceId}: ${formatTime(elapsed)}`);
    }
}

// Función para manejar confirmación de tiempo final pendiente
function handleChronometerStopConfirmed(data) {
    const deviceId = data.deviceId;
    const finishTime = data.finishTime;
    const elapsed = data.elapsed;
    const stage = data.stage;
    
    console.log(`✅ Confirmación de tiempo final pendiente para ${deviceId}: ${formatTime(elapsed)}`);
    console.log(`🔍 Este es un tiempo final que se perdió por falta de conexión`);
    
    // Buscar el cronómetro (puede que ya esté detenido)
    const chronometer = activeChronometers.get(deviceId);
    
    if (chronometer) {
        // Si el cronómetro aún está corriendo, detenerlo
        if (chronometer.isRunning) {
            console.log(`⏱️ Deteniendo cronómetro que aún estaba corriendo para ${deviceId}`);
            if (chronometer.interval) {
                clearInterval(chronometer.interval);
            }
            chronometer.isRunning = false;
        }
        
        // Actualizar con el tiempo final exacto del dispositivo
        chronometer.finishTime = finishTime;
        chronometer.elapsed = elapsed;
        
        // Usar el tiempo exacto del dispositivo
        updateChronometerDisplay(deviceId, elapsed);
        
        console.log(`✅ Tiempo final confirmado para ${deviceId}: ${formatTime(elapsed)}`);
    } else {
        console.log(`⚠️ Cronómetro no encontrado para ${deviceId}, pero procesando tiempo final pendiente`);
        
        // Crear un cronómetro temporal para mostrar el tiempo final
        const tempChronometer = {
            deviceId: deviceId,
            startTime: finishTime - elapsed,
            finishTime: finishTime,
            elapsed: elapsed,
            isRunning: false,
            stage: stage
        };
        
        // Mostrar el tiempo final en la ficha del competidor
        updateChronometerDisplay(deviceId, elapsed);
        
        console.log(`✅ Tiempo final pendiente mostrado para ${deviceId}: ${formatTime(elapsed)}`);
    }
    
    // AGREGAR AL RESUMEN DE TIEMPOS (importante para tiempos perdidos)
    const competitor = competitors.get(deviceId);
    if (competitor) {
        addRaceTime(
            deviceId,
            competitor.number || '000',
            competitor.name || 'Sin nombre',
            competitor.category || 'Stock',
            stage || 1,
            elapsed
        );
        
        console.log(`📊 Tiempo final pendiente agregado al resumen: ${formatTime(elapsed)}`);
    }
    
    // Mostrar mensaje especial para tiempo final pendiente
    const competitorCard = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
    if (competitorCard) {
        const pendingMessage = document.createElement('div');
        pendingMessage.className = 'pending-message';
        pendingMessage.style.cssText = `
            position: absolute;
            top: 50px;
            left: 10px;
            background: rgba(255, 165, 0, 0.9);
            color: white;
            padding: 4px 8px;
            border-radius: 4px;
            font-size: 10px;
            font-weight: bold;
            z-index: 10;
        `;
        pendingMessage.textContent = `⏰ Tiempo final pendiente: ${formatTime(elapsed)}`;
        competitorCard.appendChild(pendingMessage);
        
        // Remover mensaje después de 5 segundos
        setTimeout(() => {
            if (pendingMessage.parentNode) {
                pendingMessage.remove();
            }
        }, 5000);
    }
}

// Función para manejar reset de cronómetro
function handleChronometerReset(data) {
    const deviceId = data.deviceId;
    const stage = data.stage;
    
    console.log(`⏱️ Reseteando cronómetro para ${deviceId}, etapa ${stage}`);
    
    const chronometer = activeChronometers.get(deviceId);
    if (chronometer) {
        // Detener el intervalo
        if (chronometer.interval) {
            clearInterval(chronometer.interval);
        }
        
        // Remover del Map
        activeChronometers.delete(deviceId);
        
        // Guardar estado actualizado en localStorage
        saveChronometersToStorage();
        
        // Limpiar display
        clearChronometerDisplay(deviceId);
        
        console.log(`⏱️ Cronómetro reseteado para ${deviceId}`);
    }
}

// Función para actualizar display del cronómetro
function updateChronometerDisplay(deviceId, fixedTime = null) {
    const chronometer = activeChronometers.get(deviceId);
    if (!chronometer) return;
    
    let elapsed;
    if (fixedTime !== null) {
        // Usar el tiempo exacto del dispositivo (sin modificaciones)
        elapsed = fixedTime;
    } else {
        // Calcular tiempo simple desde el inicio del dashboard
        const currentTime = Date.now();
        elapsed = currentTime - chronometer.startTime;
        
        // Asegurar que no sea negativo
        if (elapsed < 0) elapsed = 0;
        
        // Log para confirmar que es tiempo del dashboard
        console.log(`⏱️ Debug tiempo - Device: ${deviceId}, Start: ${chronometer.startTime}, Current: ${currentTime}, Elapsed: ${elapsed} (TIEMPO DEL DASHBOARD)`);
    }
    
    const formattedTime = formatTime(elapsed);
    
    console.log(`⏱️ Actualizando cronómetro para ${deviceId}: ${formattedTime}`);
    
    // Buscar el elemento del cronómetro en la ficha del competidor
    let competitorCard = document.querySelector(`[data-device-id="${deviceId}"]`);
    
    // Si no existe la ficha, crear una temporal para el cronómetro
    if (!competitorCard) {
        console.log(`⚠️ Ficha no encontrada para ${deviceId}, creando ficha temporal para cronómetro`);
        
        // Crear ficha temporal
        const tempCard = document.createElement('div');
        tempCard.className = 'competitor-card connected';
        tempCard.setAttribute('data-device-id', deviceId);
        tempCard.style.cssText = `
            position: relative;
            background: rgba(0, 0, 0, 0.8);
            border: 2px solid #4CAF50;
            border-radius: 8px;
            padding: 8px;
            margin: 4px;
            min-width: 200px;
            min-height: 80px;
        `;
        
        tempCard.innerHTML = `
            <div style="color: white; font-size: 12px; margin-bottom: 4px;">
                <strong>Dispositivo: ${deviceId}</strong>
            </div>
            <div style="color: #4CAF50; font-size: 10px;">
                Cronómetro activo - Etapa ${chronometer?.stage || 'N/A'}
            </div>
        `;
        
        // Agregar al contenedor de competidores
        const competitorsList = document.getElementById('competitors-list');
        if (competitorsList) {
            competitorsList.appendChild(tempCard);
            competitorCard = tempCard;
            console.log(`✅ Ficha temporal creada para ${deviceId}`);
        } else {
            console.error(`❌ No se pudo encontrar el contenedor de competidores`);
            return;
        }
    }
    
    if (competitorCard) {
        // Buscar el cronómetro existente en la ficha del competidor
        let chronometerElement = competitorCard.querySelector(`#timer-${deviceId}`);
        
        // Si no existe, buscar el elemento con clase timer-value
        if (!chronometerElement) {
            chronometerElement = competitorCard.querySelector('.timer-value');
        }
        
        // Si aún no existe, crear uno nuevo
        if (!chronometerElement) {
            console.log(`⚠️ Cronómetro no encontrado en ficha para ${deviceId}, creando uno nuevo`);
            chronometerElement = document.createElement('span');
            chronometerElement.className = 'timer-value';
            chronometerElement.id = `timer-${deviceId}`;
            chronometerElement.style.cssText = `
                font-family: 'Courier New', monospace;
                font-size: 14px;
                font-weight: bold;
                color: #4CAF50;
                background: rgba(0, 0, 0, 0.8);
                padding: 4px 8px;
                border-radius: 4px;
                display: inline-block;
            `;
            
            // Agregar al final de la ficha
            competitorCard.appendChild(chronometerElement);
        }
        
        chronometerElement.textContent = formattedTime;
        
        // Mostrar mensaje diferente según si es tiempo fijo (del dispositivo) o tiempo en tiempo real (del dashboard)
        if (fixedTime !== null) {
            console.log(`⏱️ Cronómetro actualizado en ficha ${deviceId}: ${formattedTime} (TIEMPO EXACTO DEL DISPOSITIVO)`);
        } else {
            console.log(`⏱️ Cronómetro actualizado en ficha ${deviceId}: ${formattedTime} (tiempo del dashboard)`);
        }
        
        // Confirmar que se actualizó en la ficha correcta
        console.log(`✅ Cronómetro actualizado en ficha del competidor: ${deviceId}`);
        
        // Agregar indicador de sincronización (solo en modo debug)
        if (window.debugMode) {
            const syncIndicator = competitorCard.querySelector('.sync-indicator');
            if (!syncIndicator) {
                const indicator = document.createElement('div');
                indicator.className = 'sync-indicator';
                indicator.style.cssText = `
                    position: absolute;
                    top: 10px;
                    right: 10px;
                    background: rgba(0, 255, 0, 0.8);
                    color: white;
                    padding: 2px 6px;
                    border-radius: 3px;
                    font-size: 10px;
                    font-weight: bold;
                    z-index: 10;
                `;
                indicator.textContent = 'SYNC';
                competitorCard.appendChild(indicator);
            }
        }
    }
}

// Función para limpiar display del cronómetro
function clearChronometerDisplay(deviceId) {
    const competitorCard = document.querySelector(`[data-device-id="${deviceId}"]`);
    if (competitorCard) {
        // Limpiar cronómetro activo (buscar por ID específico)
        const chronometerElement = competitorCard.querySelector(`#timer-${deviceId}`);
        if (chronometerElement) {
            chronometerElement.textContent = '00:00:00.00';
            console.log(`⏱️ Cronómetro limpiado para ${deviceId}`);
        }
        
        // Limpiar tiempo final
        const finalTimeElement = competitorCard.querySelector('.final-time-display');
        if (finalTimeElement) {
            finalTimeElement.remove();
        }
        
        // Limpiar mensaje de sincronización
        const syncMessage = competitorCard.querySelector('.sync-message');
        if (syncMessage) {
            syncMessage.remove();
        }
        
        // Limpiar indicador de sincronización SYNC
        const syncIndicator = competitorCard.querySelector('.sync-indicator');
        if (syncIndicator) {
            syncIndicator.remove();
            console.log(`🔄 Indicador SYNC eliminado para ${deviceId}`);
        }
    }
}

// Función para formatear tiempo en formato HH:MM:SS.CC
function formatTime(milliseconds) {
    const totalSeconds = Math.floor(milliseconds / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const centiseconds = Math.floor((milliseconds % 1000) / 10);
    
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}.${centiseconds.toString().padStart(2, '0')}`;
}

// Función para sincronización periódica de cronómetros (cada 5 segundos)
function syncChronometers() {
    activeChronometers.forEach((chronometer, deviceId) => {
        if (chronometer.isRunning) {
            // Recalcular compensación de latencia cada 5 segundos
            const currentTime = Date.now();
            const expectedElapsed = currentTime - chronometer.startTime;
            const actualElapsed = currentTime - (chronometer.startTime + chronometer.latencyCompensation);
            
            // Si hay diferencia significativa (>100ms), ajustar compensación
            if (Math.abs(expectedElapsed - actualElapsed) > 100) {
                chronometer.latencyCompensation = currentTime - chronometer.startTime;
                console.log(`⏱️ Ajustando compensación de latencia para ${deviceId}: ${chronometer.latencyCompensation}ms`);
            }
        }
    });
}

// Sincronización periódica DESHABILITADA - No es necesaria
// El cronómetro funciona por órdenes directas del dispositivo
// setInterval(syncChronometers, 5000);

// Función para verificar estado de competidores (cada 10 segundos)
// SOLO verifica estado local, NO hace solicitudes HTTP
function checkCompetitorStatus() {
    // Solo log en modo debug
    if (window.debugMode) {
        console.log('🔍 Verificando estado de competidores...');
    }
    
    // Verificar cada competidor en el Map local
    competitors.forEach((competitor, deviceId) => {
        const card = document.querySelector(`.competitor-card[data-device-id="${deviceId}"]`);
        
        if (card) {
            // Verificar estado de conexión
            const isConnected = competitor.connected === true && competitor.wsClientId !== null;
            const isCurrentlyConnected = card.classList.contains('connected');
            
            // Actualizar clase de conexión si es necesario
            if (isConnected && !isCurrentlyConnected) {
                card.classList.remove('disconnected');
                card.classList.add('connected');
                if (window.debugMode) console.log(`✅ Competidor ${deviceId} reconectado`);
            } else if (!isConnected && isCurrentlyConnected) {
                card.classList.remove('connected');
                card.classList.add('disconnected');
                if (window.debugMode) console.log(`❌ Competidor ${deviceId} desconectado`);
            }
            
            // Actualizar LEDs según funciones activas
            updateDeviceLED(deviceId, 'connection', isConnected);
            updateDeviceLED(deviceId, 'video', competitor.cameraActive === true);
            updateDeviceLED(deviceId, 'location', competitor.hasLocation === true);
            updateDeviceLED(deviceId, 'track', competitor.isRecording === true);
            
            // Actualizar marcador en el mapa
            const marker = markers.get(deviceId);
            if (marker) {
                marker.setOpacity(isConnected ? 1.0 : 0.5);
            }
            
            // ACTUALIZAR HEADER BASADO EN ESTADO DE TARJETA (OPTIMIZADO)
            updateHeaderBasedOnCardStatus(deviceId);
        }
    });
    
    // Actualizar contadores en el header
    updateStats();
}

// Función para activar modo debug de cronómetros
function enableChronometerDebug() {
    window.debugMode = true;
    console.log('🔧 Modo debug de cronómetros activado');
    
    // Agregar botón de debug en la interfaz
    const debugButton = document.createElement('button');
    debugButton.textContent = 'Debug Cronómetros';
    debugButton.style.cssText = `
        position: fixed;
        top: 10px;
        right: 10px;
        background: #ff5722;
        color: white;
        border: none;
        padding: 8px 12px;
        border-radius: 4px;
        cursor: pointer;
        z-index: 10000;
        font-size: 12px;
    `;
    debugButton.onclick = () => {
        console.log('📊 Estado de cronómetros activos:');
        activeChronometers.forEach((chronometer, deviceId) => {
            console.log(`- ${deviceId}: ${chronometer.isRunning ? 'Corriendo' : 'Detenido'}, Compensación: ${chronometer.latencyCompensation}ms`);
        });
    };
    document.body.appendChild(debugButton);
}

// Activar debug si hay parámetro en URL
if (window.location.search.includes('debug=chronometer')) {
    enableChronometerDebug();
}

// Activar debug para header LEDs
window.debugMode = true; // TEMPORAL: Para debug de header LEDs

// ===== SISTEMA DE RESUMEN DE TIEMPOS =====

// Almacenamiento de tiempos por categoría con persistencia
let raceTimes = {
    stock: [],
    pro: [],
    crossCountry: []
};

// Cargar tiempos guardados al iniciar
function loadSavedTimes() {
    try {
        const savedTimes = localStorage.getItem('raceTimes');
        if (savedTimes) {
            const parsedTimes = JSON.parse(savedTimes);
            // Asegurar estructura correcta
            raceTimes = {
                stock: parsedTimes.stock || [],
                pro: parsedTimes.pro || [],
                crossCountry: parsedTimes.crossCountry || []
            };
            console.log('📊 Tiempos cargados de memoria local:', raceTimes);
            
            // Limpiar contenedores antes de actualizar
            clearAllTimeContainers();
            
            // Actualizar visualización con datos cargados
            updateTimesDisplay('stock');
            updateTimesDisplay('pro');
            updateTimesDisplay('crossCountry');
        }
        
        // También intentar cargar desde el servidor
        if (window.websocket && window.websocket.readyState === WebSocket.OPEN) {
            window.websocket.send(JSON.stringify({
                type: 'load_race_times'
            }));
        }
    } catch (error) {
        console.error('❌ Error cargando tiempos guardados:', error);
    }
}

// Guardar tiempos en memoria y servidor
function saveTimesToMemory() {
    try {
        // Guardar en localStorage como respaldo local
        localStorage.setItem('raceTimes', JSON.stringify(raceTimes));
        console.log('💾 Tiempos guardados en localStorage');
        
        // Sincronizar con el servidor para persistencia física
        if (window.websocket && window.websocket.readyState === WebSocket.OPEN) {
            window.websocket.send(JSON.stringify({
                type: 'save_race_times',
                data: raceTimes
            }));
            console.log('📡 Tiempos enviados al servidor para persistencia física');
        } else {
            console.log('⚠️ WebSocket no conectado, tiempos solo guardados localmente');
        }
    } catch (error) {
        console.error('❌ Error guardando tiempos:', error);
    }
}

// Función para agregar un tiempo final al resumen
function addRaceTime(deviceId, competitorNumber, competitorName, category, stage, timeInMs) {
    const formattedTime = formatTime(timeInMs);
    const timeData = {
        deviceId: deviceId,
        number: competitorNumber,
        name: competitorName,
        category: category,
        stage: stage,
        time: timeInMs,
        formattedTime: formattedTime,
        timestamp: Date.now()
    };
    
    // Determinar la categoría correcta
    let targetCategory = 'stock'; // por defecto
    if (category && category.toLowerCase().includes('pro')) {
        targetCategory = 'pro';
    } else if (category && (category.toLowerCase().includes('cross') || category.toLowerCase().includes('country'))) {
        targetCategory = 'crossCountry';
    }
    
    // Agregar a la lista correspondiente
    raceTimes[targetCategory].push(timeData);
    
    // Ordenar por tiempo (menor primero)
    raceTimes[targetCategory].sort((a, b) => a.time - b.time);
    
    // Actualizar la visualización
    updateTimesDisplay(targetCategory);
    
    // Guardar en memoria inmediatamente
    saveTimesToMemory();
    
    console.log(`⏱️ Tiempo agregado: ${competitorNumber} - E${stage} - ${formattedTime} (${targetCategory})`);
}

// Función para actualizar la visualización de tiempos
function updateTimesDisplay(category) {
    const containerId = category === 'stock' ? 'stockTimes' : 
                       category === 'pro' ? 'proTimes' : 'crossCountryTimes';
    const container = document.getElementById(containerId);
    
    if (!container) return;
    
    // Limpiar contenedor completamente
    container.innerHTML = '';
    
    // Verificar que raceTimes[category] existe
    if (!raceTimes[category] || !Array.isArray(raceTimes[category])) {
        console.log(`⚠️ No hay datos para categoría ${category}`);
        return;
    }
    
    // Obtener filtro de etapa actual
    const stageFilter = document.getElementById('stageFilter')?.value || '1';
    
    // Filtrar tiempos por etapa y eliminar duplicados
    let timesToShow = raceTimes[category]
        .filter(t => t.stage.toString() === stageFilter)
        .filter((timeData, index, self) => 
            index === self.findIndex(t => 
                t.deviceId === timeData.deviceId && 
                t.stage === timeData.stage
            )
        );
    
    console.log(`📊 Actualizando ${category}: ${timesToShow.length} tiempos para etapa ${stageFilter}`);
    
    // Crear elementos para cada tiempo
    timesToShow.forEach((timeData, index) => {
        const timeCard = document.createElement('div');
        timeCard.className = 'time-card';
        timeCard.setAttribute('data-time-id', timeData.deviceId);
        timeCard.setAttribute('data-stage', timeData.stage);
        
        // Agregar clase 'new' si es un tiempo reciente (últimos 5 segundos)
        if (Date.now() - timeData.timestamp < 5000) {
            timeCard.classList.add('new');
        }
        
        // Número de ranking (posición)
        const rankNumber = index + 1;
        
        timeCard.innerHTML = `<div class="rank-number">${rankNumber}</div><div class="competitor-line">${timeData.number.toString().padStart(3, '0')} E${timeData.stage}</div><div class="time-value">${timeData.formattedTime}</div>`;
        
        // Agregar tooltip con información completa
        timeCard.title = `${timeData.name} - Etapa ${timeData.stage} - ${timeData.formattedTime} - Posición ${rankNumber}`;
        
        container.appendChild(timeCard);
    });
}

// Función para limpiar todos los contenedores de tiempo
function clearAllTimeContainers() {
    const containers = ['stockTimes', 'proTimes', 'crossCountryTimes'];
    containers.forEach(containerId => {
        const container = document.getElementById(containerId);
        if (container) {
            container.innerHTML = '';
        }
    });
    console.log('🧹 Contenedores de tiempo limpiados');
}

// Función para filtrar tiempos por etapa
function filterTimesByStage() {
    updateTimesDisplay('stock');
    updateTimesDisplay('pro');
    updateTimesDisplay('crossCountry');
}

// Función para limpiar todos los tiempos
function clearAllTimes() {
    if (confirm('¿Estás seguro de que quieres limpiar todos los tiempos?')) {
        raceTimes.stock = [];
        raceTimes.pro = [];
        raceTimes.crossCountry = [];
        
        updateTimesDisplay('stock');
        updateTimesDisplay('pro');
        updateTimesDisplay('crossCountry');
        
        // Limpiar memoria
        saveTimesToMemory();
        
        console.log('🗑️ Todos los tiempos han sido limpiados');
    }
}

// Función para agregar datos de prueba (solo para desarrollo)
function addTestTimes() {
    console.log('🧪 Agregando datos de prueba...');
    
    // Datos de prueba para STOCK - Etapa 1
    addRaceTime('test1', '123', 'Juan Pérez', 'Stock', 1, 185000); // 3:05.00
    addRaceTime('test2', '124', 'María García', 'Stock', 1, 192000); // 3:12.00
    addRaceTime('test3', '125', 'Carlos López', 'Stock', 1, 178000); // 2:58.00
    addRaceTime('test4', '126', 'Ana Martínez', 'Stock', 1, 195000); // 3:15.00
    addRaceTime('test5', '127', 'Luis Rodríguez', 'Stock', 1, 188000); // 3:08.00
    addRaceTime('test6', '128', 'Sofia Vargas', 'Stock', 1, 182000); // 3:02.00
    
    // Datos de prueba para PRO - Etapa 1
    addRaceTime('test7', '201', 'Pedro Silva', 'Pro', 1, 165000); // 2:45.00
    addRaceTime('test8', '202', 'Carmen Vega', 'Pro', 1, 172000); // 2:52.00
    addRaceTime('test9', '203', 'Roberto Díaz', 'Pro', 1, 168000); // 2:48.00
    addRaceTime('test10', '204', 'Isabel Ruiz', 'Pro', 1, 175000); // 2:55.00
    addRaceTime('test11', '205', 'Diego Morales', 'Pro', 1, 162000); // 2:42.00
    
    // Datos de prueba para CROSS COUNTRY - Etapa 1
    addRaceTime('test12', '301', 'Fernando Torres', 'Cross Country', 1, 245000); // 4:05.00
    addRaceTime('test13', '302', 'Patricia Morales', 'Cross Country', 1, 252000); // 4:12.00
    addRaceTime('test14', '303', 'Miguel Herrera', 'Cross Country', 1, 238000); // 3:58.00
    addRaceTime('test15', '304', 'Laura Jiménez', 'Cross Country', 1, 248000); // 4:08.00
    
    // Datos de prueba para STOCK - Etapa 2
    addRaceTime('test16', '123', 'Juan Pérez', 'Stock', 2, 190000); // 3:10.00
    addRaceTime('test17', '124', 'María García', 'Stock', 2, 185000); // 3:05.00
    addRaceTime('test18', '125', 'Carlos López', 'Stock', 2, 188000); // 3:08.00
    
    // Datos de prueba para PRO - Etapa 2
    addRaceTime('test19', '201', 'Pedro Silva', 'Pro', 2, 170000); // 2:50.00
    addRaceTime('test20', '202', 'Carmen Vega', 'Pro', 2, 175000); // 2:55.00
    
    console.log('✅ Datos de prueba agregados');
}

// ===== FUNCIONES DEL MODAL DE RESULTADOS =====

// Variables globales para resultados de carrera
let raceResultsData = {};
let racePenalties = {};
let raceTimesData = { stock: [], pro: [], crossCountry: [] };

// Función para cargar penalizaciones desde el servidor
async function loadPenaltiesFromServer() {
    try {
        const response = await fetch('/api/penalties');
        if (response.ok) {
            const penalties = await response.json();
            racePenalties = { ...racePenalties, ...penalties };
            console.log('⚖️ Penalizaciones cargadas desde servidor:', Object.keys(penalties).length, 'penalizaciones');
        } else {
            console.warn('⚠️ No se pudieron cargar penalizaciones del servidor');
        }
    } catch (error) {
        console.warn('⚠️ Error cargando penalizaciones del servidor:', error.message);
    }
}

// Función para guardar penalizaciones en el servidor
async function savePenaltiesToServer() {
    try {
        const response = await fetch('/api/penalties', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(racePenalties)
        });
        
        if (response.ok) {
            const result = await response.json();
            console.log('✅ Penalizaciones guardadas en servidor:', result.message);
            return true;
        } else {
            const error = await response.text();
            console.error('❌ Error guardando penalizaciones en servidor:', error);
            return false;
        }
    } catch (error) {
        console.error('❌ Error de conexión guardando penalizaciones:', error.message);
        return false;
    }
}

// Configuración de etapas
let raceConfig = {
    totalStages: 5,
    stagesToConsider: 2
};

// Función para guardar configuración de etapas en localStorage
function saveRaceConfig() {
    try {
        localStorage.setItem('raceConfig', JSON.stringify(raceConfig));
        console.log('💾 Configuración de etapas guardada:', raceConfig);
    } catch (error) {
        console.error('❌ Error guardando configuración:', error);
    }
}

// Función para cargar configuración de etapas desde localStorage
function loadRaceConfig() {
    try {
        const savedConfig = localStorage.getItem('raceConfig');
        if (savedConfig) {
            const parsedConfig = JSON.parse(savedConfig);
            raceConfig.totalStages = parsedConfig.totalStages || 5;
            raceConfig.stagesToConsider = parsedConfig.stagesToConsider || 2;
            console.log('📂 Configuración de etapas cargada:', raceConfig);
        } else {
            console.log('📂 No hay configuración guardada, usando valores por defecto');
        }
    } catch (error) {
        console.error('❌ Error cargando configuración:', error);
        // Usar valores por defecto en caso de error
        raceConfig.totalStages = 5;
        raceConfig.stagesToConsider = 2;
    }
}

// Función para actualizar selectores con configuración cargada
function updateConfigSelectors() {
    try {
        const totalStagesSelect = document.getElementById('totalStagesConfig');
        const stagesToConsiderSelect = document.getElementById('stagesToConsiderConfig');
        
        if (totalStagesSelect) {
            totalStagesSelect.value = raceConfig.totalStages;
        }
        
        if (stagesToConsiderSelect) {
            stagesToConsiderSelect.value = raceConfig.stagesToConsider;
        }
        
        console.log('🔄 Selectores actualizados con configuración:', raceConfig);
    } catch (error) {
        console.error('❌ Error actualizando selectores:', error);
    }
}

// Variables para autenticación de configuración
let pendingConfigChange = null;
let pendingConfigValue = null;

// Variables para filtros de resultados
let currentResultsFilter = 'all';
let allResultsData = {}; // Datos completos sin filtrar

// Función para abrir ventana de resultados de carrera
function openRaceResultsWindow() {
    const modal = document.getElementById('raceResultsModal');
    if (modal) {
        modal.style.display = 'block';
        modal.style.zIndex = '10000';
        populateRaceResultsData();
    } else {
        console.error('Modal de resultados no encontrado');
    }
}

// Función de prueba simple
function testFunction() {
    alert('¡Test funcionando!');
}

// Función para cerrar ventana de resultados de carrera
async function closeRaceResultsWindow() {
    // Verificar si hay cambios de penalizaciones pendientes
    await checkPenaltiesChangesOnClose();
    
    const modal = document.getElementById('raceResultsModal');
    if (modal) {
        modal.style.display = 'none';
    }
}

// Función para solicitar cambio de configuración (requiere autenticación)
function requestConfigChange(configType) {
    const selectElement = document.getElementById(configType === 'totalStages' ? 'totalStagesConfig' : 'stagesToConsiderConfig');
    const newValue = parseInt(selectElement.value);
    
    // Guardar el cambio pendiente
    pendingConfigChange = configType;
    pendingConfigValue = newValue;
    
    // Mostrar modal de autenticación
    const modal = document.getElementById('configAuthModal');
    if (modal) {
        modal.style.display = 'block';
        document.getElementById('configPassword').focus();
        document.getElementById('configAuthMessage').innerHTML = '';
        document.getElementById('configAuthMessage').className = 'auth-message';
    }
}

// Función para verificar contraseña de configuración
function verifyConfigPassword() {
    const password = document.getElementById('configPassword').value;
    const messageElement = document.getElementById('configAuthMessage');
    
    if (password === systemKeys.config) {
        // Contraseña correcta - aplicar cambio
        if (pendingConfigChange === 'totalStages') {
            raceConfig.totalStages = pendingConfigValue;
            saveRaceConfig(); // Guardar configuración permanentemente
            messageElement.innerHTML = '✅ Clave correcta - Configuración actualizada y guardada';
            console.log(`🔐 Configuración autorizada y guardada: ${pendingConfigChange} = ${pendingConfigValue}`);
            buildRaceResultsTable();
        } else if (pendingConfigChange === 'stagesToConsider') {
            raceConfig.stagesToConsider = pendingConfigValue;
            saveRaceConfig(); // Guardar configuración permanentemente
            messageElement.innerHTML = '✅ Clave correcta - Configuración actualizada y guardada';
            console.log(`🔐 Configuración autorizada y guardada: ${pendingConfigChange} = ${pendingConfigValue}`);
            buildRaceResultsTable();
        } else if (pendingConfigChange === 'clearTimes') {
            clearAllTimes();
            messageElement.innerHTML = '✅ Clave correcta - Todos los tiempos limpiados';
            console.log('🔐 Limpieza de tiempos autorizada');
        }
        
        messageElement.className = 'auth-message success';
        
        // Cerrar modal después de 1.5 segundos
        setTimeout(() => {
            closeConfigAuthModal();
        }, 1500);
        
    } else {
        // Contraseña incorrecta
        messageElement.innerHTML = '❌ Clave incorrecta - Intente nuevamente';
        messageElement.className = 'auth-message error';
        
        // Revertir selección solo para configuración
        if (pendingConfigChange === 'totalStages') {
            document.getElementById('totalStagesConfig').value = raceConfig.totalStages;
        } else if (pendingConfigChange === 'stagesToConsider') {
            document.getElementById('stagesToConsiderConfig').value = raceConfig.stagesToConsider;
        }
        
        // Limpiar campo de contraseña
        document.getElementById('configPassword').value = '';
        document.getElementById('configPassword').focus();
    }
}

// Función para manejar tecla Enter en campo de contraseña
function handleConfigPasswordKeypress(event) {
    if (event.key === 'Enter') {
        verifyConfigPassword();
    }
}

// Función para cerrar modal de autenticación
function closeConfigAuthModal() {
    const modal = document.getElementById('configAuthModal');
    if (modal) {
        modal.style.display = 'none';
        document.getElementById('configPassword').value = '';
        document.getElementById('configAuthMessage').innerHTML = '';
        document.getElementById('configAuthMessage').className = 'auth-message';
        
        // Limpiar cambios pendientes
        pendingConfigChange = null;
        pendingConfigValue = null;
    }
}

// Función para solicitar limpieza de tiempos (requiere autenticación)
function requestClearTimes() {
    // Mostrar modal de autenticación
    const modal = document.getElementById('configAuthModal');
    if (modal) {
        modal.style.display = 'block';
        document.getElementById('configPassword').focus();
        document.getElementById('configAuthMessage').innerHTML = '';
        document.getElementById('configAuthMessage').className = 'auth-message';
        
        // Cambiar el texto del modal para limpieza
        const modalTitle = modal.querySelector('h3');
        const modalText = modal.querySelector('p');
        if (modalTitle) modalTitle.textContent = '🔐 AUTENTICACIÓN REQUERIDA';
        if (modalText) modalText.textContent = 'Para limpiar todos los tiempos, ingrese la clave de seguridad:';
        
        // Marcar que es para limpieza
        pendingConfigChange = 'clearTimes';
        pendingConfigValue = null;
    }
}

// Función para aplicar filtros de resultados
function applyResultsFilter() {
    const filterValue = document.getElementById('resultsFilter').value;
    currentResultsFilter = filterValue;
    
    console.log(`🔍 Aplicando filtro: ${filterValue}`);
    
    // Reconstruir tabla con filtro aplicado
    buildRaceResultsTable();
}

// Función para obtener datos filtrados
function getFilteredResultsData() {
    if (currentResultsFilter === 'all') {
        return allResultsData;
    }
    
    let filteredData = {};
    
    switch (currentResultsFilter) {
        case 'stock':
            filteredData = filterByCategory('STOCK');
            break;
        case 'pro':
            filteredData = filterByCategory('PRO');
            break;
        case 'crossCountry':
            filteredData = filterByCategory('CROSS COUNTRY');
            break;
        case 'top10':
            filteredData = getTop10General();
            break;
        case 'top10_stage1':
            filteredData = getTop10ByStage(1);
            break;
        case 'top10_stage2':
            filteredData = getTop10ByStage(2);
            break;
        case 'top10_stage3':
            filteredData = getTop10ByStage(3);
            break;
        case 'top10_stage4':
            filteredData = getTop10ByStage(4);
            break;
        case 'top10_stage5':
            filteredData = getTop10ByStage(5);
            break;
    }
    
    return filteredData;
}

// Función para filtrar por categoría
function filterByCategory(category) {
    const filtered = {};
    Object.keys(allResultsData).forEach(deviceId => {
        if (allResultsData[deviceId].category === category) {
            filtered[deviceId] = allResultsData[deviceId];
        }
    });
    return filtered;
}

// Función para obtener top 10 general
function getTop10General() {
    const competitors = Object.keys(allResultsData).map(deviceId => ({
        deviceId,
        ...allResultsData[deviceId],
        totalTime: computeRaceTotalTime(deviceId)
    }));
    
    // Filtrar solo competidores con tiempo válido
    const validCompetitors = competitors.filter(comp => 
        comp.totalTime !== '--:--:--.--' && comp.totalTime !== 'ABANDONO'
    );
    
    // Ordenar por tiempo total y tomar top 10
    validCompetitors.sort((a, b) => {
        const timeA = parseTimeToMs(a.totalTime);
        const timeB = parseTimeToMs(b.totalTime);
        return timeA - timeB;
    });
    
    const top10 = {};
    validCompetitors.slice(0, 10).forEach(comp => {
        top10[comp.deviceId] = allResultsData[comp.deviceId];
    });
    
    return top10;
}

// Función para obtener top 10 por etapa específica
function getTop10ByStage(stageNumber) {
    const competitors = Object.keys(allResultsData).map(deviceId => ({
        deviceId,
        ...allResultsData[deviceId],
        stageTime: allResultsData[deviceId].stages[stageNumber]
    }));
    
    // Filtrar solo competidores con tiempo válido en esa etapa
    const validCompetitors = competitors.filter(comp => 
        comp.stageTime && 
        comp.stageTime !== '--:--:--.--' && 
        comp.stageTime !== 'ABANDONO'
    );
    
    // Ordenar por tiempo de etapa y tomar top 10
    validCompetitors.sort((a, b) => {
        const timeA = parseTimeToMs(a.stageTime);
        const timeB = parseTimeToMs(b.stageTime);
        return timeA - timeB;
    });
    
    const top10 = {};
    validCompetitors.slice(0, 10).forEach(comp => {
        top10[comp.deviceId] = allResultsData[comp.deviceId];
    });
    
    return top10;
}

// Función para actualizar tiempo de etapa específico
function updateStageTimeInResults(deviceId, stageNumber, newTime) {
    console.log(`🔍 Buscando fila para deviceId: ${deviceId}, etapa: ${stageNumber}, tiempo: ${newTime}`);
    const resultRow = document.querySelector(`tr[data-device-id="${deviceId}"]`);
    console.log('🔍 Fila encontrada:', resultRow);
    
    if (resultRow) {
        // Calcular la posición correcta de la celda de tiempo
        const timeCellIndex = 4 + (stageNumber - 1) * 2;
        console.log(`🔍 Índice de celda de tiempo: ${timeCellIndex}`);
        
        const stageTimeCell = resultRow.querySelector(`td:nth-child(${timeCellIndex})`);
        console.log('🔍 Celda de tiempo encontrada:', stageTimeCell);
        
        if (stageTimeCell) {
            const timeSpan = stageTimeCell.querySelector('.race-time-value');
            const abandonBtn = stageTimeCell.querySelector('.race-abandon-btn');
            console.log('🔍 TimeSpan encontrado:', timeSpan);
            console.log('🔍 AbandonBtn encontrado:', abandonBtn);
            
            if (timeSpan && abandonBtn) {
                // Si el nuevo tiempo es real (no es --:--:--.-- ni ABANDONO), eliminar abandono automáticamente
                if (newTime !== '--:--:--.--' && newTime !== 'ABANDONO') {
                    timeSpan.textContent = newTime;
                    timeSpan.classList.remove('abandoned');
                    // Ocultar el botón de abandono cuando hay tiempo real
                    abandonBtn.style.display = 'none';
                    console.log(`✅ Tiempo real actualizado y abandono eliminado para ${deviceId} etapa ${stageNumber}: ${newTime}`);
                } else {
                    // Solo actualizar si no es un tiempo real
                    timeSpan.textContent = newTime;
                    // Mostrar el botón de abandono si no hay tiempo real
                    abandonBtn.style.display = 'block';
                    console.log(`✅ Tiempo actualizado para ${deviceId} etapa ${stageNumber}: ${newTime}`);
                }
                refreshRaceTotals(resultRow, deviceId);
            }
        }
    }
}

// Función para actualizar todos los tiempos reales en la tabla
function updateRealTimesInTable() {
    console.log('🔄 Actualizando tiempos reales en la tabla...');
    
    // Recorrer todos los competidores en la tabla
    Object.keys(raceResultsData).forEach(deviceId => {
        const competitor = raceResultsData[deviceId];
        const competitorNumber = competitor.number;
        
        // Buscar tiempos reales en raceTimes
        ['stock', 'pro', 'crossCountry'].forEach(category => {
            if (raceTimes[category]) {
                raceTimes[category].forEach(timeData => {
                    if (timeData.number.toString() === competitorNumber) {
                        const stageNumber = timeData.stage;
                        const formattedTime = timeData.formattedTime;
                        
                        // Actualizar en la tabla visual
                        updateStageTimeInResults(deviceId, stageNumber, formattedTime);
                        console.log(`🔄 Actualizado en tabla: ${competitorNumber} etapa ${stageNumber}: ${formattedTime}`);
                    }
                });
            }
        });
    });
    
    // Función adicional para limpiar ABANDONO donde hay tiempos reales
    setTimeout(() => {
        console.log('🧹 Limpieza final de ABANDONO...');
        const allTimeCells = document.querySelectorAll('.race-time-cell');
        allTimeCells.forEach(cell => {
            const timeSpan = cell.querySelector('.race-time-value');
            const abandonBtn = cell.querySelector('.race-abandon-btn');
            
            if (timeSpan && abandonBtn) {
                const timeText = timeSpan.textContent;
                if (timeText !== '--:--:--.--' && timeText !== 'ABANDONO') {
                    // Hay un tiempo real, asegurar que no esté marcado como abandono
                    timeSpan.classList.remove('abandoned');
                    // Ocultar el botón de abandono cuando hay tiempo real
                    abandonBtn.style.display = 'none';
                    console.log(`🧹 Limpieza final: ABANDONO eliminado para tiempo: ${timeText}`);
                } else {
                    // Mostrar el botón de abandono si no hay tiempo real
                    abandonBtn.style.display = 'block';
                }
            }
        });
    }, 100);
}

// Función para poblar datos de resultados
function populateRaceResultsData() {
    // Cargar configuración guardada al abrir resultados
    loadRaceConfig();
    
    console.log('🔍 Poblando datos de resultados...');
    console.log('📊 raceTimes disponible:', raceTimes);
    // Limpiar datos anteriores
    raceResultsData = {};
    allResultsData = {}; // Limpiar datos completos
    
    // Obtener datos de competidores registrados
    const competitorCards = document.querySelectorAll('.competitor-card');
    console.log('🔍 Competidores encontrados:', competitorCards.length);
    
    competitorCards.forEach(card => {
        const deviceId = card.getAttribute('data-device-id');
        const numberElement = card.querySelector('.competitor-number');
        const nameElement = card.querySelector('.competitor-name');
        const categoryElement = card.querySelector('.competitor-category');
        
        if (deviceId && numberElement && nameElement && categoryElement) {
            const number = numberElement.textContent;
            const name = nameElement.textContent;
            const category = categoryElement.textContent;
            
            const competitorData = {
                number: number,
                name: name,
                category: category,
                stages: {}
            };
            
            raceResultsData[deviceId] = competitorData;
            allResultsData[deviceId] = competitorData; // Guardar en datos completos
            
            // Obtener tiempos de etapas desde raceTimes
            const competitorNumber = number;
            let foundTimes = false;
            
            // Buscar en raceTimes por número de competidor
            ['stock', 'pro', 'crossCountry'].forEach(category => {
                if (raceTimes[category]) {
                    raceTimes[category].forEach(timeData => {
                        if (timeData.number.toString() === competitorNumber) {
                            const stageNumber = timeData.stage;
                            const formattedTime = timeData.formattedTime;
                            raceResultsData[deviceId].stages[stageNumber] = formattedTime;
                            foundTimes = true;
                            console.log(`✅ Tiempo encontrado para ${competitorNumber} etapa ${stageNumber}: ${formattedTime}`);
                        }
                    });
                }
            });
            
            // Si no se encontraron tiempos en raceTimes, buscar en las tarjetas
            if (!foundTimes) {
                const timeCards = card.querySelectorAll('.time-card');
                timeCards.forEach((timeCard, index) => {
                    const timeElement = timeCard.querySelector('.time-value');
                    if (timeElement) {
                        const stageNumber = index + 1;
                        const newTime = timeElement.textContent;
                        raceResultsData[deviceId].stages[stageNumber] = newTime;
                        
                        // Si llega un tiempo real y estaba marcado como abandono, eliminar abandono
                        if (newTime !== '--:--:--.--' && newTime !== 'ABANDONO') {
                            updateStageTimeInResults(deviceId, stageNumber, newTime);
                        }
                    }
                });
            }
        }
    });
    
    buildRaceResultsTable();
    
    // Actualizar selectores con configuración cargada
    updateConfigSelectors();
    
    // Después de construir la tabla, actualizar con tiempos reales
    updateRealTimesInTable();
}

// Función para construir tabla de resultados
function buildRaceResultsTable() {
    const tableBody = document.getElementById('raceResultsTableBody');
    const tableHead = document.getElementById('raceResultsTableHead');
    if (!tableBody || !tableHead) return;
    
    // Limpiar tabla
    tableBody.innerHTML = '';
    
    // Generar header dinámicamente
    const headerRow = tableHead.querySelector('tr');
    headerRow.innerHTML = '<th>Número</th><th>Nombre</th><th>Categoría</th>';
    
    // Agregar columnas de etapas según configuración
    for (let stage = 1; stage <= raceConfig.totalStages; stage++) {
        headerRow.innerHTML += `<th>Etapa ${stage}</th><th>PENAL ${stage}</th>`;
    }
    
    headerRow.innerHTML += '<th>Tiempo Total</th><th>RESULTADO</th>';
    
    // Obtener datos filtrados
    const filteredData = getFilteredResultsData();
    
    Object.keys(filteredData).forEach(deviceId => {
        const competitor = filteredData[deviceId];
        const row = document.createElement('tr');
        row.setAttribute('data-device-id', deviceId);
        
        // Número
        const numberCell = document.createElement('td');
        numberCell.textContent = competitor.number;
        row.appendChild(numberCell);
        
        // Nombre
        const nameCell = document.createElement('td');
        nameCell.textContent = competitor.name;
        row.appendChild(nameCell);
        
        // Categoría
        const categoryCell = document.createElement('td');
        categoryCell.className = 'race-category-cell';
        
        // Crear span con estilo según categoría
        const categorySpan = document.createElement('span');
        categorySpan.textContent = competitor.category;
        categorySpan.className = `race-category-${competitor.category.toLowerCase().replace(/\s+/g, '')}`;
        
        categoryCell.appendChild(categorySpan);
        row.appendChild(categoryCell);
        
        // Etapas con penalizaciones (según configuración)
        for (let stage = 1; stage <= raceConfig.totalStages; stage++) {
            const stageTime = competitor.stages[stage] || '--:--:--.--';
            
            // Celda de tiempo de etapa con opción de abandono
            const timeCell = document.createElement('td');
            timeCell.className = 'race-time-cell';
            
            // Contenedor para tiempo y botón de abandono
            const timeContainer = document.createElement('div');
            timeContainer.className = 'race-time-container';
            
            // Tiempo
            const timeSpan = document.createElement('span');
            timeSpan.className = 'race-time-value';
            timeSpan.textContent = stageTime;
            timeContainer.appendChild(timeSpan);
            
            // Botón de abandono
            const abandonButton = document.createElement('button');
            abandonButton.className = 'race-abandon-btn';
            abandonButton.textContent = 'ABANDONO';
            abandonButton.title = 'Marcar como abandono';
            abandonButton.onclick = () => {
                const isAbandoned = timeSpan.textContent === 'ABANDONO';
                if (isAbandoned) {
                    // Restaurar tiempo original
                    timeSpan.textContent = stageTime;
                    timeSpan.classList.remove('abandoned');
                    abandonButton.textContent = 'ABANDONO';
                    abandonButton.className = 'race-abandon-btn';
                } else {
                    // Marcar como abandono
                    timeSpan.textContent = 'ABANDONO';
                    timeSpan.classList.add('abandoned');
                    abandonButton.textContent = 'RESTAURAR';
                    abandonButton.className = 'race-abandon-btn active';
                }
                refreshRaceTotals(row, deviceId);
            };
            
            // Verificar si hay tiempo real y quitar abandono automáticamente
            if (stageTime !== '--:--:--.--' && stageTime !== 'ABANDONO') {
                timeSpan.textContent = stageTime;
                timeSpan.classList.remove('abandoned');
                // Si hay tiempo real, NO mostrar el botón de abandono
                abandonButton.style.display = 'none';
            } else {
                // Solo mostrar el botón si no hay tiempo real
                abandonButton.style.display = 'block';
            }
            timeContainer.appendChild(abandonButton);
            
            timeCell.appendChild(timeContainer);
            row.appendChild(timeCell);
            
            // Celda de penalización
            const penaltyCell = document.createElement('td');
            const penaltyInput = document.createElement('input');
            penaltyInput.type = 'text';
            penaltyInput.className = 'race-penalty-input';
            penaltyInput.placeholder = '+00:00:00';
            penaltyInput.value = racePenalties[`${deviceId}_${stage}`] || '';
            penaltyInput.readOnly = true; // Inicialmente en modo solo lectura
            
            // Aplicar clase de penalización si ya hay valor
            if (penaltyInput.value.trim()) {
                penaltyInput.classList.add('has-penalty');
            }
            penaltyInput.onchange = () => {
                racePenalties[`${deviceId}_${stage}`] = penaltyInput.value;
                
                // Agregar/quitar clase para borde rojo
                if (penaltyInput.value.trim()) {
                    penaltyInput.classList.add('has-penalty');
                } else {
                    penaltyInput.classList.remove('has-penalty');
                }
                
                refreshRaceTotals(row, deviceId);
            };
            penaltyInput.onkeypress = (e) => {
                // Permitir solo números, +, -, : y backspace
                const allowedChars = /[0-9+\-:]/;
                if (e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Tab' || e.key === 'Enter') {
                    return true;
                }
                if (!allowedChars.test(e.key)) {
                    e.preventDefault();
                    return false;
                }
            };
            penaltyCell.appendChild(penaltyInput);
            row.appendChild(penaltyCell);
        }
        
        // Tiempo total
        const totalCell = document.createElement('td');
        totalCell.className = 'race-total-cell';
        totalCell.textContent = computeRaceTotalTime(deviceId);
        row.appendChild(totalCell);
        
        // Resultado (posición)
        const resultCell = document.createElement('td');
        resultCell.className = 'race-result-cell';
        resultCell.textContent = '--';
        row.appendChild(resultCell);
        
        tableBody.appendChild(row);
    });
    
    // Calcular posiciones
    calculateRacePositions();
    
    // Limpiar automáticamente ABANDONO donde hay tiempos reales
    cleanupAbandonedTimes();
}

// Función para limpiar automáticamente ABANDONO donde hay tiempos reales
function cleanupAbandonedTimes() {
    console.log('🧹 Limpiando ABANDONO automáticamente...');
    
    const allTimeCells = document.querySelectorAll('.race-time-cell');
    allTimeCells.forEach(cell => {
        const timeSpan = cell.querySelector('.race-time-value');
        const abandonBtn = cell.querySelector('.race-abandon-btn');
        
        if (timeSpan && abandonBtn) {
            const timeText = timeSpan.textContent;
            
            // Si hay un tiempo real (no es --:--:--.-- ni ABANDONO), asegurar que no esté marcado como abandono
            if (timeText !== '--:--:--.--' && timeText !== 'ABANDONO') {
                timeSpan.classList.remove('abandoned');
                // Ocultar el botón de abandono cuando hay tiempo real
                abandonBtn.style.display = 'none';
                console.log(`🧹 ABANDONO limpiado para tiempo real: ${timeText}`);
            } else {
                // Mostrar el botón de abandono si no hay tiempo real
                abandonBtn.style.display = 'block';
            }
        }
    });
}

// Función para calcular tiempo de etapa con penalización
function computeStageTimeWithPenalty(baseTime, penalty) {
    if (baseTime === '--:--:--.--' || !penalty) {
        return baseTime;
    }
    
    // Convertir tiempo base a milisegundos
    const baseMs = parseTimeToMs(baseTime);
    if (baseMs === null) return baseTime;
    
    // Convertir penalización a milisegundos (sin centésimas)
    const penaltyMs = parsePenaltyToMs(penalty);
    if (penaltyMs === null) return baseTime;
    
    // Calcular tiempo total
    const totalMs = baseMs + penaltyMs;
    
    return formatTime(totalMs);
}

// Función para calcular tiempo total de carrera
function computeRaceTotalTime(deviceId) {
    let stageTimes = [];
    let hasAbandonment = false;
    
    // Recopilar todos los tiempos válidos
    for (let stage = 1; stage <= raceConfig.totalStages; stage++) {
        const baseTime = raceResultsData[deviceId]?.stages[stage];
        const penalty = racePenalties[`${deviceId}_${stage}`];
        
        // Verificar si la etapa está marcada como abandono
        const timeElement = document.querySelector(`[data-device-id="${deviceId}"] .race-time-value`);
        if (timeElement && timeElement.textContent === 'ABANDONO') {
            hasAbandonment = true;
            break; // Si hay abandono, no calcular más
        }
        
        if (baseTime && baseTime !== '--:--:--.--') {
            const stageTotal = computeStageTimeWithPenalty(baseTime, penalty);
            const stageMs = parseTimeToMs(stageTotal);
            
            if (stageMs !== null) {
                stageTimes.push({ stage, timeMs: stageMs, formattedTime: stageTotal });
            }
        }
    }
    
    if (hasAbandonment) {
        return 'ABANDONO';
    }
    
    if (stageTimes.length === 0) {
        return '--:--:--.--';
    }
    
    // Ordenar por tiempo (mejores primero) y tomar solo las etapas a considerar
    stageTimes.sort((a, b) => a.timeMs - b.timeMs);
    const bestStages = stageTimes.slice(0, raceConfig.stagesToConsider);
    
    // Sumar solo las mejores etapas
    const totalMs = bestStages.reduce((sum, stage) => sum + stage.timeMs, 0);
    
    console.log(`📊 ${raceResultsData[deviceId]?.number}: ${bestStages.length} mejores etapas de ${stageTimes.length} totales`);
    
    return formatTime(totalMs);
}

// Función para actualizar totales de fila
function refreshRaceTotals(row, deviceId) {
    const totalCell = row.querySelector('.race-total-cell');
    if (totalCell) {
        const totalTime = computeRaceTotalTime(deviceId);
        totalCell.textContent = totalTime;
        
        // Si es abandono, cambiar el estilo
        if (totalTime === 'ABANDONO') {
            totalCell.style.color = '#ff0000';
            totalCell.style.textShadow = '0 0 5px rgba(255, 0, 0, 0.5)';
        } else {
            totalCell.style.color = '#ffff00';
            totalCell.style.textShadow = '0 0 5px rgba(255, 255, 0, 0.5)';
        }
    }
    
    // Recalcular posiciones
    calculateRacePositions();
}

// Función para calcular posiciones de carrera
function calculateRacePositions() {
    const competitors = Object.keys(raceResultsData);
    const times = [];
    
    competitors.forEach(deviceId => {
        const totalTime = computeRaceTotalTime(deviceId);
        if (totalTime !== '--:--:--.--') {
            const timeMs = parseTimeToMs(totalTime);
            if (timeMs !== null) {
                times.push({ deviceId, timeMs, totalTime });
            }
        }
    });
    
    // Ordenar por tiempo
    times.sort((a, b) => a.timeMs - b.timeMs);
    
    // Actualizar posiciones en la tabla
    const tableBody = document.getElementById('raceResultsTableBody');
    if (tableBody) {
        const rows = tableBody.querySelectorAll('tr');
        rows.forEach(row => {
            const numberCell = row.cells[0];
            const deviceId = getDeviceIdFromRow(row);
            
            if (deviceId) {
                const position = times.findIndex(t => t.deviceId === deviceId) + 1;
                const resultCell = row.querySelector('.race-result-cell');
                if (resultCell) {
                    resultCell.textContent = position > 0 ? position : '--';
                }
            }
        });
    }
}

// Función auxiliar para obtener deviceId de una fila
function getDeviceIdFromRow(row) {
    const numberCell = row.cells[0];
    const number = numberCell.textContent;
    
    return Object.keys(raceResultsData).find(deviceId => 
        raceResultsData[deviceId].number === number
    );
}

// Función para parsear tiempo a milisegundos
function parseTimeToMs(timeString) {
    if (!timeString || timeString === '--:--:--.--') return null;
    
    const match = timeString.match(/(\d{2}):(\d{2}):(\d{2})\.(\d{2})/);
    if (!match) return null;
    
    const hours = parseInt(match[1]);
    const minutes = parseInt(match[2]);
    const seconds = parseInt(match[3]);
    const centiseconds = parseInt(match[4]);
    
    return (hours * 3600 + minutes * 60 + seconds) * 1000 + centiseconds * 10;
}

// Función para parsear penalización a milisegundos (sin centésimas)
function parsePenaltyToMs(penaltyString) {
    if (!penaltyString) return null;
    
    // Remover espacios y verificar si empieza con + o -
    const cleanPenalty = penaltyString.trim();
    const isPositive = !cleanPenalty.startsWith('-');
    const timePart = cleanPenalty.replace(/^[+-]/, '');
    
    // Formato: HH:MM:SS o MM:SS o SS
    let hours = 0, minutes = 0, seconds = 0;
    
    const parts = timePart.split(':');
    if (parts.length === 3) {
        // HH:MM:SS
        hours = parseInt(parts[0]) || 0;
        minutes = parseInt(parts[1]) || 0;
        seconds = parseInt(parts[2]) || 0;
    } else if (parts.length === 2) {
        // MM:SS
        minutes = parseInt(parts[0]) || 0;
        seconds = parseInt(parts[1]) || 0;
    } else if (parts.length === 1) {
        // SS
        seconds = parseInt(parts[0]) || 0;
    } else {
        return null;
    }
    
    const totalMs = (hours * 3600 + minutes * 60 + seconds) * 1000;
    return isPositive ? totalMs : -totalMs;
}

// Función para descargar resultados en CSV
function downloadRaceResultsCSV() {
    let csv = 'Número,Nombre,Categoría,Etapa 1,PENAL 1,Etapa 2,PENAL 2,Etapa 3,PENAL 3,Etapa 4,PENAL 4,Etapa 5,PENAL 5,Tiempo Total,RESULTADO\n';
    
    const tableBody = document.getElementById('raceResultsTableBody');
    if (tableBody) {
        const rows = tableBody.querySelectorAll('tr');
        rows.forEach(row => {
            const cells = row.querySelectorAll('td');
            const rowData = [];
            
            cells.forEach((cell, index) => {
                if (index % 2 === 0 || index >= 10) { // Solo tiempos y totales
                    rowData.push(`"${cell.textContent}"`);
                } else { // Penalizaciones
                    const input = cell.querySelector('input');
                    rowData.push(`"${input ? input.value : ''}"`);
                }
            });
            
            csv += rowData.join(',') + '\n';
        });
    }
    
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'resultados_carrera.csv';
    a.click();
    window.URL.revokeObjectURL(url);
}

// Función para descargar resultados en PDF
function downloadRaceResultsPDF() {
    // Crear nueva instancia de jsPDF
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    
    // Configurar página
    const pageWidth = doc.internal.pageSize.width;
    const pageHeight = doc.internal.pageSize.height;
    const margin = 15;
    
    // ===== ENCABEZADO COMPACTO =====
    // Título principal
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('RESULTADOS OFICIALES DE CARRERA', pageWidth/2, 15, { align: 'center' });
    
    // Línea decorativa
    doc.setDrawColor(66, 153, 225);
    doc.setLineWidth(0.2);
    doc.line(margin, 18, pageWidth - margin, 18);
    
    // ===== INFORMACIÓN DE CONFIGURACIÓN COMPACTA =====
    doc.setFontSize(6);
    doc.setFont('helvetica', 'normal');
    doc.text(`Etapas: ${raceConfig.totalStages} | Considerar: ${raceConfig.stagesToConsider} | Filtro: ${getCurrentFilterText()} | Competidores: ${getCompetitorCount()}`, margin, 25);
    
    // ===== TABLA DE RESULTADOS OPTIMIZADA =====
    const tableBody = document.getElementById('raceResultsTableBody');
    if (!tableBody) return;
    
    const rows = tableBody.querySelectorAll('tr');
    const tableData = [];
    
    // Preparar encabezados compactos
    const headers = ['Pos', 'N°', 'Nombre', 'Cat'];
    for (let stage = 1; stage <= raceConfig.totalStages; stage++) {
        headers.push(`E${stage}`);
        headers.push(`P${stage}`);
    }
    headers.push('Total', 'Res');
    
    // Preparar datos de filas
    rows.forEach((row, rowIndex) => {
        const cells = row.querySelectorAll('td');
        const rowData = [];
        
        // Posición
        rowData.push((rowIndex + 1).toString());
        
        cells.forEach((cell, index) => {
            if (index % 2 === 0 || index >= 10) { // Solo tiempos y totales
                rowData.push(cell.textContent);
            } else { // Penalizaciones
                const input = cell.querySelector('input');
                rowData.push(input ? input.value : '');
            }
        });
        
        tableData.push(rowData);
    });
    
    // Generar tabla optimizada
    doc.autoTable({
        head: [headers],
        body: tableData,
        startY: 30,
        styles: {
            fontSize: 5,
            cellPadding: 1,
            lineColor: [66, 153, 225],
            lineWidth: 0.1
        },
        headStyles: {
            fillColor: [26, 73, 106],
            textColor: 255,
            fontStyle: 'bold',
            fontSize: 6
        },
        alternateRowStyles: {
            fillColor: [248, 249, 250]
        },
        columnStyles: {
            0: { cellWidth: 6, halign: 'center' }, // Posición
            1: { cellWidth: 10, halign: 'center', fontStyle: 'bold' }, // Número
            2: { cellWidth: 25, halign: 'left' }, // Nombre
            3: { cellWidth: 12, halign: 'center' }, // Categoría
        },
        didParseCell: function(data) {
            // Colorear categorías
            if (data.column.index === 3 && data.row.index > 0) {
                const category = data.cell.text.join('');
                if (category === 'STOCK') {
                    data.cell.styles.fillColor = [255, 152, 0];
                    data.cell.styles.textColor = 255;
                    data.cell.styles.fontStyle = 'bold';
                } else if (category === 'PRO') {
                    data.cell.styles.fillColor = [25, 118, 210];
                    data.cell.styles.textColor = 255;
                    data.cell.styles.fontStyle = 'bold';
                } else if (category === 'CROSS COUNTRY') {
                    data.cell.styles.fillColor = [46, 125, 50];
                    data.cell.styles.textColor = 255;
                    data.cell.styles.fontStyle = 'bold';
                }
            }
            
            // Resaltar posiciones top 3
            if (data.column.index === 0 && data.row.index > 0) {
                const position = parseInt(data.cell.text.join(''));
                if (position === 1) {
                    data.cell.styles.fillColor = [255, 215, 0]; // Oro
                    data.cell.styles.textColor = 0;
                    data.cell.styles.fontStyle = 'bold';
                } else if (position === 2) {
                    data.cell.styles.fillColor = [192, 192, 192]; // Plata
                    data.cell.styles.textColor = 0;
                    data.cell.styles.fontStyle = 'bold';
                } else if (position === 3) {
                    data.cell.styles.fillColor = [205, 127, 50]; // Bronce
                    data.cell.styles.textColor = 255;
                    data.cell.styles.fontStyle = 'bold';
                }
            }
            
            // Ajustar ancho de columnas de etapas y penalizaciones
            if (data.column.index >= 4) {
                data.cell.styles.cellWidth = 14;
                data.cell.styles.halign = 'center';
                data.cell.styles.fontSize = 5;
                data.cell.styles.fontFamily = 'courier';
            }
        },
        didDrawPage: function(data) {
            // Agregar líneas decorativas en cada página
            doc.setDrawColor(66, 153, 225);
            doc.setLineWidth(0.2);
            doc.line(margin, data.cursor.y + 3, pageWidth - margin, data.cursor.y + 3);
        }
    });
    
    // ===== PIE DE PÁGINA COMPACTO =====
    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        
        // Línea superior del pie
        doc.setDrawColor(66, 153, 225);
        doc.setLineWidth(0.2);
        doc.line(margin, pageHeight - 15, pageWidth - margin, pageHeight - 15);
        
        // Información del pie
        doc.setFontSize(6);
        doc.setFont('helvetica', 'normal');
        doc.text(`Página ${i} de ${pageCount}`, pageWidth/2, pageHeight - 8, { align: 'center' });
        doc.text(`Generado: ${new Date().toLocaleDateString('es-ES', { 
            year: 'numeric', 
            month: '2-digit', 
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
        })}`, margin, pageHeight - 8);
        doc.text('DT RACE', pageWidth - margin, pageHeight - 8, { align: 'right' });
    }
    
    // Descargar PDF
    doc.save('resultados_oficiales_carrera.pdf');
}

// Función auxiliar para obtener el número de competidores
function getCompetitorCount() {
    const tableBody = document.getElementById('raceResultsTableBody');
    if (!tableBody) return 0;
    return tableBody.querySelectorAll('tr').length;
}

// Función auxiliar para obtener texto del filtro actual
function getCurrentFilterText() {
    const filterSelect = document.getElementById('resultsFilter');
    if (!filterSelect) return 'Todos los competidores';
    
    const selectedOption = filterSelect.options[filterSelect.selectedIndex];
    return selectedOption ? selectedOption.text : 'Todos los competidores';
}

// ===== SISTEMA DE GESTIÓN DE CLAVES MAESTRAS =====

// Variables globales para las claves
let systemKeys = {
    config: '0707',
    clear: '0707',
    emergency: '0707',
    master: 'ce1fri'
};

// Cargar claves desde el servidor al iniciar
async function loadSystemKeys() {
    try {
        const response = await fetch('/api/system-keys');
        if (response.ok) {
            const keys = await response.json();
            systemKeys = { ...systemKeys, ...keys };
            console.log('🔑 Claves del sistema cargadas desde servidor');
        }
    } catch (error) {
        console.log('⚠️ No se pudieron cargar claves del servidor, usando valores por defecto');
    }
}

// Función para abrir modal de gestión de claves
function openMasterKeyModal() {
    const modal = document.getElementById('masterKeyModal');
    if (modal) {
        modal.style.display = 'block';
        document.getElementById('masterPassword').value = '';
        document.getElementById('masterAuthMessage').textContent = '';
        document.getElementById('keyManagementSection').style.display = 'none';
        document.getElementById('masterPassword').focus();
    }
}

// Función para cerrar modal de gestión de claves
function closeMasterKeyModal() {
    const modal = document.getElementById('masterKeyModal');
    if (modal) {
        modal.style.display = 'none';
    }
}

// Función para manejar tecla Enter en clave maestra
function handleMasterPasswordKeypress(event) {
    if (event.key === 'Enter') {
        verifyMasterPassword();
    }
}

// Función para verificar clave maestra
function verifyMasterPassword() {
    const masterPassword = document.getElementById('masterPassword').value;
    const messageElement = document.getElementById('masterAuthMessage');
    
    if (masterPassword === systemKeys.master) {
        messageElement.textContent = '✅ Clave maestra correcta';
        messageElement.className = 'auth-message success';
        
        // Mostrar sección de gestión de claves
        document.getElementById('keyManagementSection').style.display = 'block';
        
        // Cargar claves actuales en los campos
        document.getElementById('newConfigKey').value = systemKeys.config;
        document.getElementById('newClearKey').value = systemKeys.clear;
        document.getElementById('newEmergencyKey').value = systemKeys.emergency;
        document.getElementById('newMasterKey').value = systemKeys.master;
        
        console.log('🔑 Acceso autorizado a gestión de claves');
    } else {
        messageElement.textContent = '❌ Clave maestra incorrecta';
        messageElement.className = 'auth-message error';
        console.log('❌ Intento de acceso no autorizado a gestión de claves');
    }
}

// Función para guardar todas las claves en el servidor
async function saveAllKeys() {
    const newKeys = {
        config: document.getElementById('newConfigKey').value,
        clear: document.getElementById('newClearKey').value,
        emergency: document.getElementById('newEmergencyKey').value,
        master: document.getElementById('newMasterKey').value
    };
    
    // Validar que las claves no estén vacías
    for (const [key, value] of Object.entries(newKeys)) {
        if (!value || value.trim() === '') {
            showKeyMessage('❌ Todas las claves deben tener un valor', 'error');
            return;
        }
    }
    
    try {
        const response = await fetch('/api/system-keys', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(newKeys)
        });
        
        if (response.ok) {
            // Actualizar claves en memoria
            systemKeys = { ...systemKeys, ...newKeys };
            
            showKeyMessage('✅ Todas las claves guardadas exitosamente en el servidor', 'success');
            console.log('🔑 Claves del sistema actualizadas:', newKeys);
            
            // Cerrar modal después de 2 segundos
            setTimeout(() => {
                closeMasterKeyModal();
            }, 2000);
        } else {
            const error = await response.text();
            showKeyMessage(`❌ Error al guardar claves: ${error}`, 'error');
        }
    } catch (error) {
        showKeyMessage(`❌ Error de conexión: ${error.message}`, 'error');
    }
}

// Función para restaurar claves por defecto
async function resetToDefaults() {
    const defaultKeys = {
        config: '0707',
        clear: '0707',
        emergency: '0707',
        master: 'ce1fri'
    };
    
    try {
        const response = await fetch('/api/system-keys', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(defaultKeys)
        });
        
        if (response.ok) {
            // Actualizar claves en memoria
            systemKeys = { ...systemKeys, ...defaultKeys };
            
            // Actualizar campos del formulario
            document.getElementById('newConfigKey').value = defaultKeys.config;
            document.getElementById('newClearKey').value = defaultKeys.clear;
            document.getElementById('newEmergencyKey').value = defaultKeys.emergency;
            document.getElementById('newMasterKey').value = defaultKeys.master;
            
            showKeyMessage('✅ Claves restauradas a valores por defecto', 'success');
            console.log('🔑 Claves del sistema restauradas a valores por defecto');
        } else {
            const error = await response.text();
            showKeyMessage(`❌ Error al restaurar claves: ${error}`, 'error');
        }
    } catch (error) {
        showKeyMessage(`❌ Error de conexión: ${error.message}`, 'error');
    }
}

// Función para mostrar mensajes en el modal de claves
function showKeyMessage(message, type) {
    const messageElement = document.getElementById('keySaveMessage');
    messageElement.textContent = message;
    messageElement.className = `key-message ${type}`;
}

// ===== SISTEMA DE EDICIÓN DE PENALIZACIONES =====

// Variable global para el estado de edición de penalizaciones
let isPenaltiesEditing = false;

// Función para alternar el modo de edición de penalizaciones
async function togglePenaltiesEdit() {
    if (!isPenaltiesEditing) {
        // Iniciar modo de edición - solicitar clave
        const code = prompt('🔐 Ingrese la clave de seguridad para editar penalizaciones:');
        
        if (code === systemKeys.config) {
            // Clave correcta - activar modo de edición
            isPenaltiesEditing = true;
            activatePenaltiesEditMode();
            console.log('✅ Modo de edición de penalizaciones activado');
        } else if (code !== null) {
            // Clave incorrecta
            alert('❌ Clave incorrecta. Acción cancelada.');
            console.log('❌ Intento de acceso no autorizado a edición de penalizaciones');
        }
    } else {
        // Finalizar modo de edición
        await savePenaltiesChanges();
        isPenaltiesEditing = false;
        deactivatePenaltiesEditMode();
        console.log('✅ Modo de edición de penalizaciones desactivado');
    }
}

// Función para activar el modo de edición de penalizaciones
function activatePenaltiesEditMode() {
    const editBtn = document.getElementById('penaltiesEditBtn');
    if (editBtn) {
        editBtn.textContent = '💾 FINALIZAR';
        editBtn.classList.add('editing');
        editBtn.title = 'Finalizar edición de penalizaciones';
    }
    
    // Hacer editables todos los campos de penalización
    const penaltyInputs = document.querySelectorAll('.race-penalty-input');
    penaltyInputs.forEach(input => {
        input.readOnly = false;
        input.style.backgroundColor = 'rgba(255, 193, 7, 0.1)';
        input.style.borderColor = '#ffc107';
        input.style.color = '#ffc107';
        input.style.fontWeight = 'bold';
    });
    
    console.log('🎨 Campos de penalización habilitados para edición');
}

// Función para desactivar el modo de edición de penalizaciones
function deactivatePenaltiesEditMode() {
    const editBtn = document.getElementById('penaltiesEditBtn');
    if (editBtn) {
        editBtn.textContent = '⚖️ PENALIZACIONES';
        editBtn.classList.remove('editing');
        editBtn.title = 'Editar penalizaciones';
    }
    
    // Deshabilitar todos los campos de penalización
    const penaltyInputs = document.querySelectorAll('.race-penalty-input');
    penaltyInputs.forEach(input => {
        input.readOnly = true;
        input.style.backgroundColor = '';
        input.style.borderColor = '';
        input.style.color = '';
        input.style.fontWeight = '';
    });
    
    console.log('🔒 Campos de penalización deshabilitados');
}

// Función para guardar los cambios de penalizaciones
async function savePenaltiesChanges() {
    try {
        // Recopilar todos los cambios de penalizaciones
        const penaltyInputs = document.querySelectorAll('.race-penalty-input');
        let changesCount = 0;
        
        penaltyInputs.forEach(input => {
            const deviceId = input.closest('tr').getAttribute('data-device-id');
            const stageMatch = input.closest('td').previousElementSibling?.textContent.match(/Etapa (\d+)/);
            
            if (deviceId && stageMatch) {
                const stage = parseInt(stageMatch[1]);
                const penaltyKey = `${deviceId}_${stage}`;
                const newValue = input.value.trim();
                
                // Actualizar en el objeto global de penalizaciones
                if (newValue !== '') {
                    racePenalties[penaltyKey] = newValue;
                    changesCount++;
                } else {
                    // Si está vacío, eliminar la penalización
                    delete racePenalties[penaltyKey];
                }
            }
        });
        
        // Guardar penalizaciones en el servidor
        const saveSuccess = await savePenaltiesToServer();
        
        // Recalcular tiempos totales
        const allRows = document.querySelectorAll('#raceResultsTableBody tr');
        allRows.forEach(row => {
            const deviceId = row.getAttribute('data-device-id');
            if (deviceId) {
                refreshRaceTotals(row, deviceId);
            }
        });
        
        if (saveSuccess) {
            console.log(`✅ ${changesCount} cambios de penalizaciones guardados en servidor`);
            alert(`✅ ${changesCount} cambios de penalizaciones guardados exitosamente en el servidor`);
        } else {
            console.warn(`⚠️ ${changesCount} cambios guardados localmente, pero no se pudieron guardar en servidor`);
            alert(`⚠️ ${changesCount} cambios guardados localmente, pero no se pudieron guardar en servidor`);
        }
        
    } catch (error) {
        console.error('❌ Error guardando cambios de penalizaciones:', error);
        alert('❌ Error guardando cambios de penalizaciones');
    }
}

// Función para verificar si hay cambios pendientes al cerrar el modal
async function checkPenaltiesChangesOnClose() {
    if (isPenaltiesEditing) {
        const hasChanges = confirm('⚠️ Hay cambios de penalizaciones pendientes. ¿Desea guardarlos antes de cerrar?');
        if (hasChanges) {
            await savePenaltiesChanges();
        }
        isPenaltiesEditing = false;
        deactivatePenaltiesEditMode();
    }
}

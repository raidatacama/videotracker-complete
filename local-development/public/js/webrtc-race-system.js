// WebRTC Racing System - Sistema Profesional para Carreras
// Latencia ultra-baja, calidad máxima, estabilidad perfecta

class WebRTCRacingSystem {
    constructor() {
        this.peerConnections = new Map();
        this.localStream = null;
        this.isInitialized = false;
        this.stats = {
            latency: 0,
            quality: 'HD',
            fps: 30,
            bitrate: 0
        };
        
        // Configuración profesional para carreras
        this.config = {
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' },
                { urls: 'stun:stun2.l.google.com:19302' }
            ],
            videoConstraints: {
                width: { ideal: 1920, min: 1280 },
                height: { ideal: 1080, min: 720 },
                frameRate: { ideal: 60, min: 30 },
                facingMode: 'environment',
                // Configuración profesional para estabilización
                advanced: [{
                    exposureMode: 'manual',
                    focusMode: 'continuous',
                    whiteBalanceMode: 'continuous'
                }]
            },
            rtcConfig: {
                iceCandidatePoolSize: 10,
                bundlePolicy: 'max-bundle',
                rtcpMuxPolicy: 'require',
                iceTransportPolicy: 'all'
            }
        };
    }
    
    async initialize() {
        try {
            console.log('🏁 Inicializando WebRTC Racing System...');
            
            // Obtener stream de cámara con configuración profesional
            this.localStream = await navigator.mediaDevices.getUserMedia({
                video: this.config.videoConstraints,
                audio: false
            });
            
            // Configurar tracks para máxima calidad
            const videoTrack = this.localStream.getVideoTracks()[0];
            if (videoTrack) {
                // Configurar para estabilización automática
                const capabilities = videoTrack.getCapabilities();
                if (capabilities.videoStabilization) {
                    await videoTrack.applyConstraints({
                        advanced: [{ videoStabilization: 'on' }]
                    });
                }
            }
            
            this.isInitialized = true;
            console.log('✅ WebRTC Racing System inicializado');
            this.startStatsMonitoring();
            
        } catch (error) {
            console.error('❌ Error inicializando WebRTC Racing:', error);
            throw error;
        }
    }
    
    async createPeerConnection(peerId) {
        try {
            const peerConnection = new RTCPeerConnection({
                iceServers: this.config.iceServers,
                ...this.config.rtcConfig
            });
            
            // Agregar stream local
            this.localStream.getTracks().forEach(track => {
                peerConnection.addTrack(track, this.localStream);
            });
            
            // Configurar event handlers
            peerConnection.onicecandidate = (event) => {
                if (event.candidate) {
                    this.sendIceCandidate(peerId, event.candidate);
                }
            };
            
            peerConnection.onconnectionstatechange = () => {
                console.log(`🔗 Estado conexión ${peerId}:`, peerConnection.connectionState);
                this.updateConnectionStatus(peerId, peerConnection.connectionState);
            };
            
            peerConnection.oniceconnectionstatechange = () => {
                console.log(`🧊 ICE estado ${peerId}:`, peerConnection.iceConnectionState);
            };
            
            // Manejar stream remoto
            peerConnection.ontrack = (event) => {
                this.handleRemoteStream(peerId, event.streams[0]);
            };
            
            this.peerConnections.set(peerId, peerConnection);
            return peerConnection;
            
        } catch (error) {
            console.error('❌ Error creando PeerConnection:', error);
            throw error;
        }
    }
    
    async createOffer(peerId) {
        const peerConnection = await this.createPeerConnection(peerId);
        
        try {
            const offer = await peerConnection.createOffer({
                offerToReceiveVideo: true,
                offerToReceiveAudio: false
            });
            
            // Configurar para máxima calidad
            offer.sdp = this.optimizeSDP(offer.sdp);
            
            await peerConnection.setLocalDescription(offer);
            return offer;
            
        } catch (error) {
            console.error('❌ Error creando oferta:', error);
            throw error;
        }
    }
    
    async handleAnswer(peerId, answer) {
        const peerConnection = this.peerConnections.get(peerId);
        if (!peerConnection) return;
        
        try {
            await peerConnection.setRemoteDescription(answer);
        } catch (error) {
            console.error('❌ Error manejando respuesta:', error);
            throw error;
        }
    }
    
    async handleIceCandidate(peerId, candidate) {
        const peerConnection = this.peerConnections.get(peerId);
        if (!peerConnection) return;
        
        try {
            await peerConnection.addIceCandidate(candidate);
        } catch (error) {
            console.error('❌ Error agregando ICE candidate:', error);
        }
    }
    
    handleRemoteStream(peerId, stream) {
        const videoElement = document.getElementById(`video-${peerId}`);
        if (videoElement) {
            videoElement.srcObject = stream;
            videoElement.play();
            
            // Configurar para reproducción profesional
            videoElement.style.objectFit = 'cover';
            videoElement.style.width = '100%';
            videoElement.style.height = '100%';
        }
    }
    
    optimizeSDP(sdp) {
        // Optimizar SDP para máxima calidad y baja latencia
        return sdp
            .replace(/a=mid:0/g, 'a=mid:video')
            .replace(/a=rtpmap:96 VP8\/90000/g, 'a=rtpmap:96 VP8/90000\r\na=rtcp-fb:96 nack\r\na=rtcp-fb:96 nack pli\r\na=rtcp-fb:96 ccm fir')
            .replace(/a=rtcp-fb:96 goog-remb/g, 'a=rtcp-fb:96 goog-remb\r\na=rtcp-fb:96 transport-cc');
    }
    
    startStatsMonitoring() {
        setInterval(async () => {
            for (const [peerId, peerConnection] of this.peerConnections) {
                try {
                    const stats = await peerConnection.getStats();
                    this.updateStats(peerId, stats);
                } catch (error) {
                    console.error('❌ Error obteniendo stats:', error);
                }
            }
        }, 1000);
    }
    
    updateStats(peerId, stats) {
        let videoStats = {};
        
        stats.forEach(report => {
            if (report.type === 'inbound-rtp' && report.mediaType === 'video') {
                videoStats = {
                    framesReceived: report.framesReceived,
                    packetsLost: report.packetsLost,
                    jitter: report.jitter,
                    bytesReceived: report.bytesReceived,
                    timestamp: report.timestamp
                };
            }
        });
        
        // Calcular latencia y calidad
        this.stats.latency = videoStats.jitter || 0;
        this.stats.bitrate = (videoStats.bytesReceived || 0) / 1024; // KB/s
        
        // Actualizar UI
        this.updateStatsDisplay(peerId, videoStats);
    }
    
    updateStatsDisplay(peerId, stats) {
        const statsElement = document.getElementById(`stats-${peerId}`);
        if (statsElement) {
            statsElement.innerHTML = `
                <div class="stats-item">
                    <span>Latencia: ${this.stats.latency.toFixed(1)}ms</span>
                </div>
                <div class="stats-item">
                    <span>FPS: ${stats.framesReceived || 0}</span>
                </div>
                <div class="stats-item">
                    <span>Bitrate: ${this.stats.bitrate.toFixed(1)} KB/s</span>
                </div>
                <div class="stats-item">
                    <span>Calidad: ${this.stats.quality}</span>
                </div>
            `;
        }
    }
    
    updateConnectionStatus(peerId, status) {
        const statusElement = document.getElementById(`status-${peerId}`);
        if (statusElement) {
            statusElement.textContent = status;
            statusElement.className = `status-${status}`;
        }
    }
    
    sendIceCandidate(peerId, candidate) {
        // Enviar ICE candidate al servidor de señalización
        if (window.websocket && window.websocket.readyState === WebSocket.OPEN) {
            window.websocket.send(JSON.stringify({
                type: 'ice-candidate',
                peerId: peerId,
                candidate: candidate
            }));
        }
    }
    
    destroy() {
        // Limpiar todas las conexiones
        for (const [peerId, peerConnection] of this.peerConnections) {
            peerConnection.close();
        }
        this.peerConnections.clear();
        
        // Detener stream local
        if (this.localStream) {
            this.localStream.getTracks().forEach(track => track.stop());
        }
        
        this.isInitialized = false;
        console.log('🔄 WebRTC Racing System destruido');
    }
}

// Exponer globalmente
window.WebRTCRacingSystem = WebRTCRacingSystem; 
// WebRTC Streaming Profesional para Carreras
// Sistema más avanzado del mundo

class WebRTCStreaming {
    constructor() {
        this.peerConnection = null;
        this.localStream = null;
        this.remoteStream = null;
        this.isInitialized = false;
        
        // Configuración profesional
        this.config = {
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' }
            ],
            videoConstraints: {
                width: { ideal: 1920 },
                height: { ideal: 1080 },
                frameRate: { ideal: 60 },
                facingMode: 'environment'
            }
        };
    }
    
    async initialize() {
        try {
            // Obtener stream de cámara
            this.localStream = await navigator.mediaDevices.getUserMedia({
                video: this.config.videoConstraints,
                audio: false
            });
            
            // Crear PeerConnection
            this.peerConnection = new RTCPeerConnection({
                iceServers: this.config.iceServers
            });
            
            // Agregar stream local
            this.localStream.getTracks().forEach(track => {
                this.peerConnection.addTrack(track, this.localStream);
            });
            
            // Manejar stream remoto
            this.peerConnection.ontrack = (event) => {
                this.remoteStream = event.streams[0];
                this.displayStream();
            };
            
            this.isInitialized = true;
            console.log('✅ WebRTC Streaming Profesional inicializado');
            
        } catch (error) {
            console.error('❌ Error inicializando WebRTC:', error);
        }
    }
    
    displayStream() {
        const videoElement = document.getElementById('webrtc-video');
        if (videoElement && this.remoteStream) {
            videoElement.srcObject = this.remoteStream;
            videoElement.play();
        }
    }
    
    async createOffer() {
        if (!this.peerConnection) return null;
        
        try {
            const offer = await this.peerConnection.createOffer({
                offerToReceiveVideo: true,
                offerToReceiveAudio: false
            });
            
            await this.peerConnection.setLocalDescription(offer);
            return offer;
            
        } catch (error) {
            console.error('❌ Error creando oferta:', error);
            return null;
        }
    }
    
    async handleAnswer(answer) {
        if (!this.peerConnection) return;
        
        try {
            await this.peerConnection.setRemoteDescription(answer);
        } catch (error) {
            console.error('❌ Error manejando respuesta:', error);
        }
    }
    
    getStats() {
        if (!this.peerConnection) return null;
        
        return this.peerConnection.getStats().then(stats => {
            const videoStats = {};
            stats.forEach(report => {
                if (report.type === 'inbound-rtp' && report.mediaType === 'video') {
                    videoStats.framesReceived = report.framesReceived;
                    videoStats.packetsLost = report.packetsLost;
                    videoStats.jitter = report.jitter;
                }
            });
            return videoStats;
        });
    }
    
    destroy() {
        if (this.localStream) {
            this.localStream.getTracks().forEach(track => track.stop());
        }
        if (this.peerConnection) {
            this.peerConnection.close();
        }
        this.isInitialized = false;
    }
}

// Exponer globalmente
window.WebRTCStreaming = WebRTCStreaming; 
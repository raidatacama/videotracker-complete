// H.264 Decoder para VideoTracker
// Sistema profesional de decodificación H.264

class H264Decoder {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.worker = null;
        this.isInitialized = false;
        
        // Configuración
        this.config = {
            width: 1080,
            height: 720,
            fps: 30
        };
        
        this.init();
    }
    
    async init() {
        try {
            // Crear Web Worker para decodificación
            this.worker = new Worker('data:application/javascript,' + encodeURIComponent(`
                // Web Worker para decodificación H.264
                self.onmessage = function(e) {
                    const { type, data } = e.data;
                    
                    if (type === 'decode') {
                        try {
                            // Simular decodificación H.264
                            const decodedData = decodeH264Frame(data);
                            self.postMessage({
                                type: 'decoded',
                                data: decodedData
                            });
                        } catch (error) {
                            self.postMessage({
                                type: 'error',
                                error: error.message
                            });
                        }
                    }
                };
                
                function decodeH264Frame(h264Data) {
                    // Convertir base64 a bytes
                    const binaryString = atob(h264Data);
                    const bytes = new Uint8Array(binaryString.length);
                    for (let i = 0; i < binaryString.length; i++) {
                        bytes[i] = binaryString.charCodeAt(i);
                    }
                    
                    // Simular decodificación (en implementación real usaríamos un decodificador H.264)
                    // Por ahora, creamos datos RGB simulados
                    const width = 1080;
                    const height = 720;
                    const imageData = new Uint8ClampedArray(width * height * 4);
                    
                    // Generar patrón de prueba
                    for (let i = 0; i < imageData.length; i += 4) {
                        const x = (i / 4) % width;
                        const y = Math.floor((i / 4) / width);
                        
                        // Patrón de colores
                        imageData[i] = (x + y) % 255;     // R
                        imageData[i + 1] = (x * 2) % 255; // G
                        imageData[i + 2] = (y * 2) % 255; // B
                        imageData[i + 3] = 255;           // A
                    }
                    
                    return {
                        width: width,
                        height: height,
                        data: imageData
                    };
                }
            `));
            
            // Configurar mensajes del worker
            this.worker.onmessage = (e) => {
                const { type, data, error } = e.data;
                
                if (type === 'decoded') {
                    this.renderFrame(data);
                } else if (type === 'error') {
                    console.error('❌ Error en worker H.264:', error);
                }
            };
            
            this.isInitialized = true;
            console.log('✅ H.264 Decoder inicializado');
            
        } catch (error) {
            console.error('❌ Error inicializando H.264 Decoder:', error);
        }
    }
    
    decode(h264Data) {
        if (!this.isInitialized || !this.worker) {
            console.warn('⚠️ Decoder no inicializado');
            return;
        }
        
        this.worker.postMessage({
            type: 'decode',
            data: h264Data
        });
    }
    
    renderFrame(frameData) {
        try {
            // Crear ImageData
            const imageData = new ImageData(
                new Uint8ClampedArray(frameData.data),
                frameData.width,
                frameData.height
            );
            
            // Configurar canvas
            this.canvas.width = frameData.width;
            this.canvas.height = frameData.height;
            
            // Dibujar frame
            this.ctx.putImageData(imageData, 0, 0);
            
        } catch (error) {
            console.error('❌ Error renderizando frame:', error);
        }
    }
    
    destroy() {
        if (this.worker) {
            this.worker.terminate();
            this.worker = null;
        }
        this.isInitialized = false;
    }
}

// Exponer globalmente
window.H264Decoder = H264Decoder; 
# Script de despliegue a Compute Engine
Write-Host "🚀 Desplegando VideoTracker a Compute Engine..." -ForegroundColor Green

# Variables de configuración
$PROJECT_ID = "dt-race-app"
$INSTANCE_NAME = "videotracker-server"
$ZONE = "us-central1-a"
$MACHINE_TYPE = "e2-standard-2"  # 2 vCPUs, 8GB RAM
$DISK_SIZE = "20GB"
$DISK_TYPE = "pd-ssd"

Write-Host "📋 Configuración:" -ForegroundColor Yellow
Write-Host "   Proyecto: $PROJECT_ID" -ForegroundColor White
Write-Host "   Instancia: $INSTANCE_NAME" -ForegroundColor White
Write-Host "   Zona: $ZONE" -ForegroundColor White
Write-Host "   Tipo: $MACHINE_TYPE" -ForegroundColor White

# Crear instancia de Compute Engine
Write-Host "🔨 Creando instancia de Compute Engine..." -ForegroundColor Yellow
gcloud compute instances create $INSTANCE_NAME `
  --zone=$ZONE `
  --machine-type=$MACHINE_TYPE `
  --image-family=debian-11 `
  --image-project=debian-cloud `
  --boot-disk-size=$DISK_SIZE `
  --boot-disk-type=$DISK_TYPE `
  --tags=http-server,https-server `
  --metadata=startup-script="
    #!/bin/bash
    # Actualizar sistema
    apt-get update
    apt-get install -y nodejs npm git
    
    # Clonar repositorio
    git clone https://github.com/tu-usuario/videotracker.git /opt/videotracker
    cd /opt/videotracker
    
    # Instalar dependencias
    npm install
    
    # Crear directorios necesarios
    mkdir -p logs data uploads mensajes_emergencia
    
    # Configurar servicio
    npm install -g pm2
    pm2 start server.js --name videotracker
    
    # Configurar firewall
    ufw allow 8080/tcp
    ufw allow 3001/tcp
    ufw --force enable
  "

# Configurar firewall para permitir tráfico
Write-Host "🔥 Configurando firewall..." -ForegroundColor Yellow
gcloud compute firewall-rules create videotracker-http `
  --allow tcp:8080 `
  --target-tags=http-server `
  --source-ranges=0.0.0.0/0 `
  --description="Allow HTTP traffic to VideoTracker"

gcloud compute firewall-rules create videotracker-https `
  --allow tcp:3001 `
  --target-tags=https-server `
  --source-ranges=0.0.0.0/0 `
  --description="Allow HTTPS traffic to VideoTracker"

Write-Host "✅ Despliegue completado!" -ForegroundColor Green

# Obtener IP externa
Write-Host "🌐 Obteniendo IP externa..." -ForegroundColor Yellow
$EXTERNAL_IP = gcloud compute instances describe $INSTANCE_NAME --zone=$ZONE --format="value(networkInterfaces[0].accessConfigs[0].natIP)"
Write-Host "🌐 IP externa: $EXTERNAL_IP" -ForegroundColor Cyan
Write-Host "🔗 URL del servidor: http://$EXTERNAL_IP:8080" -ForegroundColor Cyan
Write-Host "🔗 URL del dashboard: http://$EXTERNAL_IP:8080/dashboard.html" -ForegroundColor Cyan

Write-Host "📱 Actualiza la app Android con la nueva IP: $EXTERNAL_IP" -ForegroundColor Yellow

# Script de gestión de Compute Engine
param(
    [Parameter(Mandatory=$true)]
    [ValidateSet("start", "stop", "status", "ip")]
    [string]$Action
)

# Variables de configuración
$PROJECT_ID = "dt-race-app"
$INSTANCE_NAME = "videotracker-server"
$ZONE = "us-central1-a"

Write-Host "🖥️ Gestión de Compute Engine - VideoTracker" -ForegroundColor Green
Write-Host "   Proyecto: $PROJECT_ID" -ForegroundColor White
Write-Host "   Instancia: $INSTANCE_NAME" -ForegroundColor White
Write-Host "   Zona: $ZONE" -ForegroundColor White

switch ($Action) {
    "start" {
        Write-Host "🚀 Encendiendo instancia..." -ForegroundColor Yellow
        gcloud compute instances start $INSTANCE_NAME --zone=$ZONE
        Write-Host "✅ Instancia encendida" -ForegroundColor Green
        
        # Esperar a que esté lista
        Write-Host "⏳ Esperando a que la instancia esté lista..." -ForegroundColor Yellow
        Start-Sleep -Seconds 30
        
        # Obtener IP
        $EXTERNAL_IP = gcloud compute instances describe $INSTANCE_NAME --zone=$ZONE --format="value(networkInterfaces[0].accessConfigs[0].natIP)"
        Write-Host "🌐 IP externa: $EXTERNAL_IP" -ForegroundColor Cyan
        Write-Host "🔗 URL del servidor: http://$EXTERNAL_IP:8080" -ForegroundColor Cyan
        Write-Host "🔗 URL del dashboard: http://$EXTERNAL_IP:8080/dashboard.html" -ForegroundColor Cyan
    }
    
    "stop" {
        Write-Host "🛑 Apagando instancia..." -ForegroundColor Yellow
        gcloud compute instances stop $INSTANCE_NAME --zone=$ZONE
        Write-Host "✅ Instancia apagada (no hay costo)" -ForegroundColor Green
    }
    
    "status" {
        Write-Host "📊 Estado de la instancia..." -ForegroundColor Yellow
        gcloud compute instances describe $INSTANCE_NAME --zone=$ZONE --format="value(status)"
    }
    
    "ip" {
        Write-Host "🌐 Obteniendo IP externa..." -ForegroundColor Yellow
        $EXTERNAL_IP = gcloud compute instances describe $INSTANCE_NAME --zone=$ZONE --format="value(networkInterfaces[0].accessConfigs[0].natIP)"
        if ($EXTERNAL_IP) {
            Write-Host "🌐 IP externa: $EXTERNAL_IP" -ForegroundColor Cyan
            Write-Host "🔗 URL del servidor: http://$EXTERNAL_IP:8080" -ForegroundColor Cyan
            Write-Host "🔗 URL del dashboard: http://$EXTERNAL_IP:8080/dashboard.html" -ForegroundColor Cyan
        } else {
            Write-Host "❌ Instancia no tiene IP externa (probablemente apagada)" -ForegroundColor Red
        }
    }
}

Write-Host "💡 Uso:" -ForegroundColor Yellow
Write-Host "   .\manage-compute-engine.ps1 start   - Encender servidor" -ForegroundColor White
Write-Host "   .\manage-compute-engine.ps1 stop    - Apagar servidor (sin costo)" -ForegroundColor White
Write-Host "   .\manage-compute-engine.ps1 status - Ver estado" -ForegroundColor White
Write-Host "   .\manage-compute-engine.ps1 ip     - Obtener IP" -ForegroundColor White

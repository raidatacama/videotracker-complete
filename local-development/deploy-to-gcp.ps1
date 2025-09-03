# Script de despliegue para Google Cloud Platform (PowerShell)
# VideoTracker Desert Race

Write-Host "🚀 INICIANDO DESPLIEGUE A GOOGLE CLOUD PLATFORM" -ForegroundColor Green
Write-Host "================================================" -ForegroundColor Green

# Verificar que gcloud CLI esté instalado
try {
    $gcloudVersion = gcloud version --format="value(basic.version)" 2>$null
    if ($LASTEXITCODE -ne 0) {
        throw "gcloud no encontrado"
    }
    Write-Host "✅ gcloud CLI encontrado: $gcloudVersion" -ForegroundColor Green
} catch {
    Write-Host "❌ Error: gcloud CLI no está instalado" -ForegroundColor Red
    Write-Host "Instala desde: https://cloud.google.com/sdk/docs/install" -ForegroundColor Yellow
    exit 1
}

# Verificar que estemos en el directorio correcto
if (-not (Test-Path "server.js")) {
    Write-Host "❌ Error: No se encuentra server.js" -ForegroundColor Red
    Write-Host "Ejecuta este script desde el directorio local-development" -ForegroundColor Yellow
    exit 1
}

# Verificar que app.yaml exista
if (-not (Test-Path "app.yaml")) {
    Write-Host "❌ Error: No se encuentra app.yaml" -ForegroundColor Red
    exit 1
}

Write-Host "✅ Verificaciones completadas" -ForegroundColor Green

# Configurar proyecto
Write-Host "🔧 Configurando proyecto..." -ForegroundColor Yellow
gcloud config set project videotracker-desert-race

# Habilitar App Engine
Write-Host "🔧 Habilitando App Engine..." -ForegroundColor Yellow
gcloud app create --region=us-central1 --quiet

# Desplegar aplicación
Write-Host "🚀 Desplegando aplicación..." -ForegroundColor Yellow
gcloud app deploy --quiet

# Obtener URL de la aplicación
Write-Host "🌐 Obteniendo URL de la aplicación..." -ForegroundColor Yellow
$APP_URL = gcloud app describe --format="value(defaultHostname)"

Write-Host ""
Write-Host "🎉 ¡DESPLIEGUE COMPLETADO!" -ForegroundColor Green
Write-Host "================================================" -ForegroundColor Green
Write-Host "🌐 URL de la aplicación: https://$APP_URL" -ForegroundColor Cyan
Write-Host "🔧 Dashboard: https://$APP_URL" -ForegroundColor Cyan
Write-Host "📱 WebSocket: wss://$APP_URL" -ForegroundColor Cyan
Write-Host ""
Write-Host "📋 PRÓXIMOS PASOS:" -ForegroundColor Yellow
Write-Host "1. Actualizar IPs en aplicación Android" -ForegroundColor White
Write-Host "2. Probar conexión desde dispositivos" -ForegroundColor White
Write-Host "3. Generar APK final con IP de producción" -ForegroundColor White
Write-Host "4. Distribuir a competidores" -ForegroundColor White
Write-Host ""
Write-Host "🔗 Para ver logs: gcloud app logs tail -s default" -ForegroundColor Gray
Write-Host "🔗 Para abrir en navegador: gcloud app browse" -ForegroundColor Gray

# Guardar URL en archivo para uso posterior
$APP_URL | Out-File -FilePath "production-url.txt" -Encoding UTF8
Write-Host "💾 URL guardada en: production-url.txt" -ForegroundColor Green

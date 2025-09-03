# Script de despliegue a Cloud Run para PowerShell
Write-Host "🚀 Desplegando VideoTracker a Cloud Run..." -ForegroundColor Green

# Variables de configuración
$PROJECT_ID = "dt-race-app"
$SERVICE_NAME = "videotracker"
$REGION = "us-central1"
$IMAGE_NAME = "gcr.io/$PROJECT_ID/$SERVICE_NAME"

Write-Host "📋 Configuración:" -ForegroundColor Yellow
Write-Host "   Proyecto: $PROJECT_ID" -ForegroundColor White
Write-Host "   Servicio: $SERVICE_NAME" -ForegroundColor White
Write-Host "   Región: $REGION" -ForegroundColor White
Write-Host "   Imagen: $IMAGE_NAME" -ForegroundColor White

# Construir imagen Docker
Write-Host "🔨 Construyendo imagen Docker..." -ForegroundColor Yellow
docker build -t $IMAGE_NAME .

# Subir imagen a Google Container Registry
Write-Host "📤 Subiendo imagen a Google Container Registry..." -ForegroundColor Yellow
docker push $IMAGE_NAME

# Desplegar a Cloud Run
Write-Host "🚀 Desplegando a Cloud Run..." -ForegroundColor Yellow
gcloud run deploy $SERVICE_NAME `
  --image $IMAGE_NAME `
  --platform managed `
  --region $REGION `
  --allow-unauthenticated `
  --port 8080 `
  --memory 2Gi `
  --cpu 2 `
  --max-instances 10 `
  --timeout 3600 `
  --concurrency 80

Write-Host "✅ Despliegue completado!" -ForegroundColor Green

# Obtener URL del servicio
$SERVICE_URL = gcloud run services describe $SERVICE_NAME --region=$REGION --format="value(status.url)"
Write-Host "🌐 URL del servicio: $SERVICE_URL" -ForegroundColor Cyan

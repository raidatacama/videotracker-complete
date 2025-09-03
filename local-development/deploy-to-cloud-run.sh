#!/bin/bash

# Script de despliegue a Cloud Run
echo "🚀 Desplegando VideoTracker a Cloud Run..."

# Variables de configuración
PROJECT_ID="dt-race-app"
SERVICE_NAME="videotracker"
REGION="us-central1"
IMAGE_NAME="gcr.io/$PROJECT_ID/$SERVICE_NAME"

echo "📋 Configuración:"
echo "   Proyecto: $PROJECT_ID"
echo "   Servicio: $SERVICE_NAME"
echo "   Región: $REGION"
echo "   Imagen: $IMAGE_NAME"

# Construir imagen Docker
echo "🔨 Construyendo imagen Docker..."
docker build -t $IMAGE_NAME .

# Subir imagen a Google Container Registry
echo "📤 Subiendo imagen a Google Container Registry..."
docker push $IMAGE_NAME

# Desplegar a Cloud Run
echo "🚀 Desplegando a Cloud Run..."
gcloud run deploy $SERVICE_NAME \
  --image $IMAGE_NAME \
  --platform managed \
  --region $REGION \
  --allow-unauthenticated \
  --port 8080 \
  --memory 2Gi \
  --cpu 2 \
  --max-instances 10 \
  --timeout 3600 \
  --concurrency 80

echo "✅ Despliegue completado!"
echo "🌐 URL del servicio: https://$SERVICE_NAME-$(gcloud run services describe $SERVICE_NAME --region=$REGION --format='value(status.url)' | sed 's/https:\/\///')"

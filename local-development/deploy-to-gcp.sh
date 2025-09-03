#!/bin/bash

# Script de despliegue para Google Cloud Platform
# VideoTracker Desert Race

echo "🚀 INICIANDO DESPLIEGUE A GOOGLE CLOUD PLATFORM"
echo "================================================"

# Verificar que gcloud CLI esté instalado
if ! command -v gcloud &> /dev/null; then
    echo "❌ Error: gcloud CLI no está instalado"
    echo "Instala desde: https://cloud.google.com/sdk/docs/install"
    exit 1
fi

# Verificar que estemos en el directorio correcto
if [ ! -f "server.js" ]; then
    echo "❌ Error: No se encuentra server.js"
    echo "Ejecuta este script desde el directorio local-development"
    exit 1
fi

# Verificar que app.yaml exista
if [ ! -f "app.yaml" ]; then
    echo "❌ Error: No se encuentra app.yaml"
    exit 1
fi

echo "✅ Verificaciones completadas"

# Configurar proyecto
echo "🔧 Configurando proyecto..."
gcloud config set project videotracker-desert-race

# Habilitar App Engine
echo "🔧 Habilitando App Engine..."
gcloud app create --region=us-central1 --quiet

# Desplegar aplicación
echo "🚀 Desplegando aplicación..."
gcloud app deploy --quiet

# Obtener URL de la aplicación
echo "🌐 Obteniendo URL de la aplicación..."
APP_URL=$(gcloud app describe --format="value(defaultHostname)")

echo ""
echo "🎉 ¡DESPLIEGUE COMPLETADO!"
echo "================================================"
echo "🌐 URL de la aplicación: https://$APP_URL"
echo "🔧 Dashboard: https://$APP_URL"
echo "📱 WebSocket: wss://$APP_URL"
echo ""
echo "📋 PRÓXIMOS PASOS:"
echo "1. Actualizar IPs en aplicación Android"
echo "2. Probar conexión desde dispositivos"
echo "3. Generar APK final con IP de producción"
echo "4. Distribuir a competidores"
echo ""
echo "🔗 Para ver logs: gcloud app logs tail -s default"
echo "🔗 Para abrir en navegador: gcloud app browse"

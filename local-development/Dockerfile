# Dockerfile para Cloud Run con WebSockets
FROM node:18-slim

# Directorio de trabajo
WORKDIR /app

# Copiar package.json y package-lock.json
COPY package*.json ./

# Instalar dependencias
RUN npm ci --only=production

# Copiar código de la aplicación
COPY . .

# Crear directorios necesarios
RUN mkdir -p logs data uploads

# Exponer puerto (Cloud Run usa PORT automáticamente)
EXPOSE 8080

# Comando de inicio
CMD ["npm", "start"]

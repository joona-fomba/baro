# Image de Baro pour la mise en ligne (utilisée par deploy/docker-compose.yml)
FROM node:26-alpine

WORKDIR /app
ENV NODE_ENV=production

# Dépendances d'abord : elles ne sont réinstallées que si package*.json change
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# Les données (comptes, messages, photos) vivent dans /data, un volume conservé entre les mises à jour
RUN mkdir -p /data && chown -R node:node /data
USER node
ENV DATA_DIR=/data PORT=3000
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:3000/api/ping').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]

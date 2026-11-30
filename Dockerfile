FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# STORAGE_DIR: اربط به قرصًا دائمًا (Railway Volume على /app/storage، أو docker -v)
# TRUST_PROXY=1 لأن الاستضافات (Railway وغيرها) تمرر الطلبات عبر وكيل HTTPS
ENV NODE_ENV=production PORT=3000 STORAGE_DIR=/app/storage TRUST_PROXY=1
EXPOSE 3000
CMD ["node", "--no-warnings", "server.js"]

# Etapa 1: Build de TypeScript / NestJS
FROM node:20-alpine AS builder
WORKDIR /app

COPY package*.json ./
COPY patches ./patches
RUN npm ci --no-audit --no-fund && npm install --no-save safe-buffer ecdsa-sig-formatter --no-audit --no-fund

COPY tsconfig*.json nest-cli.json ormconfig.ts ./
COPY src ./src
RUN npm run build

# Etapa 2: Imagen de producción para Google Cloud Run
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV DB_TYPE=postgres
ENV NODE_ROLE=cloud_server
ENV PORT=8080

COPY package*.json ./
COPY patches ./patches
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

RUN rm -rf /app/node_modules/buffer-equal-constant-time && cp -r /app/patches/buffer-equal-constant-time /app/node_modules/buffer-equal-constant-time
RUN node -e "require('@nestjs/jwt'); require('@google-cloud/storage'); console.log('Deps OK')"

EXPOSE 8080
CMD ["node", "dist/src/main.js"]

# Etapa 1: Build de TypeScript / NestJS
FROM node:20-alpine AS builder
WORKDIR /app

COPY package*.json ./
COPY patches ./patches
RUN npm ci

COPY tsconfig*.json nest-cli.json ormconfig.ts ./
COPY src ./src
RUN npm run build

# Etapa 2: Imagen de producción ligera para Google Cloud Run
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV DB_TYPE=postgres
ENV NODE_ROLE=cloud_server
ENV PORT=8080

COPY package*.json ./
COPY patches ./patches
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist

# Opcional: si existe frontend compilado en www/, se sirve estáticamente
# COPY www ./www

EXPOSE 8080
CMD ["node", "dist/src/main.js"]

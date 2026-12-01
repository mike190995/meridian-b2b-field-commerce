FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build
RUN npm prune --omit=dev

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
ENV GCP_PROJECT_ID=senmizu
ENV FIRESTORE_DATABASE_ID=(default)
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server ./server
COPY --from=builder /app/src/domain ./src/domain
RUN mkdir -p /app/data/uploads/products
EXPOSE 8080
CMD ["node", "server/prod-server.mjs"]

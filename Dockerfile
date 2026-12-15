# Multi-stage build for React + Vite SPA
FROM node:20-alpine AS build
WORKDIR /app

# Install dependencies with deterministic lockfile install
COPY package*.json ./
RUN npm ci

# Copy source and build with Deepgram key injected at build time

COPY .env .env
COPY . .
ARG VITE_DEEPGRAM_API_KEY
ENV VITE_DEEPGRAM_API_KEY=${VITE_DEEPGRAM_API_KEY}
RUN npm run build

# Production runtime image — nginx (static SPA) + Python (log service)
FROM python:3.12-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends nginx \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /etc/nginx/sites-enabled/default

WORKDIR /app

# Python logging service
COPY server/requirements.txt server/requirements.txt
RUN pip install --no-cache-dir -r server/requirements.txt
COPY server/ server/

# SPA-aware nginx config
COPY nginx.conf /etc/nginx/conf.d/default.conf 

# Serve Vite build output
COPY --from=build /app/dist /usr/share/nginx/html

COPY start.sh /app/start.sh
RUN chmod +x /app/start.sh

EXPOSE 80
CMD ["/app/start.sh"]

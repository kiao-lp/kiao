# Stage 1: Build
FROM node:24.22.3-alpine AS builder

WORKDIR /app

COPY LICENSE ./
COPY bin/stage-license.mjs ./bin/
COPY testdata ./testdata
COPY docs/user-manual ./docs/user-manual

# Copy the local kiao-style dependency
COPY reference/kiao-style/package.json ./reference/kiao-style/
COPY reference/kiao-style/dist ./reference/kiao-style/dist
COPY reference/kiao-style/index.d.ts ./reference/kiao-style/
# Copy the local kiao-worker dependency
COPY reference/kiao-worker/package.json ./reference/kiao-worker/
COPY reference/kiao-worker/dist ./reference/kiao-worker/dist

WORKDIR /app/exchange/dashboard

# Use the same dependency versions as the local build.
COPY exchange/dashboard/package.json exchange/dashboard/package-lock.json ./
RUN npm ci --no-audit --no-fund

# The linked reference libraries resolve their peers from the shared parent.
RUN ln -s /app/exchange/dashboard/node_modules /app/node_modules

COPY exchange/dashboard ./

# Define build arguments
ARG VITE_WORKER_URL
ENV VITE_WORKER_URL=$VITE_WORKER_URL

ARG VITE_PLANTUML_SERVER_URL
ENV VITE_PLANTUML_SERVER_URL=$VITE_PLANTUML_SERVER_URL

# Build the application
RUN NODE_OPTIONS=--max-old-space-size=4096 npm run build

# Stage 2: Production
FROM nginx:1.30.8-alpine
LABEL org.opencontainers.image.licenses="Apache-2.0"

# Copy built application
COPY --from=builder /app/exchange/dashboard/build /usr/share/nginx/html/dashboard

# Patch mime.types to support mjs as application/javascript
RUN sed -i '/application\/javascript/ s/js;/js mjs;/' /etc/nginx/mime.types

# Serve the bundle at Vite's /dashboard/ base and fall back to its SPA entry point.
RUN echo 'server { \
    listen 80; \
    absolute_redirect off; \
    root /usr/share/nginx/html; \
    index index.html; \
    location = / { return 302 /dashboard/$is_args$args; } \
    location = /dashboard { return 301 /dashboard/$is_args$args; } \
    location /dashboard/ { \
        try_files $uri $uri/ /dashboard/index.html; \
        add_header Cache-Control "no-store, no-cache, must-revalidate"; \
    } \
}' > /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]

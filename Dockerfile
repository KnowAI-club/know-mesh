FROM node:22-slim

WORKDIR /app
COPY package.json package-lock.json* ./
COPY packages/proto/package.json ./packages/proto/
COPY packages/core/package.json ./packages/core/
COPY packages/plugins/package.json ./packages/plugins/

RUN npm ci --omit=dev

COPY . .

ENV PAM_DATA_DIR=/var/lib/know-mesh
ENV PAM_TCP_ADDR=0.0.0.0:50051
ENV PAM_INGRESS_HOST=0.0.0.0
ENV PAM_INGRESS_PORT=8443
ENV PAM_UI_PORT=8080

RUN mkdir -p /var/lib/know-mesh/cas /tmp/know-mesh

EXPOSE 50051 8443 8080
CMD ["node", "--no-warnings", "./bin/ltt.ts", "up", "--tcp", "0.0.0.0:50051", "--ingress-host", "0.0.0.0", "--ingress-port", "8443", "--ui-port", "8080"]

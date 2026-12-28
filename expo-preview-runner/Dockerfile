FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    EXPO_NO_TELEMETRY=1 \
    EXPO_TOOLCHAIN_DIR=/opt/expo \
    APPFORGE_PREVIEW_ROOT=/var/lib/appforge-preview

WORKDIR /opt/expo
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir -p /var/lib/appforge-preview && chown -R node:node /var/lib/appforge-preview

WORKDIR /app
COPY --chown=node:node server.mjs ./
USER node
EXPOSE 3001
CMD ["node", "server.mjs"]

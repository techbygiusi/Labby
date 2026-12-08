# Labby Companion browser extension: zipped at build time from browser-extension/
# and served under /downloads so users can install it from Config > Browser Extension.
FROM alpine:3.20 AS extension
RUN apk add --no-cache zip
WORKDIR /ext
COPY browser-extension/ ./
RUN version="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' manifest.json | head -n 1)" \
    && mkdir -p /out \
    && zip -qr "/out/labby-companion-${version}.zip" . \
    && printf '{"name":"Labby Companion","version":"%s","file":"labby-companion-%s.zip"}\n' "$version" "$version" > /out/labby-companion.json

FROM node:22-alpine

WORKDIR /opt/labby

RUN apk add --no-cache \
      nginx \
      openssh-client \
      sshpass \
      samba-client \
      util-linux \
      tini

COPY backend/package.json ./backend/package.json
RUN cd backend && npm install --omit=dev

COPY backend/server.js ./backend/server.js
COPY app/ /usr/share/nginx/html/
COPY --from=extension /out/ /usr/share/nginx/html/downloads/
COPY nginx/default.conf /etc/nginx/http.d/default.conf
COPY docker/start-labby.sh /usr/local/bin/start-labby

RUN sed -i 's/\r$//' /usr/local/bin/start-labby \
    && chmod +x /usr/local/bin/start-labby \
    && mkdir -p /data /run/nginx \
    && chown -R node:node /data

ENV DATA_DIR=/data \
    NODE_ENV=production

VOLUME ["/data"]
EXPOSE 80

ENTRYPOINT ["/sbin/tini", "-g", "--"]
CMD ["/usr/local/bin/start-labby"]

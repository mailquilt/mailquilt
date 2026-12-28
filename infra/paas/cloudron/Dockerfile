# Cloudron wrapper image around the official Mailquilt GHCR image.
# Uses Cloudron's postgresql and localstorage (/app/data) addons cleanly while
# keeping the container root filesystem read-only and dropping to non-root uid
# 1000 (`bun`) via su-exec before starting Mailquilt.

ARG MAILQUILT_VERSION=0.10.0
FROM ghcr.io/mailquilt/mailquilt:${MAILQUILT_VERSION}

USER root

RUN apk add --no-cache openssl su-exec \
  && mkdir -p /app/pkg

COPY start.sh /app/pkg/start.sh
RUN chmod 0755 /app/pkg/start.sh

WORKDIR /app
EXPOSE 3000

CMD ["/app/pkg/start.sh"]

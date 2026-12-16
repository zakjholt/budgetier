# Budgetier's web app and Gmail helper, for your own server. Built in CI after
# `npm run build` (app/dist); context is app/. See docs/self-hosting.md.
# Node's official image, from Amazon's public mirror of Docker Hub's official
# images: CI runners often hit Docker Hub's pull limits.
FROM public.ecr.aws/docker/library/node:24-alpine
WORKDIR /app
COPY server/helper.ts server/main.ts ./server/
COPY src/receipts/query.ts ./src/receipts/query.ts
COPY dist ./dist
RUN printf '{"type":"module"}\n' > package.json && mkdir -p /data && chown node:node /data
USER node
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data STATIC_DIR=/app/dist
EXPOSE 8080
VOLUME /data
HEALTHCHECK --interval=1m --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/gmail/helper >/dev/null || exit 1
CMD ["node", "server/main.ts"]

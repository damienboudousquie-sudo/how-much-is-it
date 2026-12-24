# how much is it ? — image for a small VPS (Netcup, Hetzner…)
FROM node:22-slim

WORKDIR /app
ENV NODE_ENV=production

# Dependencies first so they are cached between updates.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --include=dev

COPY . .
RUN npm run build -w web && chmod +x deploy/entrypoint.sh \
  && find . -path ./node_modules -prune -o ! -type l ! -perm -o=r -exec chmod a+rX {} +

ENV PORT=3001 HOST=0.0.0.0
EXPOSE 3001
# Pattern profiles and pp bands survive restarts here.
VOLUME ["/app/cache"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# node itself, not npm: npm does not pass the stop signal on, and what is in memory (sessions,
# stats, players collected) has to be saved before the container ends.
# The entrypoint first drops the rights of root: the site runs as "node".
ENTRYPOINT ["/app/deploy/entrypoint.sh"]
CMD ["node", "--import", "tsx", "server/src/index.ts"]

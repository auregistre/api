FROM node:22-alpine
WORKDIR /app
COPY package.json index.js ./
COPY bin/ ./bin/
COPY mcp/ ./mcp/
ENTRYPOINT ["node", "bin/auregistre.js", "mcp"]

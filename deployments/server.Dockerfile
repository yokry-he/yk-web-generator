FROM node:24-bookworm-slim AS sites
WORKDIR /src
COPY scripts/build-sites.mjs scripts/
COPY templates templates/
RUN node scripts/build-sites.mjs

FROM node:24-bookworm-slim AS visitor
WORKDIR /src/frontend
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend ./
COPY backend/internal/personalsite/catalog /src/backend/internal/personalsite/catalog
RUN npm run build:visitor

FROM golang:1.26 AS build

WORKDIR /src
COPY go.mod go.sum* ./
RUN go mod download
COPY backend ./backend
COPY templates ./templates
RUN CGO_ENABLED=0 go build -o /out/yk-web-generator ./backend/cmd/server && mkdir -p /out/source-projects

FROM gcr.io/distroless/static-debian12:nonroot

WORKDIR /app
COPY --from=build /out/yk-web-generator /app/yk-web-generator
COPY --from=build --chown=65532:65532 /out/source-projects/ /app/source-projects/
ENV SOURCE_PROJECT_STORE_DIR=/app/source-projects
COPY deployments/mysql /app/deployments/mysql
COPY templates /app/templates
COPY --from=visitor /src/frontend/public/site-visitor/personal-site-1.0.0.html /app/frontend/public/site-visitor/personal-site-1.0.0.html
COPY --from=sites /src/.cache/site-runtimes /app/.cache/site-runtimes

# 预览与本地部署默认使用 Go 原生静态文件服务（net/http + 进程内 listener），
# 运行镜像不需要 python3；仅当显式设置 PREVIEW_RUNTIME=python 时才回退到
# python3 -m http.server（此时需自行提供 python3，本镜像不包含）。
# distroless nonroot 用户对 /app 不可写，因此工作区默认放到可写的 /tmp 下。
ENV PREVIEW_WORKSPACE_DIR=/tmp/previews \
    DEPLOYMENT_WORKSPACE_DIR=/tmp/deployment-runs

EXPOSE 8090
ENTRYPOINT ["/app/yk-web-generator"]

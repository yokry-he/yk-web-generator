FROM golang:1.26 AS build

WORKDIR /src
COPY go.mod go.sum* ./
RUN go mod download
COPY backend ./backend
COPY templates ./templates
RUN CGO_ENABLED=0 go build -o /out/yk-web-generator ./backend/cmd/server

FROM gcr.io/distroless/static-debian12:nonroot

WORKDIR /app
COPY --from=build /out/yk-web-generator /app/yk-web-generator
COPY deployments/mysql /app/deployments/mysql
COPY templates /app/templates

EXPOSE 8090
ENTRYPOINT ["/app/yk-web-generator"]

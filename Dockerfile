FROM node:24-alpine AS ui
WORKDIR /src/web
COPY web/package*.json ./
RUN npm ci --no-fund --no-audit
COPY web/ ./
RUN npm run build

FROM golang:1.25-alpine AS server
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go openapi.json ./
COPY samples/ samples/
COPY --from=ui /src/web/dist web/dist
RUN CGO_ENABLED=0 go test ./... && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /shipflow .

FROM alpine:3.23
RUN addgroup -S logistics && adduser -S -G logistics shipflow
WORKDIR /home/shipflow
COPY --from=server /shipflow /usr/local/bin/shipflow
USER shipflow
EXPOSE 8740
ENTRYPOINT ["/usr/local/bin/shipflow"]

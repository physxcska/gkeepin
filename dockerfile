# Этап 1: Сборка бинарника
FROM golang:1.26.5-alpine3.24 AS builder
WORKDIR /src

# Кэшируем зависимости
COPY go.mod ./
RUN go mod download

# Копируем исходный код
COPY . .

# Собираем статический бинарник без CGO
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-w -s" -o /gkeepin ./cmd/server/main.go

# Этап 2: Финальный минимальный образ запуска
FROM alpine:3.24
RUN apk add --no-cache ca-certificates tzdata

WORKDIR /app

# Копируем исполняемый файл и шаблоны
COPY --from=builder /gkeepin .
COPY --from=builder /src/web ./web

# Объявляем порт
EXPOSE 8080

CMD ["./gkeepin"]
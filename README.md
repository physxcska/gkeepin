# gKeepin

Легковесный и быстрый сервис заметок, написанный на Go с использованием базы данных SQLite. Приложение полностью автономно, имеет встроенный веб-сервер и готово к контейнеризации.

## Технологии
- **Backend:** Go (Golang)
- **Database:** SQLite
- **Deployment:** Docker, Docker Compose, GitHub Actions (CI/CD)

---
## Запуск
1. docker-compose (рекомендованный)
```
services:
  gkeepin:
    image: physxcska/gkeepin
    container_name: gkeepin_app
    ports:
      - "8080:8080"
    environment:
      - DB_PATH=/var/opt/gKeepin/gkeepin.db
      - PORT=8080
    volumes:
      - gKeepin_DATA:/var/opt/gKeepin
    restart: unless-stopped

volumes:
  gKeepin_DATA:
    name: gKeepin_DATA
```
2. docker (рекомендованный)
```
docker run -d \
  --name gkeepin_app \
  -p 8080:8080 \
  -e DB_PATH=/var/opt/gKeepin/gkeepin.db \
  -e PORT=8080 \
  -v gKeepin_DATA:/var/opt/gKeepin \
  --restart unless-stopped \
  physxcska/gkeepin
```

## Разработка (Локальный запуск)

Для быстрой разработки и проверки изменений без использования Docker:

1. Убедитесь, что у вас установлен [Go](https://go.dev/dl/).
2. Запустите сервер из корневой папки проекта:
   ```bash
   go run ./cmd/server/main.go
   ```

Сервер запустится на порту `8080` (или указанном в переменной окружения `PORT`).
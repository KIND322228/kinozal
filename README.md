# Кинозал — Telegram Mini App для совместного просмотра

Личный кинозал для двоих (или небольшой компании).

## Переменные окружения (Render)

- `BOT_TOKEN` — токен бота от BotFather
- `WEBAPP_URL` — URL сервиса на Render (https://....onrender.com)
- `ALLOWED_IDS` — Telegram ID через запятую (необязательно)
- `SUPABASE_URL` / `SUPABASE_KEY` — для сохранения списка и закладок (необязательно)
- `APP_LINK` — ссылка вида https://t.me/имя_бота (для кнопки «Позвать»)
- `TURN_URL`, `TURN_USER`, `TURN_PASS` — для голоса в мобильных сетях (необязательно)

## Структура

- `server.js` — бэкенд (Express + Socket.IO + бот)
- `public/index.html` — фронтенд Mini App
- `package.json`

## Деплой

1. Залить файлы в GitHub.
2. Подключить репозиторий к Render (Web Service, Node).
3. Указать переменные окружения.
4. Start Command: `npm start`

Бесплатный Render засыпает после ~15 минут без активности. Чтобы он не спал — настройте внешний пинг на `/health` каждые 10 минут (cron-job.org или uptimerobot).

# Кинозал — Telegram Mini App для совместного просмотра

Личный кинозал для двоих (или небольшой компании).

## Переменные окружения (Render)

- `BOT_TOKEN` — токен бота от BotFather
- `WEBAPP_URL` — URL сервиса на Render (https://....onrender.com)
- `ALLOWED_IDS` — Telegram ID через запятую (необязательно)
- `SUPABASE_URL` / `SUPABASE_KEY` — для сохранения списка и закладок (необязательно)
- `APP_LINK` — ссылка вида https://t.me/имя_бота (для кнопки «Позвать»)
- `TURN_URL`, `TURN_USER`, `TURN_PASS` — для голоса в мобильных сетях (необязательно)
- `TMDB_KEY` — ключ The Movie Database (для поиска фильмов/сериалов, необязательно)
- `YOUTUBE_KEY` — ключ YouTube Data API (для поиска на YouTube, необязательно)

## Структура

- `server.js` — бэкенд (Express + Socket.IO + бот)
- `public/index.html` — фронтенд Mini App
- `package.json`

## Деплой

1. Залить файлы в GitHub.
2. Подключить репозиторий к Render (Web Service, Node).
3. Указать переменные окружения.
4. Start Command: `npm start`

## Как не дать Render заснуть (пинг)

На бесплатном тарифе Render выключает сервер после ~15 минут без активности.  
Чтобы он не засыпал:

1. Зарегистрируйся на [cron-job.org](https://cron-job.org) или [uptimerobot.com](https://uptimerobot.com) (бесплатно).
2. Создай задачу, которая каждые **10 минут** делает GET-запрос на:
   ```
   https://твой-сервис.onrender.com/health
   ```
3. Готово. Сервер будет получать запросы и не уснёт.

`/health` возвращает JSON `{ ok: true, uptime, rooms, ts }` — удобно и для мониторинга.

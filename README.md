# Кинозал — Telegram Mini App для совместного просмотра

Личный кинозал для двоих (или небольшой компании): общий плеер, чат, реакции, голос, список «Посмотрим вместе», закладки моментов.

## Структура

- `server.js` — бэкенд (Express + Socket.IO + бот)
- `public/index.html` — приложение (**обязательно в папке `public`**)
- `package.json`

## Переменные окружения (Render → Environment)

**Обязательные:**
- `BOT_TOKEN` — токен бота от BotFather. Без него вход закрыт.
- `WEBAPP_URL` — адрес сервиса на Render (`https://….onrender.com`, без `/` в конце).
- `ALLOWED_IDS` — Telegram ID через запятую. **Практически обязателен**: без него в зал сможет войти любой, кто откроет бота. Свой ID покажет команда `/id` у бота.

**Для поиска:**
- `TMDB_KEY` — API Key (v3) с [themoviedb.org](https://www.themoviedb.org/settings/api).
- `YOUTUBE_KEY` — ключ YouTube Data API v3.

Если ключ не задан, поиск напишет об этом прямо в результатах.

**Для сохранения данных:**
- `SUPABASE_URL` — адрес проекта Supabase.
- `SUPABASE_KEY` — **секретный серверный** ключ (`sb_secret_…` или `service_role`). Не публичный (anon / publishable) и не в `index.html`.

**Прочие:**
- `APP_LINK` — `https://t.me/имя_бота` (для кнопки «Позвать»).
- `TURN_URL`, `TURN_USER`, `TURN_PASS` — для голоса в мобильных сетях (необязательно). Данные TURN получают только свои.
- `ALLOW_GUEST=1` — вход без Telegram **только для отладки на своём компьютере**. На Render не ставить!

## Таблица в Supabase

SQL Editor → выполнить:

```sql
create table if not exists public.kv (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now()
);

alter table public.kv enable row level security;
```

**Политики (policy) не создавайте.** Секретный ключ сервера обходит защиту строк сам, а без политик таблица закрыта для всех остальных. Политика «allow all» с `using (true)` открыла бы чтение и запись таблицы любому, у кого есть публичный ключ проекта.

Без таблицы список «Посмотрим вместе» и закладки не сохранятся.

## Деплой на Render

1. Залить файлы в GitHub (`public/index.html` — именно в папку `public`).
2. Render → New → Web Service → подключить репозиторий.
3. **Build Command:** `npm install` · **Start Command:** `npm start`
4. Указать переменные окружения.
5. @BotFather → **Bot Settings → Configure Mini App** (Main Mini App) → указать `WEBAPP_URL`. Без этого не работает кнопка «Позвать».
6. После деплоя в **Logs** должно быть `Store loaded` (если подключён Supabase). Сервер сам пишет `⚠️`, если чего-то не хватает.

## Важные особенности

- **Комнаты живут в памяти.** После сна или перезапуска Render коды комнат пропадают. Сохраняются только список «Посмотрим вместе», закладки «Нашего кинозала» и его состояние (при подключённом Supabase).
- **Синхронизация** (пауза и перемотка у всех) работает для YouTube, Rutube и прямых ссылок (mp4, m3u8). Плееры в iframe (vidsrc, VK) синхронизировать нельзя: там каждый нажимает «play» сам.
- **Фильмы из поиска TMDB** играют через сторонний плеер vidsrc.to: это внешний сервис с рекламой, его доступность и законность зависят от него.
- **Сериалы в списке «Посмотрим вместе»** открываются с 1 сезона 1 серии. Нужную серию выбирайте через поиск.
- Ключи (`BOT_TOKEN`, `SUPABASE_KEY`, `TMDB_KEY`…) храните только в переменных Render и никому не показывайте.

## Как не дать Render заснуть (пинг)

Бесплатный Render выключает сервер после ~15 минут без активности.

1. Зарегистрируйтесь на [cron-job.org](https://cron-job.org) или [uptimerobot.com](https://uptimerobot.com).
2. Создайте задачу: GET-запрос каждые **10 минут** на `https://ваш-сервис.onrender.com/health`.

`/health` возвращает `{ ok, uptime, ts }`.

const express = require('express');
const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { Bot, InlineKeyboard, webhookCallback } = require('grammy');

const { BOT_TOKEN, WEBAPP_URL, APP_LINK = '', PORT = 3000 } = process.env;
const ALLOWED = (process.env.ALLOWED_IDS || '').split(',').map((x) => x.trim()).filter(Boolean);
const isAllowed = (id) => !ALLOWED.length || ALLOWED.includes(String(id));

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

// ---------- Поиск ----------
const TMDB_KEY = process.env.TMDB_KEY || '';
const YT_KEY = process.env.YOUTUBE_KEY || '';

app.get('/search', async (q, r) => {
  const query = (q.query.q || '').trim();
  const type = q.query.type || 'multi';
  if (!query || query.length < 2) return r.json({ results: [], debug: 'short query' });

  const results = [];
  const debug = { tmdb: !!TMDB_KEY, yt: !!YT_KEY };

  // TMDB
  if (TMDB_KEY) {
    try {
      const url = 'https://api.themoviedb.org/3/search/multi?api_key=' + TMDB_KEY +
        '&query=' + encodeURIComponent(query) + '&language=ru-RU&include_adult=false';
      const res = await fetch(url);
      const data = await res.json();
      if (data.status_code) debug.tmdbErr = data.status_message;
      (data.results || []).slice(0, 10).forEach((item) => {
        if (item.media_type === 'person') return;
        const isTv = item.media_type === 'tv';
        results.push({
          source: 'tmdb',
          id: item.id,
          title: item.title || item.name || 'Без названия',
          year: (item.release_date || item.first_air_date || '').slice(0, 4),
          type: isTv ? 'tv' : 'movie',
          poster: item.poster_path ? 'https://image.tmdb.org/t/p/w200' + item.poster_path : '',
          overview: (item.overview || '').slice(0, 120)
        });
      });
      debug.tmdbCount = (data.results || []).length;
    } catch (e) { debug.tmdbErr = e.message; console.error('tmdb', e.message); }
  } else {
    debug.tmdbErr = 'TMDB_KEY not set';
  }

  // YouTube
  if (YT_KEY) {
    try {
      const url = 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=5&q=' +
        encodeURIComponent(query) + '&key=' + YT_KEY;
      const res = await fetch(url);
      const data = await res.json();
      (data.items || []).forEach((item) => {
        results.push({
          source: 'youtube',
          id: item.id.videoId,
          title: item.snippet.title,
          year: (item.snippet.publishedAt || '').slice(0, 4),
          type: 'video',
          poster: item.snippet.thumbnails?.medium?.url || '',
          overview: item.snippet.channelTitle
        });
      });
    } catch (e) { console.error('yt', e.message); }
  }

  // Rutube — пробуем несколько вариантов
  try {
    const urls = [
      'https://rutube.ru/api/search/video/?query=' + encodeURIComponent(query) + '&page=1',
      'https://rutube.ru/api/search/video/?query=' + encodeURIComponent(query)
    ];
    for (const url of urls) {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'application/json, text/plain, */*',
          'Referer': 'https://rutube.ru/'
        }
      });
      if (res.ok) {
        const data = await res.json();
        const items = data.results || data.video || data || [];
        if (Array.isArray(items) && items.length) {
          items.slice(0, 5).forEach((item) => {
            const vid = item.id || item.video_id || item.pk;
            if (!vid) return;
            results.push({
              source: 'rutube',
              id: String(vid),
              title: item.title || item.name || 'Видео',
              year: '',
              type: 'video',
              poster: item.thumbnail_url || item.preview_url || '',
              overview: (item.author && (item.author.name || item.author)) || ''
            });
          });
          debug.rtCount = items.length;
          break;
        }
      } else {
        debug.rtErr = 'status ' + res.status;
      }
    }
  } catch (e) { debug.rtErr = e.message; console.error('rt', e.message); }

  r.json({ results, debug: process.env.NODE_ENV !== 'production' ? debug : undefined });
});

app.get('/tmdb/seasons', async (q, r) => {
  const id = q.query.id;
  if (!TMDB_KEY || !id) return r.json({ seasons: [] });
  try {
    const res = await fetch('https://api.themoviedb.org/3/tv/' + id + '?api_key=' + TMDB_KEY + '&language=ru-RU');
    const data = await res.json();
    const seasons = (data.seasons || [])
      .filter((s) => s.season_number > 0)
      .map((s) => ({ number: s.season_number, name: s.name, episodes: s.episode_count }));
    r.json({ seasons, name: data.name });
  } catch (e) {
    r.json({ seasons: [] });
  }
});

app.get('/health', (q, r) => {
  r.set('Cache-Control', 'no-store');
  r.json({ ok: true, uptime: process.uptime(), rooms: rooms.size, ts: Date.now() });
});

let botName = '';
const ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];
if (process.env.TURN_URL) {
  ICE.push({
    urls: process.env.TURN_URL.split(','),
    username: process.env.TURN_USER,
    credential: process.env.TURN_PASS
  });
}
app.get('/config', (q, r) => r.json({ link: APP_LINK, bot: botName, ice: ICE }));

// ---------- Бот ----------
if (BOT_TOKEN) {
  const bot = new Bot(BOT_TOKEN);
  bot.api.getMe().then((me) => (botName = me.username)).catch(console.error);

  bot.command('id', (c) => c.reply('Ваш Telegram ID: ' + c.from.id));

  bot.command('start', (c) => {
    if (!isAllowed(c.from.id)) {
      return c.reply('🔒 Это личный кинозал.\nВаш Telegram ID: ' + c.from.id);
    }
    const m = /^room_(\w+)$/.exec(c.match || '');
    const url = (WEBAPP_URL || '').replace(/\/$/, '') + (m ? '/?room=' + m[1] : '');
    return c.reply(
      m ? '🎬 Вас пригласили в комнату! Нажмите кнопку, чтобы войти.' : '🎬 Смотрите кино вместе!',
      {
        reply_markup: new InlineKeyboard().webApp(m ? 'Войти в комнату' : 'Открыть кинозал', url)
      }
    );
  });

  app.use('/bot', express.json(), webhookCallback(bot, 'express'));
  server.on('listening', () => {
    if (WEBAPP_URL) {
      bot.api.setWebhook(WEBAPP_URL.replace(/\/$/, '') + '/bot').catch(console.error);
    }
  });
}

// ---------- Проверка Telegram initData ----------
function checkInitData(init) {
  if (!BOT_TOKEN) return null;
  try {
    const p = new URLSearchParams(init);
    const hash = p.get('hash');
    p.delete('hash');
    const str = [...p].map(([k, v]) => k + '=' + v).sort().join('\n');
    const key = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    if (crypto.createHmac('sha256', key).update(str).digest('hex') !== hash) return null;
    return JSON.parse(p.get('user'));
  } catch (e) {
    return null;
  }
}

io.use((s, next) => {
  if (!BOT_TOKEN) {
    // Гостевой режим для локальной отладки
    s.user = { id: Date.now() % 100000, name: 'Гость' };
    return next();
  }
  const u = checkInitData(s.handshake.auth.initData || '');
  if (!u) return next(new Error('auth'));
  if (!isAllowed(u.id)) return next(new Error('forbidden'));
  s.user = { id: u.id, name: u.first_name || 'Гость' };
  next();
});

// ---------- Supabase (опционально) ----------
const { SUPABASE_URL, SUPABASE_KEY } = process.env;
const sbOn = !!(SUPABASE_URL && SUPABASE_KEY);
const sbHead = String(SUPABASE_KEY || '').startsWith('sb_')
  ? { apikey: SUPABASE_KEY }
  : { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY };

let store = { watch: [], home: { url: '', pos: 0 }, bookmarks: {} };
let storeLoaded = false;

async function loadStore() {
  if (!sbOn) {
    console.log('Supabase не настроен — список и «Наш кинозал» сбросятся при перезапуске');
    return;
  }
  try {
    const r = await fetch(SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/kv?key=eq.state&select=value', { headers: sbHead });
    const j = await r.json();
    if (j[0]?.value) {
      store = { ...store, ...j[0].value };
      storeLoaded = true;
      console.log('Store loaded:', (store.watch || []).length, 'items,', Object.keys(store.bookmarks || {}).length, 'bookmark rooms');
    } else {
      storeLoaded = true;
      console.log('Store empty or not found');
    }
  } catch (e) {
    console.error('load store', e.message);
  }
}

let saveTimer = null;
function save() {
  if (!sbOn || !storeLoaded) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await fetch(SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/kv?on_conflict=key', {
        method: 'POST',
        headers: { ...sbHead, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({ key: 'state', value: store })
      });
      console.log('Store saved,', (store.watch || []).length, 'items');
    } catch (e) {
      console.error('save store', e.message);
    }
  }, 1500);
}

// ---------- Комнаты ----------
const rooms = new Map();
const validUrl = (u) => {
  if (typeof u !== 'string') return false;
  const s = u.trim();
  if (s.length < 8 || s.length > 2000) return false;
  return /^https?:\/\//i.test(s);
};
const curPos = (r) => r.pos + (r.playing ? (Date.now() - r.at) / 1000 : 0);
const uniq = (r) => new Set([...r.members.values()].map((u) => u.id));
const readyInfo = (r) => ({ ids: [...r.ready], need: uniq(r).size });

const newRoom = (id, o = {}) => ({
  id,
  url: '',
  host: 0,
  everyone: false,
  playing: false,
  pos: 0,
  at: Date.now(),
  v: 0,
  members: new Map(),
  chat: [],
  ready: new Set(),
  ...o
});

function getHome() {
  let r = rooms.get('home');
  if (!r) {
    r = newRoom('home', { url: store.home.url || '', pos: store.home.pos || 0, everyone: true });
    rooms.set('home', r);
  }
  return r;
}

function persistHome(r) {
  if (r.id !== 'home') return;
  store.home = { url: r.url, pos: curPos(r) };
  save();
}

// Автосохранение позиции «Нашего кинозала» каждые 30 секунд, пока кто-то внутри
setInterval(() => {
  const r = rooms.get('home');
  if (r && r.members.size > 0 && r.playing) persistHome(r);
}, 45000);

const stateOf = (r) => ({ url: r.url, playing: r.playing, pos: r.pos, at: r.at, v: r.v });
const members = (r) => [...r.members.values()];
const full = (r) => ({
  id: r.id,
  host: r.host,
  everyone: r.everyone,
  members: members(r),
  chat: r.chat,
  ready: readyInfo(r),
  ...stateOf(r)
});

const REACTIONS = ['😂', '😱', '❤️', '🔥', '👏', '😢'];
const REACT_OK = 5;

function startCount(r) {
  r.pos = curPos(r);
  r.playing = false;
  r.at = Date.now();
  r.v++;
  io.to(r.id).emit('state', stateOf(r));
  io.to(r.id).emit('count', { at: Date.now() + 3500 });
  r.ready = new Set();
  io.to(r.id).emit('ready', readyInfo(r));
  r.counting = setTimeout(() => {
    r.counting = null;
    r.playing = true;
    r.at = Date.now();
    r.v++;
    io.to(r.id).emit('state', stateOf(r));
  }, 3500);
}

io.on('connection', (s) => {
  s.join('all');

  const enter = (r, cb) => {
    clearTimeout(r.timer);
    s.join(r.id);
    s.roomId = r.id;
    r.members.set(s.id, s.user);
    cb({ ok: true, room: full(r) });
    s.to(r.id).emit('members', { members: members(r), host: r.host, everyone: r.everyone });
  };

  // Голос
  const vleave = () => {
    const r = rooms.get(s.roomId);
    if (r?.voice?.delete(s.id)) s.to(r.id).emit('vleft', s.id);
  };
  s.on('vjoin', (cb) => {
    const r = rooms.get(s.roomId);
    if (!r || typeof cb !== 'function') return;
    r.voice = r.voice || new Set();
    const others = [...r.voice].filter((id) => id !== s.id);
    r.voice.add(s.id);
    cb(others);
  });
  s.on('vsig', (m) => {
    const r = rooms.get(s.roomId);
    if (!r?.voice || !m || !r.voice.has(s.id) || !r.voice.has(m.to)) return;
    io.to(m.to).emit('vsig', { from: s.id, data: m.data });
  });
  s.on('vleave', vleave);

  s.on('ts', (cb) => typeof cb === 'function' && cb(Date.now()));

  s.on('create', (url, cb) => {
    if (!validUrl(url)) return cb({ ok: false });
    const id = crypto.randomBytes(4).toString('hex');
    const r = newRoom(id, { url, host: s.user.id });
    rooms.set(id, r);
    enter(r, cb);
  });

  s.on('home', (cb) => enter(getHome(), cb));

  s.on('join', (id, cb) => {
    const r = String(id) === 'home' ? getHome() : rooms.get(String(id));
    if (!r) return cb({ ok: false });
    enter(r, cb);
  });

  s.on('ctl', (m) => {
    const r = rooms.get(s.roomId);
    if (!r || !m) return;
    if (r.host !== s.user.id && !r.everyone) return;
    const t = Number(m.t) || 0;
    if (m.a === 'play' || m.a === 'pause') {
      r.playing = m.a === 'play';
      r.pos = t;
      r.at = Date.now();
    } else if (m.a === 'seek') {
      r.pos = t;
      r.at = Date.now();
    } else if (m.a === 'load' && validUrl(m.url)) {
      r.url = m.url;
      r.pos = 0;
      r.playing = false;
      r.at = Date.now();
    } else return;
    r.v++;
    persistHome(r);
    io.to(r.id).emit('state', stateOf(r));
  });

  s.on('ready', () => {
    const r = rooms.get(s.roomId);
    if (!r || r.counting) return;
    if (r.ready.has(s.user.id)) r.ready.delete(s.user.id);
    else r.ready.add(s.user.id);
    if (r.ready.size >= uniq(r).size) startCount(r);
    else io.to(r.id).emit('ready', readyInfo(r));
  });

  // Список «Посмотрим вместе»
  const wlSend = () => {
    io.to('all').emit('wl', store.watch);
    save();
  };
  const wlFind = (id) => store.watch.find((x) => x.id === id);

  s.on('wl:get', (cb) => typeof cb === 'function' && cb(store.watch));
  s.on('wl:add', (m) => {
    if (!m || !validUrl(m.url) || store.watch.length >= 200) {
      console.log('wl:add rejected', m && m.url);
      return;
    }
    const title = String(m.title || '').trim().slice(0, 100) || m.url.slice(0, 60);
    store.watch.push({
      id: crypto.randomBytes(4).toString('hex'),
      title,
      url: m.url,
      by: s.user.name,
      watched: false,
      rate: {}
    });
    wlSend();
  });
  s.on('wl:del', (id) => {
    store.watch = store.watch.filter((x) => x.id !== id);
    wlSend();
  });
  s.on('wl:watched', (m) => {
    const x = m && wlFind(m.id);
    if (x) {
      x.watched = !!m.v;
      wlSend();
    }
  });
  s.on('wl:rate', (m) => {
    const x = m && wlFind(m.id);
    const n = m && Number(m.n);
    if (x && n >= 1 && n <= REACT_OK) {
      x.rate[s.user.id] = n;
      wlSend();
    }
  });
  s.on('wl:pick', () => {
    const c = store.watch.filter((x) => !x.watched);
    if (c.length) io.to('all').emit('wl:picked', c[Math.floor(Math.random() * c.length)].id);
  });

  s.on('everyone', (v) => {
    const r = rooms.get(s.roomId);
    if (!r || r.host !== s.user.id) return;
    r.everyone = !!v;
    io.to(r.id).emit('members', { members: members(r), host: r.host, everyone: r.everyone });
  });

  s.on('chat', (text) => {
    const r = rooms.get(s.roomId);
    if (!r || typeof text !== 'string' || !text.trim()) return;
    const m = { uid: s.user.id, name: s.user.name, text: text.slice(0, 300) };
    r.chat.push(m);
    if (r.chat.length > 100) r.chat.shift();
    io.to(r.id).emit('chat', m);
  });

  s.on('react', (e) => {
    if (s.roomId && REACTIONS.includes(e)) io.to(s.roomId).emit('react', e);
  });

  // Закладки моментов
  s.on('bm:add', (m) => {
    const r = rooms.get(s.roomId);
    if (!r || !m) return;
    const t = Math.max(0, Number(m.t) || 0);
    const note = String(m.note || '').trim().slice(0, 80) || 'Момент';
    if (!store.bookmarks[r.id]) store.bookmarks[r.id] = [];
    const list = store.bookmarks[r.id];
    list.push({ id: crypto.randomBytes(3).toString('hex'), t, note, by: s.user.name, at: Date.now() });
    if (list.length > 30) list.shift();
    save();
    io.to(r.id).emit('bm', list);
  });
  s.on('bm:get', (cb) => {
    const r = rooms.get(s.roomId);
    if (r && typeof cb === 'function') cb(store.bookmarks[r.id] || []);
  });
  s.on('bm:del', (id) => {
    const r = rooms.get(s.roomId);
    if (!r) return;
    const list = store.bookmarks[r.id] || [];
    store.bookmarks[r.id] = list.filter((x) => x.id !== id);
    save();
    io.to(r.id).emit('bm', store.bookmarks[r.id]);
  });
  s.on('bm:jump', (id) => {
    const r = rooms.get(s.roomId);
    if (!r) return;
    const b = (store.bookmarks[r.id] || []).find((x) => x.id === id);
    if (!b) return;
    if (r.host !== s.user.id && !r.everyone) return;
    r.pos = b.t;
    r.at = Date.now();
    r.v++;
    persistHome(r);
    io.to(r.id).emit('state', stateOf(r));
  });

  // Принудительная синхронизация
  s.on('forceSync', () => {
    const r = rooms.get(s.roomId);
    if (!r || (r.host !== s.user.id && !r.everyone)) return;
    r.pos = curPos(r);
    r.at = Date.now();
    r.v++;
    io.to(r.id).emit('state', stateOf(r));
    io.to(r.id).emit('chat', { uid: 0, name: 'Система', text: '🔄 Принудительная синхронизация' });
  });

  s.on('leave', () => {
    const r = rooms.get(s.roomId);
    if (!r) return;
    vleave();
    r.members.delete(s.id);
    r.ready.delete(s.user.id);
    s.leave(r.id);
    s.roomId = null;
    io.to(r.id).emit('ready', readyInfo(r));
    io.to(r.id).emit('members', { members: members(r), host: r.host, everyone: r.everyone });
    if (r.members.size === 0 && r.id !== 'home') {
      r.timer = setTimeout(() => rooms.delete(r.id), 30 * 60 * 1000);
    }
  });

  s.on('disconnect', () => {
    vleave();
    const r = rooms.get(s.roomId);
    if (!r) return;
    r.members.delete(s.id);
    r.ready.delete(s.user.id);
    io.to(r.id).emit('ready', readyInfo(r));
    if (r.members.size === 0) {
      if (r.id === 'home') return;
      r.timer = setTimeout(() => rooms.delete(r.id), 30 * 60 * 1000);
      return;
    }
    if (!members(r).some((u) => u.id === r.host)) r.host = members(r)[0].id;
    io.to(r.id).emit('members', { members: members(r), host: r.host, everyone: r.everyone });
  });
});

loadStore().finally(() => {
  server.listen(PORT, () => console.log('Кинозал запущен на порту ' + PORT));
});

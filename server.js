'use strict';
const express = require('express');
const compression = require('compression');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { Bot, InlineKeyboard, webhookCallback } = require('grammy');

// Ошибка в одном обработчике не должна ронять весь сервер
process.on('uncaughtException', (e) => console.error('uncaughtException:', e));
process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e));

const { BOT_TOKEN, WEBAPP_URL, APP_LINK = '', PORT = 3000 } = process.env;
const ALLOW_GUEST = process.env.ALLOW_GUEST === '1'; // только для локальной отладки без бота
const ALLOWED = (process.env.ALLOWED_IDS || '').split(',').map((x) => x.trim()).filter(Boolean);
const isAllowed = (id) => !ALLOWED.length || ALLOWED.includes(String(id));
const INITDATA_MAX_AGE = 3 * 24 * 3600; // сколько секунд живёт initData из Telegram

if (!BOT_TOKEN && !ALLOW_GUEST) console.warn('⚠️  BOT_TOKEN не задан — вход закрыт. Для локальной отладки: ALLOW_GUEST=1');
if (BOT_TOKEN && !ALLOWED.length) console.warn('⚠️  ALLOWED_IDS не задан — в кинозал сможет войти любой, кто откроет бота');
if (BOT_TOKEN && !WEBAPP_URL) console.warn('⚠️  WEBAPP_URL не задан — кнопка «Открыть Кадр» и вебхук работать не будут');

const app = express();
app.disable('x-powered-by');
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 3e5 }); // 300 КБ на сообщение, чтобы не засыпали мегабайтами

app.use(compression());
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, file) {
    if (/\.[a-f0-9]{10}\.webp$/.test(file)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
    else if (/\.(woff2|webp)$/.test(file)) res.set('Cache-Control', 'public, max-age=86400');
    else res.set('Cache-Control', 'no-cache');
  }
}));

// fetch с таймаутом, чтобы внешний сервис не мог повесить сервер
const fetchT = (url, opts = {}, ms = 7000) => fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });

// ---------- Проверка Telegram initData ----------
function checkInitData(init) {
  if (!BOT_TOKEN || !init) return null;
  try {
    const p = new URLSearchParams(init);
    const hash = p.get('hash');
    if (!hash) return null;
    p.delete('hash');
    const str = [...p].map(([k, v]) => k + '=' + v).sort().join('\n');
    const key = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    const calc = crypto.createHmac('sha256', key).update(str).digest();
    const got = Buffer.from(hash, 'hex');
    if (got.length !== calc.length || !crypto.timingSafeEqual(got, calc)) return null;
    const age = Date.now() / 1000 - Number(p.get('auth_date') || 0);
    if (!(age >= -300 && age < INITDATA_MAX_AGE)) return null; // просроченные данные не принимаем
    const u = JSON.parse(p.get('user'));
    return u && typeof u.id === 'number' ? u : null;
  } catch (e) {
    return null;
  }
}

// Кто делает HTTP-запрос (initData приходит в заголовке x-init-data)
function httpUser(req) {
  if (BOT_TOKEN) {
    const u = checkInitData(String(req.get('x-init-data') || ''));
    return u && isAllowed(u.id) ? u : null;
  }
  return ALLOW_GUEST ? { id: 0, first_name: 'Гость' } : null;
}

const hits = new Map();
setInterval(() => hits.clear(), 60000).unref();
function authApi(req, res, next) {
  const u = httpUser(req);
  if (!u) return res.status(401).json({ results: [], seasons: [], error: 'auth' });
  const k = u.id || req.ip;
  const n = (hits.get(k) || 0) + 1;
  hits.set(k, n);
  if (n > 180) return res.status(429).json({ results: [], seasons: [], error: 'rate' }); // до трёх источников на запрос
  next();
}

// ---------- Поиск ----------
require('./websites').install(app,authApi);
const {createRutubeSearch,liveSearch,channelIndex} = require('./rutube');
const rutubeLibrary=[
  {id:'73f45f5ab5f6f0c1738e17f4dbf75cd8',title:'Внешние отмели',year:'2020',
    description:'1 сезон 1 серия',duration:3208,author:'fozzep',
    thumbnail_url:'https://pic.rtbcdn.ru/video/2026-09-07/0f/4f/0f4f3b57085561b9b54929eadb0010c8.jpg'}
];
const liveRutube=liveSearch(fetchT,process.env.SUPABASE_URL,process.env.RUTUBE_SEARCH_TOKEN);
const channelVideos=channelIndex(fetchT,process.env.RUTUBE_CHANNEL_IDS);
const findRutube=createRutubeSearch(fetchT,process.env.BRAVE_SEARCH_API_KEY?.trim(),rutubeLibrary);
const TMDB_KEY = process.env.TMDB_KEY || '';
const {searchYouTube,getYouTubeKey} = require('./youtube');
const YT_KEY = getYouTubeKey();

// Один общий запрос на шесть часов. Ключ остаётся на сервере.
let picks=[], refreshAt=0, pendingFilms;
app.get('/evening',authApi,async (req,res)=>{
  if(TMDB_KEY && Date.now()>=refreshAt){
    if(!pendingFilms) pendingFilms=(async()=>{
      try{
        const r=await fetchT('https://api.themoviedb.org/3/movie/popular?language=ru-RU&api_key='+encodeURIComponent(TMDB_KEY),{},5000);
        if(!r.ok) throw Error();
        const data=await r.json();
        const unique=new Map();
        for(const m of data.results){
          if(!m?.title || m.adult || !m.poster_path || !m.release_date || m.release_date>new Date().toISOString().slice(0,10)) continue;
          unique.set(m.title,{source:'tmdb',id:m.id,type:'movie',title:m.title,year:m.release_date.slice(0,4),genre:'TMDB',poster:'https://image.tmdb.org/t/p/w342'+m.poster_path});
        }
        if(!unique.size) throw Error();
        picks=[...unique.values()];
        refreshAt=Date.now()+6*3600000;
      }catch{refreshAt=Date.now()+60000;}
    })().finally(()=>{pendingFilms=null;});
    await pendingFilms;
  }
  res.json({films:picks});
});

// Кэш каталога общий для зрителей. В ключах только тип раздела и номер записи.
const catalogueCache = new Map(), cataloguePending = new Map();
const shelves = { popular:'movie/popular', fresh:'movie/now_playing', series:'tv/top_rated' };
function summary(m, type) {
  return {
    id:m.id, type, source:'tmdb', title:m.title || m.name,
    year:(m.release_date || m.first_air_date || '').slice(0,4),
    poster:m.poster_path ? 'https://image.tmdb.org/t/p/w342'+m.poster_path : '',
    genre:m.vote_average ? '★ '+Number(m.vote_average).toFixed(1) : type==='tv'?'Сериал':'Фильм',
    genres:m.genre_ids || [], overview:(m.overview || '').slice(0,900)
  };
}
app.get('/catalogue',authApi,async(req,res)=>{
  if(!TMDB_KEY) return res.status(503).json({error:'config'});
  const section=String(req.query.section || ''), id=String(req.query.id || '');
  const detail=['tv','movie'].includes(section) && /^\d{1,9}$/.test(id);
  if(!detail && !Object.hasOwn(shelves,section)) return res.status(400).json({error:'section'});
  const route=detail ? section+'/'+id : shelves[section];
  const type=route.startsWith('tv/')?'tv':'movie';
  const cached=catalogueCache.get(route);
  if(cached && cached.until>Date.now()) return res.json(cached.data);
  let task=cataloguePending.get(route);
  if(!task){
    task=loadCatalogueEntry(route,type,detail).finally(()=>cataloguePending.delete(route));
    cataloguePending.set(route,task);
  }
  try {
    const data=await task;
    if(!data)return res.status(404).json({error:'missing'});
    res.json(data);
  } catch { if(cached) return res.json(cached.data); res.status(502).json({error:'tmdb'}); }
});
async function loadCatalogueEntry(route,type,detail){
    const params=new URLSearchParams({language:'ru-RU',api_key:TMDB_KEY});
    if(detail) params.set('append_to_response','credits,videos,recommendations');
    const reply=await fetchT('https://api.themoviedb.org/3/'+route+'?'+params);
    if(!reply.ok) throw Error();
    const m=await reply.json();
    if(m.adult)return null;
    const rows=items=>(items || []).filter(x=>!x.adult && (x.name || x.title)).map(x=>summary(x,type));
    const data=detail ? {
      ...summary(m,type), genres:(m.genres||[]).map(g=>g.name),
      duration:m.runtime || m.episode_run_time?.[0] || 0,
      cast:(m.credits?.cast||[]).slice(0,5).map(x=>x.name),
      trailer:m.videos?.results?.find(x=>x.type==='Trailer' && x.site==='YouTube' && /^[\w-]{11}$/.test(x.key))?.key,
      related:rows(m.recommendations?.results).slice(0,6)
    } : {items:rows(m.results)};
    if(!catalogueCache.has(route) && catalogueCache.size>=120) catalogueCache.delete(catalogueCache.keys().next().value);
    catalogueCache.set(route,{data,until:Date.now()+3600000});
    return data;
}

function seriesInfo(o){
  if(!o || !Number.isSafeInteger(o.id) || o.id<=0 || typeof o.title!=='string') return null;
  const {season,episode}=o;
  if(![season,episode].every(x=>Number.isSafeInteger(x)&&x>0&&x<10000)) return null;
  return {id:o.id,title:o.title.slice(0,100),season,episode};
}
app.get('/search', authApi, async (req, res) => {
  if(req.query.source==='rutube' && ['direct','channels'].includes(req.query.mode)){
    res.set('Cache-Control','no-store');
    const q=req.query.q;
    if(typeof q!=='string' || !q.length || q.length>500)return res.status(400).json({error:'Некорректный запрос'});
    try{
      if(req.query.mode==='channels')return res.json({results:channelVideos(q)});
      return res.json({results:await liveRutube(q)});
    }catch(e){
      const timeout=e.name==='TimeoutError';
      const reason=/^HTTP [0-9]{3}$/.test(e.message)?e.message:
        e.message==='format'||e instanceof SyntaxError?'не удалось прочитать ответ':'нет ответа от сервиса';
      return res.status(timeout?504:502).json({error:timeout?'Rutube не ответил вовремя.':'Ошибка Rutube · '+reason});
    }
  }
  const query = String(req.query.q || '').trim().slice(0, 100);
  if (query.length < 2) return res.json({ results: [] });
  const source = req.query.source || 'all';
  const russian = req.query.ru === '1';
  const enc = encodeURIComponent(query);
  const warn = [];
  let reserve=[];

  const tmdb = async () => {
    if (!TMDB_KEY) { warn.push('TMDB_KEY не задан'); return []; }
    try {
      const r = await fetchT('https://api.themoviedb.org/3/search/multi?api_key=' + TMDB_KEY +
        '&query=' + enc + '&language=ru-RU&include_adult=false');
      const data = await r.json();
      if (!r.ok || data.status_code) { warn.push('TMDB: ' + (data.status_message || r.status)); return []; }
      return (data.results || [])
        .filter((i) => i.media_type === 'movie' || i.media_type === 'tv')
        .slice(0, 10)
        .map((item) => ({
          source: 'tmdb',
          id: item.id,
          title: item.title || item.name || 'Без названия',
          year: (item.release_date || item.first_air_date || '').slice(0, 4),
          type: item.media_type,
          poster: item.poster_path ? 'https://image.tmdb.org/t/p/w200' + item.poster_path : '',
          overview: (item.overview || '').slice(0, 120)
        }));
    } catch (e) { warn.push('TMDB недоступен'); console.error('tmdb', e.message); return []; }
  };

  const youtube = async () => {
    if (!YT_KEY && source!=='youtube') return [];
    try {
      return await searchYouTube(query,russian,YT_KEY,fetchT);
    } catch (e) {
      const reasons={
        missing:'Для поиска внутри приложения настройте YOUTUBE_API_KEY в Render.',
        quota:'Квота YouTube исчерпана. Повторите позже.',
        config:'Проверьте ключ и включите YouTube Data API v3 в Google Cloud.'
      };
      warn.push(reasons[e.message] || 'YouTube не ответил. Повторите запрос позже.');
      return [];
    }
  };

  const rutube = async () => {
    try {
      if(!russian){
        // Keep public bookmarks separate from the provider's ordered page.
        const title=query.toLowerCase().replace(/\s+/g,' ').trim();
        reserve=rutubeLibrary.filter(v=>v.title.toLowerCase()===title)
          .map(v=>({source:'rutube',type:'video',id:v.id,title:v.title,label:v.description,
            duration:v.duration,overview:v.author,poster:v.thumbnail_url,reserve:true,unverified:true}));
        const page=process.env.RUTUBE_SEARCH_TOKEN
          ? await liveRutube(query).catch(()=>findRutube(query))
          : await findRutube(query);
        reserve=reserve.filter(v=>!page.some(x=>x.id===v.id));
        return page;
      }
      return await findRutube(query,true);
    } catch (e) {
      const reason = ['blocked','HTTP 403','HTTP 429'].includes(e.message) ? 'поиск временно недоступен. Откройте сайт и вставьте ссылку на ролик в строку поиска.'
        : e.message==='format' || e instanceof SyntaxError ? 'не удалось прочитать ответ сервиса.'
        : e.message==='empty' ? 'сервис вернул пустые ответы. Повторите поиск позже или вставьте ссылку на видео.'
        : e.message==='filtered' ? 'в полученной выдаче нет совпадений по названию или серии.'
        : e.name === 'TimeoutError' ? 'истекло время ожидания'
        : /^HTTP [0-9]{3}$/.test(e.message) ? e.message : 'сервис недоступен';
      warn.push('Rutube — ' + reason);
      return [];
    }
  };

  const [a,b,c] = await Promise.all([
    source==='all' || source==='tmdb' ? tmdb() : [],
    source==='all' || source==='rutube' ? rutube() : [],
    source==='all' || source==='youtube' ? youtube() : []
  ]);
  res.set('Cache-Control','no-store').json({ results: [...a, ...b, ...c], warn, ...(reserve.length?{reserve}:{}) });
});

app.get('/tmdb/seasons', authApi, async (req, res) => {
  const id = String(req.query.id || '');
  if (!TMDB_KEY) return res.status(503).json({error:'config'});
  if (!/^\d{1,9}$/.test(id)) return res.status(400).json({error:'id'});
  try {
    const r = await fetchT('https://api.themoviedb.org/3/tv/' + id + '?api_key=' + TMDB_KEY + '&language=ru-RU');
    const data = await r.json();
    if (!r.ok || !Array.isArray(data.seasons)) return res.status(502).json({error:'tmdb'});
    const seasons = data.seasons
      .filter((s) => s.season_number > 0 && s.episode_count > 0)
      .map((s) => ({ number: s.season_number, name: s.name, episodes: s.episode_count }));
    res.json({ seasons, name: data.name });
  } catch (e) {
    res.status(502).json({error:'tmdb'});
  }
});

app.get('/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, version: require('./package.json').version, uptime: Math.round(process.uptime()), ts: Date.now() });
});

let botName = '';
let botNameAt = 0;
let refreshBotName = () => {};
const STUN = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];
const TURN = process.env.TURN_URL
  ? [{
    urls: process.env.TURN_URL.split(',').map((x) => x.trim()),
    username: process.env.TURN_USER,
    credential: process.env.TURN_PASS
  }]
  : [];
// Логин/пароль TURN отдаём только своим, чужие получают один STUN
app.get('/config', (req, res) => {
  res.set('Cache-Control', 'no-store');
  // Если Telegram не ответил при старте, имя бота подтягиваем позже (не чаще раза в 30 с)
  if (BOT_TOKEN && !botName && Date.now() - botNameAt > 30000) { botNameAt = Date.now(); refreshBotName(); }
  res.json({ cloud:!!(BOT_TOKEN && sbOn), youtube: !!YT_KEY, tmdb: !!TMDB_KEY, link: APP_LINK, bot: botName, ice: httpUser(req) ? [...STUN, ...TURN] : STUN });
});

// ---------- Бот ----------
const WEBHOOK_SECRET = BOT_TOKEN
  ? crypto.createHash('sha256').update('webhook:' + BOT_TOKEN).digest('hex').slice(0, 48)
  : '';

if (BOT_TOKEN) {
  const bot = new Bot(BOT_TOKEN);
  bot.catch((err) => console.error('bot error:', (err && err.message) || err));
  refreshBotName = () => bot.api.getMe().then((me) => (botName = me.username)).catch((e) => console.error('getMe:', e.message));
  refreshBotName();

  bot.command('id', (c) => c.reply('Ваш Telegram ID: ' + c.from.id));

  bot.command('start', (c) => {
    if (!isAllowed(c.from.id)) {
      return c.reply('🔒 Это личный кинозал.\nВаш Telegram ID: ' + c.from.id);
    }
    if (!WEBAPP_URL) return c.reply('⚠️ Администратор не указал WEBAPP_URL.');
    const m = /^room_(\w+)$/.exec(c.match || '');
    const url = WEBAPP_URL.replace(/\/$/, '') + (m ? '/?room=' + m[1] : '');
    return c.reply(
      m ? '🎬 Вас пригласили в комнату! Нажмите кнопку, чтобы войти.' : 'Кадр • Смотрите кино вместе!',
      {
        reply_markup: new InlineKeyboard().webApp(m ? 'Войти в комнату' : 'Открыть Кадр', url)
      }
    );
  });

  // secretToken: Telegram подписывает каждый запрос, посторонние запросы на /bot получают 401
  app.use('/bot', express.json(), webhookCallback(bot, 'express', { secretToken: WEBHOOK_SECRET }));
  server.on('listening', () => {
    if (WEBAPP_URL) {
      bot.api.setWebhook(WEBAPP_URL.replace(/\/$/, '') + '/bot', { secret_token: WEBHOOK_SECRET }).catch(console.error);
    }
  });
}

io.use((s, next) => {
  if (!BOT_TOKEN) {
    if (!ALLOW_GUEST) return next(new Error('auth'));
    s.user = { id: crypto.randomInt(1, 1e9), name: 'Гость' };
    return next();
  }
  const u = checkInitData((s.handshake.auth && s.handshake.auth.initData) || '');
  if (!u) return next(new Error('auth'));
  if (!isAllowed(u.id)) return next(new Error('forbidden'));
  s.user = { id: u.id, name: String(u.first_name || 'Гость').slice(0, 40) };
  next();
});

// ---------- Supabase (опционально) ----------
const { SUPABASE_URL, SUPABASE_KEY } = process.env;
const sbOn = !!(SUPABASE_URL && SUPABASE_KEY);
const sbTable = sbOn ? SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/kv' : '';
const sbHead = String(SUPABASE_KEY || '').startsWith('sb_')
  ? { apikey: SUPABASE_KEY }
  : { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY };

const {progressStore,publicVideo}=require('./progress');
const progress=progressStore({table:sbTable,headers:sbHead,fetchT});
let store = { watch: [], home: { url: '', pos: 0 }, bookmarks: {} };
let storeLoaded = false;

async function loadStore() {
  if (!sbOn) {
    console.log('Supabase не настроен — список и общий зал сбросятся при перезапуске');
    return;
  }
  try {
    const r = await fetchT(sbTable + '?key=eq.state&select=value', { headers: sbHead }, 5000);
    const j = await r.json().catch(() => null);
    // Ошибку чтения нельзя принимать за «пустое хранилище»: иначе следующее сохранение сотрёт данные
    if (!r.ok || !Array.isArray(j)) throw new Error('HTTP ' + r.status + ' ' + JSON.stringify(j).slice(0, 200));
    const localMarks = store.bookmarks;
    const localWatch = store.watch; // то, что успели добавить, пока Supabase был недоступен
    if (j[0] && j[0].value) store = { ...store, ...j[0].value };
    if (!Array.isArray(store.watch)) store.watch = [];
    if (!store.home) store.home = { url: '', pos: 0 };
    // Комнаты после перезапуска не существуют, поэтому старые закладки храним только для «Нашего кинозала»
    const hb = store.bookmarks && store.bookmarks.home;
    store.bookmarks = localMarks;
    if (Array.isArray(hb)) {
      const local = localMarks.home || [];
      // В прежних данных не было ссылки на фильм. Оставляем старые отметки у последнего видео.
      store.bookmarks.home = [...hb.map(b=>({...b,film:b.film || filmKey(store.home.url)})), ...local].slice(-300);
    }
    if (localWatch !== store.watch) {
      for (const x of localWatch) {
        if (!store.watch.some((y) => y.id === x.id || y.url === x.url)) store.watch.push(x);
      }
    }
    storeLoaded = true;
    console.log('Store loaded:', store.watch.length, 'items');
    const h = rooms.get('home');
    if (h && !h.url && store.home.url) {
      h.series=store.home.series; h.url = store.home.url; h.title = store.home.title || ""; h.pos = store.home.pos || 0; h.at = Date.now(); h.v++;
      io.to('home').emit('state', stateOf(h));
    }
    if (h && h.url) store.home = { url: h.url, title:h.title, series:h.series, pos: curPos(h) };
    io.to('all').emit('wl', store.watch);
    if(h) io.to('home').emit('bm', marksFor(h));
    if (localWatch.length || h) save();
  } catch (e) {
    console.error('load store failed:', e.message, '— повтор через 30 с');
    setTimeout(loadStore, 30000);
  }
}

let saveTimer = null, saving = null, dirty = false;
function save(immediate = false) {
  if (!sbOn) return true;
  if (!storeLoaded) return false;
  dirty = true;
  if (immediate) return flushStore();
  if (!saveTimer) saveTimer = setTimeout(flushStore, 1500);
}

// Один POST за раз. Изменения во время записи попадают в следующий снимок.
async function flushStore() {
  while (saving) await saving;
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!dirty) return true;
  dirty = false;
  saving = (async () => {
    try {
      const value = { ...store, bookmarks: store.bookmarks.home ? { home: store.bookmarks.home } : {} };
      const r = await fetchT(sbTable + '?on_conflict=key', {
        method: 'POST',
        headers: { ...sbHead, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({ key: 'state', value })
      }, 10000);
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
      return true;
    } catch (e) {
      console.error('save store failed:', e.message, '— повтор через 15 с');
      dirty = true;
      if (!saveTimer) saveTimer = setTimeout(flushStore, 15000);
      return false;
    }
  })().finally(() => { saving = null; });
  return saving;
}

// ---------- Комнаты ----------
const rooms = new Map();
const MAX_ROOMS = 300;
const validUrl = (u) => {
  if (typeof u !== 'string') return false;
  const s = u.trim();
  if (s.length < 8 || s.length > 2000) return false;
  try { return /^https?:\/\//i.test(s) && !!new URL(s).hostname; } catch { return false; }
};
const curPos = (r) => r.pos + (r.playing ? (Date.now() - r.at) / 1000 : 0);
// Один человек с двумя сокетами (переподключение) считается один раз
const members = (r) => [...new Map([...r.members.values()].map((u) => [u.id, u])).values()];
const uniq = (r) => new Set(Array.from(r.members.values(), u => u.id));
const readyInfo = (r) => ({ ids: [...r.ready], need: uniq(r).size });
const num = (x) => (Number.isFinite(Number(x)) ? Math.max(0, Number(x)) : 0);

const filmKey = url => crypto.createHash('sha256').update(String(url || '')).digest('hex').slice(0,24);
const marksFor = r => {
  const film=filmKey(r.url);
  return (store.bookmarks[r.id] || []).filter(b=>b.film===film);
};
function posterUrl(value) {
  if(typeof value!=='string' || value.length>600) return '';
  try {
    const u=new URL(value);
    return u.protocol==='https:' && ['image.tmdb.org','i.ytimg.com','pic.rutube.ru','pic.rtbcdn.ru','www.mosfilm.ru'].includes(u.hostname) ? u.href : '';
  }catch{return '';}
}
const titleFor = r => r.title || store.watch.find(it=>it.url===r.url)?.title || '';
const filmYear = y => /^\d{4}$/.test(String(y)) ? String(y) : '';
const newRoom = (id, o = {}) => ({
  id,
  url: '',
  title: '',
  host: 0,
  everyone: false,
  playing: false,
  pos: 0,
  at: Date.now(),
  v: 0,
  members: new Map(),
  chat: [],
  ready: new Set(),
  counting: null,
  timer: null,
  ...o
});

function getHome() {
  let r = rooms.get('home');
  if (!r) {
    r = newRoom('home', { url: store.home.url || '', series:store.home.series, title:store.home.title || '', pos: store.home.pos || 0, everyone: true });
    rooms.set('home', r);
  }
  return r;
}

function persistHome(r) {
  if (r.id !== 'home') return;
  store.home = { url: r.url, title:r.title, series:r.series, pos: curPos(r) };
  save();
}

function dropRoom(r) {
  if (r.members.size) return;
  clearTimeout(r.counting);
  rooms.delete(r.id);
  if (store.bookmarks[r.id]) { delete store.bookmarks[r.id]; save(); }
}

// Автосохранение позиции «Нашего кинозала» каждые 30 секунд, пока кто-то внутри
setInterval(() => {
  const r = rooms.get('home');
  if (r && r.members.size > 0 && r.playing) persistHome(r);
}, 30000);

const stateOf = (r) => ({ url: r.url, title:titleFor(r), series:r.series || null, film:filmKey(r.url), playing: r.playing, pos: r.pos, at: r.at, v: r.v });
const full = (r) => ({
  id: r.id,
  host: r.host,
  everyone: r.everyone,
  members: members(r),
  chat: r.chat,
  ready: readyInfo(r),
  ...stateOf(r)
});
const membersMsg = (r) => ({ members: members(r), host: r.host, everyone: r.everyone });

const REACTIONS = ['😂', '😱', '❤️', '🔥', '👏', '😢'];
const MAX_RATE = 5;

function startCount(r) {
  if (r.counting) return;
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

function cancelCount(r) {
  if (!r.counting) return;
  clearTimeout(r.counting);
  r.counting = null;
  io.to(r.id).emit('count', { at: 0 }); // клиент прячет отсчёт
}

function checkReady(r) {
  if (r.counting) return;
  const need = uniq(r).size;
  if (need > 0 && r.ready.size >= need) startCount(r);
  else io.to(r.id).emit('ready', readyInfo(r));
}

const ack = (cb) => (typeof cb === 'function' ? cb : () => {});

io.on('connection', (s) => {
  s.join('all');
  s.on('error', () => {});
  s.emit('hello', { id: s.user.id, name: s.user.name });

  // Антиспам: не больше 150 событий за 10 секунд (сигналы голоса не считаем)
  let bucket = 0;
  let bucketAt = Date.now();
  s.use((packet, next) => {
    if (packet[0] === 'vsig' || packet[0] === 'vpcm') return next();
    const t = Date.now();
    if (t - bucketAt > 10000) { bucket = 0; bucketAt = t; }
    if (++bucket > 150) return; // лишнее молча отбрасываем
    next();
  });

  // Голос
  // Only users who explicitly selected relay mode receive live audio.
  const notifyRelay = r => {
    const ids = [...(r.relay || [])];
    for (const id of ids) io.to(id).emit('vgroup', ids);
    for (const id of r.voice || []) io.to(id).emit('vavailable', ids.length);
  };
  const vleaveIn = (r) => {
    if (r?.relay?.delete(s.id)) notifyRelay(r);
    if (r && r.voice && r.voice.delete(s.id)) s.to(r.id).emit('vleft', s.id);
  };
  const vleave = () => vleaveIn(rooms.get(s.roomId));

  const exitRoom = () => {
    const r = rooms.get(s.roomId);
    s.roomId = null;
    if (!r) return;
    vleaveIn(r);
    r.members.delete(s.id);
    s.leave(r.id);
    if (!uniq(r).has(s.user.id)) r.ready.delete(s.user.id);
    if (r.members.size === 0) {
      cancelCount(r);
      r.ready.clear();
      if (r.playing) {
        r.pos = curPos(r);
        r.playing = false;
        r.at = Date.now();
        r.v++;
      }
      persistHome(r);
      if (r.id !== 'home') {
        clearTimeout(r.timer);
        r.timer = setTimeout(() => dropRoom(r), 30 * 60 * 1000);
      }
      return;
    }
    // Ведущий ушёл — передаём управление следующему
    if (r.id !== 'home' && !uniq(r).has(r.host)) r.host = members(r)[0].id;
    io.to(r.id).emit('members', membersMsg(r));
    checkReady(r);
  };

  const enter = (r, cb) => {
    if (s.roomId && s.roomId !== r.id) exitRoom();
    clearTimeout(r.timer);
    r.timer = null;
    s.join(r.id);
    s.roomId = r.id;
    if (!r.members.size && r.id !== 'home') r.host = s.user.id;
    if (!uniq(r).has(s.user.id)) cancelCount(r);
    r.members.set(s.id, s.user);
    cb({ ok: true, room: full(r) });
    s.to(r.id).emit('members', membersMsg(r));
    s.to(r.id).emit('ready', readyInfo(r));
  };

  s.on('vjoin', (cb) => {
    const r = rooms.get(s.roomId);
    if (!r || typeof cb !== 'function') return;
    if (r.relay?.delete(s.id)) notifyRelay(r);
    r.voice = r.voice || new Set();
    const others = [...r.voice].filter((id) => id !== s.id);
    r.voice.add(s.id);
    cb(others);
    s.emit('vavailable', r.relay?.size || 0);
  });
  s.on('vsig', (m) => {
    const r = rooms.get(s.roomId);
    if (!r || !r.voice || !m || !r.voice.has(s.id) || !r.voice.has(m.to)) return;
    io.to(m.to).emit('vsig', { from: s.id, data: m.data });
  });
  s.on('vleave', vleave);
  s.on('vrelay', cb => {
    const r = rooms.get(s.roomId);
    if (!r || typeof cb !== 'function') return;
    r.relay ??= new Set();
    if (!r.relay.has(s.id) && r.relay.size >= 4) return cb(false);
    if (r.voice?.delete(s.id)) s.to(r.id).emit('vleft', s.id);
    r.relay.add(s.id);
    cb(true);
    notifyRelay(r);
  });
  let frameStart = 0, frames = 0;
  s.on('vpcm', frame => {
    const r = rooms.get(s.roomId);
    if (!r?.relay?.has(s.id) || r.relay.size < 2) return;
    const time = Date.now();
    if (time - frameStart >= 1000) { frameStart = time; frames = 0; }
    // 40 ms of 16 kHz mono PCM16, sent as one volatile Socket.IO packet.
    if (++frames > 32 || typeof frame !== 'string' || frame.length !== 1708 ||
        !/^[A-Za-z0-9+/]{1707}=$/.test(frame)) return;
    for (const id of r.relay) {
      if (id !== s.id) io.to(id).volatile.emit('vpcm', s.id, frame);
    }
  });

  s.on('resume:state',cb=>{
    const room=rooms.get(s.roomId);
    ack(cb)(room?{room:room.id,...stateOf(room)}:null);
  });
  let nextSave=0, nextRead=0;
  s.on('progress',async (request,cb)=>{
    const reply=ack(cb);
    if(!BOT_TOKEN || !sbOn)return reply({error:'offline'});
    const action=request?.action;
    if(!['get','save','clear'].includes(action))return reply({error:'invalid'});
    const now=Date.now();
    let entry;
    if(action==='save'){
      const r=rooms.get(s.roomId);
      if(!r || filmKey(r.url)!==request.film || !publicVideo(r.url))return reply({error:'unsupported'});
      if(now<nextSave && !request.final)return reply({error:'busy'});
      if(now<nextSave-8500)return reply({error:'busy'});
      nextSave=now+10000;
      const duration=Math.min(num(request.duration),86400);
      const pos=Math.min(curPos(r),duration||86400);
      entry={url:r.url,title:titleFor(r)||new URL(r.url).hostname,series:r.series||null,
        pos,duration,done:!!duration && pos>=duration-1,updated:now};
    }else{
      if(now<nextRead && action==='get')return reply({error:'busy'});
      nextRead=now+1500;
    }
    try{
      const items=await progress(s.user.id,action,entry);
      reply(action==='get'?{items}:{ok:true});
    }catch{reply({error:'offline'});}
  });

  s.on('ts', (cb) => typeof cb === 'function' && cb(Date.now()));

  s.on('create', (url, cb) => {
    cb = ack(cb);
    if (!validUrl(url) || rooms.size >= MAX_ROOMS) return cb({ ok: false });
    const id = crypto.randomBytes(4).toString('hex');
    const r = newRoom(id, { url: url.trim(), host: s.user.id });
    rooms.set(id, r);
    enter(r, cb);
  });

  s.on('home', (cb) => enter(getHome(), ack(cb)));

  // Карточка не присоединяет зрителя и не меняет воспроизведение.
  s.on('recent', (id, cb) => {
    const r = id === 'home' ? getHome() : rooms.get(id);
    if (!r || !r.url) return ack(cb)(null);
    const title=titleFor(r);
    ack(cb)({id:r.id, title:/^https?:/i.test(title)?'':title, film:filmKey(r.url),
      viewers:uniq(r).size, playing:r.playing, pos:curPos(r)});
  });

  s.on('join', (id, cb) => {
    cb = ack(cb);
    const key = String(id).trim().toLowerCase().slice(0, 20);
    const r = key === 'home' ? getHome() : rooms.get(key);
    if (!r) return cb({ ok: false });
    enter(r, cb);
  });

  s.on('ctl', (m) => {
    const r = rooms.get(s.roomId);
    if (!r || !m || typeof m !== 'object') return;
    if (r.host !== s.user.id && !r.everyone) return;
    if (m.a !== 'load' && !r.url) return;
    if (['play', 'pause', 'seek'].includes(m.a)) cancelCount(r);
    const t = num(m.t);
    if (m.a === 'play' || m.a === 'pause') {
      r.playing = m.a === 'play';
      r.pos = t;
      r.at = Date.now();
    } else if (m.a === 'seek') {
      r.pos = t;
      r.at = Date.now();
    } else if (m.a === 'load' && validUrl(m.url)) {
      cancelCount(r);
      r.ready.clear();
      io.to(r.id).emit('ready', readyInfo(r));
      r.url = m.url.trim();
      r.title = typeof m.title==='string' ? m.title.trim().slice(0,100) : '';
      io.to(r.id).emit('bm', marksFor(r));
      r.series = seriesInfo(m.series);
      r.pos = Math.min(86400,num(m.start));
      r.playing = !!r.series && m.autoplay===true;
      r.at = Date.now();
    } else return;
    r.v++;
    persistHome(r);
    io.to(r.id).emit('state', { ...stateOf(r), seek: m.a === 'seek' });
  });

  s.on('buffering',film=>{
    const r=rooms.get(s.roomId);
    if (!r?.playing || film!==filmKey(r.url) || Date.now()-r.at<2500) return;
    r.pos=curPos(r); r.playing=false; r.at=Date.now(); r.v++;
    io.to(r.id).emit('state',stateOf(r));
    io.to(r.id).emit('chat',{uid:0,name:'Система',text:'Пауза из-за загрузки у зрителя. Нажмите пуск, когда все готовы.'});
    persistHome(r);
  });

  s.on('ready', () => {
    const r = rooms.get(s.roomId);
    if (!r || !r.url || r.counting) return;
    if (r.ready.has(s.user.id)) r.ready.delete(s.user.id);
    else r.ready.add(s.user.id);
    checkReady(r);
  });

  // Список «Посмотрим вместе»
  const wlSend = (immediate = false) => {
    io.to('all').emit('wl', store.watch);
    return save(immediate);
  };
  const wlFind = (id) => store.watch.find((x) => x.id === id);

  s.on('wl:get', (cb) => typeof cb === 'function' && cb(store.watch));
  s.on('wl:add', async (m, cb) => {
    const reply = ack(cb);
    if (!m || !validUrl(m.url)) return reply('invalid');
    const url = m.url.trim();
    if (store.watch.some((x) => x.url === url)) return reply('duplicate');
    if (store.watch.length >= 200) return reply('full');
    const title = String(m.title || '').trim().slice(0, 100) || url.slice(0, 60);
    store.watch.push({
      id: crypto.randomBytes(4).toString('hex'),
      title,
      year:filmYear(m.year),
      poster:posterUrl(m.poster),
      url,
      by: s.user.name,
      watched: false,
      rate: {}
    });
    reply(await wlSend(true) ? 'ok' : 'pending');
  });
  // Восстановление списка из копии на телефоне, если на сервере пусто и Supabase не хранит данные
  s.on('wl:restore', (arr) => {
    if (!Array.isArray(arr)) return;
    if (sbOn && !storeLoaded) return; // Ждём загрузки, чтобы не вернуть удалённые фильмы.
    if (sbOn || store.watch.length) return s.emit('wl', store.watch);
    const urls = new Set();
    for (const it of arr.slice(0, 200)) {
      if (!it || !validUrl(it.url) || urls.has(it.url.trim())) continue;
      urls.add(it.url.trim());
      const rate = {};
      if (it.rate && typeof it.rate === 'object') {
        for (const [k, v] of Object.entries(it.rate)) {
          const n = Number(v);
          if (n >= 1 && n <= MAX_RATE) rate[String(k).slice(0, 20)] = n;
        }
      }
      store.watch.push({
        id: crypto.randomBytes(4).toString('hex'),
        title: String(it.title || '').trim().slice(0, 100) || it.url.slice(0, 60),
        url: it.url.trim(),
        year:filmYear(it.year),
        poster:posterUrl(it.poster),
        by: String(it.by || s.user.name).slice(0, 40),
        watched: !!it.watched,
        rate
      });
    }
    wlSend();
  });
  s.on('wl:del', (id) => {
    if (typeof id !== 'string') return;
    const index = store.watch.findIndex(x => x.id === id);
    if (index < 0) return;
    store.watch.splice(index, 1);
    wlSend();
  });
  s.on('wl:watched', (m) => {
    const x = m && wlFind(m.id);
    if (x && x.watched !== !!m.v) {
      x.watched = !!m.v;
      wlSend();
    }
  });
  s.on('wl:rate', (m) => {
    const x = m && wlFind(m.id);
    const n = m && Number(m.n);
    if (x && n >= 1 && n <= MAX_RATE) {
      x.rate = x.rate || {};
      x.rate[s.user.id] = n;
      wlSend();
    }
  });
  s.on('wl:pick', () => {
    const c = store.watch.filter((x) => !x.watched);
    if (c.length) s.emit('wl:picked', c[Math.floor(Math.random() * c.length)].id);
  });

  s.on('everyone', (v) => {
    const r = rooms.get(s.roomId);
    if (!r || r.host !== s.user.id) return;
    r.everyone = !!v;
    io.to(r.id).emit('members', membersMsg(r));
  });

  s.on('chat', (data, cb) => {
    const r = rooms.get(s.roomId);
    const reply = ack(cb);
    const legacy = typeof data === 'string';
    const raw = legacy ? data : data?.text;
    if (!r || typeof raw !== 'string' || (!legacy && data.roomId !== r.id)) return reply(false);
    const text = raw.trim().slice(0, 300);
    if (!text) return reply(false);
    const id = !legacy && typeof data.id === 'string' ? data.id.slice(0, 64) : '';
    if (id && r.chat.some(m => m.id === id && m.uid === s.user.id)) return reply(true);
    const m = { uid: s.user.id, name: s.user.name, text, id };
    r.chat.push(m);
    if (r.chat.length > 100) r.chat.shift();
    io.to(r.id).emit('chat', m);
    reply(true);
  });

  s.on('react', (e) => {
    if (s.roomId && REACTIONS.includes(e)) io.to(s.roomId).emit('react', e);
  });

  // Закладки моментов
  s.on('bm:add', (m) => {
    const r = rooms.get(s.roomId);
    if (!r || !r.url || !m) return;
    const t = num(m.t);
    const note = String(m.note || '').trim().slice(0, 80) || 'Момент';
    if (!store.bookmarks[r.id]) store.bookmarks[r.id] = [];
    const list = store.bookmarks[r.id];
    const film=filmKey(r.url);
    if(m.film && m.film!==film) return;
    if(marksFor(r).length>=30) list.splice(list.findIndex(b=>b.film===film),1);
    list.push({ film, id: crypto.randomBytes(3).toString('hex'), t, note, by: s.user.name, at: Date.now() });
    if (list.length > 300) list.shift();
    if (r.id === 'home') save();
    io.to(r.id).emit('bm', marksFor(r));
  });
  s.on('bm:get', (cb) => {
    const r = rooms.get(s.roomId);
    if (r && typeof cb === 'function') cb(marksFor(r));
  });
  s.on('bm:del', (id) => {
    const r = rooms.get(s.roomId);
    if (!r || typeof id !== 'string') return;
    store.bookmarks[r.id] = (store.bookmarks[r.id] || []).filter((x) => x.id !== id || x.film!==filmKey(r.url));
    if (r.id === 'home') save();
    io.to(r.id).emit('bm', marksFor(r));
  });
  s.on('bm:jump', (id) => {
    const r = rooms.get(s.roomId);
    if (!r) return;
    const b = marksFor(r).find((x) => x.id === id);
    if (!b) return;
    if (r.host !== s.user.id && !r.everyone) return;
    cancelCount(r);
    r.pos = b.t;
    r.at = Date.now();
    r.v++;
    persistHome(r);
    io.to(r.id).emit('state', { ...stateOf(r), seek: true });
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

  s.on('leave', exitRoom);
  s.on('disconnect', exitRoom);
});

async function stopServer() {
  const deadline = setTimeout(() => process.exit(1), 12000);
  deadline.unref();
  io.disconnectSockets(true);
  const home = rooms.get('home');
  if (home) persistHome(home);
  const closed = new Promise(resolve => io.close(resolve));
  const stored = await flushStore();
  await closed;
  process.exit(stored ? 0 : 1);
}
process.once('SIGTERM', stopServer);
process.once('SIGINT', stopServer);

loadStore().finally(() => {
  server.listen(PORT, () => console.log('Кадр запущен на порту ' + PORT));
});

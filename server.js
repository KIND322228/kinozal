const express = require('express');
const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { Bot, InlineKeyboard, webhookCallback } = require('grammy');

const { BOT_TOKEN, WEBAPP_URL, APP_LINK = '', PORT = 3000 } = process.env;
const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));
app.get('/health', (q, r) => r.send('ok'));
let botName = '';
// STUN бесплатный. Для надёжной связи в мобильных сетях можно добавить TURN через переменные TURN_URL, TURN_USER, TURN_PASS
const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
if (process.env.TURN_URL) {
  ICE.push({ urls: process.env.TURN_URL.split(','), username: process.env.TURN_USER, credential: process.env.TURN_PASS });
}
app.get('/config', (q, r) => r.json({ link: APP_LINK, bot: botName, ice: ICE }));

// ---------- Бот ----------
if (BOT_TOKEN) {
  const bot = new Bot(BOT_TOKEN);
  bot.api.getMe().then((me) => (botName = me.username)).catch(console.error);
  bot.command('start', (c) => {
    // Приглашение вида t.me/бот?start=room_xxxx
    const m = /^room_(\w+)$/.exec(c.match || '');
    const url = WEBAPP_URL.replace(/\/$/, '') + (m ? '/?room=' + m[1] : '');
    return c.reply(m ? '🎬 Вас пригласили в комнату! Нажмите кнопку, чтобы войти.' : '🎬 Смотрите кино вместе с друзьями!', {
      reply_markup: new InlineKeyboard().webApp(m ? 'Войти в комнату' : 'Открыть кинозал', url),
    });
  });
  app.use('/bot', express.json(), webhookCallback(bot, 'express'));
  server.on('listening', () => {
    if (WEBAPP_URL) bot.api.setWebhook(WEBAPP_URL.replace(/\/$/, '') + '/bot').catch(console.error);
  });
}

// ---------- Проверка пользователя Telegram ----------
function checkInitData(init) {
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
  const u = checkInitData(s.handshake.auth.initData || '');
  if (!u) return next(new Error('auth'));
  s.user = { id: u.id, name: u.first_name || 'Гость' };
  next();
});

// ---------- Комнаты ----------
const rooms = new Map();
const validUrl = (u) => typeof u === 'string' && /^https?:\/\//.test(u) && u.length < 2000;
const stateOf = (r) => ({ url: r.url, playing: r.playing, pos: r.pos, at: r.at, v: r.v });
const members = (r) => [...r.members.values()];
const full = (r) => ({
  id: r.id, host: r.host, everyone: r.everyone,
  members: members(r), chat: r.chat, ...stateOf(r),
});
const REACTIONS = ['😂', '😱', '❤️', '🔥', '👏', '😢'];

io.on('connection', (s) => {
  const enter = (r, cb) => {
    clearTimeout(r.timer);
    s.join(r.id);
    s.roomId = r.id;
    r.members.set(s.id, s.user);
    cb({ ok: true, room: full(r) });
    s.to(r.id).emit('members', { members: members(r), host: r.host, everyone: r.everyone });
  };

  // ----- голосовая связь: сервер только передаёт сигналы, звук идёт напрямую между телефонами -----
  const vleave = () => {
    const r = rooms.get(s.roomId);
    if (r && r.voice && r.voice.delete(s.id)) s.to(r.id).emit('vleft', s.id);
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
    if (!r || !r.voice || !m || !r.voice.has(s.id) || !r.voice.has(m.to)) return;
    io.to(m.to).emit('vsig', { from: s.id, data: m.data });
  });
  s.on('vleave', vleave);

  s.on('ts', (cb) => typeof cb === 'function' && cb(Date.now()));

  s.on('create', (url, cb) => {
    if (!validUrl(url)) return cb({ ok: false });
    const id = crypto.randomBytes(4).toString('hex');
    const r = { id, url, host: s.user.id, everyone: false, playing: false, pos: 0, at: Date.now(), v: 0, members: new Map(), chat: [] };
    rooms.set(id, r);
    enter(r, cb);
  });

  s.on('join', (id, cb) => {
    const r = rooms.get(String(id));
    if (!r) return cb({ ok: false });
    enter(r, cb);
  });

  s.on('ctl', (m) => {
    const r = rooms.get(s.roomId);
    if (!r || !m) return;
    if (r.host !== s.user.id && !r.everyone) return;
    const t = Number(m.t) || 0;
    if (m.a === 'play' || m.a === 'pause') { r.playing = m.a === 'play'; r.pos = t; r.at = Date.now(); }
    else if (m.a === 'seek') { r.pos = t; r.at = Date.now(); }
    else if (m.a === 'load' && validUrl(m.url)) { r.url = m.url; r.pos = 0; r.playing = false; r.at = Date.now(); }
    else return;
    r.v++;
    io.to(r.id).emit('state', stateOf(r));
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
    const m = { name: s.user.name, text: text.slice(0, 300) };
    r.chat.push(m);
    if (r.chat.length > 100) r.chat.shift();
    io.to(r.id).emit('chat', m);
  });

  s.on('react', (e) => {
    if (s.roomId && REACTIONS.includes(e)) io.to(s.roomId).emit('react', e);
  });

  s.on('disconnect', () => {
    vleave();
    const r = rooms.get(s.roomId);
    if (!r) return;
    r.members.delete(s.id);
    if (r.members.size === 0) {
      r.timer = setTimeout(() => rooms.delete(r.id), 30 * 60 * 1000);
      return;
    }
    if (!members(r).some((u) => u.id === r.host)) r.host = members(r)[0].id;
    io.to(r.id).emit('members', { members: members(r), host: r.host, everyone: r.everyone });
  });
});

server.listen(PORT, () => console.log('Кинозал запущен на порту ' + PORT));
                         

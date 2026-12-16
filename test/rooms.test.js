const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {io} = require('socket.io-client');
const url = 'https://example.org/film.mp4';

test('Кинозал', {timeout: 15000}, async t => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const srv = spawn(process.execPath, ['server.js'], {
    env: {PORT: String(port), ALLOW_GUEST:'1'}, stdio:['ignore','pipe','inherit']
  });
  t.after(() => srv.kill());
  for await (const chunk of srv.stdout) {
    if (chunk.toString().includes('запущен')) break;
  }
  async function viewer() {
    const s = io('http://127.0.0.1:' + port, {reconnection:false});
    t.after(() => s.disconnect());
    const [user] = await once(s,'hello');
    s.user = user;
    s.ask = (event,...args) => s.timeout(2000).emitWithAck(event,...args);
    return s;
  }
  const a = await viewer(), b = await viewer();
  await t.test('Список подтверждает добавление и отклоняет дубль', async () => {
    assert.equal(await a.ask('wl:add',{url}), 'ok');
    assert.equal(await b.ask('wl:add',{url}), 'duplicate');
    assert.equal(await b.ask('wl:add',{url:'не ссылка'}), 'invalid');
    assert.equal((await b.ask('wl:get')).length,1);
  });
  await t.test('После выхода последнего зрителя время останавливается, вернувшийся получает пульт', async () => {
    const {room} = await a.ask('create',url);
    a.emit('ctl',{a:'play',t:20});
    a.emit('leave');
    await a.ask('ts');
    const r = (await b.ask('join',room.id)).room;
    assert.equal(r.host,b.user.id);
    assert.equal(r.playing,false);
    assert.ok(r.pos>=20 && r.pos<22);
    await a.ask('join',room.id);
    b.emit('leave');
    await b.ask('ts');
    assert.equal((await a.ask('join',room.id)).room.host,a.user.id);
  });
  await t.test('Перемотка отменяет отсчёт', async () => {
    const count = once(a,'count');
    a.emit('ready');
    assert.ok((await count)[0].at>0);
    const cancel = once(a,'count');
    a.emit('ctl',{a:'seek',t:10});
    assert.equal((await cancel)[0].at,0);
  });
  await t.test('Общая комната сохраняет паузу и закладку', async () => {
    await a.ask('home');
    a.emit('ctl',{a:'load',url});
    a.emit('ctl',{a:'play',t:50});
    a.emit('bm:add',{t:51,note:'Финал'});
    a.emit('leave');
    await a.ask('ts');
    const {room} = await b.ask('home');
    assert.equal(room.playing,false);
    assert.ok(room.pos>=50);
    assert.equal((await b.ask('bm:get'))[0].note,'Финал');
  });
});

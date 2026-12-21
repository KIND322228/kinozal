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
  await t.test('Карточка показывает позицию без присоединения и смены ведущего',async()=>{
    const r=(await b.ask('create',url)).room;
    b.emit('ctl',{a:'seek',t:47});
    await b.ask('ts');
    const info=await a.ask('recent',r.id);
    assert.equal(info.viewers,1);
    assert.equal(info.pos,47);
    assert.equal(info.film,r.film);
    assert.equal(info.url,undefined);
    assert.equal(await a.ask('recent','expired'),null);
    b.emit('leave');
    await b.ask('ts');
    assert.equal((await a.ask('recent',r.id)).viewers,0);
    const joined=(await a.ask('join',r.id)).room;
    assert.equal(joined.pos,47);
    assert.equal(joined.host,a.user.id);
  });
  await t.test('Закладки остаются у своего фильма, в том числе после повторного открытия',async()=>{
    a.emit('bm:add',{t:23,note:'Начало'});
    const [mark]=await a.ask('bm:get');
    a.emit('ctl',{a:'load',url:url+'?part=2',title:'Вторая серия'});
    a.emit('bm:add',{t:44,film:mark.film});
    assert.deepEqual(await a.ask('bm:get'),[]);
    a.emit('bm:del',mark.id);
    a.emit('bm:jump',mark.id);
    const before=(await a.ask('ts'));
    assert.ok(before);
    a.emit('bm:add',{t:15,note:'Момент'});
    assert.equal((await a.ask('bm:get')).length,1);
    a.emit('ctl',{a:'load',url});
    assert.deepEqual(await a.ask('bm:get'),[mark]);
  });
  await t.test('Название и закладки синхронизируются у двух зрителей',async()=>{
    const room=(await a.ask('create',url)).room;
    await b.ask('join',room.id);
    const next=once(b,'state');
    a.emit('ctl',{a:'load',url:url+'?part=3',title:'Третья серия'});
    const [loaded]=await next;
    assert.equal(loaded.title,'Третья серия');
    assert.notEqual(loaded.film,room.film);
    a.emit('bm:add',{t:8,note:'Деталь'});
    await a.ask('ts');
    assert.equal((await b.ask('bm:get'))[0].note,'Деталь');
    b.emit('leave');
    assert.equal((await b.ask('recent',room.id)).title,'Третья серия');
  });
  await t.test('Подтверждение чата привязано к комнате, повтор не дублирует текст',async()=>{
    const r=(await a.ask('create',url)).room;
    await b.ask('join',r.id);
    const msg={text:'Поехали!',id:'m1',roomId:r.id};
    assert.equal(await a.ask('chat',msg),true);
    assert.equal(await a.ask('chat',msg),true);
    assert.equal((await b.ask('join',r.id)).room.chat.length,1);
    await a.ask('home');
    assert.equal(await a.ask('chat',msg),false);
  });
  await t.test('Случайный фильм показывается только тому, кто его выбирал',async()=>{
    let interrupted=false;
    const mark=()=>{interrupted=true};
    b.on('wl:picked',mark);
    const picked=once(a,'wl:picked');
    a.emit('wl:pick');
    assert.equal((await picked)[0],(await a.ask('wl:get'))[0].id);
    await b.ask('ts');
    b.off('wl:picked',mark);
    assert.equal(interrupted,false);
  });
  await t.test('Переход к закладке помечен как точная перемотка', async()=>{
    const r=(await a.ask('create',url)).room;
    await b.ask('join',r.id);
    a.emit('bm:add',{t:1.15,note:'Начало'});
    const [mark]=await a.ask('bm:get');
    const next=once(b,'state');
    a.emit('bm:jump',mark.id);
    const [state]=await next;
    assert.equal(state.seek,true);
    assert.equal(state.pos,1.15);
  });
  await t.test('Восстановление списка не дублирует ссылки с пробелами', async()=>{
    const [item]=await a.ask('wl:get');
    a.emit('wl:del',item.id);
    a.emit('wl:restore',[{url},{url:' '+url+' '},{url:'invalid'}]);
    const rows=await a.ask('wl:get');
    assert.deepEqual(rows.map(x=>x.url),[url]);
  });
  await t.test('Голос через сервер доступен только участникам режима в своей комнате',async()=>{
    const c=await viewer(), d=await viewer();
    const room=(await a.ask('create',url)).room;
    await b.ask('join',room.id);
    await c.ask('join',room.id);
    await d.ask('create',url);
    assert.equal(await a.ask('vrelay'),true);
    assert.equal(await b.ask('vrelay'),true);
    await c.ask('vjoin');
    await d.ask('vrelay');
    const seen=[];
    for (const socket of [a,b,c,d]) socket.on('vpcm',(from,frame)=>seen.push([socket.id,from,frame]));
    const frame=Buffer.alloc(1280,2).toString('base64');
    c.emit('vpcm',frame);
    d.emit('vpcm',frame);
    a.emit('vpcm','invalid');
    a.emit('vpcm',frame);
    await Promise.all([a,b,c,d].map(s=>s.ask('ts')));
    assert.deepEqual(seen,[[b.id,a.id,frame]]);
    b.emit('vleave');
    await b.ask('ts');
    a.emit('vpcm',frame);
    await a.ask('ts');
    await b.ask('ts');
    assert.equal(seen.length,1);
  });
});

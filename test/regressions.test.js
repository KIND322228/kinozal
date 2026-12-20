'use strict';
const http=require('node:http');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {once}=require('node:events');
const {spawn}=require('node:child_process');
const wait=require('node:timers/promises').setTimeout;
const root=path.resolve(__dirname,'..');
const {io}=require('socket.io-client');
const {searchRutube,parseRutube}=require('../rutube.js');
const {searchYouTube}=require('../youtube.js');
const video=(title,n)=>({title,id:String(n).padStart(32,'0'),duration:2900});
const ok=results=>({ok:true,json:async()=>({results})});
test('Rutube • запасной запрос, если в первом ответе только другая серия', async()=>{
  const q='Внешние отмели 1 сезон 2 серия';
  let fallback=false;
  const rows=await searchRutube(q,true,async u=>{
    if(u.includes('per_page=20')){fallback=true; return ok([video(q,2)])}
    return ok([video('Внешние отмели 1 сезон 1 серия',1)])
  });
  assert.equal(fallback,true);
  assert.equal(rows[0]?.title,q);
});
test('Rutube • точная серия не теряется при повторном ID с полными данными',async()=>{
  const q='Поток 1 сезон 2 серия';
  const rows=await searchRutube(q,true,async u=>ok([video(new URL(u).searchParams.get('query')===q?q:'Эпизод',3)]));
  assert.equal(rows[0]?.title,q);
});
test('Rutube • неподходящая серия не возвращается при записи S01E02',()=>{
  const rows=parseRutube([video('Море S01E03',4)],'Море 1 сезон 2 серия',true);
  assert.equal(rows.length,0);
});
test('Rutube • смешанный формат «2 сезон серия 5»', ()=>{
  const q='Море 2 сезон 5 серия';
  const rows=parseRutube([video('Море 2 сезон серия 5',5)],q,true);
  assert.equal(rows[0]?.label,'2 сезон · 5 серия');
});
test('Rutube • номер сезона «2-й сезон» распознаётся',()=>{
  const rows=parseRutube([video('Море 2-й сезон 3 серия',6)],'Море 2 сезон 3 серия',true);
  assert.equal(rows[0]?.label,'2 сезон · 3 серия');
});
test('Rutube • числовые названия отличаются от несвязанных результатов',()=>{
  const rows=parseRutube([video('Посторонний сюжет',8),video('1917',9)],'1917',true);
  assert.deepEqual(rows.map(r=>r.title),['1917']);
});
test('Rutube • ошибка одного варианта не отменяет полезный второй ответ',async()=>{
  const rows=await searchRutube('Кадры 2020',false,async u=>{
    if(u.includes('2020')) throw Error('HTTP 503');
    return ok([video('Кадры',10)])
  });
  assert.equal(rows[0]?.title,'Кадры');
});
test('YouTube • не оставлять видео, отсутствующее в успешном ответе videos',async()=>{
  const missing='abcdefghijk';
  const res=await searchYouTube('Тест',false,'test',async u=>({ok:true,json:async()=>({items:u.includes('/search?')?[{id:{videoId:missing},snippet:{title:'Тест'}}]:[]})}));
  assert.equal(res.length,0);
});
async function listen(s){
  s.listen(0,'127.0.0.1');
  await once(s,'listening');
  return s.address().port
}
async function start(t, options = {}) {
  let payload={watch:[],home:{url:'',pos:0},bookmarks:{}};
  const sb=http.createServer(async(req,res)=>{
    res.setHeader('content-type','application/json');
    if(req.method==='POST'){
      let buf='';for await(const c of req)buf+=c;
      if (options.delay) await wait(options.delay);
      if (options.fail) {res.statusCode=503;res.end('[]');return}
      payload=JSON.parse(buf).value;res.end('[]')
    }else {
      if(options.readDelay)await wait(options.readDelay);
      res.end(JSON.stringify([{value:payload}]));
    }
  });
  const sbPort=await listen(sb);
  const placeholder=http.createServer();
  const port=await listen(placeholder);
  await new Promise(resolve=>placeholder.close(resolve));
  let child,s;
  const stop=async()=>{
    if(child&&child.exitCode===null&&child.signalCode===null){
      const ended=once(child,'exit');
      child.kill('SIGTERM');await ended;
    }
    if(s)s.close();
  };
  t.after(async()=>{await stop();sb.closeAllConnections();sb.close()});
  const run=async()=>{
    child=spawn(process.execPath,['server.js'],{cwd:root,env:{
      PORT:String(port),ALLOW_GUEST:'1',SUPABASE_URL:'http://127.0.0.1:'+sbPort,SUPABASE_KEY:'local-test'
    },stdio:['ignore','pipe','inherit']});
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Server start timeout')),5000);
      child.stdout.on('data',d=>{if(d.toString().includes('запущен')){clearTimeout(timer);resolve()}})
    });
    s=io('http://127.0.0.1:'+port,{reconnection:false});
    await once(s,'hello');
    return (...args)=>s.timeout(2200).emitWithAck(...args);
  };
  return {run,stop,snapshot:()=>payload,emit:(...args)=>s.emit(...args),next:event=>once(s,event)}
}
for(const delay of [2200,300]){
  test('Список • перезапуск через '+delay+' мс после подтверждения добавления',{timeout:14000},async t=>{
    const {run,stop}=await start(t);
    const ask=await run();
    const item={url:'https://example.org/1.mp4',title:'Вечер'};
    assert.equal(await ask('wl:add',item),'ok');
    assert.equal((await ask('wl:get')).length,1);
    await wait(delay);await stop();
    const ask2=await run();
    assert.equal((await ask2('wl:get')).length,1);
  })
}

test('Два сохранения подряд и подтверждение после записи', {timeout: 10000}, async t=>{
  const db = await start(t, {delay:80});
  const send = await db.run();
  const first = send('wl:add',{url:'https://example.org/a.mp4',year:'2005'});
  const next = send('wl:add',{url:'https://example.org/b.mp4',year:'2024'});
  assert.equal(await first,'ok');
  assert.equal(db.snapshot().watch[0].year,'2005');
  assert.equal(await next,'ok');
  assert.equal(db.snapshot().watch[1].year,'2024');
});

test('Сбой записи отличается от подтверждения', {timeout: 10000}, async t=>{
  const options = {fail:true};
  const db = await start(t,options);
  const send = await db.run();
  assert.equal(await send('wl:add',{url:'https://example.org/a.mp4'}),'pending');
  assert.equal(db.snapshot().watch.length,0);
  options.fail=false;
  await db.stop();
  assert.equal(db.snapshot().watch.length,1);
});

test('YouTube • при сбое проверки видна пометка', async()=>{
  const results=await searchYouTube('Нет подробностей',false,'test',async url=>{
    if(!url.includes('/search?')) throw Error('unavailable');
    return {ok:true,json:async()=>({items:[{id:{videoId:'12345678901'},snippet:{title:'Проба'}}]})};
  });
  assert.equal(results[0].unverified,true);
});

test('Старая копия списка не заменяет данные во время загрузки Supabase', {timeout:8000}, async t=>{
  const db=await start(t,{readDelay:700});
  const ask=await db.run();
  const loaded=db.next('wl');
  db.emit('wl:restore',[{url:'https://example.org/removed.mp4'}]);
  await loaded;
  assert.deepEqual(await ask('wl:get'),[]);
});

test('Одновременные запросы каталога делят одну загрузку, после ошибки можно повторить', {timeout:8000}, async t=>{
  const placeholder=http.createServer();
  const port=await listen(placeholder);
  await new Promise(resolve=>placeholder.close(resolve));
  const child=spawn(process.execPath,['-e',`
    let calls=0;
    global.fetch=async()=>{
      const n=++calls;
      await new Promise(resolve=>setTimeout(resolve,150));
      return n===1 ? new Response('',{status:503}) :
        Response.json({results:[{id:n,title:'Кино'}]});
    };
    require('./server');
  `],{cwd:root,env:{PORT:String(port),ALLOW_GUEST:'1',TMDB_KEY:'local-test'},stdio:['ignore','pipe','inherit']});
  t.after(()=>child.kill());
  await new Promise(resolve=>child.stdout.on('data',d=>{if(d.toString().includes('запущен'))resolve()}));
  const load=()=>fetch('http://127.0.0.1:'+port+'/catalogue?section=popular');
  assert.equal((await load()).status,502);
  const get=async()=>(await (await load()).json()).items[0].id;
  assert.deepEqual(await Promise.all([get(),get(),get()]),[2,2,2]);
  assert.equal(await get(),2);
});

test('Rutube • пустой ответ со скрытыми роликами не остаётся в кеше',async()=>{
  const {rutubeFirstPage}=require('../rutube');
  const q='Повторная загрузка скрытых роликов';
  let hidden=true;
  const mock=async()=>ok([{...video(q,813),is_hidden:true},{...video(q,814),is_hidden:hidden}]);
  assert.deepEqual(await rutubeFirstPage(q,mock),[]);
  hidden=false;
  assert.equal((await rutubeFirstPage(q,mock))[0]?.title,q);
});

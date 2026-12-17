'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {once}=require('node:events');
const {install}=require('../websites');

async function appFor(t,handler){
  const app=express();
  install(app,(req,res,next)=>req.get('x-test')==='yes'?next():res.sendStatus(401),
    async(url,options)=>{
      assert.equal(options.redirect,'error');
      const html=await handler(new URL(url));
      return new Response(html,{headers:{'content-type':'text/html; charset=utf-8'}});
    });
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();server.closeAllConnections();});
  await once(server,'listening');
  return (path,auth=true)=>fetch('http://127.0.0.1:'+server.address().port+'/api/sites'+path,
    {headers:auth?{'x-test':'yes'}:{}});
}
test('Сайты: проверка доступа, только известные сайты и допустимые идентификаторы',async t=>{
  let calls=0;
  const get=await appFor(t,()=>{calls++;return '';});
  assert.equal((await get('',false)).status,401);
  assert.equal((await get('')).status,200);
  for(const path of ['/unknown/search?q=abc','/constructor/search?q=abc','/mosfilm/film/foo%2Fbar',
    '/preview/rutube/no','/preview/nope/abcdefghijk','/mosfilm/search?q=x']){
    assert.equal((await get(path)).status,400);
  }
  assert.equal(calls,0);
});
test('Сайты: выдача Мосфильма, лимит, порядок, исключение чужих ссылок и кеш',async t=>{
  let calls=0;
  const get=await appFor(t,u=>{
    calls++;
    assert.equal(u.origin,'https://www.mosfilm.ru');
    assert.equal(u.searchParams.get('search'),'Москва & Мир');
    const card=(url,i)=>'<a class="catalog-list__card" href="'+url+'"><div class="card-shiny__title">Кино '+i+'</div><img data-src="/poster.jpg"></a>';
    return card('https://example.org/cinema/films/wrong/',0)+Array.from({length:9},(_,i)=>card('/cinema/films/a'+i+'/',i+1)).join('');
  });
  const path='/mosfilm/search?q='+encodeURIComponent('Москва & Мир');
  const data=await (await get(path)).json();
  assert.equal(data.results.length,7);
  assert.equal(data.results[0].title,'Кино 1');
  assert.equal(data.results[0].poster,'https://www.mosfilm.ru/poster.jpg');
  await get(path);
  assert.equal(calls,1);
});
test('Сайты: карточка возвращает публичные плееры',async t=>{
  const get=await appFor(t,()=>'<h1>Фильм</h1>'+[
    'https://www.youtube.com/embed/abcdefghijk',
    'https://vk.com/video_ext.php?oid=-13&id=102',
    'https://rutube.ru/play/embed/0123456789abcdef0123456789abcdef/',
    'https://example.org/embed/abcdefghijk'
  ].map(u=>'<div class="modal-video-player__tab" data-tab-src="'+u+'"></div>').join(''));
  const r=await (await get('/mosfilm/film/stalker')).json();
  assert.deepEqual(r.results.map(v=>v.source),['youtube','vk','rutube']);
});
test('Сайты: недоступная страница не кешируется, предпросмотр читает Open Graph',async t=>{
  let n=0;
  const get=await appFor(t,()=>{
    if(!n++)throw Error('offline');
    return '<meta property="og:title" content="А &amp; Б"><meta property="og:image" content="https://example.org/img">';
  });
  const path='/preview/youtube/abcdefghijk';
  assert.equal((await get(path)).status,502);
  const item=await (await get(path)).json();
  assert.equal(item.title,'А & Б');
  assert.equal(item.poster,'');
});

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
      const html=await handler(new URL(url),options);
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
test('ЛордФильм: POST, отдельный кеш для каждого названия и ссылки на карточки',async t=>{
  let hits=0;
  const get=await appFor(t,(url,opts)=>{
    hits++;
    assert.equal(url.href,'https://3.lordi-film9.lol/search-result/');
    assert.equal(opts.method,'POST');
    assert.equal(opts.body.get('do'),'search');
    assert.equal(opts.body.get('subaction'),'search');
    const id=opts.body.get('story')==='Внешние отмели'?'3920':'1112';
    return '<div id="dle-content"><div class="item grid-items__item"><div class="item__img"><img src="/a.webp"></div>'+
      '<a class="item__title" href="/'+id+'/">Название</a><div class="item__year">(2020)</div></div></div>';
  });
  const query=async q=>(await (await get('/lordfilm/search?q='+encodeURIComponent(q))).json()).results[0];
  const item=await query('Внешние отмели');
  assert.equal(item.url,'https://3.lordi-film9.lol/3920/');
  assert.equal(item.year,'2020');
  assert.equal(item.poster,'https://3.lordi-film9.lol/a.webp');
  assert.equal((await query('Интерстеллар')).slug,'1112');
  await query('Внешние отмели');
  assert.equal(hits,2);
});
test('ЛордФильм: название из постера, тип и год, без сторонних плееров',async t=>{
  const get=await appFor(t,()=>'<div class="page__poster"><img alt="Внешние отмели"></div>'+
    '<ul class="page__list"><li>Страна</li><li><span>Жанр</span><a>Сериалы</a></li><li>Год выхода: 2020</li></ul>');
  assert.equal((await get('/lordfilm/film/abc')).status,400);
  const item=await (await get('/lordfilm/film/3920')).json();
  assert.deepEqual(item,{title:'Внешние отмели',genre:'Сериалы',year:'2020',results:[]});
});
test('API Anything дополняет карточку публичным iframe без повторного запроса',async t=>{
  let count=0;
  const get=await appFor(t,()=>{
    count++;
    return '<html><body><div class="page__poster"><img alt="Кино"></div>'+
      '<iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>'+
      '<iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>'+
      '<iframe src="https://example.org/embed/abcdefghijk"></iframe>'+
      '<iframe data-src="https://rutube.ru/play/embed/0123456789abcdef0123456789abcdef/"></iframe>'+
      '<iframe src="https://rutube.ru/play/embed/11111111111111111111111111111111/?p=private"></iframe></body></html>';
  });
  const a=await get('/lordfilm/film/123');
  assert.equal(a.headers.get('x-kadr-parser'),'api-anything+node-html-parser');
  const data=await a.json();
  assert.equal(data.title,'Кино');
  assert.deepEqual(data.results.map(x=>[x.source,x.id]),[['youtube','abcdefghijk'],['rutube','0123456789abcdef0123456789abcdef']]);
  assert.equal((await get('/lordfilm/film/123')).status,200);
  assert.equal(count,1);
});
test('node-html-parser работает независимо при отключённом API Anything',async t=>{
  const before=process.env.KADR_API_ANYTHING;
  process.env.KADR_API_ANYTHING='0';
  t.after(()=>{if(before===undefined)delete process.env.KADR_API_ANYTHING;else process.env.KADR_API_ANYTHING=before;});
  const get=await appFor(t,()=>'<html><body><h1>Кино</h1><div class="modal-video-player__tab" data-tab-src="https://www.youtube.com/embed/abcdefghijk"></div></body></html>');
  const r=await get('/mosfilm/film/test');
  assert.equal(r.headers.get('x-kadr-parser'),'node-html-parser');
  assert.equal((await r.json()).results[0].id,'abcdefghijk');
});

test('Вложенность и размер HTML ограничены, после отказа повтор работает',async t=>{
  const meta='<meta property="og:title" content="Кино 🎬 &amp; музыка">';
  const samples=[
    '<div>'.repeat(129)+meta+'</div>'.repeat(129),
    '<br>'.repeat(25000)+'x<br>'.repeat(15000)+meta,
    '<br>'.repeat(50001)+meta,
    meta+' '.repeat(3000000),
    '<div>'.repeat(20)+meta+'</div>'.repeat(20)
  ];
  const get=await appFor(t,()=>samples.shift());
  const path='/preview/youtube/abcdefghijk';
  for(let i=0;i<4;i++){
    const r=await get(path);
    assert.equal(r.status,502);
    assert.deepEqual(await r.json(),{error:'site_unavailable'});
  }
  const ok=await get(path);
  assert.equal(ok.status,200);
  assert.equal((await ok.json()).title,'Кино 🎬 & музыка');
  assert.equal(samples.length,0);
});

test('Неисправный UTF-8 в HTML не мешает чтению следующих метаданных',async t=>{
  const get=await appFor(t,()=>Buffer.concat([
    Buffer.from('<p>'),Buffer.from([0xed,0xb0,0x80]),
    Buffer.from('</p><meta property="og:title" content="Кадр 🎥">')
  ]));
  const response=await get('/preview/youtube/abcdefghijk');
  assert.equal(response.status,200);
  assert.equal((await response.json()).title,'Кадр 🎥');
});

test('Слишком глубокий каталог не передаётся обработчикам выдачи',async t=>{
  const get=await appFor(t,()=>'<section>'.repeat(130)+'Кино'+'</section>'.repeat(130));
  const response=await get('/mosfilm/search?q=film');
  assert.equal(response.status,502);
  assert.equal(response.headers.get('x-kadr-parser'),null);
});

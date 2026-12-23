'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {liveSearch}=require('../rutube');

test('Ручной поиск не повторяет отказ доступа через другой сервер',async()=>{
  for(const status of [401,403,429,451]){
    let calls=0;
    const search=liveSearch(async()=>{calls++;return {ok:false,status}},'https://example.supabase.co','fixture');
    await assert.rejects(search('Внешние отмели 1 сезон'),new RegExp('HTTP '+status));
    assert.equal(calls,1);
  }
});

test('HTTP • версия сборки, исходный поиск, ошибка доступа и пустая страница',{timeout:10000},async t=>{
  const q='  «Внешние отмели»  1 сезон & + '+ 'я'.repeat(115);
  const sha='a'.repeat(40);
  const port=41000+Math.floor(Math.random()*15000);
  const server=spawn(process.execPath,['-e',`
    global.fetch=async url=>{
      const u=new URL(url);
      if(u.origin+u.pathname!=='https://rutube.ru/api/search/video/')throw Error('unexpected');
      if(u.searchParams.get('query')==='Сталкер')return new Response(null,{status:403});
      if(u.searchParams.get('query')==='Пусто')return Response.json({results:[]});
      return Response.json({results:[{id:'a'.repeat(32),title:u.searchParams.get('query')}]});
    };
    require('./server');
  `],{env:{PORT:String(port),ALLOW_GUEST:'1',RENDER_GIT_COMMIT:sha}});
  t.after(()=>server.kill());
  for await (const chunk of server.stdout)if(chunk.toString().includes('запущен'))break;
  const api=path=>fetch('http://127.0.0.1:'+port+path);
  const health=await (await api('/health')).json();
  assert.equal(health.version,require('../package.json').version);
  assert.equal(health.commit,sha);
  for(const source of ['rutube','all']){
    const res=await api('/search?'+new URLSearchParams({source,q}));
    assert.equal((await res.json()).results[0].title,q);
  }
  const blocked=await api('/search?source=rutube&q=Сталкер');
  assert.equal(blocked.status,502);
  assert.match((await blocked.json()).error,/HTTP 403/);
  const empty=await api('/search?source=rutube&mode=direct&q=Пусто');
  assert.equal(empty.status,200);
  assert.deepEqual(await empty.json(),{results:[]});
});

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseRutube,searchRutube}=require('../rutube');
function video(title,i,duration=5400){return {title,id:String(i).padStart(32,'0'),duration};}
test('Русская озвучка без подмены названия фильма',()=>{
  const results=[video('Чужой сериал русская озвучка',1),video('Дюна трейлер',2),video('Дюна 2021 дубляж',3),video('Дюна',4)];
  const rows=parseRutube({results},'Дюна 2021 русская озвучка',true);
  assert.deepEqual(rows.map(x=>x.title),['Дюна 2021 дубляж','Дюна']);
  assert.ok(rows[0].tag && !rows[1].tag);
});
test('Разные форматы Rutube, дубли и удалённые записи',()=>{
  const v=video('Солярис',1);
  const items=[{video:{name:v.title,embed_url:'https://rutube.ru/play/embed/'+v.id+'/'}},v,{...video(v.title,2),is_deleted:true}];
  assert.equal(parseRutube({items},'Солярис').length,1);
});
test('Учитывается номер сезона и серии',()=>{
  const rows=parseRutube([video('Волна 1 сезон 2 серия',1),video('Волна 2 сезон 2 серия',2),video('Волна 1 сезон 12 серия',3)],'Волна 1 сезон 2 серия',true);
  assert.equal(rows.length,1);
  assert.equal(rows[0].id,video('',1).id);
});
test('После ошибки можно повторить запрос, одинаковые запросы объединяются',async()=>{
  let calls=0;
  const fetchT=async (url,options,ms)=>{
    calls++;
    assert.equal(ms,20000);
    if(calls===1) return {ok:false,status:503};
    return {ok:true,json:async()=>({results:[video('Солярис',1)]})};
  };
  await assert.rejects(searchRutube('Солярис',false,fetchT),/503/);
  const results=await Promise.all([false,true].map(ru=>searchRutube('Солярис',ru,fetchT)));
  assert.equal(results[1].length,1);
  assert.equal(calls,2);
});

test('Внешние отмели — номер серии в описании, полное название не даёт результатов',async()=>{
  const mock=async url=>{
    const q=new URL(url).searchParams.get('query');
    return {ok:true,json:async()=>({results:q==='внешние отмели'?[
      video('Внешние отмели — Русский трейлер',1,159),
      {...video('Внешние отмели',2,3208),description:'1 сезон 1 серия'}
    ]:[]})};
  };
  const exact=await searchRutube('«внешние  отмели»',false,mock);
  assert.equal(exact[0].duration,3208);
  assert.equal(exact[0].label,'1 сезон · 1 серия');
  const found=await searchRutube('внешние отмели 1 сезон 1 серия',true,mock);
  assert.deepEqual(found.map(v=>v.id),[exact[0].id]);
  assert.deepEqual(await searchRutube('внешние отмели сезон 1 серия 2',true,mock),[]);
});
test('Запасной запрос после пустого ответа Rutube',async()=>{
  const rows=await searchRutube('Кинопроба',false,async url=>({
    ok:true,json:async()=>({results:url.includes('per_page=20')?[video('Кинопроба',1)]:[]})
  }));
  assert.equal(rows[0].title,'Кинопроба');
});
test('Rutube — короткие трейлеры не прерывают поиск серии',async()=>{
  const results=await searchRutube('Новый берег ABC',false,async url=>{
    const params=new URL(url).searchParams;
    const episode=params.get('query')==='новый берег abc' && !params.has('page');
    return {ok:true,json:async()=>({results:episode?[video('Новый берег ABC',42,3208)]:[video('Новый берег ABC трейлер',43,143)]})};
  });
  assert.deepEqual(results.map(x=>x.duration),[3208,143]);
});
test('Rutube — пустой ответ не закрепляется в кеше',async()=>{
  let empty=true;
  const mock=async()=>({ok:true,json:async()=>({results:empty?[]:[video('Смена выдачи',1)]})});
  await assert.rejects(searchRutube('Смена выдачи',false,mock),/empty/);
  empty=false;
  assert.equal((await searchRutube('Смена выдачи',false,mock)).length,1);
});
test('Rutube — после пустой выдачи ищет с нормализованным названием',async()=>{
  const results=await searchRutube('Тихий\u200b Океан',false,async url=>{
    const params=new URL(url).searchParams;
    return {ok:true,json:async()=>({results:params.get('query')==='тихий океан'?[video('Тихий океан',51)]:[]})};
  });
  assert.equal(results[0].title,'Тихий океан');
});
test('Резерв — выдача не подменяет название, сезон или серию',async()=>{
  const backup=[video('Морской берег',91)];
  backup[0].description='1 сезон 1 серия';
  const empty=async()=>({ok:true,json:async()=>({results:[]})});
  const result=await searchRutube('Морской берег',false,empty,backup);
  assert.equal(result[0].reserve,true);
  for(const q of ['Морской лес','Морской берег 1 сезон 2 серия','Морской берег 2 сезон 1 серия'])
    await assert.rejects(searchRutube(q,true,empty,backup),/empty/);
});
test('Запрос конкретной серии не подменяется трейлером',()=>{
  const results=[video('Внешние отмели — Русский трейлер',81,159),
    video('Внешние отмели 1 сезон 1 серия',82,3208)];
  assert.deepEqual(parseRutube(results,'Внешние отмели 1 сезон 2 серия'),[]);
  assert.equal(parseRutube(results,'Внешние отмели 1 сезон 1 серия')[0].duration,3208);
  assert.equal(parseRutube(results,'Внешние отмели трейлер')[0].title,results[0].title);
});

const {rutubeFirstPage}=require('../rutube');
test('Ручной поиск — первые семь видео в порядке Rutube независимо от названия, серии и длительности',async()=>{
  const q='Маяк 2 сезон 1 серия';
  const results=['Обзор','Другой фильм','Маяк 1 сезон 3 серия','Трейлер','Лето','Маяк','Финал','Маяк 2 сезон 1 серия'].map((t,i)=>video(t,101+i,i===0?12:3600));
  let calls=0;
  const items=await rutubeFirstPage(q,async url=>{
    calls++;
    assert.equal(new URL(url).searchParams.get('query'),q);
    return {ok:true,json:async()=>({results})};
  });
  assert.equal(calls,1);
  assert.deepEqual(items.map(x=>x.id),results.slice(0,7).map(x=>x.id));
});
test('Ручной поиск — короткая выдача без подстановки резервных видео',async()=>{
  const results=[{...video('Нет',1),is_deleted:true},video('Зима',2),video('Весна',3)];
  const items=await rutubeFirstPage('Осень',async()=>({ok:true,json:async()=>({results})}));
  assert.deepEqual(items.map(x=>x.title),['Зима','Весна']);
});

test('Ручной поиск — пустой ответ, сбой и неизвестная структура не скрывают запасную выдачу',async()=>{
  for(const [i,first] of [[],[{unknown:1}],503].entries()){
    const q='Повтор '+i;
    let calls=0;
    const mock=async url=>{
      calls++;
      assert.equal(new URL(url).searchParams.get('query'),q);
      if(calls===1 && first===503)return {ok:false,status:503};
      const v=video('Иное название',81,8);
      return {ok:true,json:async()=>({results:calls===1?first:[v,v,video('Другое',82)]})};
    };
    const rows=await rutubeFirstPage(q,mock);
    assert.deepEqual(rows.map(x=>x.title),['Иное название','Другое']);
    assert.equal(calls,2);
  }
});
test('Ручной поиск — запрос без уточнения отмечен, конкретная серия сохраняется',async()=>{
  const mock=async url=>({ok:true,json:async()=>({results:new URL(url).searchParams.get('query')==='Берег моря'?[video('Кино',91)]:[]})});
  const rows=await rutubeFirstPage('Берег моря сериал',mock);
  assert.equal(rows[0].searchTerm,'Берег моря');
  assert.deepEqual(await rutubeFirstPage('Берег моря 1 сезон 3 серия',mock),[]);
});
test('Ручной поиск — ограничение сервиса не запускает повторные запросы',async()=>{
  let calls=0;
  await assert.rejects(rutubeFirstPage('Лимит',async()=>{calls++;return {ok:false,status:429}}),/429/);
  assert.equal(calls,1);
});
test('Ручной поиск — неверный формат не кешируется как отсутствие видео',async()=>{
  await assert.rejects(rutubeFirstPage('Формат',async()=>({ok:true,json:async()=>({results:[{}]})})),/format/);
  assert.equal((await rutubeFirstPage('Формат',async()=>({ok:true,json:async()=>[video('Нашлось',71)]}))).length,1);
});

const {createRutubeSearch}=require('../rutube');
test('403 → Brave: один запрос на двоих, только прямые ссылки Rutube, исходный порядок',async()=>{
  let direct=0,web=0;
  const q='Поиск & кино';
  const fetchT=async(url,opts)=>{
    const u=new URL(url);
    if(u.hostname==='rutube.ru'){
      direct++;
      assert.ok(!opts.headers['X-Subscription-Token']);
      return {ok:false,status:403};
    }
    web++;
    assert.equal(u.origin,'https://api.search.brave.com');
    assert.equal(opts.headers['X-Subscription-Token'],'fixture');
    assert.equal(u.searchParams.get('q'),'site:rutube.ru/video/ '+q);
    const entries=[{url:'https://rutube.ru.example/video/'+'a'.repeat(32)+'/'},
      {url:'https://rutube.ru/channel/123/'},...[1,1,2,3,4,5,6,7,8].map(i=>({
        url:'https://rutube.ru/video/'+video('',i).id+'/?from=search',
        title:'<strong>Ролик</strong> '+i,thumbnail:{src:'https://example.org/a'}}))];
    return {ok:true,json:async()=>({web:{results:entries}})};
  };
  const lookup=createRutubeSearch(fetchT,'fixture');
  const [results,other]=await Promise.all([lookup(q),lookup(q)]);
  assert.deepEqual(results,other);
  assert.deepEqual(results.map(x=>x.title),[1,2,3,4,5,6,7].map(i=>'Ролик '+i));
  assert.ok(results.every(x=>x.via==='web' && x.source==='rutube' && !x.poster));
  assert.deepEqual([direct,web],[1,1]);
});
test('Кеш после отказа двух сервисов и повторный запрос после паузы',async()=>{
  let now=Date.now(),calls=0;
  const mock=async url=>{
    if(url.includes('brave.com'))return {ok:false,status:503};
    calls++;
    if(calls===2)return {ok:false,status:403};
    return {ok:true,json:async()=>[video('Кино',calls)]};
  };
  const real=Date.now;
  Date.now=()=>now;
  try{
    const lookup=createRutubeSearch(mock,'fixture',[],{},()=>now);
    const q='Проверка кеша 984';
    assert.equal((await lookup(q))[0].id,video('',1).id);
    now+=121000;
    assert.equal((await lookup(q))[0].via,'cache');
    await assert.rejects(lookup('Другая строка 984'),/blocked/);
    assert.equal(calls,2);
    now+=61000;
    assert.equal((await lookup(q))[0].id,video('',3).id);
  }finally{Date.now=real;}
});
test('Render без ключа: сохранённая выдача только для запрошенного названия',async()=>{
  let calls=0;
  const lookup=createRutubeSearch(async()=>{calls++;return {ok:false,status:403}});
  const found=await lookup('Внешние отмели');
  assert.ok(found.length>0 && found.every(x=>x.via==='cache' && x.unverified));
  assert.equal((await lookup('Мосфильм')).length,7);
  await assert.rejects(lookup('Внешние отмели 7 сезон 2 серия'),/blocked/);
  assert.equal(calls,1);
});
test('Пустой ответ Rutube → веб-поиск, при успехе Rutube ключ не нужен',async()=>{
  let web=0;
  const lookup=createRutubeSearch(async url=>{
    if(url.includes('brave.com')){
      web++;
      return {ok:true,json:async()=>({web:{results:[{url:'https://rutube.ru/video/'+'b'.repeat(32)+'/'}]}})};
    }
    return {ok:true,json:async()=>new URL(url).searchParams.get('query')==='Найдено 928'?[video('Короткий ролик',1,5)]:[]};
  },'fixture');
  assert.equal((await lookup('Найдено 928'))[0].duration,5);
  assert.equal(web,0);
  assert.equal((await lookup('Пусто 928'))[0].via,'web');
  assert.equal(web,1);
});

const {directRutube}=require('../rutube');
test('Вкладка Rutube сохраняет исходный запрос, дубли и первые семь позиций',async()=>{
  const q='  «Ёж»  & + '+ 'ф'.repeat(120)+' ';
  const rows=[video('Трейлер',3,5),video('Дубль',3),{...video('А',5),is_hidden:true},
    {title:'Без ссылки'},video('Б',4),video('В',1),video('Г',6),video('За пределом',7)];
  let calls=0;
  const got=await directRutube(q,async url=>{
    calls++;
    assert.deepEqual([...new URL(url).searchParams],[['query',q]]);
    return Response.json({results:rows});
  });
  assert.equal(calls,1);
  assert.deepEqual(got.map(x=>x.title),rows.slice(0,7).map(x=>x.title));
  assert.ok(got[3].unavailable);
});
test('Вкладка Rutube не дополняет короткую или пустую страницу и не скрывает ошибки',async()=>{
  for(const rows of [[],[video('А',1)]]){
    assert.equal((await directRutube('Я',async()=>Response.json({results:rows}))).length,rows.length);
  }
  for(const status of [403,429,503]){
    let calls=0;
    await assert.rejects(directRutube('Внешние отмели',async()=>{calls++;return {ok:false,status}}),new RegExp('HTTP '+status));
    assert.equal(calls,1);
  }
  await assert.rejects(directRutube('Я',async()=>Response.json({})),/format/);
});
const {liveSearch,channelIndex}=require('../rutube');
test('Резервная функция сохраняет запрос и первую страницу при 503',async()=>{
  const text='  «Внешние отмели» 1 сезон & + ';
  let count=0;
  const search=liveSearch(async(url,opts)=>{
    count++;
    if(url.startsWith('https://rutube.ru/'))return {ok:false,status:503};
    assert.equal(url,'https://test.supabase.co/functions/v1/rutube-search');
    assert.deepEqual(JSON.parse(opts.body),{q:text});
    return Response.json({results:Array.from({length:9},(_,i)=>video('Видео '+i,i))});
  },'https://test.supabase.co','fixture');
  const [a,b]=await Promise.all([search(text),search(text)]);
  assert.deepEqual(a,b);assert.equal(count,2);assert.equal(a.length,7);
  assert.equal(a[6].title,'Видео 6');
});
test('Каналы работают отдельно при 403 и не подменяют номера серий',async()=>{
  const blocked=async()=>({ok:false,status:403});
  const search=channelIndex(blocked);
  assert.equal(search('Сталкер')[0].channel,25963146);
  assert.deepEqual(search('Внешние отмели 1 сезон').map(x=>x.episode),[1,2,3,4,5,6,7,8,9,10]);
  assert.equal(search('Внешние отмели S01E05')[0].episode,5);
  assert.equal(search('Внешние отмели 1 сезон 20 серия').length,0);
  await assert.rejects(liveSearch(blocked)('Сталкер'),/403/);
});

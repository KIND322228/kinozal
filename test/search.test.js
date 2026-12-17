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

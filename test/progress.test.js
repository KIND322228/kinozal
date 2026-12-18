const {test}=require('node:test');
const assert=require('node:assert/strict');
const {progressStore,publicVideo}=require('../progress');
const item=i=>({url:'https://rutube.ru/video/'+String(i).padStart(32,'0')+'/',pos:i});
function storage(){
  const data=new Map();
  const fetchT=async(url,o)=>{
    if(o.method==='POST'){
      const {key,value}=JSON.parse(o.body);
      data.set(key,value);return {ok:true};
    }
    const key=url.split('eq.')[1].split('&')[0];
    return Response.json(data.has(key)?[{value:data.get(key)}]:[]);
  };
  return progressStore({fetchT,table:'https://db.example/kv'});
}
test('Прогресс — раздельные истории, параллельная запись и очистка',async()=>{
  const db=storage();
  await Promise.all([db(1,'save',item(1)),db(1,'save',item(2)),db(2,'save',item(3))]);
  assert.deepEqual(await db(1,'get'),[item(2),item(1)]);
  await db(1,'clear');
  assert.deepEqual(await db(1,'get'),[]);
  assert.deepEqual(await db(2,'get'),[item(3)]);
});
test('Прогресс — лимит, обновление позиции и повторное чтение',async()=>{
  const db=storage();
  for(let n=1;n<45;n++)await db(5,'save',item(n));
  await db(5,'save',{...item(24),pos:100});
  const rows=await db(5,'get');
  assert.equal(rows.length,40);assert.equal(rows[0].pos,100);
  assert.equal(rows.filter(x=>x.url===item(24).url).length,1);
});
test('Прогресс — закрытые ссылки остаются на устройстве',async()=>{
  const db=storage();
  assert.ok(publicVideo('https://www.youtube.com/watch?v=abcde123456'));
  for(const url of ['https://example.org/test.mp4',item(1).url+'?p=private','https://rutube.ru.evil/video/'+item(1).url]){
    await assert.rejects(db(2,'save',{url}),/unsupported/);
  }
  await assert.rejects(db(0,'get'),/id/);
});
test('Прогресс — сбой чтения не затирает облачную историю',async()=>{
  let posts=0;
  const db=progressStore({fetchT:async(_,o)=>{if(o.method)posts++;return {ok:false}}});
  await assert.rejects(db(1,'save',item(1)),/read/);assert.equal(posts,0);
});

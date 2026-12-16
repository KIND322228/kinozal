const {test}=require('node:test');
const assert=require('node:assert/strict');
const {searchYouTube,getYouTubeKey}=require('../youtube');
test('Старое и новое имена переменной окружения',()=>{
  assert.equal(getYouTubeKey({YOUTUBE_KEY:' old '}),'old');
  assert.equal(getYouTubeKey({YOUTUBE_API_KEY:' new ',YOUTUBE_KEY:'old'}),'new');
});
test('YouTube — запрос, длительность, русский звук, запрет встраивания и кэш',async()=>{
  let calls=0;
  const mock=async (url,options)=>{
    calls++;
    const u=new URL(url);
    assert.equal(options.headers['X-Goog-Api-Key'],'test');
    const ids=['abcdefghijk','12345678901'];
    if(u.pathname.endsWith('/search')){
      assert.equal(u.searchParams.get('q'),'Внешние отмели');
      assert.equal(u.searchParams.get('videoEmbeddable'),'true');
      return {ok:true,json:async()=>({items:ids.map(videoId=>({id:{videoId},snippet:{title:'Сериал'}}))})};
    }
    assert.equal(u.searchParams.get('id'),ids.join(','));
    return {ok:true,json:async()=>({items:[
      {id:ids[0],snippet:{defaultAudioLanguage:'ru-RU'},contentDetails:{duration:'PT53M28S'}},
      {id:ids[1],status:{embeddable:false}}
    ]})};
  };
  for(let i=0;i<2;i++){
    const rows=await searchYouTube('Внешние отмели',false,'test',mock);
    assert.equal(rows.length,1);
    assert.equal(rows[0].audioRu,true);
    assert.equal(rows[0].duration,3208);
  }
  assert.equal(calls,2);
});
test('YouTube — нет ключа или закончилась квота',async()=>{
  await assert.rejects(searchYouTube('Запрос',false,''),/missing/);
  const api=async()=>({ok:false,status:403,json:async()=>({error:{errors:[{reason:'quotaExceeded'}]}})});
  await assert.rejects(searchYouTube('Запрос',false,'test',api),/quota/);
});

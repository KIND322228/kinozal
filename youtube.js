'use strict';

const cache = new Map();
function getYouTubeKey(env=process.env) {
  return env.YOUTUBE_API_KEY?.trim() || env.YOUTUBE_KEY?.trim() || '';
}

function seconds(value) {
  const m = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value);
  return m ? (+m[1]||0)*86400+(+m[2]||0)*3600+(+m[3]||0)*60+(+m[4]||0) : 0;
}
async function request(method, params, key, fetchT) {
  const url = 'https://www.googleapis.com/youtube/v3/'+method+'?'+new URLSearchParams(params);
  const res = await fetchT(url, {headers:{'X-Goog-Api-Key':key}}, 12000);
  const data = await res.json();
  if(!res.ok){
    const reason=data.error?.errors?.[0]?.reason || '';
    if(res.status===429 || /quota|dailyLimit|rateLimit/i.test(reason)) throw Error('quota');
    if([400,401,403].includes(res.status)) throw Error('config');
    throw Error('service');
  }
  if(!Array.isArray(data.items)) throw Error('format');
  return data.items;
}
async function queryYouTube(q,ru,key,fetchT) {
  const items=await request('search',{
    part:'snippet',type:'video',q,maxResults:15,relevanceLanguage:'ru',
    videoEmbeddable:'true',videoSyndicated:'true',safeSearch:'moderate',
    ...(ru?{videoDuration:'long'}:{})
  },key,fetchT);
  const videos=new Map();
  for(const item of items){
    const id=item.id?.videoId;
    if(!/^[a-zA-Z0-9_-]{11}$/.test(id||'') || !item.snippet) continue;
    const s=item.snippet;
    videos.set(id,{source:'youtube',type:'video',id,title:s.title || 'YouTube',
      poster:s.thumbnails?.medium?.url || s.thumbnails?.default?.url || '',
      overview:s.channelTitle || '',year:(s.publishedAt||'').slice(0,4)});
  }
  if(!videos.size) return [];
  // Если метод videos недоступен, сохраняем результаты первого запроса.
  const details=await request('videos',{part:'contentDetails,status,snippet',id:[...videos.keys()].join(',')},key,fetchT).catch(()=>null);
  if (!details) return [...videos.values()].map(v=>({...v,unverified:true}));
  const available=new Set(details.map(item=>item.id));
  for (const id of videos.keys()) if (!available.has(id)) videos.delete(id);
  for(const item of details){
    const v=videos.get(item.id);
    if(!v) continue;
    if(item.status?.embeddable===false || item.status?.privacyStatus==='private'){
      videos.delete(item.id);
      continue;
    }
    v.duration=seconds(item.contentDetails?.duration);
    v.title=item.snippet?.title || v.title;
    v.audioRu=/^ru(?:-|$)/i.test(item.snippet?.defaultAudioLanguage || '');
    if(ru && v.audioRu) v.score=90;
  }
  return [...videos.values()];
}
async function searchYouTube(query,ru,key,fetchT){
  if(!key) throw Error('missing');
  const q=query.trim().replace(/\s+/g,' ');
  const id=String(ru)+':'+q.toLowerCase();
  let hit=cache.get(id);
  if(!hit || Date.now()>hit.until){
    if(cache.size>=100) cache.delete(cache.keys().next().value);
    const task=queryYouTube(q,ru,key,fetchT);
    hit={task,until:Date.now()+300000};
    cache.set(id,hit);
    task.catch(()=>{if(cache.get(id)===hit)cache.delete(id);});
  }
  return hit.task;
}
module.exports={getYouTubeKey,searchYouTube};

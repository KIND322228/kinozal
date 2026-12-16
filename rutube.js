'use strict';

function unpack(data) {
  const arrays=[data?.results,data?.video,data?.videos,data?.items,data?.data?.results,data].filter(Array.isArray);
  if (!arrays.length) throw Error('format');
  return arrays.flat();
}
const ordinal = s => s.replace(/(\d+)\s*[-–—]?\s*(?:й|ой|ый|го|я|ая|ю|ую)\s+(?=сезон|серия)/gi,'$1 ');
const clean = q => ordinal(q.normalize('NFKC')).replace(/[«»“”„"]/g,' ').replace(/\s+/g,' ').trim();
function baseTitle(q) {
  const title = clean(q).replace(/(?:^|\s)(?:сериал|русская озвучка|русский дубляж|на русском(?: языке)?|дубляж|полный фильм|фильм|s\d{1,2}e\d{1,3}|\d+\s*(?:сезон|серия)|(?:сезон|серия)\s*\d+)(?=\s|$)/gi,' ').replace(/\s+/g,' ').trim();
  return title.replace(/\s+(?:19|20)\d{2}$/,'') || clean(q);
}
function numbers(text) {
  const code=text.match(/(?:^|\s)s(\d{1,2})e(\d{1,3})(?:\s|$)/);
  if (code) return {season:+code[1],episode:+code[2]};
  const forward=text.match(/(?:^| )(\d+) сезон (\d+) серия(?: |$)/);
  if(forward) return {season:+forward[1],episode:+forward[2]};
  const reverse=text.match(/(?:^| )сезон (\d+) серия (\d+)(?: |$)/);
  if(reverse) return {season:+reverse[1],episode:+reverse[2]};
  const read=word=>Number(text.match(new RegExp('(?:^| )([0-9]+) '+word+'(?: |$)'))?.[1] ||
    text.match(new RegExp('(?:^| )'+word+' ([0-9]+)(?: |$)'))?.[1]) || null;
  return {season:read('сезон'),episode:read('серия')};
}

function parseRutube(data, query, russian = false) {
  const rows=unpack(data);
  const best = new Map();
  const norm = s => ordinal(s).toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]+/g, ' ').trim();
  const core=norm(baseTitle(query)) || norm(query);
  const wanted=numbers(norm(query));
  const words = core.split(' ').filter(x => x.length > 1 && !/^\d+$/.test(x));
  const year = query.match(/(?:^| )((?:19|20)\d{2})(?: |$)/)?.[1];

  for (const row of rows) {
    const v = row?.video || row;
    if (!v || v.is_hidden || v.is_deleted || v.is_adult || v.is_audio) continue;
    const id = [v.id,v.video_id,v.pk,v.video_url,v.embed_url,v.url]
      .map(x => String(x || '').match(/(?:^|\/)([a-f0-9]{32})(?:[/?#]|$)/i)?.[1]?.toLowerCase()).find(Boolean);
    if (!id) continue;
    const title = String(v.title || v.name || 'Видео').slice(0,240);
    const duration = Number(v.duration) || 0;
    const text = norm(title);
    if (/^\d+$/.test(core) && !text.split(' ').includes(core)) continue;
    const yearMatch=year && text.includes(year);
    const header=numbers(text);
    const desc=numbers(norm(String(v.description || '').slice(0,200)));
    const season=header.season || desc.season;
    const episode=header.episode || desc.episode;
    if (wanted.season && season && wanted.season!==season) continue;
    if (wanted.episode && episode && wanted.episode!==episode) continue;
    const seriesMatch=!!(wanted.episode && wanted.episode===episode);
    const label=[season && season+' сезон',episode && episode+' серия'].filter(Boolean).join(' · ');
    const tag = /дубляж|дублирован|русск(?:ая озвучка|ий перевод|ом языке|ая дорожка)|на русском|рус озвучка|многоголос|двухголос|закадров|профессиональный перевод/i.test(text);
    const clip = /трейлер|тизер|обзор|пересказ|реакция|отрывок|фрагмент|trailer|аудиокнига|группа |о фильме|история создания|тайны кино|саундтрек/.test(text);
    const match = words.filter(w => text.includes(w)).length / Math.max(1,words.length);
    if (words.length && match < 0.5) continue;
    if (russian && (clip || (duration && duration<180) || (words.length && match===0))) continue;
    const score = (yearMatch?12:0) + (seriesMatch?45:0) + Math.round(match*50) + (text.includes(core) ? 20 : 0)
      + (russian && tag ? 25 : 0) + (duration>=3600 ? 23 : duration>=2400 ? 14 : duration>=900 ? 8 : 0)
      + (text.startsWith(core) ? 8 : 0) + (v.is_official ? 6 : 0) - (clip ? 45 : 0);
    if (best.has(id) && best.get(id).score >= score) continue;
    best.set(id,{ source:'rutube', id, title, type:'video', year:'',
      poster:v.thumbnail_url || v.preview_url || '', duration, tag, label, paid:!!v.is_paid,
      overview:String(v.author?.name || (typeof v.author==='string' ? v.author : '')).slice(0,90), score });
  }
  return [...best.values()].sort((a,b)=>b.score-a.score || a.title.localeCompare(b.title,'ru',{numeric:true}));
}

const cache = new Map();
async function loadRows(q, fetchT, alternate=false, timeout=20000) {
  const key=(alternate?'alt:':'main:')+q.toLowerCase();
  let hit=cache.get(key);
  if(!hit || hit.until<Date.now()){
    if(cache.size>=60) cache.delete(cache.keys().next().value);
    const task=(async()=>{
      const url='https://rutube.ru/api/search/video/?query='+encodeURIComponent(q)+'&page=1&'+(alternate?'per_page=20':'format=json');
      const response=await fetchT(url,{headers:{Accept:'application/json'}},timeout);
      if(!response.ok) throw Error('HTTP '+response.status);
      return unpack(await response.json()).slice(0,150);
    })();
    hit={task,until:Date.now()+120000};
    cache.set(key,hit);
    task.then(rows=>{if(!rows.length) hit.until=Date.now()+5000;},()=>{if(cache.get(key)===hit) cache.delete(key);});
  }
  return hit.task;
}
async function searchRutube(query,russian,fetchT) {
  const q=clean(query);
  if(q.length<2) return [];
  const title=baseTitle(q);
  const variants=[...new Set([title,q])];
  const deadline=Date.now()+24000;
  const tasks=variants.map(v=>loadRows(v,fetchT));
  const all=Promise.allSettled(tasks);
  // При точном совпадении серии не задерживаем ответ из-за второго варианта.
  const target=numbers(q.toLowerCase());
  if(tasks.length>1 && target.season && target.episode) {
    const first=await Promise.race(tasks).catch(()=>null);
    if(first){
      const hit=parseRutube(first,q,russian);
      if(hit[0]?.label===target.season+' сезон · '+target.episode+' серия' && hit[0].duration>=180)
        return hit.slice(0,15);
    }
  }
  const responses=await all;
  const rows=responses.flatMap(r=>r.status==='fulfilled'?r.value:[]);
  let result=parseRutube(rows,q,russian);
  const failed=responses.find(r=>r.status==='rejected');
  if(!result.length && failed && responses.every(r=>r.status==='rejected')) throw failed.reason;
  if(!result.length){
    const remaining=Math.max(1,Math.min(20000,deadline-Date.now()));
    result=parseRutube(await loadRows(title,fetchT,true,remaining),q,russian);
    if(!result.length && failed) throw failed.reason;
  }
  return result.slice(0,15);
}
module.exports={parseRutube,searchRutube};

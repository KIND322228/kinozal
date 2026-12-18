'use strict';

function unpack(data) {
  const arrays=[data?.results,data?.video,data?.videos,data?.items,data?.data?.results,data].filter(Array.isArray);
  if (!arrays.length) throw Error('format');
  return arrays.flat();
}
const ordinal = s => s.replace(/(\d+)\s*[-–—]?\s*(?:й|ой|ый|го|я|ая|ю|ую)\s+(?=сезон|серия)/gi,'$1 ');
const clean = q => ordinal(q.normalize('NFKC').replace(/[\u200B-\u200F\u2060\uFEFF]/g,'')).replace(/[«»“”„"]/g,' ').replace(/\s+/g,' ').trim();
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

const norm = s => ordinal(s).toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]+/g, ' ').trim();

const excluded=v=>v?.is_hidden || v?.is_deleted || v?.is_adult || v?.is_audio;
function videoInfo(row, direct=false) {
    const v = row?.video || row;
    if (!v || (!direct && excluded(v))) return null;
    const id = [v.id,v.video_id,v.pk,v.video_url,v.embed_url,v.url]
      .map(x => String(x || '').match(/(?:^|\/)([a-f0-9]{32})(?:[/?#]|$)/i)?.[1]?.toLowerCase()).find(Boolean);
    if (!id) return null;
    const title = String(v.title || v.name || 'Видео').slice(0,direct?undefined:240);
    const duration = Number(v.duration) || 0;
    const text = norm(title);
    const header=numbers(text);
    const desc=numbers(norm(String(v.description || '').slice(0,200)));
    const season=header.season || desc.season;
    const episode=header.episode || desc.episode;
    const label=[season && season+' сезон',episode && episode+' серия'].filter(Boolean).join(' · ');
    const tag = /дубляж|дублирован|русск(?:ая озвучка|ий перевод|ом языке|ая дорожка)|на русском|рус озвучка|многоголос|двухголос|закадров|профессиональный перевод/i.test(text);
    const item={ source:'rutube', id, title, type:'video', year:'',
      poster:v.thumbnail_url || v.preview_url || '', duration, tag, label, paid:!!v.is_paid,
      overview:String(v.author?.name || (typeof v.author==='string' ? v.author : '')).slice(0,90) };
    return {item,text,season,episode,official:v.is_official};
}

// Ручной поиск сохраняет исходный порядок. Отбор по названию нужен только для подбора озвучки и серий.
function firstVideos(rows) {
  const items=new Map();
  for(const row of rows){
    const info=videoInfo(row);
    if(!info || items.has(info.item.id))continue;
    items.set(info.item.id,info.item);
    if(items.size===7)break;
  }
  return [...items.values()];
}

async function rutubeFirstPage(query,fetchT) {
  const q=query.normalize('NFKC').replace(/[\u200B-\u200F\u2060\uFEFF]/g,'').replace(/\s+/g,' ').trim();
  if(q.length<2)return [];
  // A short, non-empty page is complete. Retry only an unusable response.
  const attempts=[[q,'simple'],[q,'main']];
  const shorter=baseTitle(q);
  if(shorter!==q && shorter.length>=2 && !numbers(norm(q)).episode && !numbers(norm(q)).season)
    attempts.push([shorter,'simple']);
  const deadline=Date.now()+18000;
  let failure;
  for(const [term,mode] of attempts){
    const remaining=deadline-Date.now();
    if(remaining<500)break;
    try{
      const rows=await loadRows(term,fetchT,mode,Math.min(8500,remaining));
      const items=firstVideos(rows);
      if(items.length)return term===q?items:items.map(x=>({...x,searchTerm:term}));
      if(rows.some(r=>!excluded(r?.video || r)))
        failure=Error('format');
    }catch(error){
      if(/^HTTP (401|403|429)$/.test(error.message))throw error;
      failure=error;
    }
  }
  if(failure)throw failure;
  return [];
}

function parseRutube(data, query, russian = false) {
  const rows=unpack(data);
  const best = new Map();
  const core=norm(baseTitle(query)) || norm(query);
  const wanted=numbers(norm(query));
  const wantsTrailer=/трейлер|тизер|trailer/i.test(query);
  const words = core.split(' ').filter(x => x.length > 1 && !/^\d+$/.test(x));
  const year = query.match(/(?:^| )((?:19|20)\d{2})(?: |$)/)?.[1];

  for (const row of rows) {
    const info=videoInfo(row);
    if(!info) continue;
    const {item,text,season,episode}=info;
    const {id,title,duration,tag}=item;
    if (/^\d+$/.test(core) && !text.split(' ').includes(core)) continue;
    const yearMatch=year && text.includes(year);
    if (wanted.season && season && wanted.season!==season) continue;
    if (wanted.episode && episode && wanted.episode!==episode) continue;
    const seriesMatch=!!(wanted.episode && wanted.episode===episode);
    const clip = /трейлер|тизер|обзор|пересказ|реакция|отрывок|фрагмент|trailer|аудиокнига|группа |о фильме|история создания|тайны кино|саундтрек/.test(text);
    if(wanted.episode && clip && !/трейлер|тизер|обзор|пересказ|реакция|отрывок|фрагмент|trailer/i.test(query)) continue;
    const match = words.filter(w => text.includes(w)).length / Math.max(1,words.length);
    if (words.length && match < 0.5) continue;
    if (russian && (clip || (duration && duration<180) || (words.length && match===0))) continue;
    const score = (yearMatch?12:0) + (seriesMatch?45:0) + Math.round(match*50) + (text.includes(core) ? 20 : 0)
      + (russian && tag ? 25 : 0) + (duration>=3600 ? 23 : duration>=2400 ? 14 : duration>=900 ? 8 : 0)
      + (text.startsWith(core) ? 8 : 0) + (info.official ? 6 : 0) + (wantsTrailer && /трейлер|тизер|trailer/i.test(text) ? 80 : clip ? -45 : 0);
    if (best.has(id) && best.get(id).score >= score) continue;
    best.set(id,{...item,score});
  }
  return [...best.values()].sort((a,b)=>b.score-a.score || a.title.localeCompare(b.title,'ru',{numeric:true}));
}

const cache = new Map();
async function loadRows(q, fetchT, mode='main', timeout=20000) {
  const key=mode+':'+q;
  let hit=cache.get(key);
  if(!hit || hit.until<Date.now()){
    if(cache.size>=60) cache.delete(cache.keys().next().value);
    const task=(async()=>{
      const params={main:'&page=1&format=json',alt:'&page=1&per_page=20',simple:'',json:'&format=json'};
      const url='https://rutube.ru/api/search/video/?query='+encodeURIComponent(q)+params[mode];
      const response=await fetchT(url,{headers:{Accept:'application/json'}},timeout);
      if(!response.ok) throw Error('HTTP '+response.status);
      return unpack(await response.json()).slice(0,150);
    })();
    hit={task,until:Date.now()+120000};
    cache.set(key,hit);
    task.then(rows=>{if(!rows.some(videoInfo) && cache.get(key)===hit) cache.delete(key);},()=>{if(cache.get(key)===hit) cache.delete(key);});
  }
  return hit.task;
}
async function requestRutube(query,russian,fetchT) {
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
  // Rutube иногда отдаёт только короткие ролики или разную выдачу для разных форм запроса.
  const relevant=items=>items.some(x=>x.duration>=180 && !/трейлер|тизер|trailer|фрагмент|отрывок/i.test(x.title));
  if(!relevant(result)){
    const remaining=Math.max(1,Math.min(9000,deadline-Date.now()));
    const lower=title.toLowerCase();
    const requests=[loadRows(lower,fetchT,'simple',remaining),loadRows(title,fetchT,'alt',remaining),
      loadRows(title,fetchT,'json',remaining)];
    if(lower!==title) requests.push(loadRows(lower,fetchT,'main',remaining));
    const extra=await Promise.allSettled(requests);
    const combined=rows.concat(extra.flatMap(r=>r.status==='fulfilled'?r.value:[]));
    result=parseRutube(combined,q,russian);
    const error=failed || extra.find(r=>r.status==='rejected');
    if(!result.length && error)throw error.reason;
    if(!result.length){
      console.info('Rutube search', {received:combined.length, filtered:combined.length>0, russian});
      if(!combined.length)throw Error('empty');
      if(!target.episode && !parseRutube(combined,q,false).length)throw Error('filtered');
    }
  }
  return result.slice(0,15);
}
// Резерв хранит только публичные ссылки. Никогда не подставляем другую серию.
function savedVideos(query,russian,library){
  const exact=library.filter(v=>baseTitle(query).toLowerCase()===v.title.toLowerCase() &&
    (!v.year || !query.match(/(?:19|20)\d{2}/) || query.includes(v.year)));
  return parseRutube(exact,query,russian);
}
const previous=new Map();
async function searchRutube(query,russian,fetchT,library=[]){
  const key=clean(query).toLowerCase()+'|'+Boolean(russian);
  const old=previous.get(key);
  let live=[],failure;
  try { live=await requestRutube(query,russian,fetchT); }
  catch(e){failure=e;}
  const full=live.filter(v=>v.duration>=600 && !/трейлер|тизер|trailer|фрагмент|отрывок/i.test(v.title));
  if(full.length){
    if(previous.size>=80)previous.delete(previous.keys().next().value);
    previous.set(key,{until:Date.now()+3600000,items:full.slice(0,5)});
    return live;
  }
  const backup=[...(old?.until>Date.now()?old.items:[]),...savedVideos(query,russian,library)];
  const ids=new Set(live.map(x=>x.id));
  const recovered=[];
  for(const item of backup){
    if(ids.has(item.id))continue;
    ids.add(item.id);
    recovered.push({...item,reserve:true,unverified:true});
  }
  if(!recovered.length && failure)throw failure;
  return [...recovered,...live].slice(0,15);
}
module.exports={parseRutube,searchRutube,rutubeFirstPage};

// Only direct public Rutube video links are playable. Never fetch a search result URL.
async function webVideos(q,fetchT,key){
  const params=new URLSearchParams({q:'site:rutube.ru/video/ '+q,count:'20',safesearch:'strict',search_lang:'ru'});
  const response=await fetchT('https://api.search.brave.com/res/v1/web/search?'+params,{
    redirect:'error',headers:{Accept:'application/json','X-Subscription-Token':key}
  },5500);
  if(!response.ok)throw Error('search '+response.status);
  const rows=[];
  for(const entry of (await response.json()).web?.results || []){
    const id=String(entry?.url).match(/^https?:\/\/(?:www\.|m\.)?rutube\.ru\/video\/([a-f0-9]{32})\/?(?:[?#].*)?$/i)?.[1];
    if(!id)continue;
    const title=String(entry.title || 'Rutube').replace(/<[^>]+>/g,'').split(' - смотреть видео онлайн')[0];
    const image=String(entry.thumbnail?.src || '');
    rows.push({id,title,thumbnail_url:/^https:\/\/(?:imgs\.search\.brave\.com|pic\.rtbcdn\.ru|pic\.rutube\.ru)\//i.test(image)?image:''});
  }
  return rows;
}

function createRutubeSearch(fetchT,key='',library=[],seed=require('./rutube-cache.json'),clock=Date.now){
  const recent=new Map(),pending=new Map();
  let blockedUntil=0,webUntil=0;
  async function lookup(q,ru,k){
    const now=clock();
    const old=recent.get(k);
    if(old && old.fresh>now)return old.items;
    let failure;
    if(now>=blockedUntil){
      try{
        const items=ru ? await searchRutube(q,true,fetchT,library) : await rutubeFirstPage(q,fetchT);
        if(items.length){
          if(!items.some(x=>x.reserve)){
            if(recent.size>=160)recent.delete(recent.keys().next().value);
            recent.set(k,{items,fresh:now+120000,until:now+86400000});
          }
          return items;
        }
      }catch(e){
        failure=e;
        if(/^HTTP (403|429)$/.test(e.message))blockedUntil=clock()+60000;
      }
    }else failure=Error('blocked');

    const convert=rows=>ru?parseRutube(rows,q,true).slice(0,7):firstVideos(rows);
    if(key && clock()>=webUntil){
      try{
        const found=convert(await webVideos(q,fetchT,key));
        if(found.length)return found.map(x=>({...x,via:'web',unverified:true}));
      }catch(e){
        if(/^search (401|403|429)$/.test(e.message))webUntil=clock()+60000;
        failure ||= Error('web');
      }
    }
    const term=clean(q).toLowerCase();
    const snapshot=Object.hasOwn(seed,term)?seed[term]:[];
    const cached=old && old.until>now?old.items:convert(snapshot);
    if(cached.length)return cached.map(x=>({...x,via:'cache',unverified:true}));
    if(ru){
      const backup=savedVideos(q,true,library).map(x=>({...x,reserve:true,unverified:true}));
      if(backup.length)return backup;
    }
    if(failure)throw failure;
    return [];
  }
  return function search(q,ru=false){
    const k=Number(ru)+':'+q.trim().toLowerCase();
    if(!pending.has(k))pending.set(k,lookup(q,ru,k).finally(()=>pending.delete(k)));
    return pending.get(k);
  };
}
module.exports.createRutubeSearch=createRutubeSearch;

// Отдельная вкладка Rutube. Только первая страница, без кеша и резервных источников.
async function directRutube(query,fetchT){
  const res=await fetchT('https://rutube.ru/api/search/video/?query='+encodeURIComponent(query),
    {headers:{Accept:'application/json'},redirect:'error'},12000);
  if(!res.ok)throw Error('HTTP '+res.status);
  const data=await res.json();
  if(!Array.isArray(data?.results))throw Error('format');
  return data.results.slice(0,7).map(row=>{
    const video=row?.video || row;
    return videoInfo(row,true)?.item || {source:'rutube',title:String(video?.title || 'Видео'),unavailable:true};
  });
}
module.exports.directRutube=directRutube;

// Both hosts use the same search API. Forward only the query, never Telegram credentials.
function liveSearch(fetchT,base,token){
  const pending=new Map();
  return q=>{
    if(pending.has(q))return pending.get(q);
    const task=directRutube(q,fetchT).catch(async err=>{
      if(!base || !token || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(base) ||
          /^HTTP (400|401|429)$/.test(err.message))throw err;
      return directRutube(q,()=>fetchT(base.replace(/\/$/,'')+'/functions/v1/rutube-search',{
        method:'POST',redirect:'error',headers:{'Content-Type':'application/json','x-search-token':token},
        body:JSON.stringify({q})
      },8500)).catch(()=>{throw err});
    }).finally(()=>pending.delete(q));
    pending.set(q,task);
    return task;
  };
}

function channelIndex(fetchT,extra=''){
  const channels=new Map();
  const add=(channel,v)=>{
    const info=videoInfo(v);
    if(!info || info.item.paid || info.item.duration<600)return;
    const rows=channels.get(channel);
    if(rows.size<500 || rows.has(info.item.id))rows.set(info.item.id,info);
  };
  for(const [channel,id,title,duration,thumbnail_url] of require('./rutube-channels.json')){
    if(!channels.has(channel))channels.set(channel,new Map());
    add(channel,{id,title,duration,thumbnail_url});
  }
  for(const id of extra.split(',').map(s=>s.trim()).filter(s=>/^\d{1,12}$/.test(s)).slice(0,8)){
    if(!channels.has(+id))channels.set(+id,new Map());
  }
  let refreshAt=0;
  async function refresh(){
    if(Date.now()<refreshAt)return;
    refreshAt=Date.now()+6*3600000;
    for(const channel of channels.keys()){
      try{
        const res=await fetchT('https://rutube.ru/api/video/person/'+channel+'/?page=1&per_page=100',
          {headers:{Accept:'application/json'},redirect:'error'},6000);
        if(res.status===429)break;
        if(!res.ok)continue;
        for(const row of unpack(await res.json()).slice(0,100))add(channel,row);
      }catch{} // Keep the last working snapshot.
    }
  }
  return q=>{
    void refresh();
    const title=norm(baseTitle(q)),wanted=numbers(norm(q));
    if(title.length<2)return [];
    const matches=[];
    for(const [channel,rows] of channels){
      for(const row of rows.values()){
        if(!(' '+row.text+' ').includes(' '+title+' '))continue;
        if(wanted.season && row.season!==wanted.season)continue;
        if(wanted.episode && row.episode!==wanted.episode)continue;
        matches.push({...row.item,channel,season:row.season,episode:row.episode});
      }
    }
    return matches.sort((a,b)=>(a.season||0)-(b.season||0)||(a.episode||0)-(b.episode||0)).slice(0,50);
  };
}
module.exports.liveSearch=liveSearch;
module.exports.channelIndex=channelIndex;

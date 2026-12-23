'use strict';
const key25='kadr25:'+ (tg.initDataUnsafe?.user?.id || 'guest');
function read25(k,initial){
  try{return JSON.parse(localStorage.getItem(key25+k)) ?? initial;}catch{return initial;}
}
function store25(k,v){try{localStorage.setItem(key25+k,JSON.stringify(v));}catch{}}
const savedHistory25=read25('history',[]);
let recentFilms=Array.isArray(savedHistory25) ? savedHistory25.filter(f=>typeof f?.url==='string' && f.url).slice(0,40) : [];
const prefs={audio:'Любая',auto:true,buffer:true,volume:1,voice:1,cloud:false};
const savedPrefs25=read25('preferences',{});
for(const key of Object.keys(prefs)){
  const value=savedPrefs25[key];
  if(typeof value!==typeof prefs[key])continue;
  if(typeof value==='number' && (!Number.isFinite(value)||value<0||value>1))continue;
  prefs[key]=value;
}
let page25='home', sections={}, genre25='', section25='popular', loading25=false;
function button25(box,label,action,style='sec sm'){
  const b=line(box,'button',label);
  b.className=style;b.onclick=action;return b;
}
function row25(target,items){
  target.replaceChildren(...items.map(it=>filmCard(it,true)));
}
const genres25={28:'Боевик',35:'Комедия',18:'Драма',878:'Фантастика',53:'Триллер',16:'Анимация',12:'Приключения',9648:'Детектив',10749:'Мелодрама',80:'Криминал',10765:'Фантастика'};
function catalog25(){
  const tabs=$('catTabs'), filters=$('genres25');
  const active=document.activeElement;
  const focusedGroup=[tabs,filters].find(group=>group.contains(active));
  tabs.replaceChildren();filters.replaceChildren();
  for(const [key,name] of Object.entries({popular:'Популярное',fresh:'Новинки',series:'Сериалы'})){
    if(!sections[key]?.length && key!=='popular') continue;
    button25(tabs,name,()=>{section25=key;genre25='';catalog25()}).setAttribute('aria-pressed',section25===key);
  }
  const films=sections[section25] || reserve;
  const tags=f=>f.genres?.map(id=>genres25[id]).filter(Boolean) || [f.genre];
  const options=['',...new Set(films.flatMap(tags))];
  if(!options.includes(genre25)) genre25='';
  for(const g of options) button25(filters,g||'Все жанры',()=>{genre25=g;catalog25()}).setAttribute('aria-pressed',genre25===g);
  focusedGroup?.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  row25($('catGrid'),films.filter(f=>!genre25 || tags(f).includes(genre25)));
  $('catalogHint').textContent=loading25?'Обновляем каталог…':sections.popular?'Подборки TMDB':'Локальная подборка · поиск доступен выше';
}
async function loadCatalogue(){
  if(loading25 || !cfg.tmdb || Date.now()-catalogAt26<300000) return;
  loading25=true;
  const shelves=$('moreShelves');
  await Promise.all(['popular','fresh','series'].map(async key=>{
    try{
      const res=await api('/catalogue?section='+key);
      if(!res.ok)return;
      const {items}=await res.json();
      if(items?.length) sections[key]=items;
    }catch{}
  }));
  loading25=false;
  if(sections.popular)catalogAt26=Date.now();
  shelves.replaceChildren();
  for(const [key,name] of Object.entries({popular:'Популярное сегодня',fresh:'Новинки',series:'Лучшие сериалы'})){
    if(!sections[key]) continue;
    const h=line(shelves,'div','');h.className='shelfTop';
    line(h,'h3',name);
    button25(h,'Все →',()=>{section25=key;genre25='';navigate25('catalog')});
    const row=line(shelves,'div','');row.className='movieRow';row25(row,sections[key].slice(0,8));
  }
  if(page25==='catalog')catalog25();
}
function navigate25(page){
  if(page==='list'){wlShow();return;}
  page25=page;
  $('catalog').classList.toggle('hide',page!=='catalog');
  $('profile').classList.toggle('hide',page!=='profile');
  for(const b of $('dock25').children)b.setAttribute('aria-current',b.dataset.page===page?'page':'false');
  if(page==='home') $('home').scrollTop=0;
  if(page==='catalog') {catalog25();$('catalog').scrollTop=0;}
  if(page==='profile') profile25();
}
for(const b of $('dock25').children)b.onclick=()=>navigate25(b.dataset.page);
$('catSearch').onclick=()=>$('searchOpen').click();
function profile25(){
  cloudUI26();
  $('profileName').textContent=tg.initDataUnsafe?.user?.first_name || 'Зритель';
  $('profileInfo').textContent=recentFilms.length+' в истории · '+wlData.length+' в общем списке';
  $('audio25').value=prefs.audio;
  $('auto25').checked=prefs.auto;
  $('buffer25').checked=prefs.buffer;
  $('history25').replaceChildren();
  for(const f of recentFilms) historyItem($('history25'),f);
  if(!recentFilms.length)line($('history25'),'p','Здесь появятся просмотренные фильмы.');
}
$('clear25').onclick=()=>ask('Удалить историю на этом устройстве?',()=>{
  recentFilms=[];store25('history',[]);removeRecent();history25();profile25();
});
$('audio25').onchange=e=>{prefs.audio=e.target.value;store25('preferences',prefs)};
for(const k of ['auto','buffer']) $(k+'25').onchange=e=>{prefs[k]=e.target.checked;store25('preferences',prefs)};
$('theme25').onclick=()=>$('tone').click();
function historyItem(box,f){
  const b=button25(box,'',()=>{
    if(!sock.connected)return showMsg('Нет связи с залом');
    const go=()=>{
      navigate25('home');
      sock.emit('home',r=>{
        if(!r?.ok)return;
        enter(r.room);
        if(curUrl!==f.url) sock.emit('ctl',{a:'load',url:f.url,title:f.title,start:f.done?0:f.pos,series:f.series});
        else if(!st.playing)seekTo(f.done?0:f.pos);
      });
    };
    ask('Открыть в общем зале для всех участников?',go);
  },'past25');
  line(b,'b',f.title);line(b,'small',f.done?'Сначала':f.pos?fmt(f.pos)+(f.duration?' из '+fmt(f.duration):''):'Открыть');
  if(f.duration){const p=line(b,'progress','');p.value=Math.min(1,f.pos/f.duration);}
}
function history25(){
  const pending=recentFilms.filter(f=>!f.done && f.pos>0);
  $('watchAgain').hidden=!pending.length;
  $('continue25').replaceChildren();
  for(const f of pending.slice(0,6))historyItem($('continue25'),f);
}
function saveProgress(ended=false,final=false){
  if(!room || !curUrl || !kind) return;
  const d=duration() || recentFilms.find(f=>f.url===curUrl)?.duration || 0;
  const pos=kind==='v'&&!vid ? 0 : Math.max(0,vid?.readyState && Number.isFinite(vid.currentTime) ? vid.currentTime : expected());
  const record={updated:Date.now(),title:room.title || fileLabel25(curUrl),url:curUrl,pos,duration:d,done:ended===true || (!!d && pos>=d-.3) || (!d && !st.playing && recentFilms.some(x=>x.url===curUrl && x.done && Math.abs(x.pos-pos)<1)),series:room.series};
  recentFilms=[record,...recentFilms.filter(f=>f.url!==curUrl)].slice(0,40);
  store25('history',recentFilms);
  cloudSave26(final || ended===true);
}
setInterval(()=>{if(room && st.playing)saveProgress()},10000);
window.addEventListener('pagehide',()=>saveProgress(false,true));
document.addEventListener('visibilitychange',()=>{if(document.hidden)saveProgress(false,true);else resync26()});
history25();
function showFilm(it){
  $('searchOpen').click();$('searchInput').blur();$('searchInput').value=it.title;
  $('suggestions').hidden=true;
  if(it.id){cancelSearch();fromShelf25=true;selectSearch(it);}
  else document.querySelector('#sources [data-id="all"]').click();
  $('searchPanel').scrollTop=0;
}
let detailSerial=0,fromShelf25=false;
async function detail25(it){
  const serial=++detailSerial, box=$('detail25');
  function paint(f){
    box.replaceChildren();
    const hero=line(box,'div','');hero.className='hero25';
    if(f.poster){
      const img=line(hero,'img','');img.alt='';img.decoding='async';img.referrerPolicy='no-referrer';img.src=f.poster;img.onerror=()=>img.remove();
    }
    const meta=line(hero,'div','');
    line(meta,'h2',f.title);
    line(meta,'p',[f.year,f.genre,f.duration?f.duration+' мин':'',...(f.genres||[]).filter(g=>typeof g==='string')].filter(Boolean).join(' · '));
    button25(meta,'＋ В список',e=>addToWatchlist(f,e.currentTarget),'sm');
    if(f.overview)line(box,'p',f.overview);
    if(f.cast?.length)line(box,'small','В ролях · '+f.cast.join(', '));
    const actions=line(box,'div','');actions.className='actions25';
    button25(actions,'Смотреть вместе',()=>$('seasonTitle').scrollIntoView({block:'start',behavior:reducedMotion.matches?'instant':'smooth'}),'sm');
    if(f.trailer) button25(actions,'Трейлер',()=>{
      const frame=mkIframe('https://www.youtube.com/embed/'+f.trailer);
      frame.title='Трейлер';actions.replaceChildren(frame);
    });
    if(f.related?.length){
      const details=line(box,'details','');line(details,'summary','Похожие фильмы');
      const row=line(details,'div','');row.className='movieRow';row25(row,f.related);
    }
  }
  paint(it);
  if(!cfg.tmdb)return;
  try {
    const res=await api('/catalogue?section='+it.type+'&id='+it.id);
    if(res.ok){const f=await res.json();if(serial===detailSerial && f.id && !box.querySelector('iframe'))paint(f);}
  }catch{}
}
const clip25=/трейлер|тизер|обзор|пересказ|реакция|отрывок|фрагмент|trailer|саундтрек|разбор фильма/i;
function audioTag(f){
  if(/дубляж|дублирован/i.test(f.title))return 'Дубляж';
  if(/закадров/i.test(f.title))return 'Закадровый';
  if(/оригинал|original audio/i.test(f.title))return 'Оригинал';
  return f.audioRu||f.tag?'Русская':'';
}
function series25(it,s,e){
  return it.type==='tv' && s && e ? {id:Number(it.id),title:it.title,season:s,episode:e}:null;
}
let nextTimer, bufferTimer, locked25=false;
function stopNext(){
  clearInterval(nextTimer);$('next25').hidden=true;
}
function updateEpisode(){
  $('episode25').hidden=!room?.series;
  $('episode25').textContent=room?.series?'Сезон '+room.series.season+' · Серия '+room.series.episode+'  →':'';
}
async function nextEpisode(auto){
  const current=room?.series;
  if(!current || !can() || (auto && (!prefs.auto || st.playing))) return;
  const old=curUrl, version=generation;
  const valid=()=>version===generation && room?.series===current && curUrl===old && can() && (!auto || !st.playing);
  const it={source:'tmdb',type:'tv',id:current.id,title:current.title};
  let s=current.season,e=current.episode+1;
  try{
    const res=await api('/tmdb/seasons?id='+it.id);
    const {seasons}=await res.json();
    if(!valid())return;
    const season=seasons?.find(x=>x.number===s);
    if(!season) return showFilm(it);
    if(e>season.episodes){
      const next=seasons.find(x=>x.number>s);
      if(!next)return tg.showAlert('Это последняя доступная серия');
      s=next.number;e=1;
    }
    const url='/search?'+new URLSearchParams({source:'rutube',q:it.title+' '+s+' сезон '+e+' серия',ru:'1'});
    const data=await (await api(url)).json();
    if(!valid())return;
    const found=data.results?.filter(x=>x.label===s+' сезон · '+e+' серия' && x.duration>=600 && !x.paid && !clip25.test(x.title) && x.title.toLowerCase().includes(it.title.toLowerCase()) && (!auto || audioTag(x))).sort((a,b)=>Number(audioTag(b)===prefs.audio)-Number(audioTag(a)===prefs.audio))[0];
    if(found){
      sock.emit('ctl',{a:'load',url:'https://rutube.ru/video/'+found.id+'/',title:it.title+' · '+s+' сезон '+e+' серия',series:series25(it,s,e),autoplay:auto});
      return;
    }
    $('searchOpen').click();$('searchInput').blur();$('searchInput').value=it.title;
    cancelSearch();fromShelf25=true;detail25(it);russianVersions(it,s,e);
  }catch{if(valid())showFilm(it);}
}
function countdown25(){
  if(!prefs.auto || !room?.series || !can() || (room.host||room.members[0]?.id)!==me)return;
  stopNext();let seconds=8;
  $('next25').hidden=false;
  const tick=()=>{$('nextText').textContent='Следующая серия через '+seconds+' с';};
  tick();
  nextTimer=setInterval(()=>{if(--seconds>0)tick();else{stopNext();nextEpisode(true)}},1000);
}
$('cancel25').onclick=stopNext;
$('episode25').onclick=()=>{if(!can())return deny();stopNext();nextEpisode(false)};
function fileLabel25(url){
  try{
    const u=new URL(url);
    return /[.](mp4|webm|m3u8|mov|m4v|ogv)$/i.test(u.pathname)?decodeURIComponent(u.pathname.split('/').pop()):u.hostname+' · '+room.film.slice(0,5);
  }catch{return 'Видео';}
}
function waitBuffer25(stillWaiting){
  clearTimeout(bufferTimer);
  const film=room?.film;
  bufferTimer=setTimeout(()=>{
    if(film && film===room?.film && prefs.buffer && joined && st.playing && stillWaiting())sock.emit('buffering',film);
  },3500);
}
// Changing audio is local. Never emit a room playback command here.
function movieVolume25(gesture){
  const volume=prefs.volume;
  if(vid){
    vid.volume=volume;
    if(gesture)vid.muted=volume===0;
  }else if(ytOk){
    yt.setVolume?.(Math.round(volume*100));
    if(!volume)yt.mute?.();
    else if(gesture)yt.unMute?.();
  }else if(rt){
    rtCmd('player:setVolume',{volume});
    if(!volume)rtCmd('player:mute');
    else if(gesture)rtCmd('player:unMute');
  }
}
function setMovieVolume25(volume){
  prefs.volume=volume;
  store25('preferences',prefs);
  movieVolume25(true);
}
$('restore25').onclick=()=>{
  const volume=prefs.volume || .5;
  $('volume25').value=volume;
  setMovieVolume25(volume);
  if(vid && vid.paused && st.playing){
    const media=vid;
    media.play().catch(()=>{
      if(vid===media && st.playing)$('tap').classList.remove('hide');
    });
  }
  $('mix25').close();
};
function media25(el){
  el.volume=prefs.volume;
  el.onwaiting=()=>waitBuffer25(()=>vid===el && el.readyState<3 && !el.seeking);
  el.onplaying=()=>clearTimeout(bufferTimer);
}
$('sound25').onclick=()=>{
  const dialog=$('mix25'), quality=$('quality25');
  quality.replaceChildren(new Option('Авто','-1'));
  if(hls)hls.levels.forEach((v,i)=>quality.add(new Option(v.height+'p',i)));
  quality.disabled=quality.options.length===1;
  quality.value=String(hls?.autoLevelEnabled?-1:hls?.currentLevel??-1);
  quality.onchange=()=>{if(hls)hls.currentLevel=Number(quality.value)};
  const supported=!!(vid || ytOk || rt);
  $('volume25').disabled=!supported;
  $('restore25').classList.toggle('hide',!supported);
  $('audioHint25').textContent=vid
    ? 'Громкость меняется только у вас. Проверьте также громкость мультимедиа на телефоне.'
    : supported ? 'Если звука нет, нажмите на значок динамика в самом плеере.'
    : 'Коснитесь видео и нажмите на динамик в самом плеере. Громкостью управляет сайт.';
  for(const k of ['volume','voice']){
    const slider=$(k+'25');slider.value=prefs[k];
    slider.oninput=()=>{
      if(k==='volume'){setMovieVolume25(Number(slider.value));inspectAudio26();return;}
      prefs.voice=Number(slider.value);store25('preferences',prefs);
      peers.forEach(setVoiceVolume);
      if(relayAudio)relayAudio.gain.gain.value=prefs.voice;
      voiceStatus();
    };
  }
  inspectAudio26();
  dialog.showModal();
};
$('lock25').onclick=()=>{
  locked25=!locked25;
  document.body.classList.toggle('locked25',locked25);
  if(locked25)document.body.classList.remove('chat');
  $('lock25').textContent=locked25?'Разблокировать':'Блок';
};
function resume25(url){
  const f=recentFilms.find(x=>x.url===url);
  return f && !f.done ? f.pos : 0;
}
let lastChoice;
$('alternatives25').onclick=()=>{
  const series=room?.series;
  const it=series ? {type:'tv',source:'tmdb',title:series.title,id:series.id} : lastChoice?.url===curUrl ? lastChoice.it : {title:room.title||''};
  if(!series)return it.title?showFilm(it.source==='tmdb'?it:{title:it.title}):$('searchOpen').click();
  $('searchOpen').click();$('searchInput').blur();$('searchInput').value=it.title;
  cancelSearch();fromShelf25=true;detail25(it);russianVersions(it,series.season,series.episode);
};

let catalogAt26=0,playerTimer26,lastCloud26=0,cloudEpoch26=0;
function ready26(){
  clearTimeout(playerTimer26);
  $('error26').hidden=true;
}
function issue26(message){
  clearTimeout(playerTimer26);
  if(!room)return;
  $('error26').hidden=false;
  $('error26').firstElementChild.textContent=message;
  if(fs)setFs(false);
}
$('retry26').onclick=()=>setup(curUrl);
$('switch26').onclick=()=>$('alternatives25').click();
function inspectAudio26(){
  const tracks=hls?.audioTracks||Array.from(vid?.audioTracks||[]);
  const field=$('track26');
  $('trackRow').hidden=tracks.length<2;
  field.replaceChildren(...tracks.map((t,i)=>new Option(t.name||t.label||t.lang||t.language||'Дорожка '+(i+1),i)));
  field.selectedIndex=hls?hls.audioTrack:tracks.findIndex(t=>t.enabled);
  field.onchange=()=>{
    if(hls)hls.audioTrack=field.selectedIndex;
    else tracks.forEach((t,i)=>{t.enabled=i===field.selectedIndex});
  };
  const muted=vid?.muted || yt?.isMuted?.() || (!prefs.volume && (vid||rt||ytOk));
  $('audioInfo26').textContent=muted?'Звук видео выключен':vid?'Видео · '+Math.round(vid.volume*100)+'%'+(vid.webkitAudioDecodedByteCount>0?' · дорожка читается':''):rt?'Rutube · громкость плеера':ytOk?'YouTube · громкость плеера':'Внешний плеер';
}
$('test26').onclick=async()=>{
  let context;
  try{
    context=new (window.AudioContext||window.webkitAudioContext)();
    await context.resume();
    const tone=context.createOscillator(),gain=context.createGain(),t=context.currentTime;
    gain.gain.setValueAtTime(.035,t);gain.gain.exponentialRampToValueAtTime(.0001,t+.45);
    tone.connect(gain);gain.connect(context.destination);
    tone.onended=()=>context.close();tone.start();tone.stop(t+.46);
    $('audioHint25').textContent='Если сигнал слышен, проверьте динамик и дорожку в плеере. Если нет, проверьте громкость мультимедиа и Bluetooth.';
  }catch{context?.close();$('audioHint25').textContent='Не удалось запустить проверку звука.'}
};
async function resync26(){
  if(!room || !joined || !sock.connected)return;
  const before=room;
  await syncClock().catch(()=>{});
  if(before!==room || !joined || !sock.connected || document.hidden)return;
  sock.timeout(4500).emit('resume:state',(err,data)=>{
    if(!err && room===before && data?.room===before.id && !document.hidden)receiveState26(data);
  });
}
function cloudUI26(message){
  $('cloud26').disabled=!cfg.cloud;
  $('cloud26').checked=!!(cfg.cloud && prefs.cloud);
  $('erase26').hidden=!cfg.cloud;
  $('sync26').textContent=message || (!cfg.cloud?'Облачная история доступна при входе через Telegram с подключённой Supabase.':
    prefs.cloud?'Сохраняются последние 40 публичных видео. Личные ссылки остаются на устройстве.':'Включите на своих устройствах, чтобы продолжать просмотр с той же минуты.');
}
function cloudRequest26(data){
  return new Promise(resolve=>sock.timeout(12000).emit('progress',data,(err,res)=>resolve(err?{error:'offline'}:res)));
}
async function cloudLoad26(){
  const id=++cloudEpoch26;
  cloudUI26();
  if(!cfg.cloud || !prefs.cloud || !sock.connected)return;
  const response=await cloudRequest26({action:'get'});
  if(id!==cloudEpoch26 || !prefs.cloud)return;
  if(!response?.items)return cloudUI26('Облако временно недоступно. История сохранена на устройстве.');
  const byUrl=new Map(recentFilms.map(f=>[f.url,f]));
  for(const f of response.items)if((byUrl.get(f.url)?.updated||0)<f.updated)byUrl.set(f.url,f);
  recentFilms=[...byUrl.values()].sort((a,b)=>(b.updated||0)-(a.updated||0)).slice(0,40);
  store25('history',recentFilms);history25();
  if(page25==='profile')profile25();
}
function cloudSave26(final){
  if(!cfg.cloud || !prefs.cloud || !joined || !sock.connected || !room || curUrl!==room.url || (!final && Date.now()-lastCloud26<29000))return;
  lastCloud26=Date.now();
  cloudRequest26({action:'save',film:room.film,duration:duration(),final}).then(r=>{
    if(r?.error==='offline')cloudUI26('Нет связи с облаком. Прогресс остался на устройстве.');
  });
}
$('cloud26').onchange=e=>{
  prefs.cloud=e.target.checked;store25('preferences',prefs);cloudLoad26();
};
$('erase26').onclick=()=>ask('Удалить историю из облака и выключить синхронизацию на этом устройстве?',async()=>{
  cloudEpoch26++;
  prefs.cloud=false;store25('preferences',prefs);
  const r=await cloudRequest26({action:'clear'});
  cloudUI26(r?.ok?'Облачная история удалена.':'Удаление не подтверждено. Повторите при подключении.');
});
const searchCache26=new Map();
let probeCleanup26;
$('preview26').addEventListener('close',()=>{probeCleanup26?.();probeCleanup26=null});
async function preview26(it,season,episode){
  const dialog=$('preview26'),box=$('probe26'),status=$('preStatus26');
  const sync=['rutube','youtube'].includes(it.source);
  const title=it.original?.title||it.title;
  if($('detail25').querySelector('iframe'))$('detail25').querySelector('iframe').remove();
  $('preTitle26').textContent=title;
  $('preSource26').textContent=[names[it.source]||it.source,it.source==='tmdb'?'VidSrc':audioTag(it),it.label].filter(Boolean).join(' · ');
  $('compat26').textContent=sync?'Общая пауза и перемотка. Проверка видна только вам.':'У этого плеера нет общей паузы и перемотки. Каждый запускает видео самостоятельно.';
  const carry=$('carry26'),check=carry.querySelector('input');
  const position=room?Math.floor(expected()):0;
  carry.hidden=!(sync && position>0 && room && curUrl);
  carry.querySelector('b').textContent=fmt(position);check.checked=false;
  box.replaceChildren();
  status.textContent='Проверяю плеер…';
  let alive=true,player,frame;
  const timer=setTimeout(()=>{if(alive)status.textContent='Нет ответа. Попробуйте другой источник или откройте в зале.'},10000);
  function update(text){if(alive){clearTimeout(timer);status.textContent=text}}
  function report(e){
    if(!frame || e.source!==frame.contentWindow || e.origin!=='https://rutube.ru')return;
    try{
      const data=typeof e.data==='string'?JSON.parse(e.data):e.data;
      if(data.type==='player:ready')update('Плеер готов. Нажмите ▶, чтобы проверить звук.');
      if(data.type==='player:playStart')update('Видео запустилось на вашем устройстве.');
      if(data.type==='player:error')update('Ошибка Rutube. Выберите другой источник.');
    }catch{}
  }
  probeCleanup26=()=>{
    alive=false;clearTimeout(timer);window.removeEventListener('message',report);
    player?.destroy?.();box.replaceChildren();
  };
  $('go26').onclick=()=>{
    const start=!carry.hidden && check.checked?position:undefined;
    dialog.close();playSearch(it,season,episode,start);
  };
  $('other26').onclick=()=>{
    dialog.close();
    if(!$('seasonPanel').classList.contains('hide'))return;
    if(/^https?:/.test($('searchInput').value) && it.title && !it.title.startsWith('Открыть видео'))findSyncedVideo(it.title,'all');
  };
  dialog.showModal();
  if(it.source==='youtube'){
    try{
      await loadYT();if(!alive || !dialog.open)return;
      const mount=line(box,'div','');
      player=new YT.Player(mount,{videoId:it.id,playerVars:{playsinline:1},events:{
        onReady:()=>update('Плеер готов. Нажмите ▶ для проверки.'),
        onStateChange:e=>{if(e.data===1)update('Видео запустилось на вашем устройстве.')},
        onError:e=>update('YouTube не открыл видео · '+e.data+'. Попробуйте другой источник.')
      }});
    }catch{update('YouTube не ответил. Выберите другой источник.')}
    return;
  }
  if(it.source==='tmdb'){
    const path=it.type==='tv'?'tv/'+it.id+'/'+(season||1)+'/'+(episode||1):'movie/'+it.id;
    const external=mkIframe('https://vidsrc.to/embed/'+path);
    external.title='Предпросмотр VidSrc';
    external.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation');
    box.append(external);
    update('Для проверки нажмите ▶ в плеере. Статус воспроизведения сайт не передаёт.');
    return;
  }
  if(it.source==='rutube'){
    window.addEventListener('message',report);
    frame=mkIframe('https://rutube.ru/play/embed/'+it.id+'/');
  }else if(it.source==='vk'){
    const [oid,id]=it.id.split('_');
    frame=mkIframe('https://vk.com/video_ext.php?oid='+oid+'&id='+id);
    update('Нажмите ▶ в окне ниже, чтобы проверить воспроизведение.');
  }
  if(frame){frame.title='Предпросмотр видео';box.append(frame)}
}
sock.connect();

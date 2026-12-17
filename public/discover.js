'use strict';
const key25='kadr25:'+ (tg.initDataUnsafe?.user?.id || 'guest');
function read25(k,initial){
  try{return JSON.parse(localStorage.getItem(key25+k)) ?? initial;}catch{return initial;}
}
function store25(k,v){try{localStorage.setItem(key25+k,JSON.stringify(v));}catch{}}
let recentFilms=read25('history',[]), prefs=read25('preferences',{audio:'Любая',auto:true,buffer:true,volume:1,voice:1});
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
  row25($('catGrid'),films.filter(f=>!genre25 || tags(f).includes(genre25)));
  $('catalogHint').textContent=loading25?'Обновляем каталог…':sections.popular?'Подборки TMDB':'Локальная подборка · поиск доступен выше';
}
async function loadCatalogue(){
  if(loading25 || !cfg.tmdb) return;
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
  shelves.replaceChildren();
  for(const [key,name] of Object.entries({popular:'Популярное сегодня',fresh:'Новинки',series:'Лучшие сериалы'})){
    if(!sections[key]) continue;
    const h=line(shelves,'div','');h.className='shelfTop';
    line(h,'h3',name);
    button25(h,'Все →',()=>{section25=key;genre25='';navigate25('catalog')});
    const row=line(shelves,'div','');row.className='movieRow';row25(row,sections[key].slice(0,8));
  }
  catalog25();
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
function saveProgress(ended=false){
  if(!room || !curUrl || !kind) return;
  const d=duration(),pos=kind==='v'&&!vid?0:Math.max(0,expected());
  const record={title:room.title || fileLabel25(curUrl),url:curUrl,pos,duration:d,done:ended===true || (!!d && pos>=d-.3) || (!d && !st.playing && recentFilms.some(x=>x.url===curUrl && x.done && Math.abs(x.pos-pos)<1)),series:room.series};
  recentFilms=[record,...recentFilms.filter(f=>f.url!==curUrl)].slice(0,40);
  store25('history',recentFilms);
}
setInterval(()=>{if(room && st.playing)saveProgress()},10000);
window.addEventListener('pagehide',saveProgress);
document.addEventListener('visibilitychange',()=>{if(document.hidden)saveProgress()});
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
      const img=line(hero,'img','');img.alt='';img.src=f.poster;img.onerror=()=>img.remove();
    }
    const meta=line(hero,'div','');
    line(meta,'h2',f.title);
    line(meta,'p',[f.year,f.genre,f.duration?f.duration+' мин':'',...(f.genres||[]).filter(g=>typeof g==='string')].filter(Boolean).join(' · '));
    button25(meta,'＋ В список',e=>addToWatchlist(f,e.currentTarget),'sm');
    if(f.overview)line(box,'p',f.overview);
    if(f.cast?.length)line(box,'small','В ролях · '+f.cast.join(', '));
    const actions=line(box,'div','');actions.className='actions25';
    button25(actions,'Смотреть вместе',()=>$('seasonTitle').scrollIntoView({block:'start',behavior:'smooth'}),'sm');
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
  if(!current || !can()) return;
  const old=curUrl;
  const valid=()=>room?.series===current && curUrl===old && can() && (!auto || !st.playing);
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
function media25(el){
  el.volume=prefs.volume;
  el.onwaiting=()=>waitBuffer25(()=>vid===el && el.readyState<3 && !el.seeking);
  el.onplaying=()=>clearTimeout(bufferTimer);
  let tapAt=0;
  el.onpointerup=e=>{
    const t=Date.now();
    if(!locked25 && t-tapAt<330){
      seekTo(expected()+(e.offsetX<el.clientWidth/2?-10:10));tapAt=0;
    }else tapAt=t;
  };
}
$('sound25').onclick=()=>{
  const dialog=$('mix25'), quality=$('quality25');
  quality.replaceChildren(new Option('Авто','-1'));
  if(hls)hls.levels.forEach((v,i)=>quality.add(new Option(v.height+'p',i)));
  quality.disabled=quality.options.length===1;
  quality.value=String(hls?.autoLevelEnabled?-1:hls?.currentLevel??-1);
  quality.onchange=()=>{if(hls)hls.currentLevel=Number(quality.value)};
  $('volume25').disabled=!vid&&!ytOk;
  for(const k of ['volume','voice']){
    const slider=$(k+'25');slider.value=prefs[k];
    slider.oninput=()=>{
      prefs[k]=Number(slider.value);store25('preferences',prefs);
      if(vid)vid.volume=prefs.volume;
      if(ytOk)yt.setVolume(prefs.volume*100);
      peers.forEach(o=>{if(o.gain)o.gain.gain.value=prefs.voice});
    };
  }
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
sock.connect();

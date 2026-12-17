'use strict';

const {scrapeHTML}=require('scrape-it');
const sites=require('./websites.json');
const {extract}=require('./api-anything');
const clean=(s,n=180)=>String(s || '').replace(/\s+/g,' ').trim().slice(0,n);

// Only server-defined origins are fetched. A browser supplies a film slug or a public video ID.
function localLink(value,site){
  if(!value)return '';
  try{
    const u=new URL(value,site.origin);
    return u.origin===site.origin && !u.username && !u.password ? u.href : '';
  }catch{return '';}
}
function page(site,slug){
  if(site.external && !/^\d{1,10}$/.test(slug))return '';
  if(!/^[a-z0-9_-]{1,160}$/i.test(slug))return '';
  return site.origin+site.pagePrefix+slug+'/';
}
function catalog(html,site,key,rows){
  const legacy=scrapeHTML(html,{items:{listItem:site.listItem,data:site.fields}}).items;
  const items=rows.concat(legacy);
  const found=new Map();
  for(const row of items){
    const link=localLink(row.url,site);
    if(!link || !clean(row.title))continue;
    const url=new URL(link);
    const slug=url.pathname.split('/').filter(Boolean).pop() || '';
    const canonical=page(site,slug);
    if(!canonical || canonical!==url.origin+url.pathname)continue;
    const prev=found.get(slug);
    if(!prev && found.size>=7)continue;
    found.set(slug,{site:key,name:site.name,slug,title:prev?.title || clean(row.title),
      year:prev?.year || clean(row.year).match(/\d{4}/)?.[0] || '',
      genre:prev?.genre || clean(row.genre,60),poster:prev?.poster || localLink(row.poster,site),url:canonical});
  }
  return [...found.values()];
}
function videoTarget(source,id){
  if(source==='rutube' && /^[a-f0-9]{32}$/i.test(id))return 'https://rutube.ru/video/'+id+'/';
  if(source==='youtube' && /^[a-zA-Z0-9_-]{11}$/.test(id))return 'https://www.youtube.com/watch?v='+id;
  if(source==='vk' && /^-?\d{1,15}_\d{1,15}$/.test(id))return 'https://vk.com/video'+id;
  return '';
}
function publicPlayer(src){
  try{
    const u=new URL(src);
    if(u.protocol!=='https:' || u.username || u.password || u.port)return;
    const host=u.hostname.replace(/^www\./,'');
    if(host==='youtube.com' || host==='youtube-nocookie.com'){
      const id=u.pathname.match(/^\/embed\/([\w-]{11})\/?$/)?.[1];
      if(id)return {source:'youtube',id};
    }
    if(host==='rutube.ru' && !u.search){
      const id=u.pathname.match(/^\/play\/embed\/([a-f0-9]{32})\/?$/i)?.[1];
      if(id)return {source:'rutube',id};
    }
    if(host==='vk.com' && u.pathname==='/video_ext.php' && [...u.searchParams.keys()].every(k=>['oid','id'].includes(k))){
      const id=u.searchParams.get('oid')+'_'+u.searchParams.get('id');
      if(videoTarget('vk',id))return {source:'vk',id};
    }
  }catch{}
}
function details(html,site,extra={}){
  const data=site.external?scrapeHTML(html,site.metadata):scrapeHTML(html,{
    title:site.heading,players:{listItem:site.player,data:{url:{attr:site.playerAttr}}}
  });
  const title=clean(extra.title || data.title || extra.openTitle);
  const items=new Map();
  const links=(data.players || []).map(x=>x.url);
  for(const field of ['tabs','youtube','youtubePrivateMode','rutube','vk','lazyYouTube','lazyRutube']){
    if(Array.isArray(extra[field]))links.push(...extra[field]);
  }
  for(const url of links){
    const video=publicPlayer(url);
    if(!video)continue;
    items.set(video.source+video.id,{...video,title:title || site.name,type:'video',overview:site.name});
  }
  const results=[...items.values()].slice(0,7);
  if(!site.external)return {title,results};
  if(!title && !results.length)throw Error('metadata');
  return {title,genre:clean(extra.category || data.category,50),
    year:clean(extra.year || data.year).match(/\d{4}/)?.[0] || '',results};
}
function preview(html,source,id){
  const data=scrapeHTML(html,{title:{selector:'meta[property="og:title"]',attr:'content'},
    description:{selector:'meta[property="og:description"]',attr:'content'},
    poster:{selector:'meta[property="og:image"]',attr:'content'}});
  if(!clean(data.title))throw Error('metadata');
  const poster=/^https:\/\/(?:i\.ytimg\.com|pic\.rtbcdn\.ru|pic\.rutube\.ru)\//i.test(data.poster)?data.poster:'';
  return {source,id,type:'video',title:clean(data.title),overview:clean(data.description,100),poster};
}
async function htmlOf(url,fetcher,body){
  const r=await fetcher(url,{method:body?'POST':'GET',body,redirect:'error',signal:AbortSignal.timeout(9000),headers:{Accept:'text/html'}});
  if(!r.ok || !/^text\/html\b/i.test(r.headers.get('content-type')||''))throw Error('html');
  const chunks=[];
  let size=0;
  for await(const part of r.body){
    size+=part.length;
    if(size>3000000)throw Error('size');
    chunks.push(part);
  }
  return Buffer.concat(chunks).toString('utf8');
}
function install(app,auth,fetcher=fetch){
  const cache=new Map();
  let active=0;
  async function send(res,url,parse,body,operation){
    const key=JSON.stringify([url,body?.toString()]);
    let entry=cache.get(key);
    if(!entry || entry.until<Date.now()){
      if(active>=8)return res.status(503).json({error:'busy'});
      active++;
      const task=htmlOf(url,fetcher,body).then(async html=>{
        const rows=operation?await extract(...operation,url,body,html):[];
        return {parser:rows.length?'api-anything+scrape-it':'scrape-it',data:parse(html,rows)};
      }).finally(()=>{active--;});
      if(cache.size>=100)cache.delete(cache.keys().next().value);
      entry={task,until:Date.now()+180000};
      cache.set(key,entry);
    }
    try{const {parser,data}=await entry.task;res.set('X-Kadr-Parser',parser).json(data);}
    catch{
      if(cache.get(key)===entry)cache.delete(key);
      res.status(502).json({error:'site_unavailable'});
    }
  }
  const invalid=res=>res.status(400).json({error:'invalid'});
  app.get('/api/sites',auth,(_,res)=>res.json(Object.entries(sites).map(([id,s])=>({id,name:s.name,external:!!s.external}))));
  app.get('/api/sites/preview/:source/:id',auth,(req,res)=>{
    const {source,id}=req.params;
    const url=videoTarget(source,id);
    if(!url || source==='vk')return invalid(res);
    return send(res,url,html=>preview(html,source,id));
  });
  app.get('/api/sites/:site/search',auth,(req,res)=>{
    const key=req.params.site;
    const q=typeof req.query.q==='string'?clean(req.query.q,100):'';
    if(!Object.hasOwn(sites,key) || q.length<2)return invalid(res);
    const site=sites[key];
    const url=new URL(site.search,site.origin);
    const form=site.method==='POST'?new URLSearchParams(site.form):undefined;
    (form || url.searchParams).set(site.parameter,q);
    return send(res,url.href,(html,rows)=>({results:catalog(html,site,key,rows)}),form,[key,'search',{q}]);
  });
  app.get('/api/sites/:site/film/:slug',auth,(req,res)=>{
    const key=req.params.site;
    if(!Object.hasOwn(sites,key))return invalid(res);
    const site=sites[key],url=page(site,req.params.slug);
    if(!url)return invalid(res);
    return send(res,url,(html,rows)=>details(html,site,rows[0]),undefined,[key,'film',{slug:req.params.slug}]);
  });
}
module.exports={install};

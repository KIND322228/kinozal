'use strict';

const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const sites=require('./websites.json');

function selector(field){
  return typeof field==='string'?field:(field.selector || '')+'@'+field.attr;
}
function fields(map){
  return Object.fromEntries(Object.entries(map).map(([k,v])=>[k,selector(v)]));
}

function spec(key,site){
  const post=site.method==='POST';
  const form=new URLSearchParams(site.form);
  form.set(site.parameter,'{q}');
  const url=site.origin+site.search;
  const search=post?{method:'POST',url,headers:{'content-type':'application/x-www-form-urlencoded'},body:form.toString()}
    :{method:'GET',url:url+'?'+form};
  const film=site.origin+site.pagePrefix+'{slug}/';
  const metadata=site.metadata?fields(site.metadata):{title:site.heading};
  const pageFields={
    ...metadata,
    openTitle:'meta[property="og:title"]@content',
    youtube:'all:iframe[src*="youtube.com/embed/"]@src',
    youtubePrivateMode:'all:iframe[src*="youtube-nocookie.com/embed/"]@src',
    rutube:'all:iframe[src*="rutube.ru/play/embed/"]:not([src*="?"])@src',
    lazyYouTube:'all:iframe[data-src*="youtube.com/embed/"]@data-src',
    lazyRutube:'all:iframe[data-src*="rutube.ru/play/embed/"]:not([data-src*="?"])@data-src',
    vk:'all:iframe[src*="vk.com/video_ext.php"]:not([src*="hash="])@src'
  };
  if(site.player)pageFields.tabs='all:'+site.player+':not(['+site.playerAttr+'*="?p="])@'+site.playerAttr;
  function operation(name,request,param,at,items,map){
    return {name,request,trigger:{url:name==='film'?film:url},readOnly:true,
      params:[{name:param,type:'string',required:true}],slots:[{param,at:[at]}],
      response:{format:'html',html:{items,fields:map}}};
  }
  return {name:'kadr-'+key,baseUrl:site.origin,operations:[
    operation('search',search,'q',(post?'form:':'query:')+site.parameter,site.listItem,fields(site.fields)),
    operation('film',{method:'GET',url:film},'slug','path:'+site.pagePrefix.split('/').filter(Boolean).length,'body',pageFields)
  ]};
}

let ready;
async function start(){
  // No browser profile, personal operations, accounts or shared registry.
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kadr-read-'));
  process.env.API_ANYTHING_HOME=dir;
  process.env.API_ANYTHING_LOCAL_ONLY='1';
  process.once('exit',()=>{try{fs.rmSync(dir,{recursive:true,force:true});}catch{}});
  const api=await import('api-anything');
  for(const [key,site] of Object.entries(sites)){
    api.saveSite(api.parseSite(spec(key,site)));
  }
  return api;
}

// The only transport is the bounded page already obtained by websites.js.
// Neither a recipe nor a user's input can cause a second fetch.
async function extract(key,op,args,url,body,html){
  if(process.env.KADR_API_ANYTHING==='0')return [];
  try{
    const api=await (ready??=start());
    const result=await api.call('kadr-'+key,op,args,{
      callOnly:true,maxTier:1,allowWrites:false,timeoutMs:3500,
      fetchImpl:async(target,opts)=>{
        if(String(target).replace(/%20/g,'+')!==url || (opts?.method||'GET')!==(body?'POST':'GET') ||
          String(opts?.body??'').replace(/%20/g,'+')!==String(body??''))throw Error('Unexpected request');
        return new Response(html,{headers:{'content-type':'text/html; charset=utf-8'}});
      }
    });
    if(result.ok && Array.isArray(result.data))return result.data;
    if(process.env.KADR_PARSE_DEBUG==='1')console.info('Kadr parser fallback',key,op,result.class);
  }catch(e){
    if(process.env.KADR_PARSE_DEBUG==='1')console.info('Kadr parser unavailable',key,op,e.name);
  }
  return [];
}
module.exports={extract};

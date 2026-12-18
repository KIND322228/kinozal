'use strict';
// Never persist signed media URLs, arbitrary query strings or Telegram initData.
function publicVideo(url){
  if(typeof url!=='string' || url.length>300)return false;
  return /^https:\/\/(?:www\.)?(?:rutube\.ru\/video\/[\da-f]{32}\/?|youtube\.com\/watch\?v=[\w-]{11}|youtu\.be\/[\w-]{11}|vk\.com\/video-?\d+_\d+|vidsrc\.to\/embed\/(?:movie\/\d+|tv\/\d+\/\d+\/\d+)|3\.lordi-film9\.lol\/\d+\/?)$/i.test(url);
}
function progressStore({table,headers,fetchT}){
  const pending=new Map();
  async function update(key,action,entry){
    let rows=[];
    if(action!=='clear'){
      const res=await fetchT(table+'?key=eq.'+key+'&select=value',{headers},5000);
      if(!res.ok)throw Error('read');
      const data=await res.json();
      if(!Array.isArray(data) || (data.length&&!Array.isArray(data[0]?.value)))throw Error('format');
      rows=(data[0]?.value||[]).filter(f=>publicVideo(f?.url)).slice(0,40);
      if(action==='get')return rows;
      if(action!=='save' || !publicVideo(entry?.url))throw Error('unsupported');
      rows=[entry,...rows.filter(f=>f.url!==entry.url)].slice(0,40);
    }
    const res=await fetchT(table+'?on_conflict=key',{
      method:'POST',headers:{...headers,'Content-Type':'application/json',Prefer:'resolution=merge-duplicates'},
      body:JSON.stringify({key,value:rows})
    },5000);
    if(!res.ok)throw Error('write');
    return rows;
  }
  return (uid,action,entry)=>{
    if(!Number.isSafeInteger(uid)||uid<=0)return Promise.reject(Error('id'));
    const key='progress_'+uid;
    const task=(pending.get(key)||Promise.resolve()).catch(()=>{}).then(()=>update(key,action,entry));
    pending.set(key,task);
    return task.finally(()=>{if(pending.get(key)===task)pending.delete(key)});
  };
}
module.exports={progressStore,publicVideo};

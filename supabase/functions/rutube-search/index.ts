// Optional second execution location. Only the fixed public search endpoint.
Deno.serve(async req=>{
  const token=Deno.env.get('RUTUBE_SEARCH_TOKEN');
  if(!token || req.headers.get('x-search-token')!==token)return new Response(null,{status:401});
  if(req.method!=='POST')return new Response(null,{status:405});
  const body=await req.json().catch(()=>null);
  if(typeof body?.q!=='string'||!body.q.length||body.q.length>500)return new Response(null,{status:400});
  try{
    const response=await fetch('https://rutube.ru/api/search/video/?query='+encodeURIComponent(body.q),
      {redirect:'error',headers:{Accept:'application/json'},signal:AbortSignal.timeout(7000)});
    if(!response.ok)return new Response(null,{status:response.status});
    const {results}=await response.json();
    if(!Array.isArray(results))throw Error();
    return Response.json({results:results.slice(0,7)});
  }catch{return new Response(null,{status:502})}
});

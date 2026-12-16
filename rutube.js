'use strict';

function parseRutube(data, query, russian = false) {
  const rows = [data?.results, data?.video, data?.videos, data?.items, data?.data?.results, data].find(Array.isArray);
  if (!rows) throw Error('format');
  const seen = new Set();
  const results = [];
  const norm = s => s.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]+/g, ' ').trim();
  const core = norm(query).replace(/(?:^| )(русская озвучка|русский дубляж|на русском(?: языке)?|дубляж|полный фильм|фильм|сезон|серия|[12]\d{3})(?= |$)/g,' ').replace(/ +/g,' ').trim() || norm(query);
  const words = core.split(' ').filter(x => x.length > 1 && !/^\d+$/.test(x));
  const year = query.match(/(?:^| )((?:19|20)\d{2})(?: |$)/)?.[1];
  const episode = query.match(/(\d+) сезон (\d+) серия/i);
  for (const row of rows) {
    const v = row?.video || row;
    if (!v || v.is_hidden || v.is_deleted || v.is_adult || v.is_audio) continue;
    const id = [v.id,v.video_id,v.pk,v.video_url,v.embed_url,v.url]
      .map(x => String(x || '').match(/(?:^|\/)([a-f0-9]{32})(?:[/?#]|$)/i)?.[1]?.toLowerCase()).find(Boolean);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const title = String(v.title || v.name || 'Видео').slice(0,240);
    const duration = Number(v.duration) || 0;
    const text = norm(title);
    const yearMatch=year && text.includes(year);
    const seriesMatch=episode && (text.includes(episode[2]+' серия') || text.includes('серия '+episode[2]));
    const tag = /дубляж|дублирован|русск(?:ая озвучка|ий перевод|ом языке|ая дорожка)|на русском|рус озвучка|многоголос|двухголос|закадров|профессиональный перевод/i.test(text);
    const clip = /трейлер|тизер|обзор|пересказ|реакция|отрывок|фрагмент|trailer|аудиокнига|группа |о фильме|история создания|тайны кино|саундтрек/.test(text);
    const match = words.filter(w => text.includes(w)).length / Math.max(1,words.length);
    if (episode) {
      const seasonNumber=text.match(/(?:^| )(\d+) сезон(?: |$)/)?.[1] || text.match(/сезон (\d+)/)?.[1];
      const episodeNumber=text.match(/(?:^| )(\d+) серия(?: |$)/)?.[1] || text.match(/серия (\d+)/)?.[1];
      if ((seasonNumber && +seasonNumber!==+episode[1]) || (episodeNumber && +episodeNumber!==+episode[2])) continue;
    }
    if (words.length && match < 0.5) continue;
    if (russian && (clip || (duration && duration<180) || (words.length && match===0))) continue;
    const score = (yearMatch?12:0) + (seriesMatch?16:0) + Math.round(match*50) + (text.includes(core) ? 20 : 0)
      + (russian && tag ? 25 : 0) + (duration>=3600 ? 23 : duration>=2400 ? 14 : duration>=900 ? 8 : 0)
      + (text.startsWith(core) ? 8 : 0) + (v.is_official ? 6 : 0) - (clip ? 45 : 0);
    results.push({ source:'rutube', id, title, type:'video', year:'',
      poster:v.thumbnail_url || v.preview_url || '', duration, tag, paid:!!v.is_paid,
      overview:String(v.author?.name || (typeof v.author==='string' ? v.author : '')).slice(0,90), score });
  }
  return results.sort((a,b)=>b.score-a.score || a.title.localeCompare(b.title,'ru',{numeric:true}));
}

const cache = new Map();
async function searchRutube(query, russian, fetchT) {
  const key = query.toLowerCase();
  let hit = cache.get(key);
  if (!hit || hit.until < Date.now()) {
    if (cache.size >= 60) cache.delete(cache.keys().next().value);
    const task = (async () => {
      const url = 'https://rutube.ru/api/search/video/?query=' + encodeURIComponent(query) + '&page=1&format=json';
      const response = await fetchT(url, {headers:{Accept:'application/json'}}, 20000);
      if (!response.ok) throw Error('HTTP '+response.status);
      const data = await response.json();
      return [parseRutube(data,query),parseRutube(data,query,true)];
    })();
    hit = {task,until:Date.now()+120000};
    cache.set(key,hit);
    task.catch(()=>{if(cache.get(key)===hit) cache.delete(key);});
  }
  return (await hit.task)[Number(russian)].slice(0,15);
}
module.exports = {parseRutube,searchRutube};

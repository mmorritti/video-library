import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import {isIP} from 'node:net';

// Resolve on each request and pin a public address. Never access local/private hosts.
function publicIP(ip) {
  const family = isIP(ip);
  if (family === 4) {
    const [a,b,c] = ip.split('.').map(Number);
    return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0&&c===0||b===0&&c===2||b===88&&c===99)||a===100&&b>=64&&b<=127||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
  }
  if (family === 6) {
    const s = ip.toLowerCase();
    if (s.startsWith('::ffff:')) return publicIP(s.slice(7));
    if (!/^[23][0-9a-f]/.test(s)) return false; // only global unicast 2000::/3
    if (s.startsWith('2001:db8:')) return false;
    return true;
  }
  return false;
}
function validUrl(raw) {
  const u = new URL(raw);
  if (!['http:','https:'].includes(u.protocol) || u.username || u.password || !u.hostname || u.port && u.port !== (u.protocol==='https:'?'443':'80')) throw Error('URL non consentito');
  const literalHost=u.hostname.replace(/^\[|\]$/g,'');
  if (isIP(literalHost) && !publicIP(literalHost)) throw Error('Host privato');
  if (u.hostname==='localhost'||u.hostname.endsWith('.localhost')||u.hostname.endsWith('.local')||u.hostname.endsWith('.internal')) throw Error('Host locale');
  return u;
}
async function readUrl(raw, depth=0) {
  if(depth>3) throw Error('Troppi redirect');
  const u=validUrl(raw);
  const mod=u.protocol==='https:'?https:http;
  return await new Promise((resolve,reject)=>{
    const request=mod.get(u,{headers:{'User-Agent':'Mozilla/5.0 (compatible; VideoLibraryPreview/1.0)','Accept':'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.1','Accept-Encoding':'identity'},lookup:async(host,opts,cb)=>{
      try {const records=await dns.lookup(host,{all:true});if(!records.length||records.some(r=>!publicIP(r.address)))throw Error('Indirizzo non pubblico');const chosen=records.find(r=>r.family===4)||records[0];if(opts.all)cb(null,[chosen]);else cb(null,chosen.address,chosen.family);}catch(e){cb(e)}
    }},resp=>{
      const status=resp.statusCode||0;
      if(status>=300&&status<400&&resp.headers.location){resp.resume();let next;try{next=new URL(resp.headers.location,u).href}catch(e){reject(e);return}readUrl(next,depth+1).then(resolve,reject);return}
      if(status<200||status>=300){resp.resume();reject(Error('HTTP '+status));return}
      const ct=String(resp.headers['content-type']||'').toLowerCase();
      if(ct&&!/(html|json|text\/plain)/.test(ct)){resp.resume();reject(Error('Risorsa non testuale'));return}
      let size=0;const chunks=[];
      resp.on('data',chunk=>{size+=chunk.length;if(size<=800000)chunks.push(chunk);else resp.destroy(Error('Risposta troppo grande'))});
      resp.on('end',()=>resolve({body:Buffer.concat(chunks).toString('utf8'),type:ct,finalUrl:u.href}));
      resp.on('error',reject);resp.on('aborted',()=>reject(Error('Risposta interrotta')));
    });
    request.setTimeout(5000,()=>request.destroy(Error('Timeout')));
    request.on('error',reject);
  });
}
function decode(s='') {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi,(m,k)=>{
    const a={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' '};
    if(k[0]==='#'){const n=k[1].toLowerCase()==='x'?parseInt(k.slice(2),16):parseInt(k.slice(1),10);return Number.isInteger(n)&&n>0&&n<=0x10ffff?String.fromCodePoint(n):m}
    return a[k.toLowerCase()]??m;
  }).replace(/\s+/g,' ').trim();
}
function attrs(tag){const result={};for(const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))result[m[1].toLowerCase()]=decode(m[2]??m[3]??m[4]);return result}
function fromHtml(html,base){
  const meta={};for(const m of html.matchAll(/<meta\b[^>]*>/gi)){const a=attrs(m[0]),name=(a.property||a.name||a.itemprop||'').toLowerCase();if(name&&a.content&&!meta[name])meta[name]=a.content}
  const rawTitle=/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  let thumb=meta['og:image:secure_url']||meta['og:image']||meta['twitter:image']||meta['twitter:image:src']||meta['og:image:url']||meta['thumbnail']||'';
  if(!thumb)for(const m of html.matchAll(/<link\b[^>]*>/gi)){const a=attrs(m[0]);if(a.rel==='image_src'&&a.href){thumb=a.href;break}}
  if(!thumb){for(const m of html.matchAll(/<video\b[^>]*>/gi)){const a=attrs(m[0]);if(a.poster){thumb=a.poster;break}}}
  if(!thumb){for(const m of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){try{const walk=(v,depth=0)=>{if(!v||typeof v!=='object'||depth>8)return '';if(v['@type']==='VideoObject'||(Array.isArray(v['@type'])&&v['@type'].includes('VideoObject'))){const t=v.thumbnailUrl;return typeof t==='string'?t:Array.isArray(t)?t.find(x=>typeof x==='string')||'':''}for(const x of Object.values(v)){const t=walk(x,depth+1);if(t)return t}return ''};thumb=walk(JSON.parse(m[1]));if(thumb)break}catch{}}}
  try {if(thumb)thumb=new URL(thumb,base).href;if(!/^https?:/.test(thumb))thumb=''}catch{thumb=''}
  let video=null;for(const m of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){try{const walk=(v,d=0)=>{if(!v||typeof v!=='object'||d>10)return null;if([v['@type']].flat().includes('VideoObject'))return v;for(const x of Object.values(v)){const r=walk(x,d+1);if(r)return r}return null};video=walk(JSON.parse(m[1]));if(video)break}catch{}}
  const str=v=>typeof v==='string'?decode(v):Array.isArray(v)?v.filter(x=>typeof x==='string').map(decode).join(', '):'';
  const list=v=>(Array.isArray(v)?v:[v]).flatMap(x=>typeof x==='string'?x.split(/[,;]/):x&&typeof x.name==='string'?[x.name]:[]).map(decode).filter(Boolean);
  const actors=[...new Set(list(video?.actor))].slice(0,30);
  const category=[...new Set([...list(video?.genre),...list(video?.articleSection),...list(meta['video:category']),...list(meta['article:section']),...list(meta['category'])])].slice(0,30).join(', ');
  const site=meta['og:site_name']||new URL(base).hostname.replace(/^www\./,'');
  const norm=s=>decode(s).toLowerCase().replace(/[^a-z0-9\p{L}]+/gu,' ').trim();
  const generic=s=>{const n=norm(s);return !n||n===norm(site)||n===norm(new URL(base).hostname)||n===norm(new URL(base).hostname.split('.').slice(-2,-1)[0])||/^(video|watch|watch video|video player|player|home|homepage|untitled|embed|loading|access denied|just a moment|streaming|play video|senza titolo|video online)$/.test(n)};
  const candidates=[['VideoObject.name',str(video?.name)],['video:title',meta['video:title']],['itemprop name',meta.name],['Open Graph',meta['og:title']],['Twitter',meta['twitter:title']]];
  for(const m of html.matchAll(/["']?(videoTitle|video_title|mediaTitle|media_title)["']?\s*:\s*("(?:\\.|[^"\\])*")/gi)){try{candidates.splice(2,0,['Player '+m[1],JSON.parse(m[2])])}catch{}if(candidates.length>20)break}
  candidates.push(['HTML title',decode(rawTitle)]);
  const diagnostics=candidates.filter(x=>x[1]).map(([source,value])=>{let title=decode(value);for(const sep of [' | ',' - ',' — ',' – ']){const parts=title.split(sep);if(parts.length>1&&norm(parts.at(-1))===norm(site))title=parts.slice(0,-1).join(sep);else if(parts.length>1&&norm(parts[0])===norm(site))title=parts.slice(1).join(sep)}return {source,title:title.slice(0,500),rejected:generic(title)}});
  const title=diagnostics.find(x=>!x.rejected)?.title||'';
  return {title:title.slice(0,500),diagnostics,thumb,actors,category:category.slice(0,2000),description:(str(video?.description)||meta['og:description']||meta['twitter:description']||meta.description||'').slice(0,1000),site:(meta['og:site_name']||new URL(base).hostname.replace(/^www\./,'')).slice(0,100)};
}
function youtubeId(u){const h=u.hostname.replace(/^www\./,'');return h==='youtu.be'?u.pathname.split('/')[1]:['youtube.com','m.youtube.com','youtube-nocookie.com'].includes(h)?u.searchParams.get('v')||u.pathname.match(/\/(?:shorts|embed|live)\/([^/?]+)/)?.[1]:null}
export async function readMetadata(raw){
  const u=validUrl(raw);const host=u.hostname.replace(/^www\./,'');
  const yt=youtubeId(u);
  const fallback=yt&&/^[\w-]{11}$/.test(yt)?{thumb:`https://i.ytimg.com/vi/${yt}/hqdefault.jpg`,site:'YouTube'}:{};
  let oembed='';
  if(yt&&/^[\w-]{11}$/.test(yt))oembed='https://www.youtube.com/oembed?format=json&url='+encodeURIComponent('https://www.youtube.com/watch?v='+yt);
  else if(['vimeo.com','player.vimeo.com'].includes(host))oembed='https://vimeo.com/api/oembed.json?url='+encodeURIComponent(raw);
  else if(['tiktok.com','m.tiktok.com','vm.tiktok.com'].includes(host))oembed='https://www.tiktok.com/oembed?url='+encodeURIComponent(raw);
  if(oembed)try{const {body}=await readUrl(oembed);const d=JSON.parse(body);if(d.title)return {title:decode(d.title).slice(0,500),thumb:typeof d.thumbnail_url==='string'&&/^https?:\/\//i.test(d.thumbnail_url)?d.thumbnail_url:fallback.thumb||'',description:'',site:decode(d.provider_name||host).slice(0,100)}}catch{}
  try {const {body,finalUrl}=await readUrl(raw);const meta=fromHtml(body,finalUrl);
    if(!meta.title){for(const match of body.matchAll(/<link\b[^>]*>/gi)){const a=attrs(match[0]);if(a.rel!=='alternate'||a.type!=='application/json+oembed'||!a.href)continue;try{const endpoint=new URL(a.href,finalUrl);if(endpoint.origin!==new URL(finalUrl).origin)continue;const response=await readUrl(endpoint.href);const d=JSON.parse(response.body);if(typeof d.title==='string'&&d.title.trim()&&d.title.trim().toLowerCase()!==String(d.provider_name||host).toLowerCase()){meta.title=decode(d.title).slice(0,500);meta.diagnostics=[{source:'oEmbed',title:meta.title,rejected:false},...(meta.diagnostics||[])];if(!meta.thumb&&typeof d.thumbnail_url==='string'&&/^https?:\/\//i.test(d.thumbnail_url))meta.thumb=d.thumbnail_url} }catch{}break}}
    return {...fallback,...meta,thumb:meta.thumb||fallback.thumb||'',...(!meta.thumb&&!fallback.thumb?{error:'Nessuna immagine nei metadati'}:{})}}
  catch(e) {return {title:'',thumb:fallback.thumb||'',description:'',site:fallback.site||host,error:String(e.code||e.message).slice(0,100)}}
}

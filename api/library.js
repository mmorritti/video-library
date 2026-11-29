import {readMetadata} from './metadata.js';
import {neon} from '@neondatabase/serverless';
import {createHmac,timingSafeEqual} from 'node:crypto';
const tags=v=>[...new Set((Array.isArray(v)?v:String(v||'').split(/[,;\n]+/)).map(x=>String(x).trim().slice(0,100)).filter(Boolean))].slice(0,30);
const eq=(a,b)=>{a=Buffer.from(String(a));b=Buffer.from(String(b));return a.length===b.length&&timingSafeEqual(a,b)};
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 const {APP_PASSWORD,SESSION_SECRET,DATABASE_URL}=process.env;
 if(!APP_PASSWORD||!SESSION_SECRET||!DATABASE_URL)return res.status(503).json({error:'Configura le variabili Vercel'});
 const sign=t=>createHmac('sha256',SESSION_SECRET).update(t).digest('hex');
 const body=req.body||{}; const token=(req.headers.cookie||'').match(/(?:^|;\s*)vl_session=([^;]+)/)?.[1]||'';const [expiry,sig]=token.split('.');
 if(req.method!=='GET'&&req.headers.origin!==`https://${req.headers.host}`&&req.headers.origin!==`http://${req.headers.host}`)return res.status(403).json({error:'Origine non valida'});
 if(req.method==='POST'&&body.action==='login'){if(!eq(body.password,APP_PASSWORD))return res.status(401).json({error:'Password errata'});let t=String(Date.now()+7*86400000);res.setHeader('Set-Cookie',`vl_session=${t}.${sign(t)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=604800`);return res.json({ok:true})}
 if(req.method==='POST'&&body.action==='logout'){res.setHeader('Set-Cookie','vl_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0');return res.json({ok:true})}
 if(!expiry||Number(expiry)<=Date.now()||!eq(sig,sign(expiry)))return res.status(401).json({error:'Accedi'});
 const sql=neon(DATABASE_URL);
 try{
 await sql`CREATE TABLE IF NOT EXISTS videos (id text PRIMARY KEY, url text UNIQUE NOT NULL, data jsonb NOT NULL)`;
 if(req.method==='GET'){
 const q=String(req.query.q||''),cat=String(req.query.cat||''),fav=req.query.fav==='1',sort=req.query.sort||'new',offset=Math.max(0,Number(req.query.offset)||0),all=req.query.all==='1';
 if(all){const rows=await sql`SELECT data FROM videos ORDER BY id`;return res.json({items:rows.map(r=>r.data)})}
 const rows=await sql`SELECT data FROM videos WHERE (strpos(lower(coalesce(data->>'title','')||' '||url||' '||coalesce(data->>'category','')||' '||coalesce(data->>'actors','')||' '||coalesce(data->>'description','')),lower(${q}))>0 OR ${q}='') AND (${cat}='' OR EXISTS (SELECT 1 FROM regexp_split_to_table(coalesce(data->>'category',''), '[,;]') AS t(value) WHERE btrim(t.value)=${cat})) AND (NOT ${fav} OR data->>'fav'='true') ORDER BY CASE WHEN ${sort}='az' THEN lower(data->>'title') END ASC, CASE WHEN ${sort}='za' THEN lower(data->>'title') END DESC, CASE WHEN ${sort}='new' THEN (data->>'date')::bigint END DESC,id LIMIT 21 OFFSET ${offset}`;
 const cats=await sql`SELECT DISTINCT btrim(t.value) AS category FROM videos CROSS JOIN LATERAL regexp_split_to_table(coalesce(data->>'category',''), '[,;]') AS t(value) WHERE btrim(t.value)<>'' ORDER BY category`;const count=await sql`SELECT count(*)::int AS n FROM videos`;
 return res.json({items:rows.slice(0,20).map(r=>r.data),more:rows.length>20,categories:cats.map(r=>r.category),total:count[0].n});}
 if(req.method==='POST'){
 if(body.action==='enrich'){if(!Array.isArray(body.items)||body.items.length>8)return res.status(400).json({error:'Massimo 8 link per richiesta'});const results=await Promise.all(body.items.map(async x=>{try{return await readMetadata(String(x.url||''))}catch(e){return {title:'',thumb:'',description:'',site:'',error:String(e.code||e.message).slice(0,100)}}}));return res.json({items:results})}
 if(body.action==='delete'){await sql`DELETE FROM videos WHERE id=${String(body.id)}`;return res.json({ok:true})}
 if(!['save','import'].includes(body.action)||!Array.isArray(body.items)||body.items.length>200)return res.status(400).json({error:'Richiesta non valida'});
 const clean=body.items.map(x=>{const u=new URL(x.url);if(!['http:','https:'].includes(u.protocol))throw Error('URL non valido');let thumb='';try{let t=new URL(x.thumb);if(['http:','https:'].includes(t.protocol))thumb=t.href}catch{}return {id:String(x.id).slice(0,100),url:u.href,title:String(x.title||u.hostname).slice(0,500),description:String(x.description||'').slice(0,1000),site:String(x.site||'').slice(0,100),category:tags(x.category).join(', ').slice(0,2000),actors:tags(x.actors),thumb,embed:x.embed===true,fav:x.fav===true,w:Math.min(4096,Math.max(1,Number(x.w)||560)),h:Math.min(4096,Math.max(1,Number(x.h)||315)),date:Math.trunc(Number(x.date)||Date.now())}});
 let result;if(body.action==='import')result=await sql`INSERT INTO videos(id,url,data) SELECT x->>'id',x->>'url',x FROM jsonb_array_elements(${JSON.stringify(clean)}::jsonb) x ON CONFLICT DO NOTHING RETURNING id`;else result=await sql`INSERT INTO videos(id,url,data) SELECT x->>'id',x->>'url',x FROM jsonb_array_elements(${JSON.stringify(clean)}::jsonb) x ON CONFLICT(id) DO UPDATE SET url=excluded.url,data=excluded.data RETURNING id`;return res.json({ok:true,added:result.length});}
 return res.status(405).end();
 }catch(e){console.error(e.message);return res.status(400).json({error:'Operazione non riuscita: controlla dati, duplicati e configurazione DB.'})}
}

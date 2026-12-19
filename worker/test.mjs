import worker from './src/index.js';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const files = new Map();
const env = { WARDROBE_BUCKET: {
  head:async key=>files.get(key),
  get:async key=>files.get(key),
  put:async (key,body,options)=>{
    assert.equal(options.onlyIf.etagDoesNotMatch,'*');
    if(files.has(key)) return null;
    files.set(key,{body,httpEtag:'"test"'});
    return {};
  }
}};
const call=(path,opts)=>worker.fetch(new Request('https://example.org/'+path,opts),env);
const put=(key,body)=>call('import/'+key,{method:'PUT',body,headers:{
 'Content-Type':key.endsWith('.jpg')?'image/jpeg':'application/json','Content-Length':String(body.length)
}});
assert.equal((await call('health')).status,200);
assert.equal((await put('unknown.jpg',Buffer.from('x'))).status,404);
const source=readFileSync(new URL('./src/index.js',import.meta.url),'utf8');
const manifest=JSON.parse(source.split('const migrationFiles = ')[1].trim().slice(0,-1));
for(const [key,[size,hash]] of Object.entries(manifest)){
 assert.equal((await call(key)).status,404);
 assert.equal((await put(key,Buffer.alloc(1))).status,400);
 assert.equal((await put(key,Buffer.alloc(size))).status,403);
 if(!process.argv[2]) continue;
 const body=readFileSync(process.argv[2]+'/'+key);
 assert.equal(createHash('sha256').update(body).digest('hex'),hash);
 assert.equal((await put(key,body)).status,201);
 assert.equal((await put(key,body)).status,412);
 const downloaded=await call(key);
 assert.equal(downloaded.status,200);
 assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),body);
}
console.log('Checked',Object.keys(manifest).length,'keys, verified',files.size,'round trips');

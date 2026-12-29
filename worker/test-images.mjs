// The local Images emulator cannot run the production foreground model.
// Inject a deterministic cutout for integration tests; never ship it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { Response } from 'miniflare';
import sharp from 'sharp';

export const cutouts = [];
export const imageTestModules = [
  {
    type: 'ESModule',
    path: fileURLToPath(new URL('./test-entry.js', import.meta.url)),
    contents: `
    import worker from './dist/worker.js';
    const images = {
      async info(stream){
        return (await fetch('https://cutout.test/info',{method:'POST',body:stream})).json();
      },
      input(stream){
        const transforms=[];
        const drawings=[];
        return {
          stream,transforms,
          draw(layer,position){drawings.push({layer,position});return this},
          transform(options){transforms.push(options);return this},
          async output(options){
            if (drawings.length===2) {
              const data=new FormData();
              data.set('canvas',await new Response(stream).blob(),'canvas.png');
              for(const [i,{layer,position}] of drawings.entries()){
                data.set('image'+i,await new Response(layer.stream).blob(),'panel.jpg');
                data.set('layer'+i,JSON.stringify({position,transforms:layer.transforms}));
              }
              data.set('params',JSON.stringify({transforms,options}));
              const response=await fetch('https://cutout.test/compare',{method:'POST',body:data});
              return {response:()=>response};
            }
            if (drawings.length===1) {
              const [drawing]=drawings;
              const {layer,position}=drawing;
              const data=new FormData();
              data.set('base',await new Response(stream).blob(),'source.jpg');
              data.set('overlay',await new Response(layer.stream).blob(),'number.png');
              data.set('params',JSON.stringify({position,options,size:layer.transforms[0]}));
              const response=await fetch('https://cutout.test/draw',{method:'POST',body:data});
              return {response:()=>response};
            }
            const response=await fetch('https://cutout.test/segment',{
              method:'POST',body:stream,headers:{options:JSON.stringify({transforms,options})}
            });
            return {response:()=>response};
          }
        }
      }
    };
    export default {fetch(request,env){return worker.fetch(request,{...env,WARDROBE_IMAGES:images})}};
  `,
  },
  {
    type: 'ESModule',
    path: fileURLToPath(new URL('./dist/worker.js', import.meta.url)),
    contents: readFileSync(
      new URL('./dist/worker.js', import.meta.url),
      'utf8',
    ),
  },
];
export async function simulateCutout(request, fail) {
  const { transforms, options } = JSON.parse(request.headers.get('options'));
  assert.deepEqual(transforms, [
    { segment: 'foreground' },
    { background: '#ffffff' },
  ]);
  assert.deepEqual(options, {
    format: 'image/jpeg',
    quality: 90,
    background: '#ffffff',
  });
  const source = Buffer.from(await request.arrayBuffer());
  cutouts.push(source);
  if (fail) return new Response('unavailable', { status: 503 });
  const image = await sharp(source).rotate().png().toBuffer();
  const { width, height } = await sharp(image).metadata();
  const mask = Buffer.from(
    `<svg width="${width}" height="${height}"><rect x="16" y="16" width="${width - 32}" height="${height - 32}" fill="white"/></svg>`,
  );
  const cutout = await sharp(image)
    .ensureAlpha()
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
  const jpg = await sharp(cutout)
    .flatten({ background: options.background })
    .jpeg({ quality: options.quality })
    .toBuffer();
  return new Response(jpg, { headers: { 'Content-Type': 'image/jpeg' } });
}

export async function simulateAlbum(request, fail) {
  if (fail) return new Response('unavailable', { status: 503 });
  if (new URL(request.url).pathname === '/info') {
    const { width, height } = await sharp(
      Buffer.from(await request.arrayBuffer()),
    ).metadata();
    return Response.json({ width, height });
  }
  const form = await request.formData();
  const { options, position, size } = JSON.parse(form.get('params'));
  const overlay = await sharp(
    Buffer.from(await form.get('overlay').arrayBuffer()),
  )
    .resize(size)
    .toBuffer();
  const data = await sharp(Buffer.from(await form.get('base').arrayBuffer()))
    .composite([{ input: overlay, ...position }])
    .jpeg({ quality: options.quality })
    .toBuffer();
  return new Response(data, { headers: { 'Content-Type': 'image/jpeg' } });
}

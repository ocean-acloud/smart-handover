import * as esbuild from 'esbuild';
import {mkdirSync,copyFileSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const out=resolve(root,'dist');
rmSync(out,{recursive:true,force:true});
mkdirSync(resolve(out,'assets'),{recursive:true});
await esbuild.build({
  entryPoints:[resolve(root,'src/main.tsx')],
  bundle:true,
  minify:true,
  format:'esm',
  target:'es2020',
  splitting:true,
  outdir:resolve(out,'assets'),
  entryNames:'app',
  chunkNames:'chunk-[hash]'
});
copyFileSync(resolve(root,'src/styles.css'),resolve(out,'assets/app.css'));
let html=readFileSync(resolve(root,'index.html'),'utf8');
html=html.replace('<script type="module" src="/src/main.tsx"></script>','<link rel="stylesheet" href="/assets/app.css"/><script type="module" src="/assets/app.js"></script>');
writeFileSync(resolve(out,'index.html'),html);

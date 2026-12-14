import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const candidates=process.platform==='win32'?[process.env.CHROME_BIN,process.env.EDGE_BIN]:[process.env.CHROME_BIN,process.env.EDGE_BIN,'/usr/bin/microsoft-edge','/usr/bin/microsoft-edge-stable','/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'];
const browser=candidates.find(value=>value&&existsSync(value));

test('computed action-button height and padding are identical across all tabs',{skip:browser?false:'Edge/Chrome is not installed in this build container.'},()=>{
 const root=new URL('../',import.meta.url),temp=mkdtempSync(join(tmpdir(),'v443-buttons-'));
 try{
  const bundle=join(temp,'buttons.js'),html=join(temp,'buttons.html'),entry=new URL('tests/v443-button-browser-entry.tsx',root).pathname,css=new URL('src/styles.css',root).pathname,esbuild='node_modules/@esbuild/win32-x64/esbuild.exe',built=spawnSync(esbuild,[entry,'--bundle','--format=iife','--target=es2020',`--outfile=${bundle}`,'--log-level=silent'],{encoding:'utf8'});
  assert.equal(built.status,0,built.stderr||'Button test bundle failed.');
  writeFileSync(html,`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${pathToFileURL(css).href}"></head><body><div id="root"></div><script src="./buttons.js"></script></body></html>`);
  const result=spawnSync(browser,['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--virtual-time-budget=3000','--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,result.stderr||'Headless browser failed.');
  assert.match(result.stdout,/id="button-test-result" data-status="pass"/);
 }finally{rmSync(temp,{recursive:true,force:true})}
});

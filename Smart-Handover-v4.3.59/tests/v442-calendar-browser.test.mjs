import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const candidates=process.platform==='win32'?[
 process.env.CHROME_BIN,
 process.env.EDGE_BIN,
 process.env['PROGRAMFILES(X86)']&&join(process.env['PROGRAMFILES(X86)'],'Microsoft','Edge','Application','msedge.exe'),
 process.env.PROGRAMFILES&&join(process.env.PROGRAMFILES,'Microsoft','Edge','Application','msedge.exe'),
 process.env.LOCALAPPDATA&&join(process.env.LOCALAPPDATA,'Microsoft','Edge','Application','msedge.exe'),
 process.env.PROGRAMFILES&&join(process.env.PROGRAMFILES,'Google','Chrome','Application','chrome.exe')
]:[process.env.CHROME_BIN,process.env.EDGE_BIN,'/usr/bin/microsoft-edge','/usr/bin/microsoft-edge-stable','/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'];
const browser=candidates.find(value=>value&&existsSync(value));

test('real browser DOM interactions cover the custom contribution calendar',{skip:browser?false:'Edge/Chrome is not installed in this build container; run this test on the packaged Windows host.'},async()=>{
 const root=new URL('../',import.meta.url),temp=mkdtempSync(join(tmpdir(),'v442-calendar-browser-'));
 try{
  const bundle=join(temp,'calendar-test.js'),html=join(temp,'calendar-test.html'),entry=new URL('tests/v442-calendar-browser-entry.tsx',root).pathname;
   const esbuild='node_modules/@esbuild/win32-x64/esbuild.exe',built=spawnSync(esbuild,[entry,'--bundle','--format=iife','--target=es2020',`--outfile=${bundle}`,'--log-level=silent'],{encoding:'utf8'});
   assert.equal(built.status,0,built.stderr||'Calendar test bundle failed.');
  writeFileSync(html,'<!doctype html><html><head><meta charset="utf-8"><title>Calendar DOM test</title></head><body><div id="root"></div><script src="./calendar-test.js"></script></body></html>');
  const result=spawnSync(browser,['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--virtual-time-budget=5000','--dump-dom',pathToFileURL(html).href],{encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,result.stderr||'Headless browser failed.');
  assert.match(result.stdout,/id="calendar-test-result" data-status="pass"/,result.stdout.match(/calendar-test-result[\s\S]{0,800}/)?.[0]||result.stdout.slice(-1000));
 }finally{rmSync(temp,{recursive:true,force:true})}
});

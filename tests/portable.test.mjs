import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {unzipSync} from 'fflate';
import {zipPortable} from '../scripts/package-portable.mjs';

test('portable archives exclude user data and are never overwritten',t=>{
  const root=mkdtempSync(join(tmpdir(),'studio-zip-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dir=join(root,'stage'),zip=join(root,'preview.zip');
  mkdirSync(dir);
  writeFileSync(join(dir,'portable.flag'),'portable');
  zipPortable(dir,zip);
  assert.deepEqual(Object.keys(unzipSync(readFileSync(zip))),['portable.flag']);
  assert.throws(()=>zipPortable(dir,zip),/EEXIST/);
  mkdirSync(join(dir,'Data'));
  assert.throws(()=>zipPortable(dir,join(root,'other.zip')),/Unexpected/);
});

test('website recommends the installer and offers only a verified portable ZIP',async()=>{
  const base=readFileSync('src-tauri/sealos-release-url.txt','utf8').trim()+'/v1.2.3/';
  const zip=base+'MotionStudio-1.2.3-windows-x64.zip';
  const exe=base+'MotionStudio-1.2.3-x64-setup.exe';
  for(const url of [zip,undefined,'https://example.org/different.zip']){
    const button={},archive={};
    const body={querySelector:s=>s==='[data-portable]'?archive:{},querySelectorAll:s=>s==='[data-download], #download-link'?[button]:[]};
    const doc={body,querySelector:()=>null};
    const release={version:'1.2.3',platforms:{'windows-x86_64-nsis':{url:exe},'windows-x86_64-portable':{url}}};
    await runInNewContext(readFileSync('website/site.js','utf8'),{document:doc,URL,AbortSignal,
      fetch:async()=>({ok:true,json:async()=>release})});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(button.href,exe);
    assert.equal(archive.href,zip);
    assert.equal(archive.hidden,url!==zip);
  }
});

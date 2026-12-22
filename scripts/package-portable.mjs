import {pluginPackages,readPluginBuild} from './release-artifacts.mjs';
import {verifySdlLinkage} from './verify-sdl-linkage.mjs';
import {zipSync} from 'fflate';
import { mkdirSync, readFileSync, readdirSync, cpSync, copyFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const build=resolve(root,process.env.CARGO_TARGET_DIR||'target','release');
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const directories=['resources','drivers','licenses'];
const retiredDriver=/^(?:ViGEmBus.*|USBip-.*)\.exe$/i;
const documents=['LICENSE','README.md','THIRD_PARTY_NOTICES.md'];
export const portableEntries=['Motion Studio.exe','StudioRuntime.exe','portable.flag',...directories,...documents,'docs','examples'];

export function stagePortable(version,output){
  const runtime=resolve(build,'resources');
  verifySdlLinkage(resolve(runtime,'motion-engine.exe'));
  verifySdlLinkage(resolve(runtime,'motion-probe.exe'),{required:false});
  verifySdlLinkage(resolve(build,'motion-studio.exe'),{required:false});
  const host=readFileSync(resolve(build,'motion-studio.exe'));
  if(!host.includes(readFileSync(resolve(runtime,'runtime-manifest.json'))))throw Error('Engine manifest does not match host');
  const manifest=JSON.parse(readFileSync(resolve(runtime,'runtime-manifest.json'),'utf8'));
  if(manifest.version!==version)throw new Error('Rebuild the runtime for '+version);
  for(const name of ['motion-engine.exe','motion-probe.exe','SDL3.dll']){
    if(manifest.files.find(file=>file.name===name)?.sha256!==sha(resolve(runtime,name))){
      throw new Error('Packaged runtime checksum mismatch: '+name);
    }
  }
  mkdirSync(output,{recursive:true});
  if(readdirSync(output).length)throw Error('Portable staging must be empty');
  writeFileSync(resolve(output,'portable.flag'),'Motion Studio Portable\n');
  // The old updater starts the slot launcher. Bind it to the packaged runtime.
  const runtimeHash=createHash('sha256').update(host).digest('hex');
  execFileSync('cargo',['build','--locked','--release','-p','portable-launcher'],{
    cwd:root,stdio:'inherit',windowsHide:true,
    env:{...process.env,MS_RUNTIME_SHA256:runtimeHash},
  });
  const launcher=readFileSync(resolve(build,'portable-launcher.exe'));
  if(!launcher.includes(runtimeHash))throw Error('Portable launcher does not match runtime');
  writeFileSync(resolve(output,'Motion Studio.exe'),launcher,{flag:'wx'});
  writeFileSync(resolve(output,'StudioRuntime.exe'),host,{flag:'wx'});
  for(const dir of directories){
    // Package the current verified resource set, never stale files in target/release/drivers.
    const source=dir==='drivers'?resolve(root,'src-tauri/drivers'):dir==='licenses'?resolve(root,'licenses'):runtime;
    if(dir==='resources'){
      mkdirSync(resolve(output,dir));
      for(const name of ['motion-engine.exe','motion-probe.exe','SDL3.dll','runtime-manifest.json'])copyFileSync(resolve(source,name),resolve(output,dir,name));
      continue;
    }
    cpSync(source,resolve(output,dir),{recursive:true});
  }
  if(readdirSync(resolve(output,'drivers')).some(name=>retiredDriver.test(name))){
    throw new Error('Old driver installers in portable staging directory. Use a clean staging directory.');
  }
  for(const file of documents)copyFileSync(resolve(root,file),resolve(output,file));
  cpSync(resolve(root,'examples'),resolve(output,'examples'),{recursive:true});
  mkdirSync(resolve(output,'docs'));
  for(const name of ['game-detection','cursor-switching','bindings','game-angle-calibration','controller-shortcuts','jsm-import','peripheral-feedback-and-touch','software-updates','plugins','custom-motion-filters','configuration-overlay','lab-preview']){
    copyFileSync(resolve(root,'docs',name+'.md'),resolve(output,'docs',name+'.md'));
  }
}

export function zipPortable(dir,file){
  const files=Object.create(null);
  function collect(path,prefix=''){
    for(const item of readdirSync(path,{withFileTypes:true})){
      const name=prefix+item.name;
      if(!/^[a-z0-9._ -]+$/i.test(item.name)||item.isSymbolicLink()||
        (!prefix&&!portableEntries.includes(item.name)))throw Error('Unexpected release path: '+name);
      if(item.isDirectory())collect(resolve(path,item.name),name+'/');
      else if(item.isFile())files[name]=readFileSync(resolve(path,item.name));
      else throw Error('Invalid file: '+name);
    }
  }
  collect(dir);
  writeFileSync(file,zipSync(files,{level:6}),{flag:'wx'});
}

export function previewPlugins(){
  const host=readFileSync(resolve(build,'motion-studio.exe'));
  return pluginPackages(root).map(plugin=>{
    const {manifest,code}=readPluginBuild(root,plugin);
    if(!host.includes(Buffer.from(JSON.parse(manifest).sha256)))throw Error('Plugin does not match host: '+plugin.id);
    return {...plugin,bytes:JSON.stringify({manifest,code})};
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const {version}=JSON.parse(readFileSync(resolve(root,'package.json'),'utf8'));
  if(!/^\d+\.\d+\.\d+$/.test(version))throw new Error('Invalid package version');
  const base=resolve(root,'artifacts','MotionStudio-'+version+'-windows-x64');
  const plugins=previewPlugins();
  const packagePath=(plugin,suffix)=>resolve(root,'artifacts',plugin.file.replace('.msplugin',suffix+'.msplugin'));
  let suffix='';
  for(let i=2;existsSync(base+suffix)||existsSync(base+suffix+'.zip')||plugins.some(p=>existsSync(packagePath(p,suffix)));i++)suffix='-'+i;
  const output=base+suffix;
  stagePortable(version,output);
  zipPortable(output,output+'.zip');
  console.log('Portable: '+output+'.zip');
  for(const plugin of plugins){
    const path=packagePath(plugin,suffix);
    writeFileSync(path,plugin.bytes,{flag:'wx'});
    console.log('Optional plugin: '+path);
  }
}

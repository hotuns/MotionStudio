import './verify-resources.mjs';
import { readFileSync, copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifySdlLinkage } from './verify-sdl-linkage.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const {version}=JSON.parse(readFileSync(resolve(root,'package.json'),'utf8'));
const sha=path=>createHash('sha256').update(readFileSync(path)).digest('hex');
const flexinput=JSON.parse(readFileSync(resolve(root,'vendor/flexinput/manifest.json'),'utf8'));
const sdl=resolve(root,'src-tauri/resources/SDL3.dll');
const sdlManifest=JSON.parse(readFileSync(resolve(root,'vendor/sdl3/manifest.json'),'utf8'));
const release=process.argv.includes('--release');
const graph=spawnSync('cargo',['tree','--locked','-p','motion-engine','--edges','normal','--prefix','none'],{cwd:root,encoding:'utf8',windowsHide:true});
if(graph.status!==0)throw new Error(graph.stderr||'Unable to inspect engine dependencies');
if(/^(egui|eframe|tauri|sdl2|sdl3-src|vigem-client|joyshockmapper)\s/im.test(graph.stdout))throw new Error('Headless engine must not contain GUI, a second SDL runtime, ViGEm or JSM dependencies');
const features=spawnSync('cargo',['tree','--locked','-p','motion-engine','--edges','features'],{cwd:root,encoding:'utf8',windowsHide:true});
if(features.status!==0)throw new Error(features.stderr||'Unable to inspect SDL features');
if(/sdl3(?:-sys)? feature "(?:build-from-source[^"\n]*|static-link|link-static)"/i.test(features.stdout))throw new Error('FlexInput must use the verified shared SDL DLL, without a second/static SDL build');
// Apply the CRT choice to every target dependency (including hidapi's C build),
// while keeping build scripts/proc macros on the host and the Tauri cache apart.
const buildEnv={...process.env};
const staticTarget=resolve(root,'target/engine-static');
if(release){
  if(buildEnv.CARGO_ENCODED_RUSTFLAGS!==undefined)buildEnv.CARGO_ENCODED_RUSTFLAGS+='\x1f-C\x1ftarget-feature=+crt-static';
  else buildEnv.RUSTFLAGS=((buildEnv.RUSTFLAGS||'')+' -C target-feature=+crt-static').trim();
}
const args=release?['build','--locked','-p','motion-engine','--release','--target','x86_64-pc-windows-msvc','--target-dir',staticTarget]:['build','--locked','-p','motion-engine'];
const result=spawnSync('cargo',args,{cwd:root,env:buildEnv,stdio:'inherit',windowsHide:true});
if(result.error)throw result.error;
if(result.status!==0)process.exit(result.status||1);
const desktopTarget=resolve(root,process.env.CARGO_TARGET_DIR||'target');
const builtEngine=release?resolve(staticTarget,'x86_64-pc-windows-msvc/release/motion-engine.exe'):resolve(desktopTarget,'debug/motion-engine.exe');
const sdlLinkage=verifySdlLinkage(builtEngine);
const builtProbe=resolve(dirname(builtEngine),'motion-probe.exe');
verifySdlLinkage(builtProbe,{required:false});
function stageBinary(source,name){
  const hash=sha(source);
  const exe=release?resolve(root,'src-tauri/resources',name):
    resolve(root,'target/studio-dev-runtime',hash,name);
  if (release) {
    copyFileSync(source,exe);
    const releaseEngine = resolve(desktopTarget, 'release',name);
    mkdirSync(dirname(releaseEngine), { recursive: true });
    copyFileSync(source, releaseEngine);
  } else if (!existsSync(exe)) {
    // A running worker or helper can keep its executable locked on Windows.
    // Stage each dev build beside earlier builds instead of replacing a live file.
    mkdirSync(dirname(exe), {recursive:true});
    const staging=exe+'.'+randomUUID()+'.tmp';
    try {
      copyFileSync(source,staging);
      try { renameSync(staging,exe); }
      catch (error) { if (!existsSync(exe)) throw error; }
    } finally {
      rmSync(staging,{force:true});
    }
  }
  if(sha(exe)!==hash)throw new Error('Staged checksum mismatch: '+name);
  return {name,sha256:hash};
}
const engine=stageBinary(builtEngine,'motion-engine.exe');
const probe=stageBinary(builtProbe,'motion-probe.exe');
const manifestPath=resolve(root,release?'src-tauri/resources/runtime-manifest.json':'target/studio-dev-runtime/runtime-manifest.json');
const manifest=JSON.stringify({
  version,engine:'motion-engine',flexinputCommit:flexinput.commit,
  flexinputModules:Object.fromEntries(Object.entries(flexinput.modules).map(([id,{version,commit}])=>[id,{version,commit}])),
  inputProvider:{crate:'flexinput-devices',backend:'SDL3',selectedHidPlugin:'steamcontroller',timestampedEvents:true,touchEvents:true,sdlRuntime:'shared verified DLL',...sdlLinkage},
  physicalProcessing:{crate:'flexinput-engine',entry:'eval_graph_tick / device_cal',sharedStickInput:true},
  flydigiInput:{experimental:true,interface:'37d7:2502 / ffa0',reports:'EF',transport:'verified shared SDL HID API',default:'SDL if motion available'},
  jsmImport:{format:'Studio profile',triggerParser:'FlexInput JSM Config'},
  angularAiming:{modules:['jsm/aim','jsm/analog','jsm/motion','jsm/pad'],gravity:'GamepadMotionHelpers',gravityCommit:JSON.parse(readFileSync(resolve(root,'vendor/gamepadmotionhelpers/manifest.json'),'utf8')).commit,timestampedGyro:true},
  triggerStages:{entry:'jsm/analog.rs',calibratedTravel:true},
  gamepadOutputs:{crate:'flexinput-virtual',devices:['HidMaestroDevice','CompositeDevice'],defaultBackend:'hid_maestro',checkedReadiness:true},
  flydigiFeedback:{experimental:true,apex4:['DInput','resistance','break','lock','vibration','progressive','bow','game'],actionHaptics:true,rumbleEnhancement:true,apex5:['resistance','break','lock','vibration','progressive','bow','game'],apex6Pro:['pulse','buzz','four-motor test'],gameTriggerTranslation:true,gripRumbleFromPcm:['APEX 4','APEX 5'],gameLighting:'SDL LED-capable interfaces only',transport:'verified shared SDL HID API'},
  audioHaptics:{virtualTarget:'DualSense USB/IP',physicalTargets:['APEX 6 Pro','APEX 6 Pro Phantom Blade Zero'],experimental:true,pcm:'48000 Hz s16 4ch -> 1000 Hz stereo',packetMs:8,queueMs:40,preview:{rumble:true,stereo:true,frequencyHz:[40,300],durationMs:[500,3000]},transport:'verified shared SDL HID API',adaptiveTriggers:false,speakerForwarding:false},
  dualsenseFeedback:{adaptiveTriggers:'raw 11-byte effects to selected SDL gamepad',speaker:'front USB PCM to matching WASAPI endpoint or Bluetooth stereo Opus',usbGripWaveform:'rear USB PCM channels to matching physical four-channel WASAPI endpoint',bluetoothGripWaveform:'3 kHz signed stereo, single 0x36 or paired 0x39 with Opus',gripRumble:'rear USB PCM channel amplitudes to selected DualSense via SDL rumble'},
  peripheralRouting:{feedback:'native poll_outputs -> selected SDL DeviceBackend::send',touchpad:'native eval_graph_tick / route_touchpad'},
  hidmaestro:{sdkVersion:'2.0.1',driverVersion:'2.0.0.2201',client:'FlexInput c69f53ad',payloads:flexinput.files.filter(f=>/^crates\/hidmaestro\/driver\/.*\.(dll|inf)$/.test(f.path)).map(f=>({name:f.path.split('/').at(-1),sha256:f.vendoredSha256}))},
  sdlVersion:sdlManifest.version,sdlPatch:null,
  sdlSource:{repository:sdlManifest.repository,tag:sdlManifest.tag,branch:sdlManifest.branch,
    commit:sdlManifest.commit,workflowRun:sdlManifest.workflowRun,modified:sdlManifest.modified},
  files:[engine,probe,{name:'SDL3.dll',sha256:sha(sdl)}],
},null,2)+'\n';
const manifestStaging=manifestPath+'.'+randomUUID()+'.tmp';
try {
  writeFileSync(manifestStaging,manifest);
  renameSync(manifestStaging,manifestPath);
} finally {
  rmSync(manifestStaging,{force:true});
}

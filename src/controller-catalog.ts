import source from '../docs/chinese-controller-guide.md?raw';
import {standard,notes,en,aliases,reviewed,proSteps} from './controller-catalog-data.json';

export type ConnectionMethod='usb'|'receiver'|'bluetooth';
export type ControllerGuide={
  id:string;
  name:string;
  mode:string;
  how:string;
  buttons:string;
  gyro:string;
  note:string;
  connections:ConnectionMethod[];
  confidence:'tested'|'driver'|'community'|'unverified'|'standard';
};

const translations:Record<string,string>=en;
const alternativeNames:Record<string,string[]>=aliases;
const translate=(text:string)=>translations[text]??text;
const normalize=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const plain=(text:string)=>text.replace(/\[([^\]]+)\]\[[^\]]+\]/g,'$1').replace(/\*\*|`/g,'').trim();

// Read the same five-column tables as portal/src/data.ts. A brand can share a
// manual between models (e.g. Vader 3 and Vader 3 Pro), so include the model
// name in the portal anchor. These are lookup hints, never device identities.
function fromTable(line:string):ControllerGuide[] {
  const cells=line.split('|').slice(1,-1);
  const ref=cells[0]?.match(/\]\[([\w-]+)\]/)?.[1];
  if(!ref||cells.length!==5)return [];
  const [name,mode,how,buttons,gyro]=cells.map(plain);
  const id=ref+'-'+name.split(' ').slice(1).join('-').replace(/[^\w\u4e00-\u9fff-]/g,'');
  const connections:ConnectionMethod[]=[];
  if(/USB|有线|数据线/.test(mode+how))connections.push('usb');
  if(/接收器|2\.4G/.test(mode+how))connections.push('receiver');
  if(/蓝牙|BT 档/.test(mode+how))connections.push('bluetooth');
  const note=/第三方接管/.test(mode)?notes.flydigi:ref==='g8'?notes.gamesir:
    ref==='lj2'?notes.saberPlus:/^八位堂/.test(name)?notes.bitdo:/^动感指尖/.test(name)?notes.leadjoy:'';
  const confidence=/已实测/.test(mode)?'tested':
    /未确认|可试/.test(gyro)?'unverified':'driver';
  return [{id,name,mode,how,buttons,gyro,note,connections,confidence}];
}

const guides:ControllerGuide[]=[
  ...standard.map(guide=>({...guide,connections:guide.connections as ConnectionMethod[],confidence:'standard' as const})),
  ...source.split(/\r?\n/).filter(line=>line.startsWith('|')).flatMap(fromTable),
];
// The reference includes community experiments. Only explicitly reviewed
// model/transport pairs can appear in the app, even if a new table row looks supported.
type ReviewedGuide=ControllerGuide & {steps?:Partial<Record<ConnectionMethod,string>>;extra?:string};
const supported:ReviewedGuide[]=[
  ...guides.filter(g=>g.confidence==='standard'),
  ...reviewed.flatMap((entry):ReviewedGuide[]=>{
    const row=guides.find(g=>g.name===entry.source);
    if(!row||!(row.confidence==='driver'||row.confidence==='tested'))return [];
    return [{...row,confidence:entry.tested?'tested':'driver',connections:entry.connections as ConnectionMethod[],
      id:entry.name??row.id,name:entry.name??row.name,buttons:entry.buttons??row.buttons,
      mode:entry.mode??row.mode,how:entry.how??row.how,note:entry.note??row.note,
      steps:entry.steps??(row.id.startsWith('p2-')?proSteps:undefined),extra:entry.extra}];
  }),
];

function indexGuide(guide:ReviewedGuide){
  const {id,name,mode,how,buttons,gyro,note}=guide;
  const english:ReviewedGuide={...guide,name:translate(name),mode:translate(mode),how:translate(how),
    buttons:translate(buttons),gyro:translate(gyro),note:translate(note),extra:guide.extra&&translate(guide.extra),
    steps:guide.steps&&Object.fromEntries(Object.entries(guide.steps).map(([key,value])=>[key,translate(value)]))};
  const alias=alternativeNames[id]??alternativeNames[id.split('-')[0]]??[];
  const [brand,...model]=name.split(' ');
  const [otherBrand,...otherModel]=english.name.split(' ');
  const keys=[name,english.name,brand+otherModel.join(''),otherBrand+model.join(''),...alias,
    ...[brand,otherBrand].flatMap(b=>alias.map(m=>b+m))].map(normalize);
  return {guide,english,keys};
}
const catalog=guides.map(indexGuide);
const reviewedCatalog=supported.map(indexGuide);

function search(catalog:ReturnType<typeof indexGuide>[],query:string,language:string){
  const words=query.trim().split(/\s+/).map(normalize).filter(Boolean);
  // Keep a warning such as “non-8K” searchable without matching an 8K query.
  const excludeStandard=/8k/.test(words.join(''))&&!/非8k/.test(words.join(''));
  return catalog.filter(({keys})=>!(excludeStandard&&/非8k/.test(keys[0]))
    &&words.every(word=>keys.some(key=>key.includes(word))))
    .map(item=>language==='en'?item.english:item.guide);
}

export function searchControllers(query:string,language='zh-CN'):ControllerGuide[]{
  return search(catalog,query,language);
}

export function searchSupportedControllers(query:string,language='zh-CN',method:ConnectionMethod='usb'):ControllerGuide[]{
  return search(reviewedCatalog,query,language).map(({steps,extra,...item})=>({
    ...item,how:steps?.[method]??item.how,note:[item.note,extra].filter(Boolean).join(' '),
  }));
}

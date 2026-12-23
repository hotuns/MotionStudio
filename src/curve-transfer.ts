import {bounds, type BezierDomain} from './bezier';
import {maxStickResponsePoints, parseCurveRows, parseCurveText, type CurveRow} from './stick-response';
import type {ResponsePoint, StickResponsePoint} from './types';

export type CurveSpec={model:'points'|'bezier';domain:BezierDomain|'pad'};
type PlainSpec={model:'bezier';domain:CurveSpec['domain']} | {model:'points';domain:Exclude<CurveSpec['domain'],'game'>};
type Parsed<P>={points:P[];error?:never}|{error:string;points?:never};
const format='ms-curve-v1';
const invalid='曲线数据格式不正确，请检查点坐标或粘贴完整的曲线数据。';
const mismatch='曲线类型不匹配，请切换到相同的曲线类型再导入。';
const units='加速曲线和百分比曲线的单位不同，无法互相导入。';
const decimal=/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

// JSON retains full precision even for handles created by subdividing a Bézier span.
export function encodeCurve({model,domain}:CurveSpec,points:readonly StickResponsePoint[]):string {
  return JSON.stringify({format,model,domain,points});
}

// Mirror crates/engine/src/bezier.rs::increasing on the engine's f32 coordinates.
// Crossed control handles are valid when the derivative never becomes negative.
function increasing(points:ResponsePoint[],i:number,axis:0|1){
  const [a,b,c,d]=points.slice(i,i+4).map(p=>Math.fround(p[axis]));
  const left=b-a,right=d-c;
  return left>=0&&right>=0&&c-b>=-Math.sqrt(left*right)-(left+right)*2**-23;
}

function validate({model,domain}:CurveSpec,points:ResponsePoint[]):Parsed<ResponsePoint>{
  const [maxX,maxY]=bounds(domain==='pad'?'stick_mouse':domain);
  if(points.some(([x,y])=>!(x>=0&&x<=maxX&&y>=0&&y<=maxY)))return {error:'数值超出此轴范围。'};
  const last=points.length-1;
  if(model==='bezier'){
    const limit=domain==='game'?maxStickResponsePoints:32;
    if(last<3||last%3!==0||last/3+1>limit)return {error:'贝塞尔曲线至少需要两个锚点，每段需要两个手柄，锚点数不能超过当前曲线的上限。'};
    for(let i=0;i<last;i+=3){
      if(Math.fround(points[i+3][0])<=Math.fround(points[i][0])||!increasing(points,i,0))return {error:'贝塞尔曲线的推杆量或输入值必须随横轴递增。'};
      if(domain==='game'&&(Math.fround(points[i+3][1])<Math.fround(points[i][1])||!increasing(points,i,1)))return {error:'游戏转速可以持平或增加。'};
    }
  }else{
    if(points.length<2||points.length>32)return {error:'分段曲线需包含 2 到 32 个点。'};
    if(points.some(([x],i)=>i>0&&Math.fround(x)<=Math.fround(points[i-1][0])))return {error:'控制点的横坐标必须严格递增。'};
  }
  if(domain!=='action'&&domain!=='acceleration'&&
    (points[0][0]!==0||points[0][1]!==0||points[last][0]!==1||points[last][1]!==1)){
    return {error:'分段曲线的起点和终点必须分别是 (0%, 0%) 和 (100%, 100%)。'};
  }
  return {points};
}

export function parseCurve(spec:PlainSpec,text:string):Parsed<ResponsePoint>;
export function parseCurve(spec:CurveSpec,text:string):Parsed<StickResponsePoint>;
export function parseCurve(spec:CurveSpec,text:string):Parsed<StickResponsePoint>{
  if(text.length>128*1024)return {error:'曲线数据过长，请检查粘贴内容。'};
  const input=text.trim();
  const gamePoints=spec.domain==='game'&&spec.model==='points';
  const acceleration=spec.domain==='acceleration';
  let raw:unknown;
  let tagged=false;
  if(input.startsWith('{')||input.startsWith('[')){
    try{raw=JSON.parse(input)}catch{return {error:invalid}}
    if(!Array.isArray(raw)){
      if(!raw||typeof raw!=='object'||!('format' in raw)||raw.format!==format)return {error:invalid};
      if(!('model' in raw)||raw.model!==spec.model)return {error:mismatch};
      if(!('domain' in raw)||typeof raw.domain!=='string'||!['game','action','pad','stick_mouse','acceleration'].includes(raw.domain)||!('points' in raw))return {error:invalid};
      if((raw.domain==='acceleration')!==acceleration)return {error:units};
      tagged=true;
      raw=raw.points;
    }
  }else if(/^cubic-bezier/i.test(input)){
    if(spec.model!=='bezier')return {error:mismatch};
    if(acceleration)return {error:units};
    const cells=/^cubic-bezier\s*\(([^()]*)\)$/i.exec(input)?.[1].split(/[,，]/).map(v=>v.trim());
    if(!cells||cells.length!==4||cells.some(v=>!decimal.test(v)))return {error:invalid};
    const [a,b,c,d]=cells.map(Number);
    return validate(spec,[[0,0],[a,b],[c,d],[1,1]]);
  }else{
    if(gamePoints)return parseCurveText(input);
    if(acceleration&&/[%％]/.test(input))return {error:units};
    raw=input.split(/[\r\n;；]+/).map(row=>row.trim()).filter(Boolean).map(row=>{
      const cells=row.split(/[,，]/.test(row)?/[,，]/:row.includes('\t')?/\t/:/\s+/);
      return cells.map(cell=>{
        const value=cell.trim().replace(/[%％]$/,'').trim();
        return decimal.test(value)?Number(value):NaN;
      });
    });
  }
  if(!Array.isArray(raw)||raw.some(p=>!Array.isArray(p)||(p.length!==2&&p.length!==3)||!p.every(Number.isFinite)))return {error:invalid};
  const rows:StickResponsePoint[]=raw;
  // Tagged data uses native units. For untagged tables, infer percentages
  // from the horizontal axis or an explicit percent sign.
  const scale=!tagged&&!acceleration&&(/[%％]/.test(input)||rows.some(([x])=>x>1))?100:1;
  if(gamePoints){
    const checked=parseCurveRows(rows.map(([x,y,p]):CurveRow=>[String(x),String(y),p===undefined?'':String(p)]),scale);
    if(checked.error!==undefined)return checked;
    // Keep explicit exponent 1s (including the final row) when copying JSON.
    return scale===1?{points:rows}:checked;
  }
  if(rows.some(p=>p.length===3&&(spec.model==='bezier'||p[2]!==1)))return {error:'此曲线不支持段指数，请使用线性补偿的分段曲线。'};
  return validate(spec,rows.map(([x,y])=>[x/scale,y/scale]));
}

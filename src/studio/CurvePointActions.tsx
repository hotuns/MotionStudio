import {encodeCurve,parseCurve,type CurveSpec} from '../curve-transfer';
import {sampleMonotoneBezier,samplePiecewiseCurve} from '../response-curve';
import type {ResponsePoint} from '../types';
import {CurveDataActions} from './CurveDataActions';
import {ResponseCurve} from './StabilityCurves';

type Spec={model:'bezier';domain:CurveSpec['domain']}|{model:'points';domain:Exclude<CurveSpec['domain'],'game'>};

function preview(points:ResponsePoint[],spec:Spec,xLabel:string,yLabel:string){
  const normalized=spec.domain!=='acceleration';
  const scale=normalized?100:1;
  const end=normalized?1:Math.max(100,points.at(-1)![0]);
  const sample=spec.model==='bezier'?sampleMonotoneBezier:samplePiecewiseCurve;
  const ticks=new Set(Array.from({length:121},(_,i)=>i*end/120));
  points.forEach(([x])=>ticks.add(x));
  const samples=Array.from(ticks).sort((a,b)=>a-b).map((x):[number,number,number]=>[x*scale,normalized?x*scale:1,sample(points,x)*scale]);
  return <ResponseCurve title="导入预览" points={samples} xLabel={xLabel} yLabel={yLabel} units={normalized?['%','%']:[' °/s','×']}/>;
}

export function CurvePointActions({spec,points,xLabel,yLabel,disabled,apply}:{
  spec:Spec;points:ResponsePoint[];xLabel:string;yLabel:string;disabled?:boolean;apply:(next:ResponsePoint[])=>void;
}){
  const hint=spec.model==='bezier'
    ?spec.domain==='acceleration'?'粘贴整条贝塞尔曲线。每行填写转速（°/s）和倍率，从起点开始，每段依次填写两个手柄和终点。'
      :'支持 MS 曲线数据、cubic-bezier(...) 或两列表格（0–1 或 0–100）。从起点开始，每段依次填写两个手柄和终点。'
    :spec.domain==='acceleration'?'粘贴 MS 曲线数据，或每行填写输入转速（°/s）和倍率。'
      :'粘贴 MS 曲线数据，或每行填写输入和输出两列数值（0–1 或 0–100）。';
  return <CurveDataActions<ResponsePoint[]> disabled={disabled} serialized={encodeCurve(spec,points)} hint={hint} apply={apply}
    parse={text=>{const result=parseCurve(spec,text);return result.points?{value:result.points}:{error:result.error}}}
    preview={next=>preview(next,spec,xLabel,yLabel)}/>;
}

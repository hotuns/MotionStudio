// A parameter chart is a preview of engine settings. Never turn the sampled
// polyline into editable points or import keys outside the visible guides.
type Guide<K extends string> = {key:K;value:number;min:number;max:number};
export type ParameterChanges<K extends string> = [K,number][];

export function encodeParameters(domain:string,controls:Guide<string>[]) {
  const parameters=Object.fromEntries(controls.map(c=>[c.key,c.value]));
  return JSON.stringify({format:'ms-curve-v1',model:'parameters',domain,parameters},null,2);
}

export function parseParameters<K extends string>(domain:string,controls:Guide<K>[],text:string):
  {value:ParameterChanges<K>;error?:never}|{error:string;value?:never} {
  const invalid={error:'请粘贴从同类参数曲线复制的完整数据。'};
  let data;
  try { data=JSON.parse(text); } catch { return invalid; }
  if(data?.format!=='ms-curve-v1'||data.model!=='parameters'||data.domain!==domain)return invalid;
  const params=data.parameters;
  if(!params||typeof params!=='object'||Array.isArray(params)||Object.keys(params).length!==controls.length)return invalid;
  const changes:ParameterChanges<K>=[];
  // The sliders constrain one another, so validate the incoming pair together
  // rather than against the old value of the other slider.
  const pair=controls.some(c=>c.key==='start_dps')&&controls.some(c=>c.key==='full_dps');
  for(const c of controls){
    if(!Object.hasOwn(params,c.key))return invalid;
    const v=params[c.key];
    const min=pair&&c.key==='full_dps'?1:c.min;
    const max=pair&&c.key==='start_dps'?1000:c.max;
    if(!Number.isFinite(v)||v<min||v>max)return {error:'曲线参数超出当前设置允许的范围。'};
    changes.push([c.key,v]);
  }
  if(pair&&Math.fround(params.full_dps)<=Math.fround(params.start_dps))return {error:'达到最高倍率的转速必须高于加速起点。'};
  return {value:changes};
}

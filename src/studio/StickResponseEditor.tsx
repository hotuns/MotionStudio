import {invoke} from '@tauri-apps/api/core';
import {useId, useState} from 'react';
import {encodeCurve,parseCurve} from '../curve-transfer';
import type {StickResponsePoint} from '../types';
import {samplePiecewiseCurve} from '../response-curve';
import {entireCurve,gapMidpoint} from './curve-viewport';
import {curveRows, insertCurvePoint, linearStickResponse, maxStickResponsePoints, moveCurvePoint, parseCurveRows} from '../stick-response';
import {CurvePointField} from './CurvePointField';
import {useCurveHandles} from './useCurveHandles';
import {useCurvePreview} from './useCurvePreview';
import {CurveDataActions} from './CurveDataActions';
import {SettingField} from './SettingLayout';
import {ResponseCurve} from './StabilityCurves';
import {percent, StickResponsePlot, type NativePreview} from './StickResponsePlot';
import styles from './MotionControls.module.css';

function usePreview(points: StickResponsePoint[] | undefined, target: number) {
  const key = points && JSON.stringify([points,target]);
  const reply = useCurvePreview(key,()=>invoke<NativePreview>('preview_right_stick_curve',{
    curve:{points}, targetPercent:target,
  }));
  return reply?.key===key ? reply : undefined;
}

const gamePoints={model:'points',domain:'game'} as const;
function ImportPreview({points}:{points:StickResponsePoint[]}) {
  const preview=usePreview(points,20);
  return <>
    <ResponseCurve title="游戏摇杆曲线" points={preview?.data?.[0]} xLabel="右摇杆推杆量（%）" yLabel="游戏转速（%）" units={['%','%']}/>
    {preview && !preview.data && <p className={styles.hint} role="status">曲线暂未更新，请检查当前参数。</p>}
  </>;
}

export function StickResponseEditor({points = linearStickResponse, onChange}: {
  points?: StickResponsePoint[]; onChange: (points: StickResponsePoint[])=>void;
}) {
  const [target, setTarget] = useState(20);
  const targetId = useId();
  const isEndpoint = (i: number, items: StickResponsePoint[]) => i === 0 || i === items.length-1;
  const plot = useCurveHandles({
    points, range:[1,1], move:moveCurvePoint, insert:insertCurvePoint, onChange,zoomable:true,
    keyStep:(_,fine,zoom)=>{const step=fine?0.001:Math.max(0.001,0.01/zoom);return [step,step];},
    fixed:isEndpoint, removable:(i, items)=>!isEndpoint(i, items), initialSelection:points.length>2 ? 1 : 0,
  });
  const {visible, dragging, selected, selectAndFocus} = plot;
  const point = visible[selected];
  const endpoint = isEndpoint(selected, visible);
  const preview = usePreview(visible, target);

  function addPoint() {
    if (points.length >= maxStickResponsePoints) return;
    const x = gapMidpoint(plot.view,points.map(p=>p[0]));
    // The engine samples the midpoint of every curved interval for its preview.
    const mid = preview?.data?.[0].find(([travel])=>Math.abs(travel - x*100) < 0.00001);
    const y = mid ? mid[2] / 100 : samplePiecewiseCurve(points,x);
    const added = insertCurvePoint(points, x, y);
    if (added.index >= 0) { onChange(added.points); selectAndFocus(added.index,added.points); }
  }
  function editValue(axis: number, text: string) {
    const rows = curveRows(points);
    rows[selected][axis] = text;
    const parsed = parseCurveRows(rows);
    if (!parsed.points) return parsed.error;
    const updated = [...points];
    updated[selected] = parsed.points[selected];
    plot.revealPoint(updated[selected]);
    onChange(updated);
  }
  return <SettingField label="游戏曲线点">
    <div className={styles.stickCurveActions}>
      <button type="button" className="secondary-btn" disabled={dragging || visible.length>=maxStickResponsePoints} onClick={addPoint}>添加控制点</button>
      <CurveDataActions<StickResponsePoint[]> serialized={encodeCurve(gamePoints,points)} disabled={dragging}
        hint="每行填「推杆量, 游戏转速」，可选第三列填到下一点的指数。支持逗号、空格或制表符，直接粘贴 0–100 或 0–1 的表格都行。"
        parse={text=>{const result=parseCurve(gamePoints,text);return result.points?{value:result.points}:{error:result.error}}}
        preview={next=><ImportPreview points={next}/>}
        apply={next=>{onChange(next);plot.setView(entireCurve);selectAndFocus(next.length>2?1:0,next)}}/>
    </div>
    <div className={styles.stickEditor}>
      <StickResponsePlot plot={plot}/>
      <div className={styles.stickInspector}>
        <strong>{endpoint ? (selected===0?'起点（固定）':'终点（固定）') : `控制点 ${selected+1}`}</strong>
        <div key={selected} className={styles.stickPointFields}>
          <CurvePointField step={0.1} label="推杆量（%）" value={percent(point[0])} disabled={endpoint || dragging} max={100} onEdit={text=>editValue(0,text)}/>
          <CurvePointField step={0.1} label="游戏转速（%）" value={percent(point[1])} disabled={endpoint || dragging} max={100} onEdit={text=>editValue(1,text)}/>
          {selected<visible.length-1 && <CurvePointField step={0.1} label="到下一点的指数" value={point[2]??1} disabled={dragging} onEdit={text=>editValue(2,text)}/>}
        </div>
        <button type="button" className="ghost-btn" disabled={endpoint || dragging} onClick={()=>plot.remove(selected)}>删除选中点</button>
        <div className={styles.stickProbe}>
          <label htmlFor={targetId}>目标游戏转速（%）</label>
          <input id={targetId} type="range" min={0} max={100} step={1} value={target} onChange={e=>setTarget(e.currentTarget.valueAsNumber)}/>
          <output htmlFor={targetId}>{`${target}% 目标转速 → ${preview?.data ? Number(preview.data[1].toFixed(2)) : '…'}% 虚拟推杆`}</output>
          {preview && !preview.data && <p role="status" className={styles.hint}>曲线暂未更新，请检查当前参数。</p>}
        </div>
      </div>
    </div>
  </SettingField>;
}

import type {Entry,Snapshot,StickResponsePoint} from '../types';

export type ScanSource={profile_id:string;revision:number;reconnects:number;restart_count:number};
type Reading={speed:number;pairs:number};
export type Sample={percent:number;left:Reading;right:Reading};
export type ScanReport={
  stage:'waiting'|'countdown'|'turning'|'done';completed:number;total:number;percent:number;left:boolean;
  rows:Sample[];verifying:boolean;verified:Sample[];
  fit:{points:StickResponsePoint[];deadzone:[number,number]}|null;error:string|null;
};
export function scanSource(draft:Entry,snapshot:Snapshot|null):ScanSource|undefined {
  const s=snapshot?.status;
  if(!snapshot?.engine_ready||!s||s.state!=='running'||!s.emitting||s.binding_capture||s.ui_navigation||
    s.profile_id!==draft.id||s.device?.origin!=='physical'||!s.device.gamepad||s.active_layers?.length||
    !s.output_gamepad?.connected||s.output_gamepad.target!==draft.profile.virtual_gamepad||draft.profile.virtual_gamepad==='none')return;
  return {profile_id:draft.id,revision:s.revision,reconnects:s.reconnects,restart_count:snapshot.restart_count};
}
export function sameSource(a?:ScanSource,b?:ScanSource){
  return !!a&&!!b&&a.profile_id===b.profile_id&&a.revision===b.revision&&a.reconnects===b.reconnects&&a.restart_count===b.restart_count;
}
export function withScan(entry:Entry,points:StickResponsePoint[]):Entry {
  const next=structuredClone(entry),gyro=next.profile.gyro;
  gyro.right_stick_curve={...gyro.right_stick_curve,enabled:true,model:'points',points:structuredClone(points)};
  return next;
}
// Use exactly the same normalization as the native fit. Keep both raw directions
// visible even when they differ enough to prevent a fit.
export function speeds(rows:Sample[]){
  const full=rows.find(row=>row.percent===100);
  const scale=full?(Math.abs(full.left.speed)+Math.abs(full.right.speed))/2:0;
  if(!Number.isFinite(scale)||scale<1)return [];
  return rows.map(({percent,left,right})=>({percent,left:Math.abs(left.speed)*100/scale,
    right:Math.abs(right.speed)*100/scale,pairs:left.pairs+right.pairs}));
}

// Both passes use their own full-stick reading. Compare the measured direction
// averages at exactly the same levels, without smoothing either curve.
type Speeds=ReturnType<typeof speeds>;
export const averageSpeed=(row:Speeds[number])=>(row.left+row.right)/2;
export function comparison(report:ScanReport|undefined,raw:Speeds,verified:Speeds){
  if(!report?.fit||report.error||report.stage!=='done'||report.completed!==report.total||
    !raw.length||raw.length*4!==report.total||verified.length!==raw.length||
    raw.some((row,i)=>row.percent!==verified[i].percent))return;
  const mae=(rows:Speeds)=>rows.reduce((sum,row)=>sum+Math.abs(averageSpeed(row)-row.percent),0)/rows.length;
  return {before:mae(raw),after:mae(verified)};
}

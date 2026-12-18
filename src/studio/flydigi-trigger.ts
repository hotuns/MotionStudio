import type {FlydigiEffect,Profile} from '../types';
import {pct,preset,readSide,softPoint,type Side,type Travel} from './trigger-model';

export const forceModes={off:'关闭效果',game:'跟随游戏',resistance:'持续阻力',break:'突破',lock:'短行程',vibration:'连续后坐力',progressive:'渐进阻力',bow:'拉弓'};
export const usesSpan=(e:FlydigiEffect)=>['break','progressive','bow'].includes(e.mode);
export const initialForce=(mode:FlydigiEffect['mode'],start=25,strength=50,end=75):FlydigiEffect=>({mode,start,strength,end,frequency:20,sync:'manual',snap:50});
export const forcePresets:Record<string,FlydigiEffect>={
  '原生自由行程':initialForce('off'),
  '跟随游戏':initialForce('game',0,100),
  '轻阻力':initialForce('resistance',15,25),
  '重阻力':initialForce('resistance',15,85),
  '短行程与阻力':{...initialForce('lock',10,100),sync:'full'},
  '短行程段落':initialForce('break',8,45,18),
  '双阶段扳机':{...initialForce('break',25,55,80),sync:'both'},
  '狙击突破':initialForce('break',45,75,65),
  '连续后坐力':{...initialForce('vibration',25,65),frequency:12},
  '脉冲振动':{...initialForce('vibration',15,35),frequency:6},
  '渐进式刹车':initialForce('progressive',5,90,95),
  '拉弓':initialForce('bow',15,65,80),
};
export function travelPatch(name:string):Partial<Travel>|undefined {
  if(name!=='短行程与阻力'&&name!=='双阶段扳机')return;
  const {min,max,digital,soft,rule}=preset(name==='双阶段扳机'?'dual':'short');
  return name==='双阶段扳机'?{min,max,digital,soft,rule}:{min,max,digital};
}
export function forceRange(e:FlydigiEffect,v:Travel){
  const span=usesSpan(e),soft=(e.sync==='soft'||e.sync==='both')&&v.soft>=0;
  const full=(e.sync==='full'||e.sync==='both')&&v.rule!=='no_full';
  const fixedStart=soft||(!span&&full),fixedEnd=span&&full;
  const high=fixedEnd?Math.max(0,Math.min(90,pct(v.max)-1)):90;
  const start=Math.min(high,soft?pct(softPoint(v)):!span&&full?pct(v.max):e.start);
  const end=Math.max(start+1,fixedEnd?pct(v.max):e.end||Math.min(100,start+20));
  return {span,fixedStart,fixedEnd,high,start,end};
}
export function forPreview(e:FlydigiEffect,p:Profile,side:Side):FlydigiEffect {
  if(e.mode==='game')return initialForce('off');
  const {start,end}=forceRange(e,readSide(p,side));
  return {...e,start,end,sync:'manual'};
}

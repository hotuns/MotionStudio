import { t } from '../i18n';
import { labels, swipeInputs, zoneInputs, type Device, type SteamSettings, type TouchZones } from '../types';

type Identity={vendor?:number;product?:number;steam_controller?:boolean;buttons?:readonly string[]};
export function isTriton(d?:Identity|null){
  return d?.vendor===0x28de && [0x1302,0x1303,0x1304,0x1305].includes(d.product??0);
}
export function isSteamController(d?:Device|null):boolean {
  return !!d?.gamepad && !!d.path && !d.open_error && d.origin!=='virtual' && isTriton(d);
}
export function hasSteamKeys(d?:Identity|null){return isTriton(d) && (!!d?.steam_controller || !!d?.buttons?.includes('cap_l'));}
export function steamLink(pid:number){
  return pid===0x1302?'USB':pid===0x1303?'BLE':pid===0x1304?'Proteus':'Puck';
}
export function steamDefaults():SteamSettings {
  return {modes:['buttons','buttons'],layouts:[steamLayout(),steamLayout()],force:[0,0],click:[false,false],
    motion:[false,false],trigger_click:false,hd:false};
}
export function steamLayout():TouchZones {
  return {enabled:true,columns:[.5],rows:[],modes:['touch','touch']};
}
export const steamKeys:Record<string,string>={
  left_shoulder:'L1',right_shoulder:'R1',left_trigger:'L2',right_trigger:'R2',
  left_stick_click:'L3',right_stick_click:'R3',
  left_paddle1:'L4',left_paddle2:'L5',right_paddle1:'R4',right_paddle2:'R5',
  guide:'Steam',misc1:'三点键',misc2:'右板按下',misc3:'左扳机点击',misc4:'右扳机点击',
  touch1:'左板触摸',touch2:'右板触摸',touchpad:'左板按下',
  cap_l:'左摇杆触摸',cap_r:'右摇杆触摸',grip_l:'左握把感应',grip_r:'右握把感应',
};
export function steamLabel(input:string) {
  const pad=input.match(/^touch([12])_(zone|swipe)_(.*)$/);
  if(pad)return t(pad[1]==='1'?'左板':'右板')+' · '+t(labels['touch_'+pad[2]+'_'+pad[3]]);
  return steamKeys[input] && t(steamKeys[input]);
}
export function steamExtra(input:string){
  return /^(?:cap_[lr]|grip_[lr]|touch[12]_(?:zone|swipe)_.+)$/.test(input);
}
type Group={name:string;status?:string;options:readonly (readonly [string,string])[]};
export function steamTouchGroups(settings:SteamSettings|undefined):Group[]{
  const groups:Group[]=[];
  for(const side of [0,1] as const){
    const name=t(side===0?'左板':'右板');
    const key=(s:string)=>s.replace('touch_','touch'+(side+1)+'_');
    const mode=settings?.modes[side]??'buttons';
    const swipes=swipeInputs.map((pin,i)=>[key(pin),['上滑','下滑','左滑','右滑'][i]] as const);
    if(mode==='buttons'){
      groups.push({name,options:[[side===0?'touch1':'touch2','触摸'],[side===0?'touchpad':'misc2','按下'],...(!settings?swipes:[])]});
    }else if(mode==='zones'){
      const layout=settings?.layouts[side];
      layout?.modes.forEach((m,i)=>{
        const zone=name+' · '+t(labels[zoneInputs[i]]);
        if(m==='touch')groups.push({name:zone,options:[[key(zoneInputs[i]),'触摸'],[key(zoneInputs[i+6]),'按下']]});
        else if(m!=='swipe')groups.push({name:zone,options:[],status:m==='mouse'?t(side===0?'滚动':'鼠标'):t('关闭')});
      });
      if(layout?.modes.includes('swipe'))groups.push({name:name+' · '+t('滑动'),options:swipes});
    }else if(mode==='swipe')groups.push({name,options:swipes});
    else groups.push({name,options:[],status:mode==='off'?t('关闭'):mode==='mouse'?t(side===0?'滚动':'鼠标'):side===0?'LT':'RT'});
  }
  return groups;
}

import {useLayoutEffect,useRef} from 'react';
import {scope} from './gamepadDom';
import styles from './GamepadNavigation.module.css';

export function useGamepadCursor(enabled:boolean) {
  const point=useRef({x:0,y:0});
  const marker=useRef<HTMLDivElement|null>(null);
  const hovered=useRef<Element|null>(null);
  const pulse=useRef<Animation|null>(null);
  function refreshHover() {
    const next=marker.current?target():null;
    if(next!==hovered.current){
      hovered.current?.removeAttribute('data-pad-hover');
      next?.setAttribute('data-pad-hover','');
      hovered.current=next;
    }
    return next;
  }
  function confirm() {
    const el=marker.current;
    if(!el)return;
    pulse.current?.cancel();
    const flash={backgroundColor:'var(--accent)',borderColor:'var(--accent)'};
    const press=window.matchMedia('(prefers-reduced-motion: reduce)').matches?flash:{...flash,width:'28px',height:'28px'};
    pulse.current=el.animate([{}, {...press,offset:0.28}, {}],{duration:180,easing:'ease-out'});
  }
  function paint() {
    const el=marker.current;
    if(el)el.style.transform=`translate3d(${point.current.x}px,${point.current.y}px,0)`;
    refreshHover();
  }
  useLayoutEffect(()=>{
    if(!enabled)return;
    const el=document.createElement('div');
    document.documentElement.dataset.padCursor='on';
    el.className=styles.cursor;el.setAttribute('aria-hidden','true');marker.current=el;
    function align(event?:Event) {
      const root=scope();
      if(event?.type==='focusin'&&el.parentNode===root&&event.target===hovered.current)return;
      if(el.parentNode!==root)root.appendChild(el);
      const target=document.activeElement;
      const rect=(target&&target!==document.body&&root.contains(target)?target:root).getBoundingClientRect();
      point.current={x:Math.max(0,Math.min(innerWidth-1,rect.left+rect.width/2)),y:Math.max(0,Math.min(innerHeight-1,rect.top+rect.height/2))};
      paint();
    }
    align();
    document.addEventListener('focusin',align);
    document.addEventListener('scroll',refreshHover,true);
    window.addEventListener('resize',align);
    return ()=>{
      document.removeEventListener('focusin',align);
      document.removeEventListener('scroll',refreshHover,true);
      window.removeEventListener('resize',align);
      pulse.current?.cancel();pulse.current=null;
      el.remove();marker.current=null;refreshHover();
      delete document.documentElement.dataset.padCursor;
    };
  },[enabled]);
  function move(x:number,y:number,dt:number) {
    const magnitude=Math.hypot(x,y);
    if(!marker.current||magnitude<=0.18)return;
    const speed=1050*((Math.min(1,magnitude)-0.18)/0.82)**1.6;
    const root=scope();
    if(marker.current.parentNode!==root)root.appendChild(marker.current);
    const bounds=root instanceof HTMLDialogElement?root.getBoundingClientRect():{left:0,top:0,right:innerWidth,bottom:innerHeight};
    point.current.x=Math.max(bounds.left,Math.min(bounds.right-1,point.current.x+x/magnitude*speed*dt));
    point.current.y=Math.max(bounds.top,Math.min(bounds.bottom-1,point.current.y+y/magnitude*speed*dt));
    paint();
  }
  function target() {
    const {x,y}=point.current;
    const hit=document.elementFromPoint(x,y);
    if(!hit||!scope().contains(hit))return null;
    const el=hit.closest('button,select,input,textarea,summary,a[href],label,[role="button"],[tabindex="0"]');
    const control=el instanceof HTMLLabelElement?el.control:el;
    return control&&!control.closest('[inert],:disabled,[aria-disabled="true"],input[readonly],textarea[readonly]')?control:null;
  }
  return {move,refreshHover,confirm,point};
}

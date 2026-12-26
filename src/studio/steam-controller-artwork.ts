import art from './controller-models/steam-controller.artwork.json';

export {art};
export const faces = [
  ['north', 'Y', 46.841, 20.541], ['east', 'B', 49.607, 23.36],
  ['south', 'A', 46.841, 26.073], ['west', 'X', 44.076, 23.36],
] as const;
export const shoulderPath = 'M-4.17 17.78 Q-3.83 14.98 -1.33 14.98 H2.52 Q3.87 14.98 3.87 16.23 V17.35 Q3.87 17.78 3.44 17.78 Z';
export const triggerPath = 'M-2.95 14.51Q-2.66 11.4 -1 11.4H1Q2.66 11.4 2.95 14.51Z';
export const padCenters = [22.39,41.59] as const;
export const stickCenters = [25.033,38.969] as const;
export const steamAnchors = {
  left_top:[18.25,15], right_top:[45.75,15], dpad:[17.2,23.304], face:[46.841,23.36],
  left_stick:[stickCenters[0],26.841], right_stick:[stickCenters[1],26.841],
} as const;

// Share cards use a 1120 × 700 canvas. Keep the SC2 aspect ratio and use
// the same transform for the leader endpoints and the SVG paths.
const scale = 18, dx = 560-32*scale, dy = 350-30.5*scale;
export const steamCardPoint = ([x,y]:readonly [number,number]) => [dx+x*scale,dy+y*scale] as const;

export function steamCardArtwork(bound:Set<string>, p:Record<string,string>) {
  const fill = (name:string) => bound.has(name) ? p.ctrlBoundFill : p.ctrlFill;
  const ink = (name:string) => bound.has(name) ? p.ctrlText : p.ctrlLabel;
  const label = (key:string,x:number,y:number,text:string) =>
    `<text x="${x}" y="${y+.51}" font-size="1.54" text-anchor="middle" font-weight="700" fill="${ink(key)}">${text}</text>`;
  const path = (d:string,key:string) =>
    `<path d="${d}" fill="${fill(key)}" stroke="${p.ctrlStroke}" stroke-width=".13"/>`;
  let svg = `<g transform="translate(${dx} ${dy}) scale(${scale})">
    <path d="${art.shell}" fill="${p.shellStroke}" stroke="${p.ctrlStroke}" stroke-width=".18"/>
    <path d="${art.seam}" fill="${p.shellInner}"/>
    ${path(art.view,'back')}${path(art.menu,'start')}
    ${path(art.guide,'guide')}<path fill-rule="evenodd" fill="${ink('guide')}" d="${art.logo}"/>
    ${path(art.quick,'misc1')}<path fill="${ink('misc1')}" d="${art.dots}"/>
    ${path(art.dpad, Array.from(bound).find(k=>k.startsWith('dpad_')) ?? 'dpad')}`;
  for (const [key,letter,x,y] of faces) {
    svg += `<circle cx="${x}" cy="${y}" r="1.44" fill="${fill(key)}"/>${label(key,x,y,letter)}`;
  }
  for (const i of [0,1] as const) {
    const side=i?'right':'left', prefix=i?'R':'L', stick=side+'_stick', pad=i?'misc2':'touchpad';
    const shoulder=side+'_shoulder', trigger=side+'_trigger';
    svg += `<g transform="translate(${i?45.75:18.25} 0)">
      ${path(triggerPath,trigger)}${label(trigger,0,12.91,prefix+'2')}
      <g transform="scale(${i?-1:1} 1)">${path(shoulderPath,shoulder)}</g>${label(shoulder,0,16.38,prefix+'1')}</g>
      <circle cx="${stickCenters[i]}" cy="26.841" r="3.67" fill="${p.shellInner}"/>
      <circle cx="${stickCenters[i]}" cy="26.841" r="2.21" fill="${fill(stick)}" stroke="${p.shellStroke}" stroke-width=".15"/>
      ${label(stick,stickCenters[i],26.84,prefix+'3')}
      ${path(i?art.rightPad:art.leftPad,pad)}${label(pad,padCenters[i],36.1,prefix)}`;
  }
  return svg+'</g>';
}

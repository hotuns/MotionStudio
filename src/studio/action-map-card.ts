import {t} from '../i18n';
import type {Profile} from '../types';
import {dualShockLabels} from './controller-layout';
import {controllerShell, GENERIC_PATHS} from './controller-artwork';
import {steamCardArtwork} from './steam-controller-artwork';
import {buildActionMapData, guideRows, type ActionMapCardLayout, type ActionMapCardOptions,
  type ActionMapGroup, type ActionMapRow} from './action-map-data';
export {buildActionMapData, type ActionMapCardLayout, type ActionMapCardOptions,
  type ActionMapCardTheme} from './action-map-data';

function esc(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const font = "system-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei', sans-serif";
let measureContext: CanvasRenderingContext2D | null | undefined;

function textMetrics(size: number, weight: number) {
  if (typeof document !== 'undefined') measureContext ??= document.createElement('canvas').getContext('2d');
  const ctx = measureContext;
  const style = weight + ' ' + size + 'px ' + font;
  const width = (text: string) => {
    if (!ctx) return Array.from(text).reduce((sum, ch) => sum + (ch.charCodeAt(0) < 128 ? 0.65 : 1), 0) * size;
    ctx.font = style;
    return ctx.measureText(text).width;
  };
  return width;
}

function controllerArtworkSvg(layout: ActionMapCardLayout, bound: Set<string>, palette: Record<string, string>, highlights: Map<string,string>): string {
  const ps = layout === 'ps';
  const face = ps ? dualShockLabels : {north:'Y',east:'B',south:'A',west:'X'};

  const fillOf = (ctrl:string) => highlights.get(ctrl) ?? palette.ctrlFill;
  const strokeOf = (ctrl:string) => highlights.get(ctrl) ?? palette.ctrlStroke;
  const textOf = (ctrl:string) => !bound.has(ctrl) ? palette.ctrlLabel :
    highlights.get(ctrl) === palette.special ? palette.onSpecial : palette.ctrlText;
  if (layout === 'steam') return steamCardArtwork(bound,palette,fillOf,textOf);
  const dpadTransform = ps ? ' transform="translate(-132 -158)"' : '';
  const lsX = ps ? 424 : 292;
  const lsY = ps ? 450 : 298;

  const shellPath = controllerShell[layout];

  const bubble = (cx: number, cy: number, r: number, ctrl: string, label: string, fs = 32) => `
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="${fillOf(ctrl)}" stroke="${strokeOf(ctrl)}" stroke-width="4" />
    <text x="${cx}" y="${cy + fs * 0.36}" text-anchor="middle" font-size="${fs}" font-weight="700" fill="${textOf(ctrl)}">${esc(label)}</text>
  `;

  const stick = (cx: number, cy: number, ctrl: string, label: string) => `
    <circle cx="${cx}" cy="${cy}" r="76" fill="${palette.shellInner}" stroke="${strokeOf(ctrl)}" stroke-width="4" />
    <circle cx="${cx}" cy="${cy}" r="55" fill="${fillOf(ctrl)}" stroke="${strokeOf(ctrl)}" stroke-width="4" />
    <text x="${cx}" y="${cy + 9}" text-anchor="middle" font-size="24" font-weight="700" fill="${textOf(ctrl)}">${esc(label)}</text>
  `;

  const viewX = ps ? 390 : 482;
  const viewY = ps ? 203 : 300;
  const menuX = ps ? 734 : 642;
  const menuY = ps ? 203 : 300;
  const guideY = ps ? 342 : 200;

  return `
    <!-- Triggers -->
    <path d="${GENERIC_PATHS.leftTrigger}" fill="${fillOf('left_trigger')}" stroke="${strokeOf('left_trigger')}" stroke-width="4" />
    <text x="262" y="64" text-anchor="middle" font-size="22" font-weight="700" fill="${textOf('left_trigger')}">${ps ? 'L2' : 'LT'}</text>
    <path d="${GENERIC_PATHS.rightTrigger}" fill="${fillOf('right_trigger')}" stroke="${strokeOf('right_trigger')}" stroke-width="4" />
    <text x="864" y="64" text-anchor="middle" font-size="22" font-weight="700" fill="${textOf('right_trigger')}">${ps ? 'R2' : 'RT'}</text>

    <!-- Shell -->
    <path d="${shellPath}" fill="url(#shell)" stroke="${palette.shellStroke}" stroke-width="5" />
    <path d="${GENERIC_PATHS.leftGrip}" fill="none" stroke="${palette.shellDetail}" stroke-width="3" />

    <!-- Bumpers -->
    <path d="${GENERIC_PATHS.leftBumper}" fill="${fillOf('left_shoulder')}" stroke="${strokeOf('left_shoulder')}" stroke-width="4" />
    <text x="304" y="96" text-anchor="middle" font-size="20" font-weight="700" fill="${textOf('left_shoulder')}">${ps ? 'L1' : 'LB'}</text>
    <path d="${GENERIC_PATHS.rightBumper}" fill="${fillOf('right_shoulder')}" stroke="${strokeOf('right_shoulder')}" stroke-width="4" />
    <text x="820" y="96" text-anchor="middle" font-size="20" font-weight="700" fill="${textOf('right_shoulder')}">${ps ? 'R1' : 'RB'}</text>

    <!-- D-Pad -->
    <g${dpadTransform}>
      <circle cx="424" cy="456" r="83" fill="${palette.shellDetail}" stroke="${palette.shellStroke}" stroke-width="3" />
      <rect x="398" y="431" width="52" height="50" fill="${palette.ctrlFill}" />
      <path d="${GENERIC_PATHS.dpadUp}" fill="${fillOf('dpad_up')}" stroke="${strokeOf('dpad_up')}" stroke-width="3.5" />
      <path d="${GENERIC_PATHS.dpadDown}" fill="${fillOf('dpad_down')}" stroke="${strokeOf('dpad_down')}" stroke-width="3.5" />
      <path d="${GENERIC_PATHS.dpadLeft}" fill="${fillOf('dpad_left')}" stroke="${strokeOf('dpad_left')}" stroke-width="3.5" />
      <path d="${GENERIC_PATHS.dpadRight}" fill="${fillOf('dpad_right')}" stroke="${strokeOf('dpad_right')}" stroke-width="3.5" />
    </g>

    <!-- Center buttons -->
    ${ps ? `<rect x="444" y="138" width="236" height="122" rx="18" fill="${fillOf('touchpad')}" stroke="${strokeOf('touchpad')}" stroke-width="4" />` : ''}
    ${bubble(viewX, viewY, 22, 'back', ps ? 'Sh' : 'Vw', 16)}
    ${bubble(menuX, menuY, 22, 'start', ps ? 'Op' : 'Mn', 16)}
    ${bubble(562, guideY, 28, 'guide', ps ? dualShockLabels.guide : '⌂', 22)}

    <!-- Face buttons -->
    ${bubble(830, 228, 30, 'north', face.north, 26)}
    ${bubble(900, 298, 30, 'east', face.east, 26)}
    ${bubble(830, 368, 30, 'south', face.south, 26)}
    ${bubble(760, 298, 30, 'west', face.west, 26)}

    <!-- Sticks -->
    ${stick(lsX, lsY, 'left_stick', ps ? 'L3' : 'LS')}
    ${stick(698, 450, 'right_stick', ps ? 'R3' : 'RS')}
  `;
}

// The same self-contained SVG is used in WebView previews, quick view and PNG export.
// All positions are in logical pixels. Measure before placing a row so no interactive
// tooltip or ellipsis is needed to recover a key, modifier or long action name.
// Standalone SVG images cannot inherit the WebView's CSS variables. Mirror
// studio.css for both export themes, independently of the current UI theme.
const themes = {
  light: {
    paper:'#ffffff', wash:'#f5f7fb', ink:'#111827', sub:'#3b4758', muted:'#66758a',
    glass:'rgba(255,255,255,.95)', rule:'rgba(15,27,46,.085)', dot:'rgba(17,24,39,.085)',
    accent:'#2563eb', motion:'#f2542d', special:'#7c3aed', onSpecial:'#ffffff', danger:'#dc2626',
    shell:'#d8e1ed', rubber:'#e9eef6', onColor:'#ffffff',
  },
  dark: {
    paper:'#181e27', wash:'#141921', ink:'#f4f7fb', sub:'#c0cad6', muted:'#8b97a7',
    glass:'rgba(25,31,40,.94)', rule:'rgba(255,255,255,.11)', dot:'rgba(255,255,255,.045)',
    accent:'#60a5fa', motion:'#ff6647', special:'#7c3aed', onSpecial:'#ffffff', danger:'#e55b66',
    shell:'#3b4758', rubber:'#0d1015', onColor:'#0d1015',
  },
};

type Block = {svg:string; height:number};
const at = (x:number, y:number, svg:string) => svg ? `<g transform="translate(${x} ${y})">${svg}</g>` : '';

function wrap(value:string, max:number, width:(s:string) => number) {
  const lines:string[] = [];
  let current = '';
  for (const word of value.trim().match(/[a-zA-Z0-9_.-]+|./gu) ?? []) {
    if (current && width(current + word) > max) {
      lines.push(current.trimEnd());
      current = '';
    }
    if (!current && !word.trim()) continue;
    if (width(word) <= max) current += word;
    else for (const ch of word) {
      if (width(current + ch) > max) { lines.push(current); current = ''; }
      current += ch;
    }
  }
  if (current) lines.push(current.trimEnd());
  return lines;
}

export function buildActionMapSvg(profile: Profile, options: ActionMapCardOptions) {
  const data = buildActionMapData(profile,options);
  const spatial = options.style === 'controller';
  const c = themes[options.theme];
  const W = spatial ? 1240 : 720;
  const pad = 32;
  const inset = 20;
  const inner = W - 2 * (pad + inset);
  const isLight = options.theme === 'light';
  const tone = (row: ActionMapRow) => row.removed ? c.danger :
    row.motion ? c.motion :
    row.triggerTag || row.keys.length > 1 || row.destination.startsWith('layer:') ? c.special : c.accent;
  const highlights = new Map<string,string>();
  for (const row of data.rows) {
    for (const key of row.controls) {
      if (!highlights.has(key) || tone(row) === c.motion) highlights.set(key,tone(row));
    }
  }
  const art = controllerArtworkSvg(options.layout, data.boundControls, {
    special:c.special, onSpecial:c.onSpecial, shellStroke:c.shell, shellDetail:c.shell, shellInner:c.rubber, ctrlStroke:c.muted,
    ctrlFill:c.wash, ctrlLabel:c.sub, ctrlText:c.onColor,
  },highlights);
  const controller = (x:number,y:number,w:number) => at(x,y,
    `<g transform="scale(${w/1120})">${art}</g>`);
  const text = (x:number, y:number, value:string, size:number, color=c.ink, weight=500, align='start') =>
    `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="${align}" fill="${color}">${esc(value)}</text>`;
  const box = (x:number,y:number,w:number,h:number,fill:string,r=0,stroke='none') =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}"/>`;
  const surface = (x:number,y:number,w:number,h:number,r=20) =>
    `<g opacity=".38">${box(x,y+5,w,h,c.rule,r)}</g>` + box(x,y,w,h,c.glass,r,c.rule);
  const paragraph = (value:string, max:number, size:number, color=c.ink, weight=500):Block => {
    const step = size + 7;
    const lines = wrap(value.replace(/\s+/g,' '),max-3,textMetrics(size,weight));
    return {height:lines.length*step,svg:lines.map((line,i) => text(0,i*step+size+1,line,size,color,weight)).join('')};
  };
  const keys = (rows:ActionMapRow[], max:number, size:number):Block => {
    const height = size + 13;
    const measure = textMetrics(size,600);
    const measureLabel = textMetrics(size-1,500);
    let x = 0, y = 0, svg = '';
    const place = (w:number, content:string) => {
      if (x > 0 && x+w > max) {x=0; y+=height+5;}
      svg += at(x,y,content);
      x += w+7;
    };
    const label = (value:string,color=c.sub) => {
      for (const part of wrap(value,max-2,measureLabel)) {
        place(Math.ceil(measureLabel(part)),text(0,size+5,part,size-1,color));
      }
    };
    rows.forEach((row,i) => {
      if (i) label(t('或'));
      const color = tone(row);
      const ink = (color === c.special && !isLight) || (color === c.motion && isLight) ? c.ink : color;
      if (row.triggerTag) label(row.triggerTag,ink);
      row.keys.forEach((key,j) => {
        if (j) label('+');
        const face = ['south','east','north','west'].includes(row.controls[j]);
        for (const part of wrap(key,max-21,measure)) {
          const w = Math.max(height,Math.ceil(measure(part))+(face?10:18));
          const chip = face ? box(0,0,w,height,color,height/2) :
            `<g fill-opacity=".09" stroke-opacity=".32">${box(0,0,w,height,color,10,color)}</g>`;
          place(w,chip + text(w/2,size+5,part,size,face ? (color===c.special?c.onSpecial:c.onColor) : ink,600,'middle'));
        }
      });
    });
    return {height:y+height,svg};
  };
  const table = (rows:ActionMapRow[][], byKey = false, label = t('手柄按键')):Block => {
    if (!rows.length) return {height:0,svg:''};
    const outputs = options.showOutputs && rows.some(line => !!line[0].output);
    const first = Math.round(inner * (byKey ? (outputs ? .40 : .49) : (outputs ? .26 : .34)));
    const last = outputs ? Math.round(inner * .74) : inner+18;
    const nameX = byKey ? first : 0, keyX = byKey ? 0 : first;
    const nameW = (byKey ? last-first : first) - 18, keyW = (byKey ? first : last-first) - 18;
    let svg = text(nameX,29,t('游戏动作'),16,c.sub,650) + text(keyX,29,label,16,c.sub,650);
    if (outputs) svg += text(last,29,t('动作输出'),16,c.sub);
    let y = 45;
    for (const line of rows) {
      const row = line[0];
      const change = row.removed ? t('停用') : row.outputChanged ? t('输出已更改') : '';
      const name = paragraph(change ? change + ' · ' + row.action : row.action, nameW,20,row.removed ? c.danger : c.ink,700);
      const input = keys(line,keyW,17);
      const output = outputs ? paragraph(row.output || '',inner-last,17,c.sub) : {svg:'',height:0};
      const h = Math.max(name.height,input.height,output.height) + 22;
      svg += box(0,y,inner,1,c.rule) + box(-12,y+h/2-9,4,18,tone(row),2);
      for (const [x,block] of [[nameX,name],[keyX,input],[last,output]] as const) {
        svg += at(x,y+(h-block.height)/2,block.svg);
      }
      y += h;
    }
    return {svg:surface(-inset,0,inner+2*inset,y+5,22)+svg,height:y+5};
  };

  const titleWidth = spatial ? inner-452 : 362;
  const title = paragraph(data.title,titleWidth,spatial?36:32,c.ink,750);
  const sub = paragraph(data.subtitle,titleWidth,17,c.sub,600);
  const gyroWidth = spatial ? 436 : titleWidth;
  const gyro = paragraph(data.gyroSummary,gyroWidth-40,16,c.ink,600);
  const gyroColor = data.gyroEnabled ? c.motion : c.muted;
  const gyrow = Math.min(gyroWidth,Math.ceil(textMetrics(16,600)(data.gyroSummary))+40);
  const labelHeight = title.height + sub.height + 4;
  const header = spatial ? Math.max(labelHeight,gyro.height+56)+48 : Math.max(212,labelHeight+gyro.height+79);
  const stage = (x:number,y:number,w:number) => {
    const cx=x+w/2, cy=y+w*0.3125;
    return `<circle cx="${cx}" cy="${cy}" r="${w*.32}" fill="${c.accent}" opacity=".05"/>
      <circle cx="${cx}" cy="${cy}" r="${w*.385}" fill="none" stroke="${c.accent}" stroke-opacity=".14"/>
      <ellipse cx="${cx}" cy="${y+w*.606}" rx="${w*.44}" ry="${w*.047}" fill="url(#base)"/>` + controller(x,y,w);
  };
  let svg = spatial ? '' : stage(420,header/2-81,260);
  let y = (header-labelHeight-(spatial?0:gyro.height+27))/2;
  svg += at(pad,y,title.svg);
  y += title.height + 4;
  svg += at(pad,y,sub.svg);
  y += sub.height + 13;
  const gx = spatial ? W-pad-gyrow : pad;
  const gy = spatial ? (header-gyro.height-56)/2 : y;
  svg += surface(gx,gy,gyrow,gyro.height+14,18) +
    `<circle cx="${gx+15}" cy="${gy+7+gyro.height/2}" r="5" fill="${gyroColor}"/>` +
    at(gx+27,gy+7,gyro.svg);
  if (spatial) {
    let right = W-pad;
    const baseline = gy+gyro.height+51;
    for (const [label,color] of [[t('组合键与特殊动作'),c.special],[t('体感'),c.motion],[t('游戏动作'),c.accent]]) {
      svg += text(right,baseline,label,15,c.sub,600,'end');
      right -= Math.ceil(textMetrics(15,600)(label))+13;
      svg += `<circle cx="${right}" cy="${baseline-5}" r="5" fill="${color}"/>`;
      right -= 22;
    }
  }
  y = header;
  function append(block:Block, gap=0) {
    svg += at(pad+inset,y+gap,block.svg);
    y += gap+block.height;
  }
  if (data.hint) {
    append(paragraph(data.hint,inner,18,c.accent,600),16);
    y += 9;
  }

  function spatialGroup(group: ActionMapGroup, width:number):Block {
    width -= 32;
    let svg = text(0,19,group.title,15,c.sub,650);
    let y = 32;
    const measure = textMetrics(16,600);
    const keyW = Math.min(175, Math.max(48, ...group.rows.map(row =>
      Math.ceil(measure(row.badge) + (row.triggerTag ? measure(row.triggerTag)+12 : 0))+24)));
    for (const row of group.rows) {
      const badge = keys([row],keyW,16);
      const name = paragraph(row.action,width-keyW-12,19,c.ink,700);
      const out = paragraph(row.output ?? '',width-keyW-12,15,c.sub);
      const h = Math.max(badge.height,name.height+out.height);
      if (y>32) svg += box(0,y-7,width,1,c.rule);
      svg += at(0,y+(h-badge.height)/2,badge.svg);
      svg += at(keyW+12,y+(h-name.height-out.height)/2,name.svg + at(0,name.height,out.svg));
      y += h+14;
    }
    return {height:y+10,svg:surface(0,0,width+32,y+10)+at(16,7,svg)};
  }

  function spatialMap() {
    const width = 340;
    const artW = 458, artH = artW*700/1120;
    const artX = (W-artW)/2;
    const columns = (['left','right'] as const).map(side => {
      const groups = data.groups.filter(g => g.side === side).map(group => ({group,block:spatialGroup(group,width)}));
      const height = groups.reduce((sum,item) => sum+item.block.height+15,0);
      return {side,groups,height};
    });
    const h = Math.max(artH+90,...columns.map(col => col.height));
    const artY = (h-artH)/2;
    let body = stage(artX,artY,artW);
    for (const {side,groups,height} of columns) {
      const left = side === 'left';
      const x = left ? pad : W-pad-width;
      const start = left ? x+width+8 : x-8;
      let top = 0;
      let remaining = height;
      for (const {group,block} of groups) {
        const [ax,ay] = group.anchor!;
        // Terminate outside the cap so that the controller legends stay readable.
        const margin = group.id.endsWith('_top') ? 74 : group.id === 'face' ? 116 : 86;
        const ex = artX+(ax + (left ? -margin : margin))*artW/1120;
        const ey = artY+ay*artW/1120;
        // Keep the label endpoints in physical order when the two columns differ in height.
        top = Math.max(top,Math.min(ey-block.height/2,h-remaining));
        body += at(x,top,block.svg);
        const fromY = Math.max(top+28,Math.min(ey,top+block.height-28));
        const bend = left ? artX+28 : artX+artW-28;
        const color = group.rows.every(row => tone(row) === tone(group.rows[0])) ? tone(group.rows[0]) : c.muted;
        body += `<path d="M${start} ${fromY} L${bend} ${ey} H${ex}" fill="none" stroke="${color}" stroke-width="1.8" opacity=".65"/>` +
          `<circle cx="${ex}" cy="${ey}" r="5" fill="${color}" stroke="${c.paper}" stroke-width="2"/>`;
        top += block.height+15;
        remaining -= block.height+15;
      }
    }
    svg += at(0,y+6,body);
    y += h+15;
    for (const group of data.groups.filter(g => g.side === 'bottom')) {
      y += 10;
      append(table(group.rows.map(row => [row]),true,group.title));
      y += 8;
    }
  }

  if (spatial) spatialMap();
  else append(table(guideRows(data.rows.filter(row => !row.activation))));
  if (data.rows.length === 0) append(paragraph(t('无自定义按键映射'),inner,18,c.sub),20);
  for (const layer of data.layers) {
    y += 16;
    svg += box(pad,y+18,5,30,c.special,3);
    append(paragraph(layer.name,inner,24,c.ink,700),19);
    if (layer.hint) append(paragraph(layer.hint,inner,17,c.sub,600),6);
    if (layer.gyroSummary) append(paragraph(layer.gyroSummary,inner,17,c.sub),5);
    y += 14;
    const changes = layer.rows.filter(row => !row.activation);
    if (changes.length) append(table(guideRows(changes)));
    else if (!layer.gyroSummary) append(paragraph(t('按键与基础层相同'),inner,17,c.sub),12);
  }
  y += 15;
  const footer = options.showOutputs ? t('输出') + ' · ' + data.target : t('自定义键位');
  svg += at(pad,y+13,`<path d="M0 14h6l5-12 7 22 5-13h8" fill="none" stroke="${c.accent}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`) +
    text(pad+43,y+32,'Motion Studio',17,c.ink,700) + text(W-pad,y+32,footer,16,c.sub,550,'end');
  const H = Math.ceil(y+56);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${font}" style="font-variant-numeric:tabular-nums" data-theme="${options.theme}">
<defs>
  <radialGradient id="canvas" cy="44%" r="72%">${isLight ?
    '<stop stop-color="#ffffff"/><stop offset=".56" stop-color="#f2f5fa"/><stop offset="1" stop-color="#e7edf5"/>' :
    '<stop stop-color="#2563eb" stop-opacity=".11"/><stop offset="1" stop-color="#2563eb" stop-opacity="0"/>'}</radialGradient>
  <pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="12" cy="12" r="1" fill="${c.dot}"/></pattern>
  <radialGradient id="base"><stop stop-color="${c.muted}" stop-opacity=".28"/><stop offset="1" stop-color="${c.muted}" stop-opacity="0"/></radialGradient>
  <linearGradient id="shell" x2="0" y2="1"><stop stop-color="${c.paper}"/><stop offset="1" stop-color="${c.shell}"/></linearGradient>
</defs>
${box(0,0,W,H,isLight?c.paper:'#0d1015')}${box(0,0,W,H,'url(#canvas)')}${box(0,0,W,H,'url(#dots)')}${svg}</svg>`;
}

// Standalone images in the packaged WebView must use img-src data:.
// The same image source is used for preview, quick view and canvas export.
export function actionMapImageUrl(svg: string) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

export async function renderActionMapPng(svgMarkup: string, scale = 2): Promise<Blob> {
  const widthMatch = svgMarkup.match(/width="(\d+)"/);
  const heightMatch = svgMarkup.match(/height="(\d+)"/);
  const width = widthMatch ? Number(widthMatch[1]) : 1440;
  const height = heightMatch ? Number(heightMatch[1]) : 840;

  // Keep large multi-layer images within WebView canvas dimension and memory limits.
  scale = Math.min(scale, 32000 / height, Math.sqrt(32_000_000 / (width * height)));
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(t('分布图生成失败，请检查配置内容后重试。')));
    el.src = actionMapImageUrl(svgMarkup);
  });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  // A capped scale is usually fractional. Paint through the final rounded pixel.
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Failed to encode PNG'))), 'image/png');
  });
}

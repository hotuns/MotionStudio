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

function controllerArtworkSvg(layout: ActionMapCardLayout, bound: Set<string>, palette: Record<string, string>): string {
  if (layout === 'steam') return steamCardArtwork(bound, palette);
  const ps = layout === 'ps';
  const face = ps ? dualShockLabels : {north:'Y',east:'B',south:'A',west:'X'};

  const fillOf = (ctrl: string) => (bound.has(ctrl) ? palette.ctrlBoundFill : palette.ctrlFill);
  const strokeOf = (ctrl: string) => (bound.has(ctrl) ? palette.leader : palette.ctrlStroke);
  const textOf = (ctrl: string) => (bound.has(ctrl) ? palette.ctrlText : palette.ctrlLabel);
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
const themes = {
  light: {paper:'#ffffff', ink:'#142039', sub:'#536680', rule:'#dfe7f2', tint:'#e9f1ff', wash:'#f6f9fe',
    accent:'#225dce', key:'#205bc4', edge:'#bfd6fb', danger:'#b22b39', shell:'#c6d4e9', rubber:'#374760'},
  dark: {paper:'#151e29', ink:'#eef6fb', sub:'#b8c6d2', rule:'#303e4a', tint:'#183b40', wash:'#101923',
    accent:'#56e0cd', key:'#8cefdc', edge:'#33575b', danger:'#ff9fa9', shell:'#263445', rubber:'#0d141c'},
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
  const inner = W - 2 * pad;
  const art = controllerArtworkSvg(options.layout, data.boundControls, {
    shellStroke:c.shell, shellDetail:c.shell, shellInner:c.rubber, ctrlStroke:c.rubber,
    ctrlFill:options.theme === 'light' ? '#27374e' : '#0a1019',
    ctrlLabel:'#eef6fb', ctrlText:options.theme === 'light' ? '#ffffff' : '#092324',
    ctrlBoundFill:c.accent, leader:c.accent,
  });
  const controller = (x:number,y:number,w:number) => at(x,y,
    `<g transform="scale(${w/1120})">${art}</g>`);
  const text = (x:number, y:number, value:string, size:number, color=c.ink, weight=500, align='start') =>
    `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="${align}" fill="${color}">${esc(value)}</text>`;
  const box = (x:number,y:number,w:number,h:number,fill:string,r=0,stroke='none') =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}"/>`;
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
    const label = (value:string) => {
      for (const part of wrap(value,max-2,measureLabel)) {
        place(Math.ceil(measureLabel(part)),text(0,size+5,part,size-1,c.sub));
      }
    };
    rows.forEach((row,i) => {
      if (i) label(t('或'));
      if (row.triggerTag) label(row.triggerTag);
      row.keys.forEach((key,j) => {
        if (j) label('+');
        const face = ['south','east','north','west'].includes(row.controls[j]);
        for (const part of wrap(key,max-21,measure)) {
          const w = face ? height : Math.max(height,Math.ceil(measure(part))+18);
          const chip = face ? box(0,0,w,height,c.accent,height/2) : box(0,0,w,height,c.tint,7,c.edge);
          place(w,chip + text(w/2,size+5,part,size,face ? (options.theme === 'light' ? '#fff' : '#092324') : c.key,600,'middle'));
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
    let svg = text(nameX,29,t('游戏动作'),16,c.sub) + text(keyX,29,label,16,c.sub);
    if (outputs) svg += text(last,29,t('动作输出'),16,c.sub);
    let y = 45;
    for (const line of rows) {
      const row = line[0];
      const change = row.removed ? t('停用') : row.outputChanged ? t('输出已更改') : '';
      const name = paragraph(change ? change + ' · ' + row.action : row.action, nameW,20,row.removed ? c.danger : c.ink,700);
      const input = keys(line,keyW,17);
      const output = outputs ? paragraph(row.output || '',inner-last,17,c.sub) : {svg:'',height:0};
      const h = Math.max(name.height,input.height,output.height) + 22;
      svg += box(0,y,inner,1,c.rule);
      for (const [x,block] of [[nameX,name],[keyX,input],[last,output]] as const) {
        svg += at(x,y+(h-block.height)/2,block.svg);
      }
      y += h;
    }
    return {svg,height:y};
  };

  const titleWidth = spatial ? inner : 370;
  const title = paragraph(data.title,titleWidth,34,c.ink,750);
  const sub = paragraph(data.subtitle,titleWidth,17,c.sub);
  const gyro = paragraph(data.gyroSummary,titleWidth,17,c.accent,600);
  const labelHeight = title.height + sub.height + gyro.height + 18;
  const header = spatial ? labelHeight + 38 : Math.max(192,labelHeight + 48);
  let svg = box(0,0,W,header,'url(#wash)');
  if (!spatial) {
    svg += `<g clip-path="url(#banner)"><circle cx="547" cy="${header/2}" r="129" fill="none" stroke="${c.accent}" stroke-opacity=".05" stroke-width="34"/>` +
      `<g transform="rotate(-6 547 ${header/2})">${controller(418,header/2-81,260)}</g></g>`;
  }
  let y = (header-labelHeight)/2;
  svg += at(pad,y,title.svg);
  y += title.height + 4;
  svg += at(pad,y,sub.svg);
  y += sub.height + 14;
  svg += at(pad,y,gyro.svg);
  y = header;
  function append(block:Block, gap=0) {
    svg += at(pad,y+gap,block.svg);
    y += gap+block.height;
  }
  if (data.hint) {
    append(paragraph(data.hint,inner,18,c.accent,600),16);
    y += 9;
  }

  function spatialGroup(group: ActionMapGroup, width:number):Block {
    let svg = text(0,16,group.title,15,c.sub,600);
    let y = 24;
    const measure = textMetrics(16,600);
    const keyW = Math.min(175, Math.max(48, ...group.rows.map(row =>
      Math.ceil(measure(row.badge) + (row.triggerTag ? measure(row.triggerTag)+12 : 0))+24)));
    for (const row of group.rows) {
      const badge = keys([row],keyW,16);
      const name = paragraph(row.action,width-keyW-12,19,c.ink,700);
      const out = paragraph(row.output ?? '',width-keyW-12,15,c.sub);
      const h = Math.max(badge.height,name.height+out.height);
      svg += at(0,y+(h-badge.height)/2,badge.svg);
      svg += at(keyW+12,y+(h-name.height-out.height)/2,name.svg + at(0,name.height,out.svg));
      y += h+10;
    }
    return {height:y,svg};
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
    const h = Math.max(artH+20,...columns.map(col => col.height));
    const artY = (h-artH)/2;
    let body = controller(artX,artY,artW);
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
        const fromY = top+Math.min(block.height/2,44);
        const bend = left ? artX : artX+artW;
        body += `<path d="M${start} ${fromY} L${bend} ${ey} H${ex}" fill="none" stroke="${c.accent}" stroke-width="1.8" opacity=".65"/>` +
          `<circle cx="${ex}" cy="${ey}" r="5" fill="${c.accent}" stroke="${c.paper}" stroke-width="2"/>`;
        top += block.height+15;
        remaining -= block.height+15;
      }
    }
    svg += at(0,y+20,body);
    y += h+29;
    for (const group of data.groups.filter(g => g.side === 'bottom')) {
      svg += box(0,y,W,1,c.rule);
      append(table(group.rows.map(row => [row]),true,group.title));
      y += 8;
    }
  }

  if (spatial) spatialMap();
  else append(table(guideRows(data.rows.filter(row => !row.activation))));
  if (data.rows.length === 0) append(paragraph(t('无自定义按键映射'),inner,18,c.sub),20);
  for (const layer of data.layers) {
    y += 16;
    svg += box(0,y,W,1,c.rule);
    append(paragraph(layer.name,inner,24,c.ink,700),19);
    append(paragraph(layer.hint,inner,17,c.accent,600),6);
    if (layer.gyroSummary) append(paragraph(layer.gyroSummary,inner,17,c.sub),5);
    const changes = layer.rows.filter(row => !row.activation);
    if (changes.length) append(table(guideRows(changes)));
    else if (!layer.gyroSummary) append(paragraph(t('按键与基础层相同'),inner,17,c.sub),12);
  }
  y += 15;
  const footer = options.showOutputs ? t('输出') + ' · ' + data.target : t('自定义键位');
  svg += box(0,y,W,54,c.wash) + box(0,y,W,1,c.rule) + text(pad,y+33,'Motion Studio',17,c.ink,700) +
    text(W-pad,y+33,footer,16,c.sub,500,'end');
  const H = Math.ceil(y+54);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${font}" data-theme="${options.theme}">
<defs>
  <linearGradient id="wash"><stop stop-color="${c.wash}"/><stop offset="1" stop-color="${c.tint}"/></linearGradient>
  <linearGradient id="shell" x2="0" y2="1"><stop stop-color="${c.paper}"/><stop offset="1" stop-color="${c.shell}"/></linearGradient>
  <clipPath id="banner">${box(0,0,W,header,c.wash)}</clipPath>
</defs>
${box(0,0,W,H,c.paper)}${svg}</svg>`;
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

import {controllerModel, type ControllerModelId} from './controller-layout';
import {useEffect, useRef, useState} from 'react';
import {
  Box3,
  Color,
  DirectionalLight,
  Euler,
  Group,
  HemisphereLight,
  Mesh,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import type {OverlayDevice, OverlayStatus} from '../controller-overlay';
import {
  loadParts,
  partControlId,
  projectPartAnchors,
  updateParts,
  type MappingKind,
  type Part,
  type PartHighlights,
} from './controller-model-animation';
import styles from './DevicePage.module.css';
import overlayStyles from './Controller3D.module.css';

const models: Record<ControllerModelId, string> = {
  steamController: new URL('./controller-models/steam-controller.glb', import.meta.url).href,
  xboxOne: new URL('./controller-models/xbox-one.glb', import.meta.url).href,
  xbox360: new URL('./controller-models/xbox-360.glb', import.meta.url).href,
  dualSense: new URL('./controller-models/dualsense.glb', import.meta.url).href,
  dualShock4: new URL('./controller-models/dualshock-4.glb', import.meta.url).href,
  switchPro: new URL('./controller-models/switch-pro.glb', import.meta.url).href,
};

function disposeModel(root: Object3D) {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
}

function radiusAround(model: Object3D, center: Vector3) {
  let radiusSquared = 0;
  const vertex = new Vector3();
  model.traverse(node => {
    if (!(node instanceof Mesh)) return;
    const positions = node.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      vertex.fromBufferAttribute(positions, i).applyMatrix4(node.matrixWorld);
      radiusSquared = Math.max(radiusSquared, center.distanceToSquared(vertex));
    }
  });
  return Math.sqrt(radiusSquared);
}

export type ControllerPreviewFailure = 'graphics' | 'model';

export type Controller3DCallout = {
  control: string;
  badge: string;
  label: string;
  kind: MappingKind;
};

export type Controller3DHoverTooltip = {
  control: string;
  badge: string;
  title: string;
  detail: string;
  kind: MappingKind | 'passthrough';
};

type PlacedCallout = Controller3DCallout & {
  side: 'left' | 'right';
  ax: number;
  ay: number;
  px: number;
  py: number;
  elbowX: number;
};

type OverlaySnapshot = {
  width: number;
  height: number;
  callouts: PlacedCallout[];
  bubble: (Controller3DHoverTooltip & {x: number; y: number}) | null;
};

function layoutSide(
  items: {item: Controller3DCallout; ax: number; ay: number}[],
  side: 'left' | 'right',
  width: number,
  height: number,
): PlacedCallout[] {
  if (!items.length) return [];
  const sorted = [...items].sort((a, b) => a.ay - b.ay).slice(0, 6);
  const gap = 33;
  const minY = 22;
  const maxY = Math.max(minY, height - 22);
  const ys = sorted.map(entry => Math.max(minY, Math.min(maxY, entry.ay)));
  for (let i = 1; i < ys.length; i++) {
    if (ys[i] < ys[i - 1] + gap) ys[i] = ys[i - 1] + gap;
  }
  if (ys[ys.length - 1] > maxY) {
    ys[ys.length - 1] = maxY;
    for (let i = ys.length - 2; i >= 0; i--) {
      if (ys[i] > ys[i + 1] - gap) ys[i] = ys[i + 1] - gap;
    }
  }
  const edgePad = 6;
  return sorted.map((entry, idx) => {
    const px = side === 'left' ? edgePad : width - edgePad;
    const py = Math.max(minY, Math.min(maxY, ys[idx]));
    const elbowX = side === 'left' ? Math.min(entry.ax - 12, px + 146) : Math.max(entry.ax + 12, px - 146);
    return {
      ...entry.item,
      side,
      ax: entry.ax,
      ay: entry.ay,
      px,
      py,
      elbowX,
    };
  });
}

export default function Controller3D({
  device,
  modelId,
  status,
  pose,
  onUnavailable,
  className,
  selectedControl,
  hoveredControl,
  motionControls,
  boundControls,
  controlKinds,
  callouts,
  showCallouts = false,
  hoverTooltip,
  interactiveOrbit = false,
  orbitResetToken = 0,
  onOrbitChange,
  onSelectControl,
  onHoverControl,
}: {
  device?: OverlayDevice | null;
  modelId?: ControllerModelId;
  status?: OverlayStatus;
  pose: Quaternion;
  onUnavailable: (reason: ControllerPreviewFailure) => void;
  className?: string;
  selectedControl?: string | null;
  hoveredControl?: string | null;
  motionControls?: ReadonlySet<string>;
  boundControls?: ReadonlySet<string>;
  controlKinds?: ReadonlyMap<string, MappingKind>;
  callouts?: readonly Controller3DCallout[];
  showCallouts?: boolean;
  hoverTooltip?: Controller3DHoverTooltip | null;
  interactiveOrbit?: boolean;
  orbitResetToken?: number;
  onOrbitChange?: (rotated: boolean) => void;
  onSelectControl?: (control: string) => void;
  onHoverControl?: (control: string | null) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const resolvedModel: ControllerModelId = modelId ?? (device ? controllerModel(device) : 'dualSense');
  const url = models[resolvedModel];

  const orbitAngles = useRef({yaw: 0, pitch: 0});
  const latest = useRef({
    status,
    pose,
    selectedControl,
    hoveredControl,
    motionControls,
    boundControls,
    controlKinds,
    callouts,
    showCallouts,
    hoverTooltip,
    onSelectControl,
    onHoverControl,
    onOrbitChange,
  });
  const update = useRef<() => void>();
  const [loading, setLoading] = useState(true);
  const [overlay, setOverlay] = useState<OverlaySnapshot | null>(null);
  const lastOverlaySig = useRef('');

  useEffect(() => {
    latest.current = {
      status,
      pose,
      selectedControl,
      hoveredControl,
      motionControls,
      boundControls,
      controlKinds,
      callouts,
      showCallouts,
      hoverTooltip,
      onSelectControl,
      onHoverControl,
      onOrbitChange,
    };
    update.current?.();
  }, [
    status,
    pose,
    selectedControl,
    hoveredControl,
    motionControls,
    boundControls,
    controlKinds,
    callouts,
    showCallouts,
    hoverTooltip,
    onSelectControl,
    onHoverControl,
    onOrbitChange,
  ]);

  useEffect(() => {
    orbitAngles.current = {yaw: 0, pitch: 0};
    latest.current.onOrbitChange?.(false);
    update.current?.();
  }, [orbitResetToken, url]);

  useEffect(() => {
    const mount = container.current;
    if (!mount) return;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({antialias: true, alpha: true, powerPreference: 'low-power'});
    } catch {
      onUnavailable('graphics');
      return;
    }
    setLoading(true);
    setOverlay(null);
    lastOverlaySig.current = '';
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.setAttribute('aria-hidden', 'true');
    mount.appendChild(renderer.domElement);

    const scene = new Scene();
    const assembly = new Group();
    const camera = new PerspectiveCamera(40, 1, 0.01, 100);

    const keyLight = new DirectionalLight(0xffffff, 2.55);
    keyLight.position.set(-2.8, 5.4, 4.2);
    const fillLight = new DirectionalLight(0xdbeafe, 1.15);
    fillLight.position.set(3.6, 2.2, 3.0);
    const rimLight = new DirectionalLight(0xffffff, 1.05);
    rimLight.position.set(0, 3.8, -4.5);
    scene.add(assembly, new HemisphereLight(0xffffff, 0x6b7a94, 2.0), keyLight, fillLight, rimLight);

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const target = new Quaternion();
    const orbitQuat = new Quaternion();
    const orbitEuler = new Euler(0, 0, 0, 'YXZ');
    const raycaster = new Raycaster();
    const ndc = new Vector2();
    const originVec = new Vector3(0, 0, 0);

    let model: Object3D | undefined;
    let parts: Part[] = [];
    const meshToControl = new Map<Mesh, string>();
    const touchMarkerMeshes = new Set<Object3D>();
    let internalHovered: string | null = null;
    let radius = 1;
    let frame = 0;
    let lastFrame = 0;
    let disposed = false;

    const schedule = () => {
      if (model && !frame && !document.hidden && !disposed) frame = requestAnimationFrame(render);
    };

    function syncProjectedOverlay() {
      const cur = latest.current;
      const wantCallouts = !!cur.showCallouts && !!cur.callouts?.length;
      const wantBubble = !!cur.hoverTooltip;
      if (!model || (!wantCallouts && !wantBubble)) {
        if (lastOverlaySig.current !== '') {
          lastOverlaySig.current = '';
          setOverlay(null);
        }
        return;
      }
      const width = mount?.clientWidth ?? 0;
      const height = mount?.clientHeight ?? 0;
      if (!width || !height) return;
      assembly.updateMatrixWorld(true);
      const anchors = projectPartAnchors(parts, originVec, radius, camera, width, height);

      const leftRaw: {item: Controller3DCallout; ax: number; ay: number}[] = [];
      const rightRaw: {item: Controller3DCallout; ax: number; ay: number}[] = [];
      if (wantCallouts && cur.callouts) {
        for (const item of cur.callouts) {
          const anchor = anchors.get(item.control);
          if (!anchor || !anchor.facing) continue;
          if (anchor.x < width * 0.5) leftRaw.push({item, ax: anchor.x, ay: anchor.y});
          else rightRaw.push({item, ax: anchor.x, ay: anchor.y});
        }
      }
      const placed = [
        ...layoutSide(leftRaw, 'left', width, height),
        ...layoutSide(rightRaw, 'right', width, height),
      ];

      let bubble: OverlaySnapshot['bubble'] = null;
      if (wantBubble && cur.hoverTooltip) {
        const anchor = anchors.get(cur.hoverTooltip.control);
        if (anchor) {
          bubble = {
            ...cur.hoverTooltip,
            x: Math.max(96, Math.min(width - 96, anchor.x)),
            y: Math.max(54, Math.min(height - 16, anchor.y)),
          };
        }
      }

      const sig =
        `${width}x${height}|` +
        placed.map(p => `${p.control}:${p.kind}:${p.label}:${Math.round(p.ax / 2)},${Math.round(p.ay / 2)},${Math.round(p.py / 2)}`).join(';') +
        '|' +
        (bubble ? `${bubble.control}:${bubble.title}:${bubble.detail}:${Math.round(bubble.x / 2)},${Math.round(bubble.y / 2)}` : '');

      if (sig !== lastOverlaySig.current) {
        lastOverlaySig.current = sig;
        setOverlay({width, height, callouts: placed, bubble});
      }
    }

    function render(now: number) {
      frame = 0;
      const elapsed = Math.min(32, Math.max(8, now - lastFrame));
      const amount = reduceMotion.matches ? 1 : 1 - Math.exp(-elapsed / 35);
      lastFrame = now;
      assembly.quaternion.slerp(target, amount);
      const moving = assembly.quaternion.angleTo(target) > 0.001;
      if (!moving) assembly.quaternion.copy(target);
      renderer.render(scene, camera);
      syncProjectedOverlay();
      if (moving) schedule();
    }

    const resize = () => {
      const {clientWidth: width, clientHeight: height} = mount;
      if (!width || !height) return;
      camera.aspect = width / height;
      const halfFov = (camera.fov * Math.PI) / 360;
      const limit = Math.min(halfFov, Math.atan(Math.tan(halfFov) * camera.aspect));
      const distance = (radius / Math.sin(limit)) * 0.88;
      camera.position.set(0, distance * Math.sin(0.88), distance * Math.cos(0.88));
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      schedule();
    };

    const graphicsUnavailable = () => {
      if (!disposed) onUnavailable('graphics');
    };
    const modelUnavailable = () => {
      if (!disposed) onUnavailable('model');
    };

    const observer = new ResizeObserver(resize);
    observer.observe(mount);
    const accent = new Color();
    const coral = new Color();
    const violet = new Color(0x7c3aed);
    const syncTheme = () => {
      const cs = getComputedStyle(document.documentElement);
      accent.set(cs.getPropertyValue('--accent').trim() || '#2563eb');
      coral.set(cs.getPropertyValue('--motion-coral').trim() || '#f2542d');
      update.current?.();
    };
    syncTheme();
    const themeObserver = new MutationObserver(syncTheme);
    themeObserver.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
    renderer.domElement.addEventListener('webglcontextlost', graphicsUnavailable);
    document.addEventListener('visibilitychange', schedule);

    update.current = () => {
      const cur = latest.current;
      orbitEuler.set(orbitAngles.current.pitch, orbitAngles.current.yaw, 0, 'YXZ');
      orbitQuat.setFromEuler(orbitEuler);
      target.copy(cur.pose).premultiply(orbitQuat);

      const hasHighlightProps =
        cur.selectedControl !== undefined ||
        cur.hoveredControl !== undefined ||
        internalHovered !== null ||
        cur.motionControls !== undefined ||
        cur.boundControls !== undefined ||
        cur.controlKinds !== undefined;

      const highlights: PartHighlights | undefined = hasHighlightProps
        ? {
            selected: cur.selectedControl,
            hovered: internalHovered ?? cur.hoveredControl,
            motion: cur.motionControls,
            bound: cur.boundControls,
            kinds: cur.controlKinds,
            coral,
            violet,
          }
        : undefined;

      updateParts(parts, accent, cur.status, highlights);
      schedule();
    };

    let pointerDown: {id: number; x: number; y: number; yaw: number; pitch: number; dragged: boolean} | null = null;

    function pickControl(clientX: number, clientY: number): string | null {
      if (!model) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      assembly.updateMatrixWorld(true);
      raycaster.setFromCamera(ndc, camera);
      const allHits = raycaster.intersectObject(model, true);
      for (const hit of allHits) {
        if (!(hit.object instanceof Mesh) || !hit.object.visible) continue;
        if (touchMarkerMeshes.has(hit.object)) continue;
        return meshToControl.get(hit.object) ?? null;
      }
      return null;
    }

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (!interactiveOrbit && !latest.current.onSelectControl) return;
      pointerDown = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        yaw: orbitAngles.current.yaw,
        pitch: orbitAngles.current.pitch,
        dragged: false,
      };
      if (interactiveOrbit) {
        try {
          renderer.domElement.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic pointer events without capture support.
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (pointerDown && e.pointerId === pointerDown.id && interactiveOrbit) {
        const dx = e.clientX - pointerDown.x;
        const dy = e.clientY - pointerDown.y;
        if (pointerDown.dragged || Math.hypot(dx, dy) > 5) {
          pointerDown.dragged = true;
          orbitAngles.current.yaw = Math.max(-Math.PI, Math.min(Math.PI, pointerDown.yaw + dx * 0.011));
          orbitAngles.current.pitch = Math.max(-1.05, Math.min(0.95, pointerDown.pitch + dy * 0.009));
          const rotated = Math.abs(orbitAngles.current.yaw) > 0.03 || Math.abs(orbitAngles.current.pitch) > 0.03;
          latest.current.onOrbitChange?.(rotated);
          renderer.domElement.style.cursor = 'grabbing';
          update.current?.();
          return;
        }
      }
      if (!latest.current.onSelectControl && !latest.current.onHoverControl) return;
      const hit = pickControl(e.clientX, e.clientY);
      if (hit !== internalHovered) {
        internalHovered = hit;
        latest.current.onHoverControl?.(hit);
        update.current?.();
      }
      renderer.domElement.style.cursor = hit ? 'pointer' : interactiveOrbit ? 'grab' : '';
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!pointerDown || e.pointerId !== pointerDown.id) return;
      const wasDragged = pointerDown.dragged;
      pointerDown = null;
      if (interactiveOrbit) {
        try {
          if (renderer.domElement.hasPointerCapture(e.pointerId)) {
            renderer.domElement.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore
        }
      }
      if (!wasDragged && latest.current.onSelectControl) {
        const hit = pickControl(e.clientX, e.clientY);
        if (hit) latest.current.onSelectControl(hit);
      }
      renderer.domElement.style.cursor = internalHovered ? 'pointer' : interactiveOrbit ? 'grab' : '';
    };

    const onPointerLeave = () => {
      if (internalHovered !== null) {
        internalHovered = null;
        latest.current.onHoverControl?.(null);
        update.current?.();
      }
    };

    const onDoubleClick = (e: MouseEvent) => {
      if (!interactiveOrbit) return;
      const hit = pickControl(e.clientX, e.clientY);
      if (!hit && (Math.abs(orbitAngles.current.yaw) > 0.02 || Math.abs(orbitAngles.current.pitch) > 0.02)) {
        orbitAngles.current = {yaw: 0, pitch: 0};
        latest.current.onOrbitChange?.(false);
        update.current?.();
      }
    };

    const canvas = renderer.domElement;
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('dblclick', onDoubleClick);

    void new GLTFLoader()
      .loadAsync(url)
      .then(({scene: loaded}) => {
        if (disposed) {
          disposeModel(loaded);
          return;
        }
        model = loaded;
        parts = loadParts(model);
        meshToControl.clear();
        touchMarkerMeshes.clear();
        for (const part of parts) {
          if (part.name.startsWith('touch_point')) {
            part.node.traverse(child => touchMarkerMeshes.add(child));
            continue;
          }
          const control = partControlId(part.name, part.node.userData.pad);
          if (!control) continue;
          part.node.traverse(child => {
            if (child instanceof Mesh) {
              meshToControl.set(child, control);
            }
          });
        }
        const center = new Box3().setFromObject(model).getCenter(new Vector3());
        radius = radiusAround(model, center);
        if (!(radius > 0)) {
          modelUnavailable();
          return;
        }
        model.position.sub(center);
        assembly.quaternion.copy(latest.current.pose);
        assembly.add(model);
        update.current?.();
        resize();
        setLoading(false);
      })
      .catch(modelUnavailable);

    return () => {
      disposed = true;
      update.current = undefined;
      cancelAnimationFrame(frame);
      observer.disconnect();
      themeObserver.disconnect();
      document.removeEventListener('visibilitychange', schedule);
      canvas.removeEventListener('webglcontextlost', graphicsUnavailable);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('dblclick', onDoubleClick);
      if (model) disposeModel(model);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [url, onUnavailable, interactiveOrbit]);

  return (
    <div
      ref={container}
      className={[styles.modelViewport, className].filter(Boolean).join(' ')}
      role="img"
      aria-label="三维手柄预览"
    >
      {loading && <span className={styles.modelLoading}>正在载入三维手柄…</span>}
      {!loading && overlay && (
        <div className={overlayStyles.calloutLayer}>
          {overlay.callouts.length > 0 && (
            <>
              <svg className={overlayStyles.leaderSvg} viewBox={`0 0 ${overlay.width} ${overlay.height}`} aria-hidden="true">
                {overlay.callouts.map(item => {
                  const active =
                    item.control === selectedControl || item.control === hoveredControl;
                  const pillEdgeX = item.side === 'left' ? item.px + 132 : item.px - 132;
                  return (
                    <g key={item.control}>
                      <polyline
                        className={overlayStyles.leaderLine}
                        data-kind={item.kind}
                        data-active={active || undefined}
                        points={`${item.ax},${item.ay} ${item.elbowX},${item.py} ${pillEdgeX},${item.py}`}
                      />
                      <circle
                        className={overlayStyles.anchorDot}
                        data-kind={item.kind}
                        cx={item.ax}
                        cy={item.ay}
                        r={active ? 4.2 : 3.2}
                      />
                    </g>
                  );
                })}
              </svg>
              {overlay.callouts.map(item => {
                const active =
                  item.control === selectedControl || item.control === hoveredControl;
                return (
                  <button
                    key={item.control}
                    type="button"
                    className={overlayStyles.calloutPill}
                    data-side={item.side}
                    data-kind={item.kind}
                    data-active={active || undefined}
                    style={{left: item.px, top: item.py}}
                    onMouseEnter={() => onHoverControl?.(item.control)}
                    onMouseLeave={() => onHoverControl?.(null)}
                    onClick={() => onSelectControl?.(item.control)}
                  >
                    <span className={overlayStyles.calloutBadge} translate="no">
                      {item.badge}
                    </span>
                    <span className={overlayStyles.calloutLabel} translate="no">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </>
          )}

          {overlay.bubble && (
            <div
              className={overlayStyles.hoverBubble}
              data-kind={overlay.bubble.kind}
              style={{left: overlay.bubble.x, top: overlay.bubble.y}}
              role="status"
            >
              <span className={overlayStyles.bubbleBadge} translate="no">
                {overlay.bubble.badge}
              </span>
              <span className={overlayStyles.bubbleText}>
                <strong translate="no">{overlay.bubble.title}</strong>
                <small translate="no">{overlay.bubble.detail}</small>
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

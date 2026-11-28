import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { Ref, PointerEvent as ReactPointerEvent } from 'react';
import { bounds, edges, fit, removeItems, uid, world, zoomAt } from './model';
import type { Board, Camera, Caption, Figure, Ink, Item, MindMap, Point, ShapeKind, Tool } from './model';
import { checkImageCapacity } from './archive';
import { imageAsset, Scene } from './scene';
import { useSelectionClipboard } from './use-selection-clipboard';

export const shapeNames: Record<ShapeKind, string> = {
  process: 'Processo',
  decision: 'Decisão',
  terminal: 'Início / fim',
};
export type Brush = { color: string; width: number; size: number; shape: ShapeKind };
export type CanvasActions = {
  finish(): void;
  cancel(): void;
  hasPending(): boolean;
  snapshot(): Board;
  fit(): void;
  zoom(factor: number): void;
  images(files: File[]): Promise<void>;
  edit(): void;
  focusTopic(mapId: string, topicId: string): void;
};
type Props = {
  board: Board;
  current: () => Board;
  change: (b: Board) => void;
  onPendingChange: (pending: boolean) => void;
  onEditActivity: () => void;
  camera: Camera;
  onCamera: (v: Camera) => void;
  tool: Tool;
  setTool: (v: Tool) => void;
  brush: Brush;
  selected: string | null;
  topicId?: string;
  select: (v: string | null, topicId?: string) => void;
  onCreateMap: (at: Point) => void;
  onRenameTopic: (map: MindMap, topicId: string) => void;
  present: boolean;
  notice: (s: string) => void;
  api: Ref<CanvasActions>;
};
type Gesture =
  | { type: 'pan'; id: number; at: Point; cam: Camera }
  | { type: 'pinch'; at: Point; distance: number; cam: Camera }
  | { type: 'ink'; id: number; item: Ink }
  | {
      type: 'move' | 'resize';
      id: number;
      start: Point;
      original: Exclude<Item, { kind: 'edge' }>;
      item: Exclude<Item, { kind: 'edge' }>;
    }
  | { type: 'erase'; id: number; ids: Set<string> };
type Edit = { item: Caption | Figure; value: string; fresh: boolean };
function gestureChanged(g: Gesture | null): boolean {
  if (g?.type === 'erase') return g.ids.size > 0;
  if (g?.type === 'move' || g?.type === 'resize') return g.item !== g.original;
  return g?.type === 'ink';
}
function textChanged(edit: Edit | null): boolean {
  if (!edit) return false;
  if (edit.fresh) return !!edit.value.trim();
  const original = edit.item.kind === 'text' ? edit.item.text : edit.item.label;
  return edit.value !== original && edit.value.trimEnd() !== original;
}
export function BoardCanvas(p: Props) {
  const host = useRef<HTMLDivElement>(null),
    area = useRef<SVGSVGElement>(null);
  const pasteTarget = useRef<HTMLTextAreaElement>(null);
  const [view, setView] = useState({ w: 1000, h: 600 });
  const gesture = useRef<Gesture | null>(null),
    touches = useRef(new Map<number, Point>());
  const space = useRef(false),
    [moving, setMoving] = useState(false);
  const [draft, setDraftState] = useState<Board | null>(null),
    [source, setSource] = useState<string | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null),
    editRef = useRef<Edit | null>(null);
  const pending = draft !== null || textChanged(edit);
  useLayoutEffect(() => {
    p.onPendingChange(pending);
  }, [p.onPendingChange, pending]);
  const field = useRef<HTMLTextAreaElement>(null),
    pointer = useRef<Point | null>(null);
  const editingId = edit?.item.id;
  useLayoutEffect(() => {
    const session = editRef.current;
    if (!session || !field.current) return;
    field.current.focus({ preventScroll: true });
    if (!session.fresh) field.current.select();
  }, [editingId]);
  const camera = useRef(p.camera);
  camera.current = p.camera;
  const setCamera = (v: Camera) => {
    camera.current = v;
    p.onCamera(v);
  };
  const editTo = (v: Edit | null) => {
    const changed = textChanged(v) || textChanged(editRef.current);
    editRef.current = v;
    setEdit(v);
    if (changed) p.onEditActivity();
  };
  function setDraft(value: Board | null) {
    setDraftState(value);
    if (value || draft) p.onEditActivity();
  }
  const local = (client: Point): Point => {
    const r = host.current!.getBoundingClientRect();
    return { x: client.x - r.left, y: client.y - r.top };
  };
  const toWorld = (client: Point) => world(local(client), camera.current, view);
  const clipboard = useSelectionClipboard({
    current: p.current,
    selected: p.selected ? [p.selected] : [],
    change: p.change,
    destination: () => pointer.current ? toWorld(pointer.current) : camera.current,
    blocked: () => p.present || !!gesture.current || !!editRef.current || !!document.querySelector('[aria-modal=true]'),
    select(ids) {
      p.select(ids[0] ?? null);
      p.setTool('select');
    },
    notice: p.notice,
  });
  const atItem = (x: number, y: number) =>
    document.elementFromPoint(x, y)?.closest('[data-item]')?.getAttribute('data-item') ?? null;
  const changeItem = (b: Board, i: Item): Board => ({
    ...b,
    items: b.items.map((v) => (v.id === i.id ? i : v)),
  });
  function withText(b: Board, e: Edit | null): Board {
    if (!e || !textChanged(e)) return b;
    const value = e.value.trimEnd();
    if (e.fresh) return { ...b, items: [...b.items, { ...e.item, text: value } as Caption] };
    const old = b.items.find((i) => i.id === e.item.id);
    if (old?.kind === 'text' && old.text !== value)
      return value.trim() ? changeItem(b, { ...old, text: value }) : removeItems(b, new Set([old.id]));
    if (old?.kind === 'shape' && old.label !== value) return changeItem(b, { ...old, label: value });
    return b;
  }
  function finishEdit() {
    const e = editRef.current;
    if (!e) return;
    const b = p.current(), next = withText(b, e);
    editTo(null);
    if (next !== b) {
      p.change(next);
      if (e.fresh) p.select(e.item.id);
    }
  }
  function begin(item: Caption | Figure, fresh = false) {
    editTo({ item, value: item.kind === 'text' ? item.text : item.label, fresh });
    p.select(item.id);
  }
  function resetGesture() {
    gesture.current = null;
    setDraft(null);
    setMoving(false);
  }
  function cancel() {
    touches.current.clear();
    resetGesture();
    editTo(null);
    setSource(null);
  }
  function withGesture(b: Board, g: Gesture | null): Board {
    if (!g || !gestureChanged(g)) return b;
    if (g.type === 'ink') return { ...b, items: [...b.items, g.item] };
    if (g.type === 'erase') return removeItems(b, g.ids);
    if (g.type === 'move' || g.type === 'resize') {
      const item = b.items.find((i) => i.id === g.item.id);
      if (!item || item.kind === 'edge') return b;
      if (g.type === 'move') return changeItem(b, { ...item, x: g.item.x, y: g.item.y });
      if ('w' in item && 'w' in g.item) return changeItem(b, { ...item, w: g.item.w, h: g.item.h });
    }
    return b;
  }
  function finishGesture() {
    if (!gesture.current) return;
    const b = p.current(), next = withGesture(b, gesture.current);
    resetGesture();
    if (next !== b) p.change(next);
  }
  function finish() {
    finishGesture();
    finishEdit();
  }
  function focusTopic(mapId: string, topicId: string, reveal = true) {
    const target = area.current?.querySelector<SVGGElement>(
      `[data-item="${CSS.escape(mapId)}"] [data-topic="${CSS.escape(topicId)}"]`,
    );
    if (!target) return;
    target.focus({ preventScroll: true });
    if (!reveal || !host.current) return;
    const frame = host.current.getBoundingClientRect(), box = target.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    const dx = x < frame.left + 24 || x > frame.right - 24 ? x - frame.left - frame.width / 2 : 0;
    const dy = y < frame.top + 24 || y > frame.bottom - 24 ? y - frame.top - frame.height / 2 : 0;
    if (dx || dy) {
      const cam = camera.current;
      setCamera({ ...cam, x: cam.x + dx / cam.zoom, y: cam.y + dy / cam.zoom });
    }
  }
  async function insertImages(files: File[], point?: Point) {
    if (!files.length || p.present) return;
    finish();
    const at = point ?? { x: camera.current.x, y: camera.current.y };
    const maxW = Math.min(560, view.w * 0.58) / camera.current.zoom,
      maxH = Math.min(420, view.h * 0.55) / camera.current.zoom;
    try {
      const additionalBytes = files.reduce((total, f) => total + f.size, 0);
      const before = p.current();
      checkImageCapacity(before, additionalBytes);
      const images = await Promise.all(files.map(imageAsset));
      if (!host.current) return;
      const b = p.current(),
        assets = { ...b.assets },
        items = [...b.items];
      if (b !== before) checkImageCapacity(b, additionalBytes);
      let last = '';
      images.forEach(({ asset, w, h }, idx) => {
        const key = uid(),
          scale = Math.min(1, maxW / w, maxH / h);
        assets[key] = asset;
        last = uid();
        const width = w * scale,
          height = h * scale,
          offset = (idx * 24) / camera.current.zoom;
        items.push({
          kind: 'image',
          id: last,
          asset: key,
          alt: files[idx].name.slice(0, 1024),
          w: width,
          h: height,
          x: at.x - width / 2 + offset,
          y: at.y - height / 2 + offset,
        });
      });
      p.change({ ...b, items, assets });
      p.setTool('select');
      p.select(last);
    } catch (e) {
      p.notice(e instanceof Error ? e.message : String(e));
    }
  }
  useImperativeHandle(p.api, () => ({
    finish,
    cancel,
    hasPending: () => gestureChanged(gesture.current) || textChanged(editRef.current),
    snapshot: () => withText(withGesture(p.current(), gesture.current), editRef.current),
    fit: () => setCamera(fit(p.current().items, view)),
    zoom: (factor) => setCamera(zoomAt(camera.current, factor, { x: view.w / 2, y: view.h / 2 }, view)),
    images: (files) => insertImages(files),
    focusTopic,
    edit() {
      const i = p.current().items.find((i) => i.id === p.selected);
      if (i?.kind === 'text' || i?.kind === 'shape') begin(i);
    },
  }));
  useLayoutEffect(() => {
    const el = host.current!;
    const resize = () => setView({ w: el.clientWidth, h: el.clientHeight });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setSource(null);
  }, [p.tool]);
  useEffect(() => {
    const el = host.current!;
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('textarea')) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.h : 1;
      if (e.shiftKey) {
        setCamera({
          ...camera.current,
          x: camera.current.x + ((e.deltaY || e.deltaX) * unit) / camera.current.zoom,
        });
      } else {
        const scale = Math.exp(-Math.max(-400, Math.min(400, e.deltaY * unit)) * 0.002);
        setCamera(zoomAt(camera.current, scale, local({ x: e.clientX, y: e.clientY }), view));
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [view, p.onCamera]);
  useEffect(() => {
    const editable = (target: EventTarget | null) =>
      target instanceof Element &&
      !!target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),dialog,[role=dialog]');
    const down = (e: KeyboardEvent) => {
      if (!editable(e.target)) clipboard.keyDown(e);
      // Some desktop webviews deliver a native paste only to an editable element.
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'v' && !e.altKey && !e.defaultPrevented &&
        !p.present &&
        !editable(e.target) &&
        !document.querySelector('[aria-modal=true]')
      ) {
        pasteTarget.current?.focus({ preventScroll: true });
      }
      if (e.code === 'Space' && !editable(e.target) && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        space.current = true;
        setMoving(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        space.current = false;
        setMoving(false);
      }
    };
    const blur = () => {
      space.current = false;
      touches.current.clear();
      resetGesture();
    };
    const paste = (e: ClipboardEvent) => {
      const fromCanvas = e.target === pasteTarget.current;
      if (
        p.present ||
        (!fromCanvas && editable(e.target)) ||
        document.querySelector('[aria-modal=true]')
      )
        return;
      if (fromCanvas) {
        e.preventDefault();
        area.current?.focus({ preventScroll: true });
      }
      if (clipboard.pasteText(e.clipboardData?.getData('text/plain') ?? '')) {
        e.preventDefault();
        return;
      }
      const items = Array.from(e.clipboardData?.items ?? [])
        .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
        .map((i) => i.getAsFile())
        .filter((f): f is File => !!f);
      const files = items.length
        ? items
        : Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
      if (files.length) {
        e.preventDefault();
        void insertImages(files, pointer.current ? toWorld(pointer.current) : undefined);
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      window.removeEventListener('paste', paste);
    };
  });
  function erase(id: string | null, ids: Set<string>) {
    if (id && !ids.has(id)) {
      ids.add(id);
      setDraft(removeItems(p.current(), ids));
    }
  }
  function pointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    finishEdit();
    area.current?.focus({ preventScroll: true });
    const pos = { x: e.clientX, y: e.clientY },
      w = toWorld(pos),
      b = p.current(),
      node = e.target as Element;
    const id = node.closest('[data-item]')?.getAttribute('data-item') ?? null,
      item = b.items.find((i) => i.id === id);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') touches.current.set(e.pointerId, pos);
    if (touches.current.size >= 2) {
      const [a, b] = [...touches.current.values()];
      setDraft(null);
      setMoving(true);
      gesture.current = {
        type: 'pinch',
        at: local({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }),
        distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        cam: camera.current,
      };
      return;
    }
    if (gesture.current) return;
    if (p.present || space.current || e.button === 1 || p.tool === 'hand') {
      gesture.current = { type: 'pan', id: e.pointerId, at: pos, cam: camera.current };
      setMoving(true);
      return;
    }
    if (node.hasAttribute('data-resize') && p.selected) {
      const selected = b.items.find((i) => i.id === p.selected);
      if (selected?.kind === 'image' || selected?.kind === 'shape') {
        gesture.current = {
          type: 'resize',
          id: e.pointerId,
          start: w,
          original: selected,
          item: selected,
        };
        return;
      }
    }
    if (p.tool === 'select') {
      const topicId = item?.kind === 'mind-map'
        ? node.closest('[data-topic]')?.getAttribute('data-topic') ?? item.rootId
        : undefined;
      p.select(id, topicId);
      if (id && topicId) focusTopic(id, topicId, false);
      if (item && item.kind !== 'edge')
        gesture.current = { type: 'move', id: e.pointerId, start: w, original: item, item };
      else if (!id) {
        gesture.current = { type: 'pan', id: e.pointerId, at: pos, cam: camera.current };
        setMoving(true);
      }
      return;
    }
    if (p.tool === 'pen' || p.tool === 'marker') {
      const marker = p.tool === 'marker',
        ink: Ink = {
          id: uid(),
          kind: 'ink',
          ...w,
          points: [{ x: 0, y: 0 }],
          width: p.brush.width * (marker ? 4 : 1),
          color: p.brush.color,
          marker,
        };
      p.select(null);
      gesture.current = { type: 'ink', id: e.pointerId, item: ink };
      setDraft({ ...b, items: [...b.items, ink] });
      return;
    }
    if (p.tool === 'eraser') {
      const ids = new Set<string>();
      gesture.current = { type: 'erase', id: e.pointerId, ids };
      erase(id, ids);
      p.select(null);
      return;
    }
    if (p.tool === 'text') {
      begin({ kind: 'text', id: uid(), ...w, color: p.brush.color, size: p.brush.size, text: '' }, true);
      return;
    }
    if (p.tool === 'mind-map') {
      p.onCreateMap(w);
      return;
    }
    if (p.tool === 'shape') {
      const h = p.brush.shape === 'decision' ? 112 : 78,
        wid = 172;
      const shape: Figure = {
        id: uid(),
        kind: 'shape',
        shape: p.brush.shape,
        label: shapeNames[p.brush.shape],
        color: p.brush.color,
        x: w.x - wid / 2,
        y: w.y - h / 2,
        w: wid,
        h,
      };
      p.change({ ...b, items: [...b.items, shape] });
      p.select(shape.id);
      p.setTool('select');
      return;
    }
    if (p.tool === 'connect' && item?.kind === 'shape') {
      if (!source) {
        setSource(item.id);
        return;
      }
      if (
        source !== item.id &&
        b.items.some((i) => i.id === source) &&
        !b.items.some((i) => i.kind === 'edge' && i.from === source && i.to === item.id)
      ) {
        const line: Item = { id: uid(), kind: 'edge', from: source, to: item.id, color: p.brush.color };
        p.change({ ...b, items: [...b.items, line] });
        p.select(line.id);
      }
      setSource(null);
    }
  }
  function pointerMove(e: ReactPointerEvent<SVGSVGElement>) {
    const pos = { x: e.clientX, y: e.clientY };
    pointer.current = pos;
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, pos);
    const g = gesture.current;
    if (!g) return;
    if (g.type === 'pinch') {
      if (touches.current.size < 2) return;
      const [a, b] = [...touches.current.values()],
        mid = local({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const next = zoomAt(g.cam, Math.hypot(a.x - b.x, a.y - b.y) / g.distance, g.at, view);
      setCamera({
        ...next,
        x: next.x - (mid.x - g.at.x) / next.zoom,
        y: next.y - (mid.y - g.at.y) / next.zoom,
      });
      return;
    }
    if (g.id !== e.pointerId) return;
    if (g.type === 'pan') {
      setCamera({
        ...g.cam,
        x: g.cam.x - (pos.x - g.at.x) / g.cam.zoom,
        y: g.cam.y - (pos.y - g.at.y) / g.cam.zoom,
      });
      return;
    }
    const b = p.current(),
      w = toWorld(pos);
    if (g.type === 'ink') {
      const samples = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const point of samples.length ? samples : [e.nativeEvent]) {
        const v = toWorld({ x: point.clientX, y: point.clientY }),
          q = { x: v.x - g.item.x, y: v.y - g.item.y };
        const last = g.item.points[g.item.points.length - 1];
        if (Math.hypot(q.x - last.x, q.y - last.y) * camera.current.zoom >= 0.7) g.item.points.push(q);
      }
      setDraft({ ...b, items: [...b.items, { ...g.item }] });
      return;
    }
    if (g.type === 'erase') {
      erase(atItem(pos.x, pos.y), g.ids);
      return;
    }
    const i = g.original,
      dx = w.x - g.start.x,
      dy = w.y - g.start.y;
    if (dx === 0 && dy === 0) g.item = i;
    else if (g.type === 'move') g.item = { ...i, x: i.x + dx, y: i.y + dy };
    else if (i.kind === 'image' || i.kind === 'shape') {
      const width = Math.max(20, i.w + dx);
      const height = i.kind === 'image'
        ? (width === i.w ? i.h : (i.h * width) / i.w)
        : Math.max(20, i.h + dy);
      g.item = width === i.w && height === i.h ? i : { ...i, w: width, h: height };
    }
    setDraft(g.item === i ? null : changeItem(b, g.item));
  }
  function pointerUp(e: ReactPointerEvent<SVGSVGElement>, cancelled = false) {
    const wasTouch = touches.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g || (g.type === 'pinch' ? !wasTouch : g.id !== e.pointerId)) return;
    if (cancelled) resetGesture();
    else finishGesture();
  }
  const shown = draft ?? p.board,
    selected = shown.items.find((i) => i.id === (source ?? p.selected));
  const box =
    !p.present && selected && (p.tool === 'select' || source)
      ? bounds(selected, edges(shown))
      : undefined;
  const z = p.camera.zoom,
    tx = view.w / 2 - p.camera.x * z,
    ty = view.h / 2 - p.camera.y * z;
  let spacing = 24 * z;
  while (spacing < 13) spacing *= 2;
  while (spacing > 36) spacing /= 2;
  const line = edit?.item;
  const textSize = line?.kind === 'text' ? line.size : 18;
  return (
    <div
      ref={host}
      className={'board-surface cursor-' + (moving ? 'moving' : p.present ? 'hand' : p.tool)}
      onDragOver={(e) => {
        if (!p.present && e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!p.present) {
          e.preventDefault();
          void insertImages([...e.dataTransfer.files], toWorld({ x: e.clientX, y: e.clientY }));
        }
      }}
    >
      <span id="mind-map-keyboard-help" className="visually-hidden">
        Setas percorrem tópicos. Tab cria um filho. Enter cria um irmão, e Shift mais Enter cria acima.
        F2 renomeia o tópico. Escape volta às ferramentas.
      </span>
      <svg
        ref={area}
        data-testid="canvas"
        className="drawing"
        role="application"
        aria-label="Quadro branco infinito"
        tabIndex={0}
        onFocus={(e) => {
          if (p.present || !(e.target instanceof SVGElement)) return;
          const topicId = e.target.getAttribute('data-topic');
          const mapId = e.target.closest('[data-kind="mind-map"]')?.getAttribute('data-item');
          if (topicId && mapId) {
            p.select(mapId, topicId);
            if (p.tool !== 'select') p.setTool('select');
          }
        }}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={(e) => pointerUp(e)}
        onPointerCancel={(e) => pointerUp(e, true)}
        onLostPointerCapture={(e) => pointerUp(e, true)}
        onPointerLeave={() => {
          pointer.current = null;
        }}
        onDoubleClick={(e) => {
          if (p.present || p.tool !== 'select') return;
          const hit = document.elementFromPoint(e.clientX, e.clientY);
          const id = hit?.closest('[data-item]')?.getAttribute('data-item');
          const i = p.current().items.find((i) => i.id === id);
          if (i?.kind === 'text' || i?.kind === 'shape') begin(i);
          if (i?.kind === 'mind-map') {
            const topicId = hit?.closest('[data-topic]')?.getAttribute('data-topic') ?? i.rootId;
            p.onRenameTopic(i, topicId);
          }
        }}
      >
        {shown.grid && (
          <>
            <defs>
              <pattern
                id="dots"
                x={tx % spacing}
                y={ty % spacing}
                width={spacing}
                height={spacing}
                patternUnits="userSpaceOnUse"
              >
                <circle cx="1.5" cy="1.5" r="1" fill="#d5d7de" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#dots)" />
          </>
        )}
        <g transform={`translate(${tx} ${ty}) scale(${z})`}>
          <Scene
            board={shown}
            interactive={!p.present}
            focusedTopic={
              !p.present && p.tool === 'select' && p.selected && p.topicId
                ? { mapId: p.selected, topicId: p.topicId }
                : undefined
            }
          />
          {box && (
            <g>
              <rect
                x={box.x - 5 / z}
                y={box.y - 5 / z}
                width={box.w + 10 / z}
                height={box.h + 10 / z}
                rx={3 / z}
                fill="none"
                stroke="#5766df"
                strokeWidth={1.5 / z}
                strokeDasharray={`${5 / z} ${4 / z}`}
                pointerEvents="none"
              />
              {!source && (selected?.kind === 'image' || selected?.kind === 'shape') && (
                <rect
                  data-resize="true"
                  aria-label="Redimensionar"
                  x={box.x + box.w - 2 / z}
                  y={box.y + box.h - 2 / z}
                  width={12 / z}
                  height={12 / z}
                  rx={2 / z}
                  fill="white"
                  stroke="#394ad0"
                  strokeWidth={2 / z}
                  style={{ cursor: 'nwse-resize' }}
                />
              )}
            </g>
          )}
        </g>
      </svg>
      <textarea
        ref={pasteTarget}
        className="paste-target"
        tabIndex={-1}
        aria-label="Receber imagem da área de transferência"
      />
      {edit && line && (
        <textarea
          ref={field}
          aria-label={line.kind === 'text' ? 'Texto no quadro' : 'Rótulo da forma'}
          className="inline-text"
          style={{
            left: tx + line.x * z,
            top: ty + line.y * z,
            fontSize: Math.max(12, textSize * z),
            width: Math.min(view.w * 0.8, Math.max(150, (line.kind === 'shape' ? line.w : 260) * z)),
            minHeight: Math.max(
              38,
              Math.min(280, (edit.value.split('\n').length + 1) * textSize * z * 1.25),
            ),
          }}
          maxLength={line.kind === 'shape' ? 2000 : 20000}
          placeholder="Escreva aqui…"
          value={edit.value}
          onChange={(e) => editTo({ ...edit, value: e.target.value })}
          onBlur={finishEdit}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              editTo(null);
              area.current?.focus();
            }
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              finishEdit();
              area.current?.focus();
            }
          }}
        />
      )}
      {p.tool === 'connect' && !p.present && (
        <div className="connection-hint">
          {source ? 'Clique na forma de destino' : 'Clique na forma de origem'}
        </div>
      )}
    </div>
  );
}

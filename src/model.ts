export type Point = { x: number; y: number };
export type Camera = Point & { zoom: number };
export type Bounds = Point & { w: number; h: number };
export type ShapeKind = 'process' | 'decision' | 'terminal';
export type Tool = 'select' | 'hand' | 'pen' | 'marker' | 'eraser' | 'text' | 'shape' | 'connect' | 'mind-map';
export type Ink = Point & {
  id: string;
  kind: 'ink';
  color: string;
  width: number;
  marker: boolean;
  points: Point[];
};
export type Caption = Point & { id: string; kind: 'text'; text: string; color: string; size: number };
export type Figure = Bounds & {
  id: string;
  kind: 'shape';
  shape: ShapeKind;
  label: string;
  color: string;
};
export type Picture = Bounds & { id: string; kind: 'image'; asset: string; alt: string };
export type Edge = { id: string; kind: 'edge'; from: string; to: string; color: string };
export type MindMapTopic = { id: string; parentId: string | null; label: string };
export type MindMap = Point & {
  id: string;
  kind: 'mind-map';
  rootId: string;
  topics: MindMapTopic[];
};
export type Item = Ink | Caption | Figure | Picture | Edge | MindMap;
export type Asset = { mime: string; bytes: Uint8Array<ArrayBuffer> };
export type Board = {
  title: string;
  id: string;
  created: string;
  grid: boolean;
  items: Item[];
  assets: Record<string, Asset>;
};
export type BoardDocument = { board: Board; camera: Camera };
export const initialCamera: Camera = { x: 0, y: 0, zoom: 1 };
export const defaultGrid = true;
export const colors = [
  ['Grafite', '#26334b'],
  ['Índigo', '#394ad0'],
  ['Azul', '#2882b8'],
  ['Verde', '#208267'],
  ['Âmbar', '#bd721f'],
  ['Coral', '#d95647'],
  ['Rosa', '#bf4782'],
  ['Violeta', '#815bc0'],
] as const;
export const uid = () => crypto.randomUUID();
export const MAX_MIND_MAP_TOPICS = 500;
export const MAX_MIND_MAP_LABEL = 72;

export function createMindMap(at: Point, label: string): MindMap {
  const rootId = uid();
  return { ...at, kind: 'mind-map', id: uid(), rootId, topics: [{ id: rootId, parentId: null, label }] };
}
export function mindMapChildren({ topics }: Pick<MindMap, 'topics'>): Map<string, MindMapTopic[]> {
  const byParent = new Map<string, MindMapTopic[]>();
  for (const topic of topics) {
    if (topic.parentId === null) continue;
    const siblings = byParent.get(topic.parentId);
    if (siblings) siblings.push(topic);
    else byParent.set(topic.parentId, [topic]);
  }
  return byParent;
}
export function appendMindMapTopic(map: MindMap, topic: MindMapTopic): MindMap {
  if (
    !topic.label.trim() || topic.label.length > MAX_MIND_MAP_LABEL ||
    map.topics.length >= MAX_MIND_MAP_TOPICS ||
    !map.topics.some((existing) => existing.id === topic.parentId) ||
    map.topics.some((existing) => existing.id === topic.id)
  ) return map;
  return { ...map, topics: [...map.topics, topic] };
}
export function insertMindMapSibling(
  map: MindMap, referenceId: string, topic: Pick<MindMapTopic, 'id' | 'label'>, placement: 'above' | 'below',
): MindMap {
  const index = map.topics.findIndex((existing) => existing.id === referenceId);
  if (index < 0) return map;
  const reference = map.topics[index];
  const next = { ...topic, parentId: reference.parentId ?? map.rootId };
  const inserted = appendMindMapTopic(map, next);
  if (inserted === map || reference.parentId === null) return inserted;
  const at = placement === 'above' ? index : index + 1;
  return { ...map, topics: [...map.topics.slice(0, at), next, ...map.topics.slice(at)] };
}
export function renameMindMapTopic(map: MindMap, id: string, label: string): MindMap {
  const topic = map.topics.find((topic) => topic.id === id);
  if (!topic || topic.label === label || !label.trim() || label.length > MAX_MIND_MAP_LABEL) return map;
  return { ...map, topics: map.topics.map((topic) => topic.id === id ? { ...topic, label } : topic) };
}

const topicSize = { w: 192, h: 66 };
const columnSpacing = topicSize.w + 70;
const rowSpacing = topicSize.h + 23;
export type MindMapNode = Bounds & { topic: MindMapTopic; level: number };
export function layoutMindMap(map: MindMap) {
  const children = mindMapChildren(map);
  const root = map.topics.find((topic) => topic.id === map.rootId)!;
  const ordered: { topic: MindMapTopic; depth: number }[] = [];
  const stack = [{ topic: root, depth: 0 }];
  const centers = new Map<string, number>();
  let leaves = 0, maxDepth = 0;
  while (stack.length) {
    const entry = stack.pop()!;
    ordered.push(entry);
    maxDepth = Math.max(maxDepth, entry.depth);
    const branches = children.get(entry.topic.id);
    if (!branches) centers.set(entry.topic.id, leaves++ * rowSpacing);
    else for (let n = branches.length - 1; n >= 0; n--)
      stack.push({ topic: branches[n], depth: entry.depth + 1 });
  }
  // Assign each parent the midpoint of its first and last child after placing the leaves.
  for (let n = ordered.length - 1; n >= 0; n--) {
    const { topic } = ordered[n];
    const branches = children.get(topic.id);
    if (branches) centers.set(topic.id, (centers.get(branches[0].id)! + centers.get(branches.at(-1)!.id)!) / 2);
  }
  const rootY = centers.get(root.id)!;
  const nodes: MindMapNode[] = ordered.map(({ topic, depth }) => ({
    topic,
    level: depth + 1,
    x: depth * columnSpacing - topicSize.w / 2,
    y: centers.get(topic.id)! - rootY - topicSize.h / 2,
    ...topicSize,
  }));
  const byId = new Map(nodes.map((node) => [node.topic.id, node]));
  const links = nodes.flatMap((node) => {
    if (node.topic.parentId === null) return [];
    const parent = byId.get(node.topic.parentId)!;
    const x = parent.x + parent.w, y = parent.y + parent.h / 2;
    const mid = (x + node.x) / 2, endY = node.y + node.h / 2;
    return [{ id: node.topic.id, path: `M${x} ${y}C${mid} ${y} ${mid} ${endY} ${node.x} ${endY}` }];
  });
  const box = {
    x: -topicSize.w / 2, y: -rootY - topicSize.h / 2,
    w: maxDepth * columnSpacing + topicSize.w, h: (leaves - 1) * rowSpacing + topicSize.h,
  };
  return { nodes, links, box };
}

const mindMapDirections = {
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
} as const;
export type MindMapDirection = keyof typeof mindMapDirections;
export function isMindMapDirection(key: string): key is MindMapDirection {
  return Object.hasOwn(mindMapDirections, key);
}
export function findDirectionalMindMapTopic(map: MindMap, id: string, key: MindMapDirection) {
  const { nodes } = layoutMindMap(map);
  const from = nodes.find((node) => node.topic.id === id);
  if (!from) return;
  const origin = center(from), direction = mindMapDirections[key];
  let best: string | undefined, distance = Infinity;
  for (const node of nodes) {
    const to = center(node), dx = to.x - origin.x, dy = to.y - origin.y;
    const forward = dx * direction.x + dy * direction.y;
    const across = dx * direction.y - dy * direction.x;
    if (forward <= 0) continue;
    // Favor the same visual row or column, then use the existing topic order for ties.
    const score = forward ** 2 + 4 * across ** 2;
    if (score < distance) {
      best = node.topic.id;
      distance = score;
    }
  }
  return best;
}

export function blank(title = 'Quadro sem título'): Board {
  return { id: uid(), title, created: new Date().toISOString(), grid: defaultGrid, items: [], assets: {} };
}
export function world(screen: Point, camera: Camera, view: { w: number; h: number }): Point {
  return {
    x: (screen.x - view.w / 2) / camera.zoom + camera.x,
    y: (screen.y - view.h / 2) / camera.zoom + camera.y,
  };
}
export function zoomAt(
  camera: Camera,
  scale: number,
  screen: Point,
  view: { w: number; h: number },
): Camera {
  const zoom = Math.max(0.08, Math.min(12, camera.zoom * scale));
  const at = world(screen, camera, view);
  return { zoom, x: at.x - (screen.x - view.w / 2) / zoom, y: at.y - (screen.y - view.h / 2) / zoom };
}
export function usedImageIds(items: Item[]): Set<string> {
  return new Set(items.filter((i) => i.kind === 'image').map((i) => i.asset));
}
export function removeItems(board: Board, ids: Set<string>): Board {
  const items = board.items.filter(
    (i) => !ids.has(i.id) && !(i.kind === 'edge' && (ids.has(i.from) || ids.has(i.to))),
  );
  if (items.length === board.items.length) return board;
  if (!board.items.some((i) => i.kind === 'image' && ids.has(i.id))) return { ...board, items };
  const used = usedImageIds(items);
  const assets = Object.fromEntries(Object.entries(board.assets).filter(([key]) => used.has(key)));
  return { ...board, items, assets };
}
export function pathData(ink: Ink): string {
  const pts = ink.points;
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y} l 0.01 0`;
  const d = [`M ${pts[0].x} ${pts[0].y}`];
  for (let n = 1; n < pts.length - 1; n++) {
    const a = pts[n],
      b = pts[n + 1];
    d.push(`Q ${a.x} ${a.y} ${(a.x + b.x) / 2} ${(a.y + b.y) / 2}`);
  }
  const last = pts[pts.length - 1];
  d.push(`L ${last.x} ${last.y}`);
  return d.join(' ');
}
const center = (b: Bounds) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
function anchor(figure: Figure, towards: Point): Point {
  const c = center(figure),
    dx = towards.x - c.x,
    dy = towards.y - c.y;
  if (!dx && !dy) return { x: c.x + figure.w / 2, y: c.y };
  const rx = figure.w / 2,
    ry = figure.h / 2;
  let t: number;
  if (figure.shape === 'decision') t = 1 / (Math.abs(dx) / rx + Math.abs(dy) / ry);
  else if (figure.shape === 'terminal') t = 1 / Math.hypot(dx / rx, dy / ry);
  else t = 1 / Math.max(Math.abs(dx) / rx, Math.abs(dy) / ry);
  return { x: c.x + dx * t, y: c.y + dy * t };
}
export function edges(board: Pick<Board, 'items'>): Map<string, [Point, Point]> {
  const shapes = new Map(board.items.filter((i) => i.kind === 'shape').map((i) => [i.id, i]));
  const lines = new Map<string, [Point, Point]>();
  for (const e of board.items)
    if (e.kind === 'edge') {
      const a = shapes.get(e.from),
        b = shapes.get(e.to);
      if (a && b) lines.set(e.id, [anchor(a, center(b)), anchor(b, center(a))]);
    }
  return lines;
}
let measure: CanvasRenderingContext2D | null | undefined;
export function textWidth(value: string, size: number) {
  if (measure === undefined)
    measure = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!measure) return value.length * size * 0.6;
  measure.font = `500 ${size}px Barlow, sans-serif`;
  return measure.measureText(value).width;
}
export function bounds(item: Item, lines?: Map<string, [Point, Point]>): Bounds | undefined {
  if (item.kind === 'edge') {
    const pts = lines?.get(item.id);
    if (!pts) return;
    return {
      x: Math.min(pts[0].x, pts[1].x),
      y: Math.min(pts[0].y, pts[1].y),
      w: Math.abs(pts[1].x - pts[0].x),
      h: Math.abs(pts[1].y - pts[0].y),
    };
  }
  if (item.kind === 'ink') {
    let left = Infinity,
      right = -Infinity,
      top = Infinity,
      bottom = -Infinity;
    for (const p of item.points) {
      left = Math.min(left, p.x);
      right = Math.max(right, p.x);
      top = Math.min(top, p.y);
      bottom = Math.max(bottom, p.y);
    }
    const pad = item.width / 2;
    return {
      x: item.x + left - pad,
      y: item.y + top - pad,
      w: right - left + 2 * pad,
      h: bottom - top + 2 * pad,
    };
  }
  if (item.kind === 'text') {
    const rows = item.text.split('\n');
    const width = rows.reduce((m, l) => Math.max(m, textWidth(l, item.size)), 12);
    return { x: item.x, y: item.y, w: width, h: rows.length * item.size * 1.25 };
  }
  if (item.kind === 'mind-map') {
    const { box } = layoutMindMap(item);
    return { ...box, x: item.x + box.x, y: item.y + box.y };
  }
  return { x: item.x, y: item.y, w: item.w, h: item.h };
}
export function contentBounds(items: Item[]): Bounds | undefined {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const i of items) {
    const b = bounds(i);
    if (b) {
      left = Math.min(left, b.x);
      top = Math.min(top, b.y);
      right = Math.max(right, b.x + b.w);
      bottom = Math.max(bottom, b.y + b.h);
    }
  }
  return Number.isFinite(left) ? { x: left, y: top, w: right - left, h: bottom - top } : undefined;
}
export function fit(items: Item[], view: { w: number; h: number }): Camera {
  const b = contentBounds(items);
  return b
    ? {
        ...center(b),
        zoom: Math.max(
          0.08,
          Math.min(1.5, (view.w * 0.78) / Math.max(1, b.w), (view.h * 0.72) / Math.max(1, b.h)),
        ),
      }
    : { ...initialCamera };
}
export function labelLines(text: string, width: number, size: number): string[] {
  const lines: string[] = [];
  for (const line of text.split('\n')) {
    let current = '';
    for (const word of line.split(/\s+/)) {
      const next = current ? current + ' ' + word : word;
      if (current && textWidth(next, size) > width) {
        lines.push(current);
        current = word;
      } else current = next;
    }
    lines.push(current);
  }
  return lines;
}
export function lesson(): Board {
  const b = blank('Roteiro de aula');
  const figure = (
    shape: ShapeKind,
    label: string,
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
  ): Figure => ({ id: uid(), kind: 'shape', shape, label, x, y, w, h, color });
  const a = figure('terminal', 'Pergunta inicial', -285, -24, 160, 72, '#394ad0');
  const c = figure('process', 'Exploração', -80, -24, 160, 72, '#208267');
  const d = figure('decision', 'Ficou claro?', 125, -39, 160, 102, '#bd721f');
  const f = figure('process', 'Síntese', 130, 125, 150, 62, '#bf4782');
  const edge = (from: Figure, to: Figure): Edge => ({
    id: uid(),
    kind: 'edge',
    from: from.id,
    to: to.id,
    color: '#53617a',
  });
  b.items = [
    { id: uid(), kind: 'text', text: 'Roteiro de aula', size: 46, color: '#26334b', x: -285, y: -150 },
    {
      id: uid(),
      kind: 'ink',
      color: '#394ad0',
      width: 5,
      marker: false,
      x: -282,
      y: -87,
      points: [
        { x: 0, y: 0 },
        { x: 40, y: -3 },
        { x: 102, y: -5 },
        { x: 153, y: -3 },
        { x: 192, y: -5 },
      ],
    },
    a,
    c,
    d,
    f,
    edge(a, c),
    edge(c, d),
    edge(d, f),
    { id: uid(), kind: 'text', text: 'Sim', size: 17, color: '#53617a', x: 216, y: 79 },
    {
      id: uid(),
      kind: 'text',
      text: 'Anote aqui as ideias da turma.',
      size: 19,
      color: '#53617a',
      x: -285,
      y: 126,
    },
  ];
  return b;
}

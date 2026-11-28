import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Asset, Board, Figure, Item, MindMap, Point } from './model';
import { contentBounds, edges, labelLines, layoutMindMap, mindMapChildren, pathData, textWidth } from './model';
import { imageTypes, MAX_IMAGE, validImage } from './archive';

function useImages(assets: Board['assets']) {
  const cache = useRef(new Map<string, { asset: Asset; url: string }>());
  const [urls, setUrls] = useState<Record<string, string>>({});
  useLayoutEffect(() => {
    for (const [key, r] of cache.current)
      if (assets[key] !== r.asset) {
        URL.revokeObjectURL(r.url);
        cache.current.delete(key);
      }
    for (const [key, a] of Object.entries(assets))
      if (!cache.current.has(key))
        cache.current.set(key, {
          asset: a,
          url: URL.createObjectURL(new Blob([a.bytes], { type: a.mime })),
        });
    setUrls(Object.fromEntries([...cache.current].map(([k, r]) => [k, r.url])));
  }, [assets]);
  useEffect(
    () => () => {
      for (const r of cache.current.values()) URL.revokeObjectURL(r.url);
      cache.current.clear();
    },
    [],
  );
  return urls;
}
function figureFill(color: string) {
  const c = [1, 3, 5].map((i) => Math.round(parseInt(color.slice(i, i + 2), 16) * 0.13 + 255 * 0.87));
  return `rgb(${c.join(',')})`;
}
export const shapeText = (i: Figure) =>
  labelLines(i.label, i.w * (i.shape === 'decision' ? 0.65 : 0.85), 18);
const mapInk = '#394ad0';
const mapLink = '#6875bc';
const topicFontSize = 16;
const topicLineHeight = 18;
function topicLines(label: string, width: number) {
  const available = width - 24;
  const lines = labelLines(label, available, topicFontSize).flatMap((line) => {
    if (textWidth(line, topicFontSize) <= available) return [line];
    const parts: string[] = [];
    let part = '';
    for (const character of line) {
      if (part && textWidth(part + character, topicFontSize) > available) {
        parts.push(part);
        part = '';
      }
      part += character;
    }
    return [...parts, part];
  });
  if (lines.length <= 3) return lines;
  const last = Array.from(lines[2]);
  while (textWidth(last.join('') + '…', topicFontSize) > available) last.pop();
  return [lines[0], lines[1], last.join('') + '…'];
}
const topicBaseline = (height: number, lines: number, n: number) =>
  height / 2 + (n - (lines - 1) / 2) * topicLineHeight + 5;

function MindMapGlyph({ map, activeTopic, interactive }: {
  map: MindMap; activeTopic?: string; interactive?: boolean;
}) {
  const { nodes, links } = layoutMindMap(map);
  const children = mindMapChildren(map);
  return (
    <g
      data-item={map.id} data-kind="mind-map" transform={`translate(${map.x} ${map.y})`}
      role={interactive ? 'tree' : undefined}
      aria-label={interactive ? `Mapa mental: ${nodes[0].topic.label}` : undefined}
      aria-describedby={interactive ? 'mind-map-keyboard-help' : undefined}
    >
      {links.map(({ id, path }) => (
        <g key={id} fill="none">
          <path d={path} stroke="transparent" strokeWidth="14" />
          <path d={path} stroke={mapLink} strokeWidth="2.5" />
        </g>
      ))}
      {nodes.map(({ topic, x, y, w, h, level }) => {
        const root = topic.id === map.rootId, active = topic.id === activeTopic;
        const lines = topicLines(topic.label, w);
        const siblings = topic.parentId === null ? undefined : children.get(topic.parentId);
        return (
          <g
            key={topic.id}
            data-topic={topic.id}
            data-topic-active={active || undefined}
            transform={`translate(${x} ${y})`}
            role={interactive ? 'treeitem' : 'img'}
            aria-label={topic.label}
            tabIndex={interactive ? (topic.id === (activeTopic ?? map.rootId) ? 0 : -1) : undefined}
            aria-level={interactive ? level : undefined}
            aria-selected={interactive ? active : undefined}
            aria-posinset={interactive ? (siblings?.indexOf(topic) ?? 0) + 1 : undefined}
            aria-setsize={interactive ? siblings?.length ?? 1 : undefined}
          >
            <title>{topic.label}</title>
            <rect
              width={w} height={h} rx={12}
              fill={root ? mapInk : '#eef0ff'}
              stroke={active ? '#26334b' : mapInk}
              strokeWidth={active ? 3 : 1.5}
            />
            <text
              fill={root ? '#fff' : '#26334b'}
              textAnchor="middle"
              fontSize={topicFontSize}
              fontWeight="600"
              pointerEvents="none"
              aria-hidden="true"
            >
              {lines.map((line, n) => (
                <tspan key={n} x={w / 2} y={topicBaseline(h, lines.length, n)}>{line}</tspan>
              ))}
            </text>
          </g>
        );
      })}
    </g>
  );
}
function arrow(a: Point, b: Point) {
  const theta = Math.atan2(b.y - a.y, b.x - a.x),
    size = Math.min(12, Math.hypot(b.x - a.x, b.y - a.y) / 2);
  return {
    left: { x: b.x - size * Math.cos(theta - 0.44), y: b.y - size * Math.sin(theta - 0.44) },
    right: { x: b.x - size * Math.cos(theta + 0.44), y: b.y - size * Math.sin(theta + 0.44) },
  };
}
const Glyph = memo(function Glyph({ i, line, url, activeTopic, interactive }: {
  i: Item; line?: [Point, Point]; url?: string; activeTopic?: string; interactive?: boolean;
}) {
  if (i.kind === 'mind-map') return <MindMapGlyph map={i} activeTopic={activeTopic} interactive={interactive} />;
  if (i.kind === 'edge') {
    if (!line) return null;
    const [a, b] = line,
      tip = arrow(a, b);
    return (
      <g data-item={i.id} data-kind="edge">
        <path d={`M${a.x} ${a.y}L${b.x} ${b.y}`} stroke="transparent" strokeWidth="15" fill="none" />
        <path
          d={`M${a.x} ${a.y}L${b.x} ${b.y}M${tip.left.x} ${tip.left.y}L${b.x} ${b.y}L${tip.right.x} ${tip.right.y}`}
          fill="none"
          stroke={i.color}
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    );
  }
  let child;
  if (i.kind === 'ink') {
    const d = pathData(i);
    child = (
      <>
        <path d={d} fill="none" stroke="transparent" strokeWidth={Math.max(12, i.width)} />
        <path
          d={d}
          fill="none"
          stroke={i.color}
          strokeWidth={i.width}
          opacity={i.marker ? 0.35 : 1}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    );
  } else if (i.kind === 'image') {
    child = <image href={url} width={i.w} height={i.h} preserveAspectRatio="none" aria-label={i.alt} />;
  } else if (i.kind === 'text') {
    child = (
      <text
        fill={i.color}
        fontSize={i.size}
        fontWeight="500"
        xmlSpace="preserve"
        pointerEvents="bounding-box"
      >
        {i.text.split('\n').map((l, n) => (
          <tspan key={n} x={0} y={i.size * (0.92 + n * 1.25)}>
            {l || ' '}
          </tspan>
        ))}
      </text>
    );
  } else {
    const paint = { fill: figureFill(i.color), stroke: i.color, strokeWidth: 2.5 };
    const lines = shapeText(i);
    child = (
      <>
        {i.shape === 'process' ? (
          <rect width={i.w} height={i.h} rx={7} {...paint} />
        ) : i.shape === 'terminal' ? (
          <ellipse cx={i.w / 2} cy={i.h / 2} rx={i.w / 2} ry={i.h / 2} {...paint} />
        ) : (
          <polygon points={`${i.w / 2},0 ${i.w},${i.h / 2} ${i.w / 2},${i.h} 0,${i.h / 2}`} {...paint} />
        )}
        <svg width={i.w} height={i.h} overflow="hidden" pointerEvents="none">
          <text fill="#26334b" textAnchor="middle" fontSize="18" fontWeight="600">
            {lines.map((l, n) => (
              <tspan key={n} x={i.w / 2} y={i.h / 2 + (n - (lines.length - 1) / 2) * 22 + 6}>
                {l}
              </tspan>
            ))}
          </text>
        </svg>
      </>
    );
  }
  return (
    <g data-item={i.id} data-kind={i.kind} transform={`translate(${i.x} ${i.y})`}>
      {child}
    </g>
  );
});
export function Scene({ board, focusedTopic, interactive }: {
  board: Board;
  focusedTopic?: { mapId: string; topicId: string };
  interactive: boolean;
}) {
  const urls = useImages(board.assets),
    lines = edges(board);
  return (
    <>
      {board.items
        .filter((i) => i.kind === 'edge')
        .map((i) => (
          <Glyph key={i.id} i={i} line={lines.get(i.id)} />
        ))}
      {board.items
        .filter((i) => i.kind !== 'edge')
        .map((i) => (
          <Glyph
            key={i.id}
            i={i}
            url={i.kind === 'image' ? urls[i.asset] : undefined}
            activeTopic={focusedTopic?.mapId === i.id ? focusedTopic.topicId : undefined}
            interactive={interactive}
          />
        ))}
    </>
  );
}
async function loadImage(asset: Asset) {
  const url = URL.createObjectURL(new Blob([asset.bytes], { type: asset.mime }));
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}
export async function imageAsset(file: File) {
  if (file.size > MAX_IMAGE) throw new Error('Cada imagem pode ter até 24 MiB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = Object.keys(imageTypes).find((t) => validImage(bytes, t));
  if (!mime) throw new Error('Escolha uma imagem PNG, JPEG, WebP ou GIF.');
  const asset = { mime, bytes },
    image = await loadImage(asset);
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('Não foi possível ler essa imagem.');
  return { asset, w: image.naturalWidth, h: image.naturalHeight };
}
function drawMindMap(ctx: CanvasRenderingContext2D, map: MindMap) {
  const { nodes, links } = layoutMindMap(map);
  ctx.strokeStyle = mapLink;
  ctx.lineWidth = 2.5;
  for (const { path } of links) ctx.stroke(new Path2D(path));
  for (const { topic, x, y, w, h } of nodes) {
    const root = topic.id === map.rootId;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 12);
    ctx.fillStyle = root ? mapInk : '#eef0ff';
    ctx.fill();
    ctx.strokeStyle = mapInk;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = root ? '#fff' : '#26334b';
    ctx.font = `600 ${topicFontSize}px Barlow, sans-serif`;
    ctx.textAlign = 'center';
    const lines = topicLines(topic.label, w);
    lines.forEach((line, n) => ctx.fillText(line, x + w / 2, y + topicBaseline(h, lines.length, n)));
  }
}
export async function thumbnail(board: Board): Promise<string | undefined> {
  const b = contentBounds(board.items);
  if (!b) return;
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 384, 192);
  const k = Math.min(345 / Math.max(1, b.w), 155 / Math.max(1, b.h), 2);
  ctx.translate(192, 96);
  ctx.scale(k, k);
  ctx.translate(-b.x - b.w / 2, -b.y - b.h / 2);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const linesById = edges(board);
  for (const i of board.items) {
    if (i.kind !== 'edge') continue;
    const line = linesById.get(i.id);
    if (!line) continue;
    const [a, b] = line;
    const tip = arrow(a, b);
    ctx.strokeStyle = i.color;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.moveTo(tip.left.x, tip.left.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(tip.right.x, tip.right.y);
    ctx.stroke();
  }
  for (const i of board.items) {
    if (i.kind === 'edge') continue;
    ctx.save();
    ctx.translate(i.x, i.y);
    if (i.kind === 'ink') {
      ctx.strokeStyle = i.color;
      ctx.lineWidth = i.width;
      ctx.globalAlpha = i.marker ? 0.35 : 1;
      ctx.stroke(new Path2D(pathData(i)));
    }
    if (i.kind === 'text') {
      ctx.fillStyle = i.color;
      ctx.font = `500 ${i.size}px Barlow, sans-serif`;
      i.text.split('\n').forEach((l, n) => ctx.fillText(l, 0, i.size * (0.92 + n * 1.25)));
    }
    if (i.kind === 'shape') {
      ctx.beginPath();
      if (i.shape === 'terminal') ctx.ellipse(i.w / 2, i.h / 2, i.w / 2, i.h / 2, 0, 0, Math.PI * 2);
      else if (i.shape === 'process') ctx.rect(0, 0, i.w, i.h);
      else {
        ctx.moveTo(i.w / 2, 0);
        ctx.lineTo(i.w, i.h / 2);
        ctx.lineTo(i.w / 2, i.h);
        ctx.lineTo(0, i.h / 2);
        ctx.closePath();
      }
      ctx.fillStyle = figureFill(i.color);
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = i.color;
      ctx.stroke();
      ctx.fillStyle = '#26334b';
      ctx.font = '600 18px Barlow, sans-serif';
      ctx.textAlign = 'center';
      const lines = shapeText(i);
      lines.forEach((l, n) => ctx.fillText(l, i.w / 2, i.h / 2 + (n - (lines.length - 1) / 2) * 22 + 6));
    }
    if (i.kind === 'image') ctx.drawImage(await loadImage(board.assets[i.asset]), 0, 0, i.w, i.h);
    if (i.kind === 'mind-map') drawMindMap(ctx, i);
    ctx.restore();
  }
  return canvas.toDataURL('image/webp', 0.63);
}

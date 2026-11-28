import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { UnzipFileFilter, Zippable } from 'fflate';
import { defaultGrid, initialCamera, MAX_MIND_MAP_LABEL, MAX_MIND_MAP_TOPICS, mindMapChildren, usedImageIds } from './model.ts';
import type { Asset, Board, BoardDocument, Camera, Item, MindMapTopic } from './model.ts';

export const EXT = '.wbs';
export const MAX_ARCHIVE = 128 * 1024 * 1024;
export const MAX_IMAGE = 24 * 1024 * 1024;
const MAX_MANIFEST = 24 * 1024 * 1024;
const MAX_ASSETS = 96 * 1024 * 1024;
const MAX_ITEMS = 100000;
const FORMAT = 'WhiteboardStruct';
export const HEADER_SIZE = 65536;
export const imageTypes: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
export type Card = { title: string; count: number; preview?: string };
const broken = () =>
  new Error('O arquivo não contém um quadro WhiteboardStruct válido. Pode estar incompleto ou danificado.');
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const number = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e13;
const point = (v: unknown): boolean => object(v) && number(v.x) && number(v.y);
const id = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[a-zA-Z0-9_-]{1,100}$/.test(v) &&
  !['__proto__', 'constructor', 'prototype'].includes(v);
const string = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const color = (v: unknown) => typeof v === 'string' && /^#[a-f\d]{6}$/i.test(v);
const positive = (v: unknown, max: number) => number(v) && v > 0 && v <= max;
function isTopic(v: unknown): v is MindMapTopic {
  return object(v) && id(v.id) && (v.parentId === null || id(v.parentId)) &&
    string(v.label, MAX_MIND_MAP_LABEL) && !!v.label.trim();
}
function validMindMap(v: Record<string, unknown>): boolean {
  if (!id(v.rootId) || !Array.isArray(v.topics) || v.topics.length > MAX_MIND_MAP_TOPICS || !v.topics.every(isTopic))
    return false;
  const root = v.topics.find((topic) => topic.id === v.rootId);
  if (!root || root.parentId !== null || new Set(v.topics.map((topic) => topic.id)).size !== v.topics.length)
    return false;
  const children = mindMapChildren({ topics: v.topics });
  const stack = [root];
  // With one parent per ID and a root without a parent, cycles and orphans are unreachable.
  let reachable = 0;
  while (stack.length) {
    const topic = stack.pop()!;
    reachable++;
    const branches = children.get(topic.id);
    if (branches) stack.push(...branches);
  }
  return reachable === v.topics.length;
}
function isItem(v: unknown): v is Item {
  if (!object(v) || !id(v.id)) return false;
  if (v.kind === 'edge') return id(v.from) && id(v.to) && v.from !== v.to && color(v.color);
  if (!point(v)) return false;
  if (v.kind === 'mind-map') return validMindMap(v);
  if (v.kind === 'ink')
    return (
      color(v.color) &&
      positive(v.width, 160) &&
      typeof v.marker === 'boolean' &&
      Array.isArray(v.points) &&
      v.points.length > 0 &&
      v.points.every(point)
    );
  if (v.kind === 'text') return color(v.color) && string(v.text, 20000) && positive(v.size, 512);
  if (!positive(v.w, 1e10) || !positive(v.h, 1e10)) return false;
  if (v.kind === 'shape')
    return (
      (v.shape === 'process' || v.shape === 'decision' || v.shape === 'terminal') &&
      color(v.color) &&
      string(v.label, 2000)
    );
  return v.kind === 'image' && id(v.asset) && string(v.alt, 1024);
}
function validCamera(v: unknown): v is Camera {
  return object(v) && number(v.x) && number(v.y) && number(v.zoom) && v.zoom >= 0.08 && v.zoom <= 12;
}
export function validImage(bytes: Uint8Array, mime: string) {
  if (mime === 'image/png') return [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n);
  if (mime === 'image/jpeg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (mime === 'image/gif') return /^GIF8[79]a/.test(String.fromCharCode(...bytes.subarray(0, 6)));
  return (
    mime === 'image/webp' &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  );
}
export function fileStem(title: string) {
  let stem =
    title
      .trim()
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/[. ]+$/, '') || 'Quadro';
  stem = Array.from(stem).slice(0, 70).join('');
  const encoder = new TextEncoder();
  while (encoder.encode(stem).length > 220) stem = Array.from(stem).slice(0, -1).join('');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)) stem = 'Quadro ' + stem;
  return stem;
}
export function filename(title: string, documentId: string) {
  return `${fileStem(title)} - ${documentId.slice(0, 8)}${EXT}`;
}
export function cardFromPrefix(bytes: Uint8Array): Card | undefined {
  try {
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (header.getUint32(0, true) !== 0x04034b50 || header.getUint16(8, true) !== 0) return;
    const nameLength = header.getUint16(26, true),
      start = 30 + nameLength + header.getUint16(28, true);
    const end = start + header.getUint32(18, true);
    if (
      strFromU8(bytes.subarray(30, 30 + nameLength)) !== 'card.json' ||
      end > bytes.length ||
      end > HEADER_SIZE
    )
      return;
    const data: unknown = JSON.parse(strFromU8(bytes.subarray(start, end)));
    if (
      !object(data) ||
      !string(data.title, 180) ||
      !Number.isSafeInteger(data.count) ||
      Number(data.count) < 0
    )
      return;
    const preview =
      typeof data.preview === 'string' &&
      /^data:image\/(?:png|webp|jpeg);base64,[a-zA-Z0-9+/=]+$/.test(data.preview)
        ? data.preview
        : undefined;
    return { title: data.title, count: Number(data.count), preview };
  } catch {
    return;
  }
}
export function checkImageCapacity(board: Board, additionalBytes = 0) {
  const ids = usedImageIds(board.items);
  let total = additionalBytes;
  for (const key of ids) {
    const asset = board.assets[key];
    if (!asset || !Object.hasOwn(imageTypes, asset.mime))
      throw new Error('Uma imagem do quadro está indisponível.');
    if (asset.bytes.length > MAX_IMAGE) throw new Error('Uma imagem do quadro excede 24 MiB.');
    total += asset.bytes.length;
  }
  if (total > MAX_ASSETS) throw new Error('As imagens deste quadro excedem 96 MiB no total.');
  return ids;
}
function writeManifest(board: Board, camera: Camera, assets: Record<string, string>) {
  const { id, title, created, grid, items } = board;
  const maps = items.filter((item) => item.kind === 'mind-map');
  if (!maps.every(isItem)) throw broken();
  const bytes = strToU8(
    JSON.stringify({
      format: FORMAT,
      version: maps.length ? 2 : 1,
      board: { id, title, created, grid, items, assets },
      camera,
    }),
  );
  if (bytes.length > MAX_MANIFEST || items.length > MAX_ITEMS)
    throw new Error('O quadro atingiu o limite de objetos ou traçados por arquivo.');
  return bytes;
}

export function checkBoardCapacity(board: Board) {
  if (!board.items.every(isItem)) throw new Error('A seleção ultrapassa os limites do quadro.');
  const ids = checkImageCapacity(board);
  const media = Object.fromEntries(Array.from(ids, id => [id, board.assets[id].mime]));
  writeManifest(board, initialCamera, media);
}

export function pack(board: Board, camera: Camera, preview?: string): Uint8Array<ArrayBuffer> {
  const card: Card = { title: board.title, count: board.items.length };
  if (preview && preview.length < 57000) card.preview = preview;
  const entries: Zippable = { 'card.json': [strToU8(JSON.stringify(card)), { level: 0 }] };
  const assets: Record<string, string> = {};
  for (const key of checkImageCapacity(board)) {
    const asset = board.assets[key];
    assets[key] = asset.mime;
    entries[`assets/${key}.${imageTypes[asset.mime]}`] = [asset.bytes, { level: 0 }];
  }
  entries['board.json'] = writeManifest(board, camera, assets);
  return zipSync(entries, { level: 6 }) as Uint8Array<ArrayBuffer>;
}

function readEntries(raw: Uint8Array, include: UnzipFileFilter) {
  try {
    return unzipSync(raw, {
      filter(entry) {
        if (!include(entry)) return false;
        if (entry.compression === 0 && entry.size !== entry.originalSize) throw broken();
        return true;
      },
    });
  } catch {
    throw broken();
  }
}

function readManifest(raw: Uint8Array) {
  const seen = new Set<string>();
  const entries = readEntries(raw, ({ name, originalSize }) => {
    if (seen.has(name) || seen.size >= MAX_ITEMS + 5) throw broken();
    seen.add(name);
    if (name !== 'board.json') return false;
    if (originalSize > MAX_MANIFEST) throw broken();
    return true;
  });
  if (!entries['board.json']) throw broken();
  let manifest: unknown;
  try {
    manifest = JSON.parse(strFromU8(entries['board.json']));
  } catch {
    throw broken();
  }
  if (!object(manifest) || manifest.format !== FORMAT) throw broken();
  const version = manifest.version;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) throw broken();
  if (version === 1 || version === 2) return normalizeManifest(manifest, version);
  throw new Error(`O formato .wbs v${version} precisa de uma versão mais recente do WhiteboardStruct.`);
}

function normalizeManifest(manifest: Record<string, unknown>, version: 1 | 2) {
  const b = manifest.board;
  if (!object(b)) throw broken();
  const grid = b.grid === undefined ? defaultGrid : b.grid;
  const media = b.assets === undefined ? {} : b.assets;
  const camera = manifest.camera === undefined ? { ...initialCamera } : manifest.camera;
  if (
    !id(b.id) ||
    !string(b.title, 180) ||
    !string(b.created, 60) ||
    !Number.isFinite(Date.parse(b.created)) ||
    typeof grid !== 'boolean' ||
    !object(media) ||
    !Array.isArray(b.items) ||
    b.items.length > MAX_ITEMS ||
    !b.items.every(isItem) ||
    !validCamera(camera)
  )
    throw broken();
  const items = b.items;
  if (version === 1 && items.some((i) => i.kind === 'mind-map')) throw broken();
  if (new Set(items.map((i) => i.id)).size !== items.length) throw broken();
  const shapes = new Set(items.filter((i) => i.kind === 'shape').map((i) => i.id));
  if (items.some((i) => i.kind === 'edge' && (!shapes.has(i.from) || !shapes.has(i.to)))) throw broken();
  return { board: { id: b.id, title: b.title, created: b.created, grid, items }, camera, media };
}

function readAssets(raw: Uint8Array, items: Item[], media: Record<string, unknown>) {
  const paths = new Map<string, { id: string; mime: string }>();
  for (const id of usedImageIds(items)) {
    const mime = media[id];
    if (typeof mime !== 'string' || !Object.hasOwn(imageTypes, mime)) throw broken();
    paths.set(`assets/${id}.${imageTypes[mime]}`, { id, mime });
  }
  const assets: Record<string, Asset> = {};
  if (!paths.size) return assets;
  let total = 0;
  const entries = readEntries(raw, ({ name, originalSize }) => {
    if (!paths.has(name)) return false;
    total += originalSize;
    if (originalSize > MAX_IMAGE || total > MAX_ASSETS) throw broken();
    return true;
  });
  for (const [path, { id, mime }] of paths) {
    const bytes = entries[path];
    if (!bytes || !validImage(bytes, mime)) throw broken();
    assets[id] = { mime, bytes: bytes as Uint8Array<ArrayBuffer> };
  }
  return assets;
}

export function unpack(raw: Uint8Array): BoardDocument {
  if (raw.length > MAX_ARCHIVE) throw new Error('O arquivo excede 128 MiB.');
  if (raw.length < 22) throw broken();
  const { board, camera, media } = readManifest(raw);
  return { board: { ...board, assets: readAssets(raw, board.items, media) }, camera };
}

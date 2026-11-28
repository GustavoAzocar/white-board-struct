import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Zippable } from 'fflate';
import { usedImageIds } from './model.ts';
import type { Asset, Board, Camera, Item } from './model.ts';

export const EXT = '.wbs';
export const MAX_ARCHIVE = 128 * 1024 * 1024;
export const MAX_IMAGE = 24 * 1024 * 1024;
const MAX_MANIFEST = 24 * 1024 * 1024;
const MAX_ASSETS = 96 * 1024 * 1024;
export const HEADER_SIZE = 65536;
export const imageTypes: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
export type Card = { title: string; count: number; preview?: string };
const broken = () => new Error('O arquivo não contém um quadro WhiteboardStruct válido.');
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
function isItem(v: unknown): v is Item {
  if (!object(v) || !id(v.id)) return false;
  if (v.kind === 'edge') return id(v.from) && id(v.to) && v.from !== v.to && color(v.color);
  if (!point(v)) return false;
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
      ['process', 'decision', 'terminal'].includes(String(v.shape)) &&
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
export function filename(title: string, documentId: string) {
  let stem =
    title
      .trim()
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/[. ]+$/, '') || 'Quadro';
  stem = Array.from(stem).slice(0, 70).join('');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)) stem = 'Quadro ' + stem;
  return `${stem} - ${documentId.slice(0, 8)}${EXT}`;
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
    total += asset.bytes.length;
  }
  if (total > MAX_ASSETS) throw new Error('As imagens deste quadro excedem 96 MiB no total.');
  return ids;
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
  const manifest = strToU8(
    JSON.stringify({ format: 'WhiteboardStruct', version: 1, board: { ...board, assets }, camera }),
  );
  if (manifest.length > MAX_MANIFEST || board.items.length > 100000)
    throw new Error('O quadro atingiu o limite de objetos ou traçados por arquivo.');
  entries['board.json'] = manifest;
  return zipSync(entries, { level: 6 }) as Uint8Array<ArrayBuffer>;
}
export function unpack(raw: Uint8Array): { board: Board; camera: Camera } {
  if (raw.length > MAX_ARCHIVE) throw new Error('O arquivo excede 128 MiB.');
  let total = 0,
    count = 0;
  const seen = new Set<string>();
  let entries: ReturnType<typeof unzipSync>;
  try {
    entries = unzipSync(raw, {
      filter: (entry) => {
        if (++count > 100005 || seen.has(entry.name)) throw broken();
        seen.add(entry.name);
        const manifest = entry.name === 'board.json';
        if (!manifest && !/^assets\/[a-zA-Z0-9_-]{1,100}\.(png|jpg|webp|gif)$/.test(entry.name))
          return false;
        total += entry.originalSize;
        if (
          entry.originalSize > (manifest ? MAX_MANIFEST : MAX_IMAGE) ||
          total > MAX_MANIFEST + MAX_ASSETS
        )
          throw broken();
        return true;
      },
    });
  } catch {
    throw broken();
  }
  if (!entries['board.json']) throw broken();
  let manifest: unknown;
  try {
    manifest = JSON.parse(strFromU8(entries['board.json']));
  } catch {
    throw broken();
  }
  if (!object(manifest) || manifest.format !== 'WhiteboardStruct') throw broken();
  if (manifest.version !== 1)
    throw new Error('Esta versão do arquivo precisa de uma versão mais recente do WhiteboardStruct.');
  const b = manifest.board;
  if (
    !object(b) ||
    !id(b.id) ||
    !string(b.title, 180) ||
    !string(b.created, 60) ||
    !Number.isFinite(Date.parse(b.created)) ||
    typeof b.grid !== 'boolean' ||
    !object(b.assets) ||
    !Array.isArray(b.items) ||
    b.items.length > 100000 ||
    !b.items.every(isItem) ||
    !validCamera(manifest.camera)
  )
    throw broken();
  const items = b.items as Item[];
  if (new Set(items.map((i) => i.id)).size !== items.length) throw broken();
  const shapes = new Set(items.filter((i) => i.kind === 'shape').map((i) => i.id));
  const assets: Record<string, Asset> = {};
  let imageBytes = 0;
  for (const key of usedImageIds(items)) {
    const mime = b.assets[key];
    if (typeof mime !== 'string' || !Object.hasOwn(imageTypes, mime)) throw broken();
    const bytes = entries[`assets/${key}.${imageTypes[mime]}`];
    if (!bytes || !validImage(bytes, mime) || (imageBytes += bytes.length) > MAX_ASSETS) throw broken();
    assets[key] = { mime, bytes: bytes as Uint8Array<ArrayBuffer> };
  }
  if (items.some((i) => i.kind === 'edge' && (!shapes.has(i.from) || !shapes.has(i.to)))) throw broken();
  return {
    board: { id: b.id, title: b.title, created: b.created, grid: b.grid, items, assets },
    camera: manifest.camera,
  };
}

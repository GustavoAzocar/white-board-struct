import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  cardFromPrefix,
  checkImageCapacity,
  filename,
  HEADER_SIZE,
  pack,
  unpack,
} from '../src/archive.ts';
import { blank, edges, fit, initialCamera, lesson, removeItems, world, zoomAt } from '../src/model.ts';

const png = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=',
    'base64',
  ),
);
const camera = { x: -9230, y: 6840, zoom: 2.75 };

test('pacote preserva objetos fora do enquadramento, câmera, conteúdo Unicode e imagens incorporadas', () => {
  const b = lesson();
  b.title = 'Aula ção · Δ';
  b.grid = false;
  b.assets.photo = { mime: 'image/png', bytes: png };
  b.assets.unused = { mime: 'image/png', bytes: png };
  b.items.push({
    id: 'img',
    kind: 'image',
    x: -50000,
    y: 27000,
    w: 90,
    h: 80,
    alt: 'Foto da aula',
    asset: 'photo',
  });
  b.items.push({ ...b.items.at(-1), id: 'img2', x: 750000 });
  b.items.push({
    id: 'stroke',
    kind: 'ink',
    x: 83547,
    y: -87657,
    color: '#ee44cc',
    width: 16,
    marker: true,
    points: [
      { x: 0, y: 0 },
      { x: 528, y: 883 },
    ],
  });
  const bytes = pack(b, camera),
    entries = unzipSync(bytes);
  assert.deepEqual(Object.keys(entries).sort(), ['assets/photo.png', 'board.json', 'card.json']);
  assert.equal(cardFromPrefix(bytes.slice(0, HEADER_SIZE)).title, b.title);
  assert.deepEqual(unpack(bytes), { board: { ...b, assets: { photo: b.assets.photo } }, camera });
});

test('biblioteca lê apenas o prefixo do pacote e tolera prévia ausente', () => {
  const b = blank('Quadro A');
  const preview = 'data:image/png;base64,' + Buffer.from(png).toString('base64');
  const data = pack(b, initialCamera, preview);
  assert.deepEqual(cardFromPrefix(data), { title: 'Quadro A', count: 0, preview });
  assert.equal(cardFromPrefix(data.slice(0, 21)), undefined);
});

test('importação rejeita arquivo truncado, versão desconhecida, imagem ausente, IDs duplicados e ligação órfã', () => {
  const b = lesson(),
    data = pack(b, initialCamera);
  assert.throws(() => unpack(data.slice(0, 15)), /válido/);
  const destroy = (edit) => {
    const zip = unzipSync(data),
      m = JSON.parse(strFromU8(zip['board.json']));
    edit(m);
    zip['board.json'] = strToU8(JSON.stringify(m));
    return zipSync(zip);
  };
  assert.throws(() => unpack(destroy((m) => (m.version = 99))), /mais recente/);
  assert.throws(() => unpack(destroy((m) => m.board.items.push({ ...m.board.items[0] }))), /válido/);
  assert.throws(
    () => unpack(destroy((m) => (m.board.items.find((i) => i.kind === 'edge').from = 'absent'))),
    /válido/,
  );
  assert.throws(
    () =>
      unpack(
        destroy((m) =>
          m.board.items.push({
            id: 'pic',
            kind: 'image',
            asset: 'unknown',
            alt: '',
            x: 0,
            y: 0,
            w: 5,
            h: 5,
          }),
        ),
      ),
    /válido/,
  );
});

test('seta acompanha as duas formas e remoção de um nó apaga somente as ligações incidentes', () => {
  const b = lesson(),
    edge = b.items.find((i) => i.kind === 'edge'),
    original = edges(b).get(edge.id);
  const moved = {
    ...b,
    items: b.items.map((i) => (i.id === edge.to ? { ...i, x: i.x + 100, y: i.y + 80 } : i)),
  };
  assert.notDeepEqual(edges(moved).get(edge.id), original);
  const after = removeItems(b, new Set([edge.to]));
  assert.ok(after.items.some((i) => i.id === edge.from));
  assert.ok(after.items.some((i) => i.kind === 'edge'));
  assert.ok(
    after.items.every(
      (i) => i.id !== edge.to && !(i.kind === 'edge' && (i.from === edge.to || i.to === edge.to)),
    ),
  );
});

test('zoom preserva o ponto sob o cursor em coordenadas negativas e enquadramento inclui extremos', () => {
  const view = { w: 1150, h: 670 },
    mouse = { x: 35, y: 593 },
    a = world(mouse, camera, view);
  for (const factor of [0.0001, 0.6, 2, 100]) {
    const next = zoomAt(camera, factor, mouse, view),
      b = world(mouse, next, view);
    assert.ok(Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9);
    assert.ok(next.zoom >= 0.08 && next.zoom <= 12);
  }
  const b = lesson(),
    frame = fit(b.items, view);
  assert.ok(frame.zoom > 0 && Number.isFinite(frame.x));
  assert.deepEqual(fit([], view), initialCamera);
});

test('nomes portáteis removem separadores e diferenciam quadros com o mesmo título', () => {
  assert.equal(filename('  Aula / 5: estudo?', 'abcd1234-9'), 'Aula 5 estudo - abcd1234.wbs');
  assert.notEqual(filename('Aula', 'abcd1234'), filename('Aula', 'efgh5678'));
});

test('a última referência libera a imagem e o limite é verificado antes da inserção', () => {
  const b = blank();
  b.assets.foto = { mime: 'image/png', bytes: png };
  const photo = { kind: 'image', asset: 'foto', alt: 'Foto', x: 0, y: 0, w: 50, h: 60 };
  b.items = [
    { ...photo, id: 'primeira' },
    { ...photo, id: 'segunda' },
  ];
  const one = removeItems(b, new Set(['primeira'])),
    empty = removeItems(one, new Set(['segunda']));
  assert.equal(one.assets.foto, b.assets.foto);
  assert.deepEqual(empty.assets, {});
  assert.throws(() => checkImageCapacity(one, 96 * 1024 * 1024), /96 MiB/);
  assert.doesNotThrow(() => checkImageCapacity(empty, 96 * 1024 * 1024));
});

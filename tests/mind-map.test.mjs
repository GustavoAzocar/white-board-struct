import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { cardFromPrefix, pack, unpack } from '../src/archive.ts';
import { createHistory, hasUnsavedContent, record, step } from '../src/history.ts';
import {
  appendMindMapTopic, blank, bounds, createMindMap, edges, initialCamera,
  findDirectionalMindMapTopic, insertMindMapSibling, layoutMindMap, mindMapChildren, renameMindMapTopic,
} from '../src/model.ts';
import { copySelection, clipboardText, readClipboardText, pasteSelection } from '../src/selection-clipboard.ts';

const fixture = readFileSync(new URL('./fixtures/whiteboardstruct-0.1.0.wbs', import.meta.url));

function example() {
  const root = createMindMap({ x: -140, y: 90 }, 'Fundações');
  const shallow = { id: 'rasas', parentId: root.rootId, label: 'Rasas' };
  const deep = { id: 'profundas', parentId: root.rootId, label: 'Profundas' };
  const slab = { id: 'radier', parentId: shallow.id, label: 'Radier' };
  const map = [shallow, deep, slab].reduce(appendMindMapTopic, root);
  return { root, map, shallow, deep, slab };
}

test('índice por pai conserva irmãos e a geometria mantém subárvores na ordem de leitura', () => {
  const { map, shallow, deep, slab } = example();
  const children = mindMapChildren(map);
  assert.deepEqual(children.get(map.rootId), [shallow, deep]);
  assert.deepEqual(children.get(shallow.id), [slab]);
  assert.equal(children.get(slab.id), undefined);
  assert.equal(appendMindMapTopic(map, { id: 'solto', parentId: 'ausente', label: 'Solto' }), map);

  const layout = layoutMindMap(map);
  const byId = new Map(layout.nodes.map(node => [node.topic.id, node]));
  assert.equal(layout.nodes.length, 4);
  assert.equal(layout.links.length, 3);
  assert.equal(byId.get(shallow.id).x, byId.get(deep.id).x);
  assert.ok(byId.get(shallow.id).y < byId.get(deep.id).y);
  assert.ok(byId.get(slab.id).x > byId.get(shallow.id).x);
  assert.equal(byId.get(slab.id).y, byId.get(shallow.id).y);

  const original = bounds(map);
  assert.deepEqual(bounds({ ...map, x: map.x + 30, y: map.y - 18 }), {
    ...original, x: original.x + 30, y: original.y - 18,
  });
});

test('desfazer a renomeação preserva a tinta e a ordem original do mapa', () => {
  const { map, shallow } = example();
  const ink = { id: 'tinta', kind: 'ink', color: '#394ad0', width: 4, marker: false, x: 10, y: 5,
    points: [{ x: 0, y: 0 }, { x: 12, y: 9 }] };
  const board = { ...blank(), items: [ink, map] };
  const rename = label => ({ ...board, items: [ink, renameMindMapTopic(map, shallow.id, label)] });
  const edited = record(createHistory(board), rename('Rasas e diretas'));
  assert.equal(edited.present.items[1].topics[1].label, 'Rasas e diretas');
  assert.equal(step(edited, 'undo').present, board);
  const restored = { ...board, items: [ink, renameMindMapTopic(edited.present.items[1], shallow.id, 'Rasas')] };
  assert.equal(hasUnsavedContent(record(edited, restored)), false);
  assert.equal(renameMindMapTopic(map, shallow.id, '  '), map);
});

test('um mapa usa v2 e a amostra v0.1.0 continua v1 com as mesmas setas', () => {
  const { map } = example();
  const original = unpack(fixture);
  assert.equal(original.board.items.some(item => item.kind === 'mind-map'), false);
  const oldBytes = pack(original.board, original.camera);
  assert.equal(JSON.parse(strFromU8(unzipSync(oldBytes)['board.json'])).version, 1);
  assert.deepEqual(unpack(oldBytes), original);

  // Extend the historical v1 manifest with a second arrow from the decision.
  const entries = unzipSync(fixture);
  const manifest = JSON.parse(strFromU8(entries['board.json']));
  const process = manifest.board.items.find(item => item.id === 'processo');
  manifest.board.items.push(
    { ...process, id: 'alternativa', x: process.x + 280, y: process.y + 240 },
    { kind: 'edge', id: 'outra-ligacao', from: 'decisao', to: 'alternativa', color: '#394ad0' },
  );
  entries['board.json'] = strToU8(JSON.stringify(manifest));
  const legacy = unpack(zipSync(entries));
  const lines = edges(legacy.board);
  assert.equal(lines.size, 2);
  assert.deepEqual(legacy.board.items.filter(item => item.kind === 'edge').map(({ from, to }) => [from, to]),
    [['processo', 'decisao'], ['decisao', 'alternativa']]);

  const board = { ...legacy.board, items: [...legacy.board.items, map] };
  const bytes = pack(board, original.camera);
  assert.equal(JSON.parse(strFromU8(unzipSync(bytes)['board.json'])).version, 2);
  assert.equal(cardFromPrefix(bytes).count, board.items.length);
  assert.deepEqual(unpack(bytes), { board, camera: original.camera });
  assert.deepEqual(edges(unpack(bytes).board), lines);
});

test('a importação rejeita mapas sem raiz única, com órfãos, ciclos ou IDs repetidos', () => {
  const { map } = example();
  const bytes = pack({ ...blank(), items: [map] }, initialCamera);
  const mutate = change => {
    const files = unzipSync(bytes);
    const manifest = JSON.parse(strFromU8(files['board.json']));
    change(manifest.board.items[0], manifest);
    files['board.json'] = strToU8(JSON.stringify(manifest));
    return zipSync(files);
  };
  for (const change of [
    m => { m.rootId = 'ausente'; },
    m => { m.topics[1].parentId = null; },
    m => { m.topics[1].parentId = 'ausente'; },
    m => { m.topics[1].parentId = m.topics[3].id; },
    m => { m.topics[1].id = m.topics[0].id; },
    m => { m.topics[1].label = ''; },
    (_m, manifest) => { manifest.version = 1; },
  ]) {
    assert.throws(() => unpack(mutate(change)), /válido/);
  }
});

test('duplicar ou colar um mapa remapeia a raiz e os pais sem mudar a hierarquia', () => {
  const { map } = example();
  const board = { ...blank(), items: [map] };
  const fragment = readClipboardText(clipboardText(copySelection(board, new Set([map.id]))));
  const copy = pasteSelection(board, fragment).board.items[1];
  assert.notEqual(copy.id, map.id);
  assert.notEqual(copy.rootId, map.rootId);
  assert.deepEqual(copy.topics.map(topic => topic.label), map.topics.map(topic => topic.label));
  assert.deepEqual(mindMapChildren(copy).get(copy.rootId).map(topic => topic.label), ['Rasas', 'Profundas']);
  assert.equal(copy.topics[3].parentId, copy.topics[1].id);
  assert.equal(copy.x, map.x + 24);
  assert.equal(copy.y, map.y + 24);
});

test('criar irmão na raiz começa o primeiro nível e criar acima ou abaixo conserva a ordem', () => {
  const root = createMindMap({ x: 0, y: 0 }, 'Materiais');
  const concrete = insertMindMapSibling(root, root.rootId, { id: 'concreto', label: 'Concreto' }, 'below');
  const steel = insertMindMapSibling(concrete, 'concreto', { id: 'aco', label: 'Aço' }, 'below');
  const nested = appendMindMapTopic(steel, { id: 'agregados', parentId: 'concreto', label: 'Agregados' });
  const withWood = insertMindMapSibling(nested, 'concreto', { id: 'madeira', label: 'Madeira' }, 'above');
  const final = insertMindMapSibling(withWood, 'concreto', { id: 'vidro', label: 'Vidro' }, 'below');
  assert.deepEqual(mindMapChildren(final).get(root.rootId).map(topic => topic.id),
    ['madeira', 'concreto', 'vidro', 'aco']);
  assert.equal(mindMapChildren(final).get('concreto')[0].id, 'agregados');
  assert.equal(insertMindMapSibling(final, 'ausente', { id: 'solto', label: 'Solto' }, 'below'), final);
  assert.equal(insertMindMapSibling(final, 'aco', { id: 'vidro', label: 'Vidro' }, 'above'), final);

  const board = { ...blank(), items: [final] };
  assert.deepEqual(unpack(pack(board, initialCamera)).board.items[0], final);
});

test('as setas escolhem um tópico na direção visível e preservam o nível da caixa', () => {
  const { map, shallow, deep, slab } = example();
  assert.equal(findDirectionalMindMapTopic(map, map.rootId, 'ArrowRight'), shallow.id);
  assert.equal(findDirectionalMindMapTopic(map, shallow.id, 'ArrowDown'), deep.id);
  assert.equal(findDirectionalMindMapTopic(map, shallow.id, 'ArrowRight'), slab.id);
  assert.equal(findDirectionalMindMapTopic(map, slab.id, 'ArrowLeft'), shallow.id);
  assert.equal(findDirectionalMindMapTopic(map, map.rootId, 'ArrowLeft'), undefined);
  assert.equal(findDirectionalMindMapTopic(map, 'ausente', 'ArrowDown'), undefined);
  assert.deepEqual(layoutMindMap(map).nodes.map(node => node.level), [1, 2, 3, 2]);
});

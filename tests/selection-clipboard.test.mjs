import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unpack, pack } from '../src/archive.ts';
import { blank, contentBounds, edges, initialCamera } from '../src/model.ts';
import { createHistory, record, step } from '../src/history.ts';
import { clipboardText, copySelection, pasteSelection, readClipboardText } from '../src/selection-clipboard.ts';

const { board } = unpack(await readFile(new URL('./fixtures/whiteboardstruct-0.1.0.wbs', import.meta.url)));
const shapes = board.items.filter(i => i.kind === 'shape');
const edge = board.items.find(i => i.kind === 'edge');
const pictures = board.items.filter(i => i.kind === 'image');
const ids = items => new Set(items.map(i => i.id));

test('duas aulas trocam formas ligadas e imagens independentes pelo fragmento versionado', () => {
  const fragment = copySelection(board, ids([...shapes, ...pictures]));
  const wire = clipboardText(fragment);
  const imported = readClipboardText(wire);
  assert.deepEqual(imported, fragment);
  const dest = blank('Outra aula');
  const position = { x: 345, y: -480 };
  const result = pasteSelection(dest, imported, position);
  const next = unpack(pack(result.board, initialCamera)).board;
  assert.deepEqual(next, result.board);
  assert.equal(next.title, 'Outra aula');
  assert.equal(edges(next).size, 1);
  assert.ok(next.items.every(i => !board.items.some(old => old.id === i.id)));
  const bounds = contentBounds(next.items);
  assert.equal(bounds.x + bounds.w / 2, position.x);
  assert.equal(bounds.y + bounds.h / 2, position.y);
  const images = next.items.filter(i => i.kind === 'image');
  assert.equal(images.length, 2);
  assert.equal(images[0].asset, images[1].asset);
  assert.notEqual(images[0].asset, pictures[0].asset);
  assert.deepEqual(next.assets[images[0].asset], board.assets[pictures[0].asset]);
  assert.notEqual(result.board.assets[images[0].asset].bytes, imported.assets[pictures[0].asset].bytes);
});

test('uma ligação com extremidade fora da seleção não cria dependência do quadro de origem', () => {
  assert.equal(copySelection(board, ids([edge])), null);
  const picked = copySelection(board, ids([shapes[0], edge]));
  assert.deepEqual(picked.items, [shapes[0]]);
  assert.deepEqual(picked.assets, {});
  assert.equal(readClipboardText('texto de outro aplicativo'), null);
  assert.throws(() => readClipboardText('WhiteboardStruct/selection-v1:@@@@'), /ler a seleção/);
});

test('duplicar desloca os objetos uma vez e desfazer restaura o quadro original', () => {
  const copy = copySelection(board, ids(board.items));
  const result = pasteSelection(board, copy);
  const added = result.board.items.slice(board.items.length);
  assert.deepEqual(added.map(i => i.kind), board.items.map(i => i.kind));
  for (let n = 0; n < added.length; n++) {
    if (added[n].kind !== 'edge') {
      assert.equal(added[n].x, board.items[n].x + 24);
      assert.equal(added[n].y, board.items[n].y + 24);
    }
  }
  const history = record(createHistory(board, board), result.board);
  assert.equal(step(history, 'undo').present, board);
});

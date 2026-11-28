import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHistory, hasUnsavedContent, markSaved, record, step } from '../src/history.ts';
import { blank, removeItems } from '../src/model.ts';

test('o ponto salvo acompanha desfazer, refazer e uma nova edição depois de desfazer', () => {
  const initial = blank();
  const first = { ...initial, title: 'Cinética' };
  let history = record(createHistory(initial), first);
  history = markSaved(history, first);
  const second = { ...first, grid: false };
  history = record(history, second);
  assert.ok(hasUnsavedContent(history));
  history = step(history, 'undo');
  assert.equal(history.present, first);
  assert.equal(hasUnsavedContent(history), false);
  assert.equal(record(history, { ...first, items: [...first.items] }), history);
  assert.equal(step(history, 'redo').present, second);
  history = record(history, { ...first, title: 'Dinâmica' });
  assert.equal(step(history, 'redo'), history);
  assert.equal(hasUnsavedContent(step(history, 'undo')), false);
});

test('uma gravação que termina depois de nova edição marca somente o conteúdo escrito', () => {
  const original = blank('Importado');
  let history = createHistory(original, null);
  assert.ok(hasUnsavedContent(history));
  history = record(history, { ...original, title: 'Mudança durante a gravação' });
  history = markSaved(history, original);
  assert.equal(history.present.title, 'Mudança durante a gravação');
  assert.ok(hasUnsavedContent(history));
  assert.equal(hasUnsavedContent(step(history, 'undo')), false);
});

test('restabelecer o conteúdo salvo à mão também limpa o indicador', () => {
  const text = { kind: 'text', id: 't', text: 'Aula', size: 24, color: '#333', x: 10, y: 20 };
  const original = { ...blank(), items: [text] };
  let history = record(createHistory(original), { ...original, items: [{ ...text, x: 50 }] });
  history = record(history, { ...history.present, items: [{ ...history.present.items[0], x: 10 }] });
  assert.equal(hasUnsavedContent(history), false);
  assert.ok(hasUnsavedContent(step(history, 'undo')));
});

test('desfazer uma remoção em lote restaura as duas imagens com os mesmos bytes', () => {
  const photo = { kind: 'image', id: 'a', asset: 'foto', alt: 'Esquema', x: 0, y: 0, w: 20, h: 20 };
  const bytes = Uint8Array.of(2, 4, 6);
  const board = { ...blank(), items: [photo, { ...photo, id: 'b', x: 40 }],
    assets: { foto: { mime: 'image/png', bytes } } };
  const removed = record(createHistory(board), removeItems(board, new Set(['a', 'b'])));
  assert.deepEqual(removed.present.items, []);
  assert.deepEqual(removed.present.assets, {});
  const restored = step(removed, 'undo');
  assert.equal(restored.present.assets.foto.bytes, bytes);
  assert.equal(restored.present.items, board.items);
  assert.equal(hasUnsavedContent(restored), false);
  assert.equal(step(restored, 'redo').present, removed.present);
});

test('o limite de 80 ações mantém o ponto salvo mesmo depois que ele sai da pilha', () => {
  const original = blank('Aula');
  let history = createHistory(original);
  for (let i = 1; i <= 84; i++) history = record(history, { ...history.present, title: String(i) });
  for (let i = 0; i < 80; i++) history = step(history, 'undo');
  assert.equal(history.present.title, '4');
  assert.equal(step(history, 'undo'), history);
  history = record(history, { ...history.present, title: original.title });
  assert.equal(hasUnsavedContent(history), false);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pack, unpack } from '../src/archive.ts';
import { blank, initialCamera } from '../src/model.ts';
import { DraftWriter } from '../src/recovery.ts';
import { openWorkspace, restoreDraft } from '../src/storage.ts';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
function memoryStore() {
  const rows = new Map();
  return {
    rows,
    async write(meta, bytes, expected) {
      if (rows.get(meta.id)?.meta.version !== expected) return false;
      rows.set(meta.id, { meta, board: unpack(bytes).board });
      return true;
    },
    async remove(meta) {
      if (rows.get(meta.id)?.meta.version !== meta.version) return false;
      return rows.delete(meta.id);
    },
  };
}
const snapshot = (board) => ({ board, camera: initialCamera, origin: 'Quadro novo' });

test('uma segunda edição espera a gravação lenta e permanece como a última versão confirmada', async () => {
  const store = memoryStore();
  const started = deferred(), release = deferred();
  const write = store.write.bind(store);
  const order = [];
  store.write = async (meta, bytes, expected) => {
    order.push(meta.title);
    if (order.length === 1) { started.resolve(); await release.promise; }
    return write(meta, bytes, expected);
  };
  let board = blank('Primeira versão');
  const statuses = [];
  const writer = new DraftWriter('pasta', store, undefined, () => snapshot(board), (s) => statuses.push(s));
  const first = writer.flush();
  await started.promise;
  board = { ...board, title: 'Versão mais recente' };
  const second = writer.flush();
  await Promise.resolve();
  assert.deepEqual(order, ['Primeira versão']);
  release.resolve();
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.equal(store.rows.size, 1);
  const [row] = store.rows.values();
  assert.equal(row.board.title, 'Versão mais recente');
  assert.equal(row.meta.boardId, board.id);
  assert.deepEqual(statuses.map((s) => s.kind), ['saved']);
});

test('descartar durante uma escrita remove somente esse rascunho depois da confirmação', async () => {
  const store = memoryStore();
  const other = new DraftWriter('pasta', store, undefined, () => snapshot(blank('Outra aula')), () => {});
  await other.flush();
  const started = deferred(), release = deferred(), write = store.write.bind(store);
  store.write = async (...args) => { started.resolve(); await release.promise; return write(...args); };
  const writer = new DraftWriter('pasta', store, undefined, () => snapshot(blank('Descartada')), () => {});
  const saving = writer.flush();
  await started.promise;
  const clearing = writer.flush(true);
  release.resolve();
  assert.equal(await saving, false);
  assert.equal(await clearing, true);
  assert.deepEqual([...store.rows.values()].map((row) => row.board.title), ['Outra aula']);
});

test('erro de escrita mantém a última cópia recuperável e a nova tentativa grava a edição', async () => {
  const store = memoryStore(), statuses = [];
  let board = blank('Original');
  const writer = new DraftWriter('pasta', store, undefined, () => snapshot(board), (s) => statuses.push(s));
  await writer.flush();
  const write = store.write;
  store.write = async () => { throw new Error('Disco cheio'); };
  board = { ...board, title: 'Edição' };
  assert.equal(await writer.flush(), false);
  assert.deepEqual(statuses.at(-1), { kind: 'error', message: 'Disco cheio' });
  assert.equal([...store.rows.values()][0].board.title, 'Original');
  store.write = write;
  assert.equal(await writer.flush(), true);
  assert.equal([...store.rows.values()][0].board.title, 'Edição');
});

test('duas restaurações simultâneas preservam as duas aulas e a exclusão usa a versão esperada', async () => {
  const store = memoryStore(), board = blank('Original');
  const session = (title, meta) => new DraftWriter('pasta', store, meta,
    () => snapshot({ ...board, title }), () => {});
  await session('Original').flush();
  const [original] = store.rows.values();
  const a = session('Janela A', original.meta), b = session('Janela B', original.meta);
  await a.flush();
  assert.equal(await store.remove(original.meta), false);
  await b.flush();
  assert.deepEqual([...store.rows.values()].map((r) => r.board.title), ['Janela A', 'Janela B']);
  await a.flush(true);
  assert.deepEqual([...store.rows.values()].map((r) => r.board.title), ['Janela B']);
});

test('o adaptador Tauri transporta metadados, revisão e o arquivo portátil pelo IPC binário', async () => {
  const board = blank('Revisão de física');
  const camera = { x: -48, y: 32, zoom: 1.25 };
  const bytes = pack(board, camera);
  const meta = { id: crypto.randomUUID(), version: crypto.randomUUID(), workspace: '/quadros',
    boardId: board.id, title: board.title, updatedAt: Date.now(), origin: 'aula.wbs',
    entry: { name: 'aula.wbs', revision: 'base', size: 42, modified: 500 } };
  const commands = [];
  const previous = globalThis.window;
  globalThis.window = { __TAURI__: { core: { async invoke(command, args, options) {
    commands.push(command);
    switch (command) {
      case 'open_workspace': return { label: 'Quadros', id: '/quadros' };
      case 'write_draft': {
        assert.equal(options.headers['x-draft-previous'], 'anterior');
        const size = new DataView(args.buffer).getUint32(0, true);
        assert.deepEqual(JSON.parse(new TextDecoder().decode(args.subarray(4, 4 + size))), meta);
        assert.deepEqual(args.subarray(4 + size), bytes);
        return true;
      }
      case 'list_drafts': assert.equal(args.workspace, '/quadros'); return [meta];
      case 'read_draft': case 'remove_draft':
        assert.deepEqual(args, { id: meta.id, version: meta.version });
        return command === 'read_draft' ? bytes.buffer : true;
      default: assert.fail(command);
    }
  } } } };
  try {
    const space = await openWorkspace('recent');
    assert.equal(await space.drafts.write(meta, bytes, 'anterior'), true);
    const [row] = await space.drafts.list(space.id);
    const restored = await restoreDraft(space, row);
    assert.deepEqual(restored.board, board);
    assert.deepEqual(restored.camera, camera);
    assert.deepEqual(restored.entry, meta.entry);
    assert.equal(await space.drafts.remove(row), true);
    assert.deepEqual(commands, ['open_workspace', 'write_draft', 'list_drafts', 'read_draft', 'remove_draft']);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readDesktopOpen } from '../src/storage.ts';

const sample = readFileSync(new URL('./fixtures/whiteboardstruct-0.1.0.wbs', import.meta.url));
const name = 'Aula – seção 2.wbs';

function frame(member, bytes = new Uint8Array()) {
  const meta = new TextEncoder().encode(JSON.stringify({ name, member }));
  const body = new Uint8Array(4 + meta.length + bytes.length);
  new DataView(body.buffer).setUint32(0, meta.length, true);
  body.set(meta, 4);
  body.set(bytes, 4 + meta.length);
  return body.buffer;
}

test('a ativação distingue arquivos homônimos e preserva a semântica de importar uma aula externa', async () => {
  const entry = { entry: { name, revision: 'original' } };
  const workspace = { id: 'biblioteca', async load(key) { assert.equal(key, name); return entry; } };
  const requests = [frame(true), frame(false, sample), frame(false, sample), frame(false, [1, 2, 3])];
  globalThis.window = { __TAURI__: { core: { async invoke(cmd, args) {
    assert.equal(cmd, 'read_open_request');
    assert.equal(args.workspace, workspace.id);
    return requests[args.id];
  } } } };
  try {
    assert.equal(await readDesktopOpen(workspace, 0), entry);
    const a = await readDesktopOpen(workspace, 1);
    const b = await readDesktopOpen(workspace, 2);
    assert.equal(a.imported, true);
    assert.equal(a.entry, undefined);
    assert.equal(a.origin, name);
    assert.notEqual(a.libraryId, b.libraryId);
    assert.equal(a.board.id, b.board.id);
    await assert.rejects(readDesktopOpen(workspace, 3), /incompleto|danificado/);
  } finally { delete globalThis.window; }
});

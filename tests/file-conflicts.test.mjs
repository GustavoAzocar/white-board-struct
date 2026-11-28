import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FileProblem, nativeFileError, writeCopy } from '../src/file-conflicts.ts';
import { blank, initialCamera } from '../src/model.ts';
import { pack } from '../src/archive.ts';
import { openWorkspace } from '../src/storage.ts';

test('cópias simultâneas usam criação exclusiva e mantêm o arquivo que já existia', async () => {
  const files = new Map([['Aula.wbs', 'original']]);
  const space = { async write(name, bytes, revision) {
    assert.equal(revision, undefined);
    if (files.has(name)) throw new FileProblem('exists');
    files.set(name, bytes);
    return { name };
  } };
  const [a, b] = await Promise.all([writeCopy(space, 'Aula.wbs', 'turma A'), writeCopy(space, 'Aula', 'turma B')]);
  assert.deepEqual([a.name, b.name], ['Aula (2).wbs', 'Aula (3).wbs']);
  assert.deepEqual([...files.values()], ['original', 'turma A', 'turma B']);
  let attempts = 0;
  const offline = { async write() { attempts++; throw new FileProblem('unavailable'); } };
  await assert.rejects(writeCopy(offline, 'Aula', 'edição'), { kind: 'unavailable' });
  assert.equal(attempts, 1);
});

test('a ponte nativa lê arquivo e revisão juntos e mantém cada gravação na pasta escolhida', async () => {
  const document = blank('Minha aula');
  const bytes = pack(document, initialCamera);
  const entry = { name: 'Aula à tarde.wbs', revision: 'sha256:teste', size: bytes.length, modified: 100 };
  const meta = new TextEncoder().encode(JSON.stringify(entry));
  const frame = new Uint8Array(4 + meta.length + bytes.length);
  new DataView(frame.buffer).setUint32(0, meta.length, true);
  frame.set(meta, 4);
  frame.set(bytes, 4 + meta.length);
  const workspace = '/Aulas/Álgebra';
  const calls = [];
  globalThis.window = { __TAURI__: { core: { async invoke(command, args, options) {
    calls.push(command);
    if (command === 'open_workspace') {
      assert.deepEqual(args, { mode: 'choose', deferRemember: true });
      return { id: workspace, label: 'Álgebra' };
    }
    if (command === 'load_board') {
      assert.deepEqual(args, { name: entry.name, workspace });
      return frame.buffer;
    }
    if (command === 'write_board') {
      assert.deepEqual(options.headers, {
        'x-board-workspace': encodeURIComponent(workspace), 'x-board-name': encodeURIComponent(entry.name),
        'x-board-revision': entry.revision,
      });
      throw { kind: 'changed' };
    }
    if (command === 'remember_workspace') { assert.deepEqual(args, { workspace }); return; }
    assert.fail(command);
  } } } };
  try {
    const folder = await openWorkspace('choose', true);
    const disk = await folder.load(entry.name);
    assert.deepEqual(disk.entry, entry);
    assert.deepEqual(disk.board, document);
    await assert.rejects(folder.write(entry.name, bytes, entry.revision), { kind: 'changed' });
    assert.deepEqual(calls, ['open_workspace', 'load_board', 'write_board']);
    await folder.remember();
    assert.equal(calls.at(-1), 'remember_workspace');
    assert.equal(nativeFileError({ kind: 'io', message: 'Sem espaço' }).message, 'Sem espaço');
  } finally { delete globalThis.window; }
});

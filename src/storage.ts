import { cardFromPrefix, EXT, HEADER_SIZE, MAX_ARCHIVE, unpack } from './archive.ts';
import type { Card } from './archive.ts';
import { uid } from './model.ts';
import type { BoardDocument } from './model.ts';
import type { DraftMeta, DraftStore } from './recovery.ts';

export type Entry = { name: string; modified: number; size: number; revision: string };
export type OpenBoard = BoardDocument & {
  entry?: Entry; imported?: boolean; libraryId?: string; recovery?: DraftMeta; origin?: string;
};
export type LibraryEntry = Entry & { card?: Card };
export type Workspace = {
  id: string;
  label: string;
  drafts: DraftStore;
  entries(): Promise<Entry[]>;
  read(name: string, prefix?: boolean): Promise<Uint8Array<ArrayBuffer>>;
  write(name: string, bytes: Uint8Array<ArrayBuffer>, revision?: string): Promise<Entry>;
};
type FileRef = {
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Blob): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
};
type Directory = {
  name: string;
  kind: 'directory';
  values(): AsyncIterable<{ kind: string; name: string }>;
  getFileHandle(name: string, options?: { create: boolean }): Promise<FileRef>;
  requestPermission(arg: { mode: 'readwrite' }): Promise<string>;
  isSameEntry(other: Directory): Promise<boolean>;
};
type DesktopWindow = {
  onCloseRequested(handler: (event: { preventDefault(): void }) => void): Promise<() => void>;
  destroy(): Promise<void>;
};
declare global {
  interface Window {
    __TAURI__?: {
      core: {
        invoke<T>(name: string, args?: unknown, opts?: { headers: Record<string, string> }): Promise<T>;
      };
      window: { getCurrentWindow(): DesktopWindow };
    };
    showDirectoryPicker?: (options: { mode: 'readwrite'; id: string }) => Promise<Directory>;
  }
}
const call = <T>(name: string, args?: unknown, headers?: Record<string, string>) =>
  window.__TAURI__!.core.invoke<T>(name, args, headers ? { headers } : undefined);
export const native = () => !!window.__TAURI__;
export const canPick = () => native() || !!window.showDirectoryPicker;
export type Mode = 'default' | 'recent' | 'choose';
type BrowserRow = Entry & { data: Blob };
type Recent = { handle?: Directory; label: string };
const browserLabel = 'Neste navegador';
const changed = () =>
  new Error('O arquivo mudou desde a abertura. Exporte uma cópia para preservar suas alterações.');

let database: Promise<IDBDatabase> | undefined;
function db() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('whiteboardstruct-library', 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'name' });
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings');
      db.createObjectStore('drafts', { keyPath: 'id' }).createIndex('workspace', 'workspace');
    };
    let blocked = false;
    req.onblocked = () => {
      blocked = true;
      reject(new Error('Feche as outras abas do WhiteboardStruct e tente novamente.'));
    };
    req.onsuccess = () => {
      const connection = req.result;
      if (blocked) { connection.close(); return; }
      connection.onversionchange = () => { connection.close(); database = undefined; };
      resolve(connection);
    };
    req.onerror = () => reject(req.error);
  }).catch((error) => { database = undefined; throw error; }));
}
async function transaction<T>(
  store: string,
  mode: IDBTransactionMode,
  action: (s: IDBObjectStore, done: (v: T) => void) => void,
): Promise<T> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(store, mode);
    let result: T;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || (store === 'files' ? changed() : new Error('A gravação local foi interrompida.')));
    tx.onerror = () => reject(tx.error || new Error('Falha no armazenamento do navegador.'));
    action(tx.objectStore(store), (v) => {
      result = v;
    });
  });
}
const recent = () =>
  transaction<Recent | undefined>('settings', 'readonly', (s, done) => {
    const r = s.get('recent');
    r.onsuccess = () => done(r.result);
  });
const remember = (v: Recent) =>
  transaction<void>('settings', 'readwrite', (s) => {
    s.put(v, 'recent');
  });
const blobBytes = async (blob: Blob, prefix = false) => {
  if (!prefix && blob.size > MAX_ARCHIVE) throw new Error('O arquivo excede 128 MiB.');
  return new Uint8Array(await (prefix ? blob.slice(0, HEADER_SIZE) : blob).arrayBuffer());
};
type DraftRow = DraftMeta & { data: Blob };
const staleDraft = () => new Error('O rascunho mudou em outra janela. Atualize a lista.');
const browserDrafts: DraftStore = {
  list: (workspace) => transaction('drafts', 'readonly', (s, done) => {
    const req = s.index('workspace').getAll(workspace);
    req.onsuccess = () => done((req.result as DraftRow[]).map(({ data: _, ...meta }) => meta));
  }),
  async read(meta) {
    const row = await transaction<DraftRow | undefined>('drafts', 'readonly', (s, done) => {
      const req = s.get(meta.id);
      req.onsuccess = () => done(req.result);
    });
    if (!row || row.version !== meta.version || row.workspace !== meta.workspace) throw staleDraft();
    return blobBytes(row.data);
  },
  write: (meta, bytes, expected) => transaction('drafts', 'readwrite', (s, done) => {
    const req = s.get(meta.id);
    req.onsuccess = () => {
      if (req.result?.version !== expected) return done(false);
      s.put({ ...meta, data: new Blob([bytes]) });
      done(true);
    };
  }),
  remove: (meta) => transaction('drafts', 'readwrite', (s, done) => {
    const req = s.get(meta.id);
    req.onsuccess = () => {
      if (!req.result) return done(true);
      if (req.result.version !== meta.version) return done(false);
      s.delete(meta.id);
      done(true);
    };
  }),
};
const nativeDrafts: DraftStore = {
  list: (workspace) => call('list_drafts', { workspace }),
  read: async ({ id, version }) => new Uint8Array(await call<ArrayBuffer>('read_draft', { id, version })),
  write(meta, bytes, expected) {
    const header = new TextEncoder().encode(JSON.stringify(meta));
    if (header.length > HEADER_SIZE) throw new Error('A identificação do rascunho é longa demais.');
    const body = new Uint8Array(4 + header.length + bytes.length);
    new DataView(body.buffer).setUint32(0, header.length, true);
    body.set(header, 4);
    body.set(bytes, 4 + header.length);
    return call('write_draft', body, { 'x-draft-previous': expected ?? 'new' });
  },
  remove: ({ id, version }) => call('remove_draft', { id, version }),
};
function browserLibrary(): Workspace {
  return {
    id: 'browser', drafts: browserDrafts,
    label: browserLabel,
    entries: () =>
      transaction<Entry[]>('files', 'readonly', (s, done) => {
        const entries: Entry[] = [];
        const req = s.openCursor();
        req.onsuccess = () => {
          const c = req.result;
          if (c) {
            const { data: _, ...meta } = c.value as BrowserRow;
            entries.push(meta);
            c.continue();
          } else done(entries);
        };
      }),
    async read(name, prefix = false) {
      const row = await transaction<BrowserRow | undefined>('files', 'readonly', (s, done) => {
        const r = s.get(name);
        r.onsuccess = () => done(r.result);
      });
      if (!row) throw new Error('Quadro não encontrado.');
      return blobBytes(row.data, prefix);
    },
    write: (name, bytes, revision) =>
      transaction<Entry>('files', 'readwrite', (s, done) => {
        const read = s.get(name);
        read.onsuccess = () => {
          if ((read.result as BrowserRow | undefined)?.revision !== revision) {
            s.transaction.abort();
            return;
          }
          const entry = {
            name,
            modified: Date.now(),
            size: bytes.length,
            revision: crypto.randomUUID(),
          };
          s.put({ ...entry, data: new Blob([bytes]) });
          done(entry);
        };
      }),
  };
}
function fileEntry(f: File): Entry {
  return {
    name: f.name,
    size: f.size,
    modified: f.lastModified,
    revision: `${f.lastModified}-${f.size}`,
  };
}
async function folderId(dir: Directory): Promise<string> {
  type Folder = { id: string; handle: Directory };
  const resolve = async () => {
    const known = await transaction<Folder[]>('settings', 'readonly', (s, done) => {
      const req = s.get('folderIds');
      req.onsuccess = () => done(req.result ?? []);
    });
    for (const folder of known) if (await dir.isSameEntry(folder.handle)) return folder.id;
    const id = 'folder:' + uid();
    await transaction<void>('settings', 'readwrite', (s) => {
      s.put([...known, { id, handle: dir }], 'folderIds');
    });
    return id;
  };
  return navigator.locks ? navigator.locks.request('whiteboardstruct:folder-ids', resolve) : resolve();
}
function folderLibrary(dir: Directory, id: string): Workspace {
  const save = async (name: string, bytes: Uint8Array<ArrayBuffer>, revision?: string) => {
    let handle: FileRef | undefined;
    try {
      handle = await dir.getFileHandle(name);
    } catch (e) {
      if (!(e instanceof DOMException) || e.name !== 'NotFoundError') throw e;
    }
    if ((handle ? fileEntry(await handle.getFile()).revision : undefined) !== revision) throw changed();
    handle ??= await dir.getFileHandle(name, { create: true });
    const writer = await handle.createWritable();
    try {
      await writer.write(new Blob([bytes]));
      await writer.close();
    } catch (e) {
      await writer.abort().catch(() => {});
      throw e;
    }
    return fileEntry(await handle.getFile());
  };
  return {
    id, drafts: browserDrafts,
    label: dir.name,
    async entries() {
      const files: Entry[] = [];
      for await (const f of dir.values())
        if (f.kind === 'file' && f.name.toLowerCase().endsWith(EXT))
          files.push(fileEntry(await (await dir.getFileHandle(f.name)).getFile()));
      return files;
    },
    async read(name, prefix = false) {
      return blobBytes(await (await dir.getFileHandle(name)).getFile(), prefix);
    },
    write: async (name, bytes, rev) =>
      navigator.locks
        ? navigator.locks.request('whiteboardstruct:' + dir.name + ':' + name, () =>
            save(name, bytes, rev),
          )
        : save(name, bytes, rev),
  };
}
export async function workspaceOptions(): Promise<{ default: string; recent?: string | null }> {
  if (native()) return call('workspace_options');
  return { default: browserLabel, recent: (await recent())?.label };
}
export async function openWorkspace(mode: Mode): Promise<Workspace | undefined> {
  if (native()) {
    const folder = await call<{ label: string; id: string } | null>('open_workspace', { mode });
    if (folder)
      return {
        ...folder, drafts: nativeDrafts,
        entries: () => call<Entry[]>('list_boards'),
        read: async (name, prefix = false) =>
          new Uint8Array(await call<ArrayBuffer>('read_board', { name, prefix })),
        write: (name, bytes, rev) =>
          call<Entry>('write_board', bytes, {
            'x-board-name': encodeURIComponent(name),
            'x-board-revision': rev ?? 'new',
          }),
      };
    return;
  }
  let handle: Directory | undefined;
  if (mode === 'choose') {
    if (!window.showDirectoryPicker)
      throw new Error(
        'Este navegador permite usar a biblioteca local e exportar quadros. O aplicativo desktop também permite escolher pastas do computador.',
      );
    try {
      handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'whiteboardstruct' });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      throw e;
    }
  } else if (mode === 'recent') {
    const last = await recent();
    if (!last) throw new Error('Selecione a pasta novamente.');
    handle = last.handle;
    if (handle && (await handle.requestPermission({ mode: 'readwrite' })) !== 'granted')
      throw new Error('Acesso à pasta não concedido.');
  }
  const library = handle ? folderLibrary(handle, await folderId(handle)) : browserLibrary();
  await remember({ label: library.label, handle });
  return library;
}
export async function listCards(space: Workspace): Promise<LibraryEntry[]> {
  const entries = (await space.entries()).sort((a, b) => b.modified - a.modified);
  const cards: LibraryEntry[] = [];
  for (let n = 0; n < entries.length; n += 8) {
    const batch = await Promise.all(
      entries.slice(n, n + 8).map(async (e) => {
        try {
          return { ...e, card: cardFromPrefix(await space.read(e.name, true)) };
        } catch {
          return e;
        }
      }),
    );
    cards.push(...batch);
  }
  return cards;
}
export async function importPackage(file: File): Promise<OpenBoard> {
  const document = unpack(await blobBytes(file));
  return { ...document, imported: true, origin: file.name, libraryId: uid() };
}

export async function restoreDraft(space: Workspace, meta: DraftMeta): Promise<OpenBoard> {
  if (meta.workspace !== space.id) throw staleDraft();
  const doc = unpack(await space.drafts.read(meta));
  if (doc.board.id !== meta.boardId) throw new Error('O quadro do rascunho é inválido.');
  return { ...doc, recovery: meta, entry: meta.entry, libraryId: meta.libraryId, origin: meta.origin };
}

export async function exportPackage(name: string, bytes: Uint8Array<ArrayBuffer>) {
  if (native())
    return call<boolean>('export_board', bytes, { 'x-board-name': encodeURIComponent(name) });
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return true;
}

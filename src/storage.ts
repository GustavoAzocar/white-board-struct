import { cardFromPrefix, EXT, HEADER_SIZE, MAX_ARCHIVE, unpack } from './archive.ts';
import type { Card } from './archive.ts';
import { uid } from './model.ts';
import type { BoardDocument } from './model.ts';

export type Entry = { name: string; modified: number; size: number; revision: string };
export type OpenBoard = BoardDocument & { entry?: Entry; imported?: boolean; libraryId?: string };
export type LibraryEntry = Entry & { card?: Card };
export type Workspace = {
  label: string;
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
    const req = indexedDB.open('whiteboardstruct-library', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('files', { keyPath: 'name' });
      req.result.createObjectStore('settings');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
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
    tx.onabort = () => reject(tx.error || changed());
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
function browserLibrary(): Workspace {
  return {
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
function folderLibrary(dir: Directory): Workspace {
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
    const label = await call<string | null>('open_workspace', { mode });
    if (label)
      return {
        label,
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
  const library = handle ? folderLibrary(handle) : browserLibrary();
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
  return { ...document, imported: true, libraryId: uid() };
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

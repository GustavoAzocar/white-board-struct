import { pack } from './archive.ts';
import { uid } from './model.ts';
import type { BoardDocument } from './model.ts';
import type { Entry } from './storage.ts';

export type DraftSource = { origin: string; entry?: Entry; libraryId?: string };
export type DraftMeta = DraftSource & {
  id: string;
  version: string;
  workspace: string;
  boardId: string;
  title: string;
  updatedAt: number;
};
export type DraftStore = {
  list(workspace: string): Promise<DraftMeta[]>;
  read(meta: DraftMeta): Promise<Uint8Array<ArrayBuffer>>;
  write(meta: DraftMeta, bytes: Uint8Array<ArrayBuffer>, expected?: string): Promise<boolean>;
  remove(meta: DraftMeta): Promise<boolean>;
};
export type DraftSnapshot = BoardDocument & DraftSource;
export type DraftStatus =
  | { kind: 'idle' | 'pending' }
  | { kind: 'saved'; time: number }
  | { kind: 'error'; message: string };
const waiting: DraftStatus = { kind: 'pending' };
const idle: DraftStatus = { kind: 'idle' };

export class DraftWriter {
  private id: string;
  private last?: DraftMeta;
  private timer?: ReturnType<typeof setTimeout>;
  private tail: Promise<boolean> = Promise.resolve(true);
  private generation = 0;
  private active = true;
  private inFlight = 0;
  private workspace: string;
  private readonly store: DraftStore;
  private readonly snapshot: () => DraftSnapshot | null;
  private readonly report: (status: DraftStatus) => void;

  constructor(workspace: string, store: DraftStore, restored: DraftMeta | undefined,
    snapshot: () => DraftSnapshot | null, report: (status: DraftStatus) => void) {
    this.workspace = workspace;
    this.store = store;
    this.last = restored;
    this.id = restored?.id ?? uid();
    this.snapshot = snapshot;
    this.report = report;
  }

  setWorkspace(id: string) { this.workspace = id; }

  schedule = () => {
    if (!this.active) return;
    this.generation++;
    clearTimeout(this.timer);
    this.report(waiting);
    this.timer = setTimeout(() => { void this.flush(); }, 1000);
  };

  get scheduled() { return this.timer !== undefined; }
  get hasWork() { return this.scheduled || !!this.last || this.inFlight > 0; }

  // A save, undo or discard joins the same queue as timed writes. Only the latest
  // request reports success, and cleanup compares the version we actually wrote.
  flush(discard = false): Promise<boolean> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const generation = ++this.generation;
    this.inFlight++;
    const run = async () => {
      try {
        if (generation !== this.generation || !this.active) return false;
        const doc = discard ? null : this.snapshot();
        if (doc) {
          const { board, camera, ...source } = doc;
          const bytes = pack(board, camera);
          const meta: DraftMeta = {
            ...source, id: this.id, version: uid(), workspace: this.workspace,
            boardId: board.id, title: board.title, updatedAt: Date.now(),
          };
          if (!await this.store.write(meta, bytes, this.last?.version)) {
            // Another window recovered the same draft. Keep both editing sessions.
            meta.id = uid();
            if (!await this.store.write(meta, bytes)) throw new Error('Não foi possível criar o rascunho.');
            this.id = meta.id;
          }
          this.last = meta;
        } else if (this.last) {
          await this.store.remove(this.last);
          this.last = undefined;
        }
        if (!this.active || generation !== this.generation) return false;
        this.report(this.last ? { kind: 'saved', time: this.last.updatedAt } : idle);
        return true;
      } catch (e) {
        if (this.active && generation === this.generation)
          this.report({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
        return false;
      } finally {
        this.inFlight--;
      }
    };
    this.tail = this.tail.then(run);
    return this.tail;
  }

  dispose() {
    this.active = false;
    clearTimeout(this.timer);
  }
}

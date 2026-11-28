import type { Board, Item } from './model';

const MAX_UNDO = 80;

export type BoardHistory = {
  past: Board[];
  present: Board;
  future: Board[];
  saved: Board | null;
};

export function createHistory(board: Board, saved: Board | null = board): BoardHistory {
  return { past: [], present: board, future: [], saved };
}

// Items are immutable after a gesture ends. Editing a stroke keeps its points array,
// and every snapshot that uses an image keeps the exact same asset and bytes.
function sameItem(a: Item, b: Item): boolean {
  if (a === b) return true;
  if (a.id !== b.id || a.kind !== b.kind) return false;
  if (a.kind === 'mind-map' && b.kind === 'mind-map') {
    return a.x === b.x && a.y === b.y && a.rootId === b.rootId &&
      (a.topics === b.topics || (a.topics.length === b.topics.length && a.topics.every((topic, n) => {
        const other = b.topics[n];
        return topic.id === other.id && topic.parentId === other.parentId && topic.label === other.label;
      })));
  }
  const other: Record<string, unknown> = b;
  const fields = Object.entries(a);
  return fields.length === Object.keys(other).length &&
    fields.every(([key, value]) => Object.hasOwn(other, key) && other[key] === value);
}

function sameContent(a: Board, b: Board): boolean {
  if (a === b) return true;
  if (a.id !== b.id || a.title !== b.title || a.created !== b.created || a.grid !== b.grid)
    return false;
  if (a.items.length !== b.items.length) return false;
  if (a.items !== b.items && !a.items.every((item, n) => sameItem(item, b.items[n])))
    return false;
  if (a.assets === b.assets) return true;
  const keys = Object.keys(a.assets);
  return keys.length === Object.keys(b.assets).length &&
    keys.every((key) => a.assets[key] === b.assets[key]);
}

export function hasUnsavedContent(history: BoardHistory): boolean {
  return !history.saved || !sameContent(history.present, history.saved);
}

export function record(history: BoardHistory, next: Board): BoardHistory {
  if (sameContent(history.present, next)) return history;
  const past = [...history.past, history.present];
  if (past.length > MAX_UNDO) past.shift();
  return { ...history, past, present: next, future: [] };
}

export function step(history: BoardHistory, direction: 'undo' | 'redo'): BoardHistory {
  if (direction === 'undo') {
    const previous = history.past.at(-1);
    if (!previous) return history;
    return {
      ...history,
      past: history.past.slice(0, -1),
      present: previous,
      future: [...history.future, history.present],
    };
  }
  const next = history.future.at(-1);
  if (!next) return history;
  return {
    ...history,
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(0, -1),
  };
}

export function markSaved(history: BoardHistory, written: Board): BoardHistory {
  return history.saved === written ? history : { ...history, saved: written };
}

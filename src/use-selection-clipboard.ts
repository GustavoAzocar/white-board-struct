import { useEffect, useRef } from 'react';
import { removeItems } from './model';
import type { Board, Point } from './model';
import { clipboardText, copySelection, pasteSelection, readClipboardText } from './selection-clipboard';

type Fragment = NonNullable<ReturnType<typeof copySelection>>;
// Shared by successive editors in this window, including when the system clipboard is unavailable.
let localCopy: Fragment | null = null;

type ClipboardEditor = {
  current(): Board;
  selected: string[];
  destination(): Point;
  blocked(): boolean;
  change(board: Board): void;
  select(ids: string[]): void;
  notice(message: string): void;
};

export function useSelectionClipboard(editor: ClipboardEditor) {
  const active = useRef(true);
  const writing = useRef(false);
  const latest = useRef(editor);
  latest.current = editor;
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function insert(fragment: Fragment, duplicate = false) {
    const result = pasteSelection(editor.current(), fragment, duplicate ? undefined : editor.destination());
    editor.change(result.board);
    editor.select(result.ids);
  }
  async function copy(cut: boolean) {
    if (writing.current) return;
    const board = editor.current();
    const ids = new Set(editor.selected);
    const fragment = copySelection(board, ids);
    if (!fragment) {
      editor.notice('Para copiar uma seta, selecione também as duas formas ligadas.');
      return;
    }
    localCopy = fragment;
    writing.current = true;
    try {
      await navigator.clipboard.writeText(clipboardText(fragment));
    } catch {
      if (active.current) editor.notice(cut
        ? 'O recorte foi bloqueado. Os originais foram mantidos. Ctrl+Alt+V cola a cópia local.'
        : 'Cópia disponível nesta janela. Use Ctrl+Alt+V para colar.');
      return;
    } finally {
      writing.current = false;
    }
    if (!cut || !active.current) return;
    const now = latest.current;
    if (now.blocked() || now.current() !== board ||
        ids.size !== now.selected.length || now.selected.some(id => !ids.has(id))) {
      now.notice('Seleção copiada. O quadro mudou durante o recorte e os originais foram mantidos.');
      return;
    }
    now.change(removeItems(board, ids));
    now.select([]);
  }

  function keyDown(event: KeyboardEvent) {
    const key = event.key.toLowerCase();
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || editor.blocked()) return;
    const localPaste = event.altKey && key === 'v';
    if (!localPaste && (event.altKey || !editor.selected.length || !['c', 'x', 'd'].includes(key))) return;
    event.preventDefault();
    try {
      if (localPaste) {
        if (localCopy) insert(localCopy);
        else editor.notice('Ainda não há uma seleção copiada nesta janela.');
      } else if (key === 'd') {
        const fragment = copySelection(editor.current(), new Set(editor.selected));
        if (fragment) insert(fragment, true);
        else editor.notice('Para duplicar uma seta, selecione também as duas formas ligadas.');
      } else void copy(key === 'x').catch(error => editor.notice(String(error)));
    } catch (error) {
      editor.notice(error instanceof Error ? error.message : String(error));
    }
  }
  function pasteText(text: string) {
    try {
      const fragment = readClipboardText(text);
      if (!fragment) return false;
      if (!editor.blocked()) insert(fragment);
    } catch (error) {
      editor.notice(error instanceof Error ? error.message : String(error));
    }
    return true;
  }
  return { keyDown, pasteText };
}

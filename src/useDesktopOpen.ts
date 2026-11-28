import { useEffect, useReducer, useRef } from 'react';
import { readDesktopOpen } from './storage';
import type { OpenBoard, Workspace } from './storage';
import { errorMessage } from './ui';

// The library and editor replace each other in the same webview. Finish an accepted
// request before the next screen checks the native queue.
let delivery = Promise.resolve();

export function useDesktopOpen(space: Workspace, ready: boolean,
  open: (board: OpenBoard) => void, notice: (message: string) => void) {
  const [signal, wake] = useReducer((n: number) => n + 1, 0);
  const receive = useRef(open);
  receive.current = open;
  useEffect(() => {
    const win = window.__TAURI__?.window.getCurrentWindow();
    if (!win) return;
    let active = true;
    let stop: (() => void) | undefined;
    win.listen('wbs-file-open', wake).then((off) => {
      if (!active) { off(); return; }
      stop = off;
      wake(); // Also pick up requests received before subscription or folder selection.
    }).catch((e) => { if (active) notice(errorMessage(e)); });
    return () => { active = false; stop?.(); };
  }, [notice]);

  useEffect(() => {
    const bridge = window.__TAURI__?.core;
    if (!bridge || !ready || !signal) return;
    let active = true;
    async function deliver() {
      if (!active || !bridge) return;
      const id = await bridge.invoke<number | null>('next_open_request');
      if (!active || id === null) return;
      let board: OpenBoard | undefined;
      try {
        board = await readDesktopOpen(space, id);
      } catch (error) {
        if (!active) return;
        notice(errorMessage(error));
      }
      if (!active) return; // The new screen can still read the same native request.
      if (board) receive.current(board);
      await bridge.invoke('finish_open_request', { id });
      if (active) wake();
    }
    delivery = delivery.then(deliver).catch((e) => { if (active) notice(errorMessage(e)); });
    return () => { active = false; };
  }, [space, ready, signal, notice]);
}

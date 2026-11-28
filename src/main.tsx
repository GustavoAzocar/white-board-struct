import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { X } from 'lucide-react';
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import { Editor } from './Editor';
import { Setup, Library } from './Library';
import type { OpenBoard, Workspace } from './storage';
import './style.css';

function App() {
  const [space, setSpace] = useState<Workspace>(),
    [setup, setSetup] = useState(true),
    [board, setBoard] = useState<OpenBoard>();
  const [message, setMessage] = useState<{ text: string; id: number } | null>(null);
  const notice = useCallback((text: string) => setMessage({ text, id: performance.now() }), []);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 6500);
    return () => clearTimeout(t);
  }, [message]);
  return (
    <>
      {board && space ? (
        <Editor
          key={board.libraryId ?? board.board.id}
          initial={board}
          space={space}
          onOpen={setBoard}
          onBack={() => setBoard(undefined)}
          notice={notice}
        />
      ) : setup || !space ? (
        <Setup
          onOpen={(s) => {
            setSpace(s);
            setSetup(false);
          }}
          onCancel={space ? () => setSetup(false) : undefined}
          notice={notice}
        />
      ) : (
        <Library space={space} onSwitch={() => setSetup(true)} onBoard={setBoard} notice={notice} />
      )}
      {message && (
        <div className="toast" role="status">
          <span>{message.text}</span>
          <button aria-label="Dispensar mensagem" onClick={() => setMessage(null)}>
            <X size={15} />
          </button>
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById('root')!).render(<App />);

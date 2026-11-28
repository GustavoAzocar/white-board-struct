import { useEffect, useRef, useState } from 'react';
import type { DraftMeta } from './recovery';
import { restoreDraft } from './storage';
import type { OpenBoard, Workspace } from './storage';
import { Modal, errorMessage } from './ui';

const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function RecoveryList({ space, refresh, onBoard }: {
  space: Workspace; refresh: number; onBoard: (board: OpenBoard) => void;
}) {
  const [drafts, setDrafts] = useState<DraftMeta[]>([]);
  const [retry, setRetry] = useState(0), [error, setError] = useState('');
  const [confirm, setConfirm] = useState<DraftMeta>();
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    setError('');
    space.drafts.list(space.id).then((rows) => {
      if (active) setDrafts(rows.sort((a, b) => b.updatedAt - a.updatedAt));
    }).catch((e) => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [space, refresh, retry]);

  async function restore(meta: DraftMeta) {
    if (busy) return;
    setBusy(true);
    try {
      const next = await restoreDraft(space, meta);
      if (mounted.current) onBoard(next);
    } catch (e) {
      setError(errorMessage(e));
    } finally { setBusy(false); }
  }
  async function discard(meta: DraftMeta) {
    if (busy) return;
    setBusy(true);
    try {
      if (!await space.drafts.remove(meta)) throw new Error('O rascunho mudou em outra janela. Atualize a lista.');
      setDrafts((rows) => rows.filter((row) => row.id !== meta.id));
      setError('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setConfirm(undefined);
      setBusy(false);
    }
  }
  if (!drafts.length && !error) return null;
  return (
    <section className="recovery-list" aria-label="Rascunhos de recuperação">
      <h2>Rascunhos de recuperação</h2>
      {error && <p role="alert">{error} <button className="text-button" onClick={() => setRetry((n) => n + 1)}>Atualizar rascunhos</button></p>}
      {drafts.map((draft) => (
        <div className="recovery-row" role="group" aria-label={draft.title} key={draft.id}>
          <div>
            <strong>{draft.title}</strong>
            <small><time dateTime={new Date(draft.updatedAt).toISOString()}>{date.format(draft.updatedAt)}</time> · {draft.origin}</small>
          </div>
          <div className="recovery-actions">
            <button className="btn outline" disabled={busy} onClick={() => void restore(draft)}>Restaurar</button>
            <button className="text-button" disabled={busy} onClick={() => setConfirm(draft)}>Descartar</button>
          </div>
        </div>
      ))}
      {confirm && <Modal title="Descartar rascunho?" onClose={() => { if (!busy) setConfirm(undefined); }}>
        <p>O rascunho de <strong>{confirm.title}</strong> de {date.format(confirm.updatedAt)} será excluído.</p>
        <div className="modal-buttons">
          <button className="btn outline" disabled={busy} onClick={() => setConfirm(undefined)}>Manter rascunho</button>
          <button className="btn primary" disabled={busy} onClick={() => void discard(confirm)}>Descartar rascunho</button>
        </div>
      </Modal>}
    </section>
  );
}

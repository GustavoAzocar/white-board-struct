import type { FileProblemKind } from './file-conflicts';
import { canPick } from './storage';
import type { Workspace } from './storage';
import { Modal } from './ui';

export type FileConflict = {
  kind: FileProblemKind | 'destination';
  target: Workspace;
  operation: 'save' | 'copy';
};
const titles = {
  changed: 'O arquivo foi alterado',
  missing: 'O arquivo foi movido ou removido',
  unavailable: 'A pasta está indisponível',
  exists: 'O nome do arquivo já está em uso',
  destination: 'Salvar em outra pasta',
};

export function FileConflictDialog({
  conflict, filename, name, setName, error, busy, onClose, onCopy, onReload, onPick, onRetry, onExport,
}: {
  conflict: FileConflict; filename?: string; name: string; setName: (name: string) => void;
  error: string; busy: boolean; onClose: () => void; onCopy: () => void; onReload: () => void;
  onPick: () => void; onRetry: () => void; onExport: () => void;
}) {
  const { kind, target } = conflict;
  return (
    <Modal title={titles[kind]} onClose={onClose}>
      {kind === 'changed' && <p>Existe outra versão de <strong>{filename}</strong>. Ao reabrir o arquivo, suas edições ficam em <strong>Rascunhos de recuperação</strong> na biblioteca.</p>}
      {kind === 'missing' && <p>O arquivo <strong>{filename}</strong> saiu da pasta <strong>{target.label}</strong>. Você pode salvar o quadro atual com outro nome ou selecionar a pasta novamente.</p>}
      {kind === 'unavailable' && <p>Reconecte <strong>{target.label}</strong> ou conceda acesso à pasta para voltar a salvar. Também é possível exportar o quadro atual.</p>}
      {kind === 'exists' && <p>Um item na pasta <strong>{target.label}</strong> já usa esse nome. Salve o quadro atual como uma cópia.</p>}
      {kind === 'destination' && <p>A cópia será gravada em <strong>{target.label}</strong>. Depois de salvar, o editor passará a usar esse arquivo.</p>}
      {error && <p className="conflict-error" role="alert">{error}</p>}
      {kind !== 'unavailable' && (
        <form className="copy-form" onSubmit={(e) => { e.preventDefault(); if (!busy && name.trim()) onCopy(); }}>
          <label htmlFor="copy-name">Nome da cópia</label>
          <div><input id="copy-name" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} required />
            <button className="btn primary" disabled={busy || !name.trim()}>Salvar cópia</button></div>
        </form>
      )}
      <div className="modal-buttons">
        {kind === 'changed' && <button className="btn outline" disabled={busy} onClick={onReload}>Reabrir versão do disco</button>}
        {kind === 'unavailable' && <button className="btn primary" disabled={busy} onClick={onRetry}>Tentar salvar novamente</button>}
        {canPick() && <button className="btn outline" disabled={busy} onClick={onPick}>Selecionar pasta novamente</button>}
        {kind === 'unavailable' && <button className="btn outline" disabled={busy} onClick={onExport}>Exportar cópia</button>}
        <button className="btn quiet" disabled={busy} onClick={onClose}>Continuar editando</button>
      </div>
    </Modal>
  );
}

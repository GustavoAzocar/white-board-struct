import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeft,
  CircleHelp,
  Diamond,
  Ellipsis,
  Eraser,
  Expand,
  GitFork,
  Grid2X2,
  Hand,
  Highlighter,
  ImagePlus,
  Minus,
  MousePointer2,
  Network,
  Pencil,
  Play,
  Plus,
  Redo2,
  RectangleHorizontal,
  Save,
  Trash2,
  Type,
  Undo2,
  X,
  ArrowUpRight,
  Check,
  Pipette,
  PenLine,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { DesktopOpen } from './DesktopOpen';
import { BoardCanvas } from './BoardCanvas';
import type { Brush, CanvasActions } from './BoardCanvas';
import {
  appendMindMapTopic, colors, createMindMap, findDirectionalMindMapTopic, insertMindMapSibling,
  isMindMapDirection, MAX_MIND_MAP_LABEL, MAX_MIND_MAP_TOPICS, removeItems, renameMindMapTopic, uid,
} from './model';
import type { Board, Camera, MindMap, Point, ShapeKind, Tool } from './model';
import { createHistory, hasUnsavedContent, markSaved, record, step } from './history';
import type { BoardHistory } from './history';
import { DraftWriter } from './recovery';
import type { DraftStatus } from './recovery';
import { filename, pack } from './archive';
import { FileProblem, writeCopy } from './file-conflicts';
import { FileConflictDialog } from './FileConflictDialog';
import type { FileConflict } from './FileConflictDialog';
import { exportPackage, importPackage, openWorkspace } from './storage';
import type { OpenBoard, Workspace } from './storage';
import { thumbnail } from './scene';
import { IconButton, Mark, Modal, OpenFileButton, errorMessage } from './ui';

type Destination = 'library' | 'close' | OpenBoard;
type FileOperation = 'read' | 'write' | 'leave' | null;
type TopicCommand = 'append' | 'above' | 'below' | 'rename';
type TopicPrompt =
  | { kind: 'create'; at: Point }
  | { kind: TopicCommand; mapId: string; topicId: string; label: string };
const topicTitles = {
  create: 'Criar mapa mental',
  append: 'Adicionar ramo',
  above: 'Criar irmão acima',
  below: 'Criar irmão abaixo',
  rename: 'Renomear tópico',
};

function TopicDialog({ prompt, onClose, onConfirm }: {
  prompt: TopicPrompt;
  onClose: () => void;
  onConfirm: (label: string) => void;
}) {
  const [label, setLabel] = useState(prompt.kind === 'rename' ? prompt.label : '');
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const title = topicTitles[prompt.kind];
  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="copy-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (label.trim()) onConfirm(label.trim());
        }}
      >
        <label htmlFor="mind-map-topic-name">Nome do tópico</label>
        {prompt.kind === 'append' && <p>Ramo de {prompt.label}</p>}
        {(prompt.kind === 'above' || prompt.kind === 'below') && <p>
          {prompt.kind === 'above' ? 'Acima de' : 'Abaixo de'} {prompt.label}
        </p>}
        <div>
          <textarea
            id="mind-map-topic-name"
            ref={field}
            value={label}
            rows={3}
            maxLength={MAX_MIND_MAP_LABEL}
            required
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              if (!e.repeat && label.trim()) e.currentTarget.form?.requestSubmit();
            }}
          />
        </div>
        <footer className="modal-buttons">
          <button className="btn secondary" type="button" onClick={onClose}>Cancelar</button>
          <button className="btn primary" type="submit" disabled={!label.trim()}>{title}</button>
        </footer>
      </form>
    </Modal>
  );
}
const editedTitle = (value: string, original: string) =>
  value === original ? original : value.trim() || 'Quadro sem título';
const tools: { id: Tool | 'image'; name: string; key: string; icon: LucideIcon }[] = [
  { id: 'select', name: 'Selecionar', key: 'V', icon: MousePointer2 },
  { id: 'hand', name: 'Mover quadro', key: 'H', icon: Hand },
  { id: 'pen', name: 'Caneta', key: 'P', icon: Pencil },
  { id: 'marker', name: 'Marca-texto', key: 'M', icon: Highlighter },
  { id: 'eraser', name: 'Borracha', key: 'E', icon: Eraser },
  { id: 'text', name: 'Texto', key: 'T', icon: Type },
  { id: 'shape', name: 'Fluxograma', key: 'F', icon: Network },
  { id: 'mind-map', name: 'Mapa mental', key: 'G', icon: GitFork },
  { id: 'image', name: 'Inserir imagem', key: 'I', icon: ImagePlus },
];
const hints: Record<Tool, string> = {
  select: 'Clique para selecionar e arraste para mover',
  hand: 'Arraste para navegar pelo quadro',
  pen: 'Arraste para desenhar',
  marker: 'Arraste para destacar',
  eraser: 'Passe sobre um objeto para apagá-lo',
  text: 'Clique onde deseja escrever',
  shape: 'Clique para posicionar a forma',
  connect: 'Selecione duas formas para conectá-las',
  'mind-map': 'Clique para posicionar o tema central',
};
const figureTools: { id: ShapeKind | 'connect'; name: string; icon: LucideIcon }[] = [
  { id: 'process', name: 'Processo', icon: RectangleHorizontal },
  { id: 'decision', name: 'Decisão', icon: Diamond },
  { id: 'terminal', name: 'Início / fim', icon: Ellipsis },
  { id: 'connect', name: 'Conectar', icon: ArrowUpRight },
];
export function Editor({
  initial,
  space,
  onOpen,
  onWorkspace,
  onBack,
  notice,
}: {
  initial: OpenBoard;
  space: Workspace;
  onOpen: (next: OpenBoard) => void;
  onWorkspace: (space: Workspace) => void;
  onBack: () => void;
  notice: (s: string) => void;
}) {
  const [timeline, setTimeline] = useState(() =>
    createHistory(initial.board, initial.recovery || (initial.imported && !initial.entry) ? null : initial.board),
  );
  const latest = useRef(timeline);
  const board = timeline.present;
  const [camera, setCameraState] = useState(initial.camera),
    cam = useRef(camera);
  const [entry, setEntry] = useState(initial.entry),
    file = useRef(initial.entry);
  const [tool, setTool] = useState<Tool>('pen'),
    [brush, setBrush] = useState<Brush>({ color: colors[1][1], width: 4, size: 30, shape: 'process' });
  const [selected, select] = useState<string | null>(null),
    [selectedTopic, setSelectedTopic] = useState<string>(),
    [present, setPresent] = useState(false),
    [help, setHelp] = useState(false);
  const [topicPrompt, setTopicPrompt] = useState<TopicPrompt | null>(null);
  const [exit, setExit] = useState<Destination | null>(null),
    [busy, setBusy] = useState<FileOperation>(null),
    lock = useRef<FileOperation>(null);
  const [conflict, setConflict] = useState<FileConflict | null>(null);
  const [copyName, setCopyName] = useState('');
  const [conflictError, setConflictError] = useState('');
  const [title, setTitle] = useState(board.title),
    input = useRef<HTMLInputElement>(null),
    imageInput = useRef<HTMLInputElement>(null);
  const canvas = useRef<CanvasActions>(null);
  const selectTool = useRef<HTMLButtonElement>(null);
  const requestedTopicFocus = useRef<{ mapId: string; topicId: string } | null>(null);
  useEffect(() => {
    const focus = requestedTopicFocus.current;
    if (topicPrompt || !focus) return;
    requestedTopicFocus.current = null;
    canvas.current?.focusTopic(focus.mapId, focus.topicId);
  }, [board, topicPrompt]);
  const [canvasPending, setCanvasPending] = useState(false);
  const [draftStatus, setDraftStatus] = useState<DraftStatus>(
    initial.recovery ? { kind: 'saved', time: initial.recovery.updatedAt } : { kind: 'idle' },
  );
  const [writer] = useState(() => new DraftWriter(space.id, space.drafts, initial.recovery, () => {
    const history = latest.current;
    let document = canvas.current?.snapshot() ?? history.present;
    const name = editedTitle(input.current?.value ?? document.title, document.title);
    if (document.title !== name) document = { ...document, title: name };
    if (!hasUnsavedContent({ ...history, present: document })) return null;
    return {
      board: document, camera: cam.current, entry: file.current, libraryId: initial.libraryId,
      origin: file.current?.name ?? initial.origin ?? 'Quadro novo',
    };
  }, setDraftStatus));
  useEffect(() => {
    if (initial.imported && !initial.recovery) writer.schedule();
    const onHidden = () => {
      if (document.visibilityState === 'hidden' && writer.scheduled) void writer.flush();
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      writer.dispose();
    };
  }, [writer, initial]);
  const current = useCallback(() => latest.current.present, []);
  const update = useCallback((next: BoardHistory) => {
    if (next !== latest.current) {
      const edited = next.present !== latest.current.present;
      latest.current = next;
      setTimeline(next);
      if (edited) writer.schedule();
    }
  }, [writer]);
  const change = useCallback((next: Board) => update(record(latest.current, next)), [update]);
  const onCamera = useCallback((next: Camera) => {
    cam.current = next;
    setCameraState(next);
    if (writer.hasWork || hasUnsavedContent(latest.current)) writer.schedule();
  }, [writer]);
  const item = board.items.find((i) => i.id === selected);
  const topic = item?.kind === 'mind-map'
    ? item.topics.find((topic) => topic.id === selectedTopic) ?? item.topics.find((topic) => topic.id === item.rootId)
    : undefined;
  const pending = canvasPending || editedTitle(title, board.title) !== board.title;
  const dirty = useMemo(() => hasUnsavedContent(timeline), [timeline]) || pending;
  const hasPendingInput = useCallback(() => {
    const original = current().title;
    return !!canvas.current?.hasPending() ||
      editedTitle(input.current?.value ?? original, original) !== original;
  }, [current]);
  function applyTitle() {
    const b = current();
    const value = editedTitle(input.current?.value ?? b.title, b.title);
    setTitle(value);
    if (value !== b.title) change({ ...b, title: value });
  }
  function flush() {
    canvas.current?.finish();
    applyTitle();
  }
  function history(forward = false) {
    canvas.current?.cancel();
    const next = step(latest.current, forward ? 'redo' : 'undo');
    if (next === latest.current) return;
    const topicHadFocus = document.activeElement?.hasAttribute('data-topic');
    update(next);
    setTitle(next.present.title);
    const map = next.present.items.find((item) => item.id === selected);
    if (map?.kind === 'mind-map') {
      const requested = map.topics.find((entry) => entry.id === selectedTopic)?.id ?? map.rootId;
      if (topicHadFocus) requestedTopicFocus.current = { mapId: map.id, topicId: requested };
      selectItem(map.id, requested);
    } else selectItem(null);
  }
  function activate(next: Tool | 'image') {
    canvas.current?.finish();
    if (next === 'image') {
      imageInput.current?.click();
      return;
    }
    setTool(next);
    if (next !== 'select') select(null);
  }
  function selectItem(id: string | null, topicId?: string) {
    select(id);
    setSelectedTopic(topicId);
  }
  function promptTopic(map: MindMap, topicId: string, command: TopicCommand) {
    const reference = map.topics.find((topic) => topic.id === topicId);
    if (!reference || (command !== 'rename' && map.topics.length >= MAX_MIND_MAP_TOPICS)) return;
    const kind = reference.parentId === null && command !== 'rename' ? 'append' : command;
    setTopicPrompt({ kind, mapId: map.id, topicId, label: reference.label });
  }
  function closeTopicPrompt() {
    if (topicPrompt && topicPrompt.kind !== 'create') {
      requestedTopicFocus.current = { mapId: topicPrompt.mapId, topicId: topicPrompt.topicId };
    }
    setTopicPrompt(null);
  }
  function confirmTopic(label: string) {
    if (!topicPrompt) return;
    const b = current();
    if (topicPrompt.kind === 'create') {
      const map = createMindMap(topicPrompt.at, label);
      change({ ...b, items: [...b.items, map] });
      selectItem(map.id, map.rootId);
      requestedTopicFocus.current = { mapId: map.id, topicId: map.rootId };
      setTool('select');
    } else {
      const { kind, mapId, topicId: referenceId } = topicPrompt;
      const map = b.items.find((item) => item.id === mapId);
      if (map?.kind !== 'mind-map') return closeTopicPrompt();
      const topicId = kind === 'rename' ? referenceId : uid();
      let next: MindMap;
      if (kind === 'rename') next = renameMindMapTopic(map, topicId, label);
      else if (kind === 'append') next = appendMindMapTopic(map, { id: topicId, parentId: referenceId, label });
      else next = insertMindMapSibling(map, referenceId, { id: topicId, label }, kind);
      if (next !== map) change({ ...b, items: b.items.map((item) => item.id === map.id ? next : item) });
      const focusId = next === map ? referenceId : topicId;
      selectItem(map.id, focusId);
      requestedTopicFocus.current = { mapId: map.id, topicId: focusId };
    }
    setTopicPrompt(null);
  }
  function recolor(color: string) {
    setBrush((b) => ({ ...b, color }));
    if (tool === 'select' && item && 'color' in item && item.color !== color) {
      const b = current();
      change({ ...b, items: b.items.map((i) => (i.id === item.id ? { ...item, color } : i)) });
    }
  }
  function eraseSelected() {
    if (selected) {
      change(removeItems(current(), new Set([selected])));
      select(null);
    }
  }
  function fileFailure(error: unknown, target: Workspace, operation: 'save' | 'copy') {
    if (error instanceof FileProblem) {
      if (!conflict) setCopyName(current().title + ' — cópia');
      setExit(null);
      setConflictError('');
      setConflict({ kind: error.kind, target, operation });
    } else if (conflict) {
      setConflictError(errorMessage(error));
    } else {
      notice(errorMessage(error));
    }
  }
  async function persist(mode: 'save' | 'copy' | 'export' = 'save', target = space): Promise<boolean> {
    if (lock.current) return false;
    flush();
    const doc = current(), view = cam.current, old = file.current;
    lock.current = 'write';
    setBusy('write');
    setConflictError('');
    try {
      const preview = await thumbnail(doc).catch(() => undefined),
        bytes = pack(doc, view, preview);
      if (mode === 'export') {
        const exported = await exportPackage(filename(doc.title, doc.id), bytes);
        if (exported) notice('Cópia do quadro exportada.');
        return exported;
      }
      const name = old?.name ?? filename(doc.title, initial.libraryId ?? doc.id);
      const info = mode === 'copy'
        ? await writeCopy(target, copyName, bytes)
        : await target.write(name, bytes, old?.revision);
      file.current = info;
      setEntry(info);
      writer.setWorkspace(target.id);
      update(markSaved(latest.current, doc));
      setConflict(null);
      let preferenceError = false;
      if (target !== space) {
        onWorkspace(target);
        try { await target.remember(); } catch { preferenceError = true; }
      }
      const recovered = await writer.flush();
      const upToDate = !hasUnsavedContent(latest.current) && !hasPendingInput();
      const saved = mode === 'copy' ? `Cópia salva como ${info.name}.` : 'Quadro salvo na biblioteca.';
      notice(saved + (preferenceError ? ' Escolha a pasta novamente na próxima abertura.' : '') +
        (upToDate ? '' : ' Há alterações mais recentes por salvar.'));
      return upToDate && recovered;
    } catch (e) {
      fileFailure(e, target, mode === 'copy' ? 'copy' : 'save');
      if (mode !== 'export') await writer.flush();
      return false;
    } finally {
      lock.current = null;
      setBusy(null);
    }
  }
  async function reopenDisk() {
    if (lock.current || !conflict || !file.current) return;
    flush();
    lock.current = 'read';
    setBusy('read');
    setConflictError('');
    try {
      const disk = await conflict.target.load(file.current.name);
      const hadEdits = hasUnsavedContent(latest.current);
      if (!await writer.flush()) {
        setConflictError('A edição continua aberta. Tente novamente para guardar o rascunho antes de reabrir o arquivo.');
        return;
      }
      onWorkspace(conflict.target);
      onOpen(disk);
      notice(hadEdits ? 'Versão do disco aberta. Sua edição está nos rascunhos de recuperação.' : 'Versão do disco aberta.');
    } catch (e) {
      fileFailure(e, conflict.target, conflict.operation);
    } finally {
      lock.current = null;
      setBusy(null);
    }
  }
  async function selectFolder() {
    if (lock.current) return;
    lock.current = 'read';
    setBusy('read');
    setConflictError('');
    let chosen: Workspace | undefined;
    try {
      chosen = await openWorkspace('choose', true);
    } catch (e) {
      setConflictError(errorMessage(e));
    } finally {
      lock.current = null;
      setBusy(null);
    }
    if (!chosen) return;
    if (chosen.id === space.id) await persist(conflict?.operation ?? 'save', chosen);
    else setConflict({ kind: 'destination', target: chosen, operation: 'copy' });
  }
  async function leave(where: Destination, discard = false) {
    if (lock.current) return;
    lock.current = 'leave';
    setBusy('leave');
    const finished = await writer.flush(discard);
    lock.current = null;
    setBusy(null);
    if (!finished) { setExit(null); return; }
    if (!discard && (hasUnsavedContent(latest.current) || hasPendingInput())) {
      setExit(where);
      return;
    }
    if (where === 'close') await window.__TAURI__?.window.getCurrentWindow().destroy();
    else if (where === 'library') onBack();
    else {
      onOpen(where);
      if (where.imported) notice('Arquivo aberto. Salve para adicionar uma cópia à sua biblioteca.');
    }
  }
  function requestLeave(where: Destination) {
    flush();
    if (hasUnsavedContent(latest.current)) setExit(where);
    else void leave(where);
  }
  async function openFile(source: File) {
    if (lock.current) return;
    lock.current = 'read';
    setBusy('read');
    let next: OpenBoard | undefined;
    try {
      next = await importPackage(source);
    } catch (e) {
      notice(errorMessage(e));
    } finally {
      lock.current = null;
      setBusy(null);
    }
    if (next) requestLeave(next);
  }
  useEffect(() => {
    const needsGuard = () => lock.current === 'write' || hasUnsavedContent(latest.current) || hasPendingInput();
    function unload(e: BeforeUnloadEvent) {
      if (needsGuard()) {
        e.preventDefault();
        e.returnValue = '';
      }
    }
    window.addEventListener('beforeunload', unload);
    let disposed = false,
      off: (() => void) | undefined;
    window.__TAURI__?.window
      .getCurrentWindow()
      .onCloseRequested((e) => {
        if (lock.current === 'read' || lock.current === 'leave' || document.querySelector('dialog[open]')) {
          e.preventDefault();
          return;
        }
        if (needsGuard()) {
          e.preventDefault();
          setExit('close');
        } else if (writer.hasWork) {
          e.preventDefault();
          void leave('close');
        }
      })
      .then((stop) => {
        if (disposed) stop();
        else off = stop;
      })
      .catch((e) => notice(errorMessage(e)));
    return () => {
      disposed = true;
      off?.();
      window.removeEventListener('beforeunload', unload);
    };
  }, [hasPendingInput, notice, writer]);
  function presentation(on: boolean) {
    canvas.current?.finish();
    select(null);
    setPresent(on);
    if (on) {
      const req = document.documentElement.requestFullscreen?.();
      req?.catch(() => {});
    } else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }
  useEffect(() => {
    const full = () => {
      if (!document.fullscreenElement) setPresent(false);
    };
    document.addEventListener('fullscreenchange', full);
    return () => document.removeEventListener('fullscreenchange', full);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (help || exit || conflict || topicPrompt || (e.target instanceof Element && e.target.closest('dialog'))) return;
      const target = e.target instanceof Element ? e.target : null,
        editing = !!target?.closest('input,textarea,select,[contenteditable=true]'),
        cmd = e.ctrlKey || e.metaKey;
      const focusedTopic = topic && target?.getAttribute('data-topic') === topic.id ? topic : undefined;
      if (cmd && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void persist(e.shiftKey ? 'export' : 'save');
        return;
      }
      if (editing) return;
      if (e.key === 'Escape') {
        canvas.current?.cancel();
        if (present) presentation(false);
        else {
          selectItem(null);
          setTool('select');
          if (focusedTopic) {
            e.preventDefault();
            selectTool.current?.focus();
          }
        }
        return;
      }
      if (present) {
        if (e.key === '0') canvas.current?.fit();
        return;
      }
      if (cmd && ['z', 'y'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        history(e.shiftKey || e.key.toLowerCase() === 'y');
        return;
      }
      if (cmd || e.altKey) return;
      if (item?.kind === 'mind-map' && focusedTopic) {
        if (isMindMapDirection(e.key) && !e.shiftKey) {
          e.preventDefault();
          const next = findDirectionalMindMapTopic(item, focusedTopic.id, e.key);
          if (next) canvas.current?.focusTopic(item.id, next);
          return;
        }
        if ((e.key === 'Tab' && !e.shiftKey) || e.key === 'Enter' || e.key === 'F2') {
          e.preventDefault();
          if (e.repeat) return;
          const command = e.key === 'Tab' ? 'append'
            : e.key === 'F2' ? 'rename'
            : e.shiftKey ? 'above' : 'below';
          promptTopic(item, focusedTopic.id, command);
          return;
        }
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        eraseSelected();
        return;
      }
      if (e.key === 'Enter' && selected && !target?.closest('button')) {
        e.preventDefault();
        if (item?.kind === 'mind-map' && topic) promptTopic(item, topic.id, 'rename');
        else canvas.current?.edit();
        return;
      }
      if (item && item.kind !== 'edge' && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
          dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const b = current();
        change({
          ...b,
          items: b.items.map((i) =>
            i.id === item.id ? { ...item, x: item.x + dx, y: item.y + dy } : i,
          ),
        });
        return;
      }
      if (e.key === '?') {
        setHelp(true);
        return;
      }
      if (e.key === '0') {
        canvas.current?.fit();
        return;
      }
      if (e.key === '+' || e.key === '=') {
        canvas.current?.zoom(1.25);
        return;
      }
      if (e.key === '-') {
        canvas.current?.zoom(0.8);
        return;
      }
      const shortcut = tools.find((t) => t.key === e.key.toUpperCase());
      if (shortcut) {
        e.preventDefault();
        activate(shortcut.id);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const chosenColor = tool === 'select' && item && 'color' in item ? item.color : brush.color;
  const showColor =
    ['pen', 'marker', 'text', 'shape', 'connect'].includes(tool) ||
    (tool === 'select' && item && 'color' in item);
  const showPen = tool === 'pen' || tool === 'marker' || (tool === 'select' && item?.kind === 'ink');
  const showText = tool === 'text' || (tool === 'select' && item?.kind === 'text');
  const activeName = tool === 'connect' ? 'Conector' : tools.find((t) => t.id === tool)?.name;
  function strokeWidth(size: number) {
    setBrush((b) => ({ ...b, width: size }));
    if (tool === 'select' && item?.kind === 'ink') {
      const edited = { ...item, width: size * (item.marker ? 4 : 1) };
      const b = current();
      change({
        ...b,
        items: b.items.map((i) => (i.id === edited.id ? edited : i)),
      });
    }
  }
  function textSize(size: number) {
    setBrush((b) => ({ ...b, size }));
    if (tool === 'select' && item?.kind === 'text') {
      const b = current();
      change({
        ...b,
        items: b.items.map((i) => (i.id === item.id ? { ...item, size } : i)),
      });
    }
  }
  return (
    <main className={'editor' + (present ? ' presenting' : '')}>
      <DesktopOpen space={space} ready={!busy && !exit && !conflict && !help} open={requestLeave} notice={notice} />
      {!present && (
        <header className="editor-header">
          <div className="doc-identity">
            <IconButton
              label="Voltar para Meus quadros"
              onClick={() => requestLeave('library')}
              disabled={!!busy}
            >
              <ArrowLeft size={19} />
            </IconButton>
            <Mark />
            <div className="doc-title">
              <input
                ref={input}
                className="title-input"
                aria-label="Título do quadro"
                maxLength={180}
                value={title}
                onChange={(e) => { setTitle(e.target.value); writer.schedule(); }}
                onBlur={applyTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.value = current().title;
                    e.currentTarget.blur();
                    writer.schedule();
                  }
                }}
              />
              <small>
                <i className={'status-dot ' + (dirty ? 'unsaved' : '')} />
                {busy
                  ? (busy === 'read' ? 'Abrindo…' : busy === 'leave' ? 'Fechando…' : 'Gravando…')
                  : dirty
                    ? 'Alterações por salvar'
                    : entry ? 'Salvo na pasta' : 'Quadro novo'}
              </small>
            </div>
          </div>
          <div className="header-actions">
            <div className="history-buttons">
              <IconButton
                label="Desfazer"
                title="Desfazer (Ctrl+Z)"
                disabled={!timeline.past.length && !pending}
                onClick={() => history()}
              >
                <Undo2 />
              </IconButton>
              <IconButton
                label="Refazer"
                title="Refazer (Ctrl+Shift+Z)"
                disabled={!timeline.future.length}
                onClick={() => history(true)}
              >
                <Redo2 />
              </IconButton>
            </div>
            <OpenFileButton compact onFile={openFile} disabled={!!busy} />
            <button
              className="btn quiet export-button"
              aria-label="Exportar"
              title="Exportar quadro (Ctrl+Shift+S)"
              onClick={() => void persist('export')}
              disabled={!!busy}
            >
              <ArrowDownToLine /> <span>Exportar</span>
            </button>
            <button
              className="btn outline"
              aria-label="Apresentar"
              title="Apresentar quadro"
              onClick={() => presentation(true)}
            >
              <Play /> <span>Apresentar</span>
            </button>
            <button
              className="btn primary"
              aria-label="Salvar"
              title="Salvar quadro (Ctrl+S)"
              onClick={() => void persist()}
              disabled={!!busy}
            >
              <Save /> <span>Salvar</span>
            </button>
          </div>
        </header>
      )}
      <div className="editing-area">
        <BoardCanvas
          board={board}
          current={current}
          change={change}
          onPendingChange={setCanvasPending}
          onEditActivity={writer.schedule}
          camera={camera}
          onCamera={onCamera}
          tool={tool}
          setTool={setTool}
          brush={brush}
          selected={selected}
          topicId={topic?.id}
          select={selectItem}
          onCreateMap={(at) => setTopicPrompt({ kind: 'create', at })}
          onRenameTopic={(map, topicId) => promptTopic(map, topicId, 'rename')}
          api={canvas}
          present={present}
          notice={notice}
        />
        {!present && (
          <>
            <div className="tool-rail" role="toolbar" aria-label="Ferramentas do quadro">
              {tools.map(({ id, name, key, icon: Icon }, index) => (
                <div
                  key={id}
                  className={(index === 2 || index === 5 ? 'rail-divider ' : '') + 'rail-slot'}
                >
                  <button
                    ref={id === 'select' ? selectTool : undefined}
                    className={
                      'rail-button ' +
                      (id === tool || (id === 'shape' && tool === 'connect') ? 'active' : '')
                    }
                    aria-label={name}
                    aria-pressed={id === tool || (id === 'shape' && tool === 'connect')}
                    onClick={() => activate(id)}
                    title={`${name} (${key})`}
                  >
                    <Icon size={21} />
                  </button>
                </div>
              ))}
            </div>
            {(showColor || (item && tool === 'select')) && (
              <div className="property-bar">
                <div className="property-name" title={topic?.label}>
                  {tool === 'select' ? topic?.label ?? 'Seleção' : activeName}
                </div>
                {(tool === 'shape' || tool === 'connect') && (
                  <div className="shape-choices">
                    {figureTools.map((s) => (
                      <button
                        key={s.id}
                        title={s.name}
                        aria-label={s.name}
                        aria-pressed={s.id === (tool === 'connect' ? 'connect' : brush.shape)}
                        className={
                          s.id === (tool === 'connect' ? 'connect' : brush.shape) ? 'chosen' : ''
                        }
                        onClick={() => {
                          if (s.id === 'connect') setTool('connect');
                          else {
                            setBrush({ ...brush, shape: s.id });
                            setTool('shape');
                          }
                        }}
                      >
                        <s.icon size={16} />
                        <span>{s.name}</span>
                      </button>
                    ))}
                  </div>
                )}
                {showColor && (
                  <div className="swatches" aria-label="Paleta de cores">
                    {colors.map(([name, c]) => (
                      <button
                        key={c}
                        className={'swatch ' + (chosenColor === c ? 'chosen' : '')}
                        title={name}
                        aria-label={'Cor ' + name}
                        aria-pressed={chosenColor === c}
                        style={{ backgroundColor: c }}
                        onClick={() => recolor(c)}
                      >
                        {chosenColor === c && <Check size={13} />}
                      </button>
                    ))}
                    <label className="custom-color" title="Escolher cor personalizada">
                      <Pipette size={15} />
                      <input
                        aria-label="Cor personalizada"
                        type="color"
                        value={chosenColor}
                        onChange={(e) => recolor(e.target.value)}
                      />
                    </label>
                  </div>
                )}
                {showPen && (
                  <label className="size-select">
                    <span>Traço</span>
                    <select
                      aria-label="Espessura do traço"
                      value={
                        tool === 'select' && item?.kind === 'ink'
                          ? item.width / (item.marker ? 4 : 1)
                          : brush.width
                      }
                      onChange={(e) => strokeWidth(+e.target.value)}
                    >
                      {[2, 4, 7, 12].map((s) => (
                        <option key={s} value={s}>
                          {s} px
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {showText && (
                  <label className="size-select">
                    <span>Texto</span>
                    <select
                      aria-label="Tamanho do texto"
                      value={tool === 'select' && item?.kind === 'text' ? item.size : brush.size}
                      onChange={(e) => textSize(+e.target.value)}
                    >
                      {[18, 24, 30, 40, 56, 72].map((s) => (
                        <option key={s} value={s}>
                          {s} px
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {tool === 'select' && item?.kind === 'mind-map' && topic && (
                  <div className="shape-choices topic-choices" role="group" aria-label="Ações do tópico">
                    <button
                      type="button"
                      onClick={() => promptTopic(item, topic.id, 'append')}
                      disabled={item.topics.length >= MAX_MIND_MAP_TOPICS}
                      title={item.topics.length >= MAX_MIND_MAP_TOPICS ? 'Limite de tópicos atingido' : undefined}
                    >
                      <Plus size={16} />
                      Adicionar ramo
                    </button>
                    <button
                      type="button" title="Criar irmão acima (Shift+Enter)"
                      disabled={item.topics.length >= MAX_MIND_MAP_TOPICS}
                      onClick={() => promptTopic(item, topic.id, 'above')}
                    >
                      Irmão acima
                    </button>
                    <button
                      type="button" title="Criar irmão abaixo (Enter)"
                      disabled={item.topics.length >= MAX_MIND_MAP_TOPICS}
                      onClick={() => promptTopic(item, topic.id, 'below')}
                    >
                      Irmão abaixo
                    </button>
                    <button type="button" onClick={() => promptTopic(item, topic.id, 'rename')}>
                      <PenLine size={16} />
                      Renomear tópico
                    </button>
                  </div>
                )}
                {tool === 'select' && item && (
                  <div className="selection-actions">
                    {(item.kind === 'text' || item.kind === 'shape') && (
                      <IconButton label="Editar texto" onClick={() => canvas.current?.edit()}>
                        <PenLine size={16} />
                      </IconButton>
                    )}
                    <IconButton label="Excluir objeto" onClick={eraseSelected}>
                      <Trash2 size={16} />
                    </IconButton>
                  </div>
                )}
              </div>
            )}
            <div className="canvas-note">
              <span className="active-tool">{activeName}</span>
              <span>{tool === 'select' && topic ? 'Tab cria filho · Enter cria irmão · F2 renomeia · Esc sai do mapa' : hints[tool]}</span>
            </div>
          </>
        )}
        {draftStatus.kind === 'error' ? (
          <div className="draft-status draft-error" role="alert">
            <span>Falha no rascunho de recuperação. {draftStatus.message}</span>
            <button className="text-button" onClick={() => void writer.flush()}>Tentar novamente</button>
          </div>
        ) : !present && dirty && draftStatus.kind === 'saved' && (
          <div className="draft-status" aria-live="polite">
            Rascunho recuperável às {new Date(draftStatus.time).toLocaleTimeString('pt-BR')}
          </div>
        )}
        {present && (
          <button className="btn presentation-exit" onClick={() => presentation(false)}>
            <X size={16} /> Sair da apresentação
          </button>
        )}
        <div className="view-dock">
          {!present && (
            <>
              <IconButton
                label="Ativar ou desativar grade"
                active={board.grid}
                onClick={() => change({ ...current(), grid: !current().grid })}
              >
                <Grid2X2 />
              </IconButton>
              <i />
            </>
          )}
          <IconButton label="Diminuir zoom" onClick={() => canvas.current?.zoom(0.8)}>
            <Minus />
          </IconButton>
          <button
            className="zoom-value"
            title="Restaurar zoom de 100%"
            aria-label="Restaurar zoom de 100%"
            onClick={() => canvas.current?.zoom(1 / cam.current.zoom)}
          >
            {Math.round(camera.zoom * 100)}%
          </button>
          <IconButton label="Aumentar zoom" onClick={() => canvas.current?.zoom(1.25)}>
            <Plus />
          </IconButton>
          <i />
          <IconButton
            label="Enquadrar conteúdo"
            title="Enquadrar conteúdo (0)"
            onClick={() => canvas.current?.fit()}
          >
            <Expand />
          </IconButton>
          {!present && (
            <IconButton label="Atalhos do teclado" onClick={() => setHelp(true)}>
              <CircleHelp />
            </IconButton>
          )}
        </div>
      </div>
      <input
        type="file"
        ref={imageInput}
        hidden
        multiple
        accept="image/png,image/jpeg,image/webp,image/gif"
        aria-label="Arquivo de imagem"
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = '';
          void canvas.current?.images(files);
        }}
      />
      {help && (
        <Modal title="Atalhos do quadro" onClose={() => setHelp(false)}>
          <div className="shortcut-list">
            {[
              ...tools.map((t) => [t.name, t.key]),
              ['Mover o quadro', 'Espaço + arrastar'],
              ['Zoom no cursor', 'Roda do mouse'],
              ['Enquadrar conteúdo', '0'],
              ['Desfazer / refazer', 'Ctrl+Z / Ctrl+Shift+Z'],
              ['Copiar / recortar seleção', 'Ctrl+C / Ctrl+X'],
              ['Colar uma seleção ou imagem', 'Ctrl+V'],
              ['Colar a cópia local nesta janela', 'Ctrl+Alt+V'],
              ['Duplicar seleção', 'Ctrl+D'],
              ['Salvar / exportar', 'Ctrl+S / Ctrl+Shift+S'],
              ['Concluir um texto', 'Ctrl+Enter'],
              ['Cancelar a edição em andamento', 'Esc'],
              ['Excluir seleção', 'Delete'],
            ].map(([n, k]) => (
              <div key={n}>
                <span>{n}</span>
                <kbd>{k}</kbd>
              </div>
            ))}
          </div>
        </Modal>
      )}
      {topicPrompt && (
        <TopicDialog prompt={topicPrompt} onClose={closeTopicPrompt} onConfirm={confirmTopic} />
      )}
      {conflict && (
        <FileConflictDialog conflict={conflict} filename={entry?.name} name={copyName} setName={setCopyName}
          busy={!!busy} error={conflictError} onClose={() => { if (!lock.current) setConflict(null); }}
          onCopy={() => void persist('copy', conflict.target)} onReload={() => void reopenDisk()}
          onRetry={() => void persist(conflict.operation, conflict.target)}
          onPick={() => void selectFolder()} onExport={() => void persist('export')} />
      )}
      {exit && !conflict && (
        <Modal
          title={typeof exit === 'object' ? 'Salvar antes de abrir outro quadro?' : 'Salvar antes de sair?'}
          onClose={() => { if (!lock.current) setExit(null); }}
        >
          <p>Há alterações no quadro atual. Você pode salvá-las na pasta escolhida antes de sair.</p>
          <div className="modal-buttons">
            <button className="btn quiet" disabled={!!busy} onClick={() => setExit(null)}>
              Continuar editando
            </button>
            <button className="btn outline" disabled={!!busy} onClick={() => void leave(exit, true)}>
              Descartar
            </button>
            <button
              className="btn primary"
              disabled={!!busy}
              onClick={async () => {
                if (await persist()) void leave(exit);
                else setExit(null);
              }}
            >
              {typeof exit === 'object' ? 'Salvar e abrir' : 'Salvar e sair'}
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}

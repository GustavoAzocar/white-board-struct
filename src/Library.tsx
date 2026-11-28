import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  ClipboardPaste,
  File as FileIcon,
  FilePlus2,
  Folder,
  FolderOpen,
  Layers3,
  LayoutGrid,
  Pencil,
  Plus,
  RefreshCw,
  Type,
  Upload,
} from 'lucide-react';
import { blank, initialCamera, lesson, uid } from './model';
import { MAX_ARCHIVE, unpack } from './archive';
import { canPick, listCards, native, openWorkspace, workspaceOptions } from './storage';
import type { Entry, LibraryEntry, Mode, Workspace } from './storage';
import type { OpenBoard } from './Editor';
import { Brand, IconButton, errorMessage } from './ui';

function GeometryPlate() {
  return (
    <svg
      className="geometry-plate"
      viewBox="0 0 470 310"
      role="img"
      aria-label="Exemplo de aula no quadro, com um triângulo retângulo e o teorema de Pitágoras"
    >
      <defs>
        <pattern id="paperdots" width="15" height="15" patternUnits="userSpaceOnUse">
          <circle cx="3" cy="3" r="1" fill="#a9afc5" opacity=".65" />
        </pattern>
        <pattern
          id="hatch"
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(38)"
        >
          <path d="M0 0V8" stroke="#8b93e2" strokeWidth="1.6" opacity=".53" />
        </pattern>
      </defs>
      <rect width="470" height="310" fill="#f0f0f7" />
      <rect width="470" height="310" fill="url(#paperdots)" />
      <g transform="translate(34 24)">
        <rect width="178" height="29" rx="6" fill="#fffffd" stroke="#d8d9e2" />
        <g transform="translate(10 8)" stroke="#687096" fill="none" strokeWidth="1.5">
          <rect x="0" y="0" width="14" height="11" rx="2" />
          <path d="m3 8 3-4 3 3 2-2" />
        </g>
        <text x="32" y="19" fontFamily="Barlow,sans-serif" fontSize="13" fontWeight="600" fill="#4c5674">
          Aula de geometria
        </text>
      </g>
      <g strokeLinecap="round" strokeLinejoin="round">
        <path d="M84 218 84 83 281 218Z" fill="#dce0fc" />
        <path d="M84 218 84 83 281 218Z" fill="url(#hatch)" stroke="#3e4fc9" strokeWidth="3.2" />
        <path d="M85 200 103 200 103 218" fill="none" stroke="#3e4fc9" strokeWidth="2.1" />
        <path
          d="M74 84h-12m6 0v132m-6 0h12M85 230v12m0-6h195m0-6v12"
          fill="none"
          stroke="#697393"
          strokeWidth="1.1"
        />
        <path d="M211 147q32-34 71-29m-10-6 10 6-10 5" fill="none" stroke="#487f6a" strokeWidth="2" />
        <path d="m294 134 85-3" stroke="#a6d3b7" strokeWidth="5" opacity=".76" />
      </g>
      <g fontFamily="Georgia,serif" fontStyle="italic" fontSize="23" fill="#454c86">
        <text x="45" y="159">
          a
        </text>
        <text x="178" y="260">
          b
        </text>
        <text x="178" y="135">
          c
        </text>
      </g>
      <text
        x="292"
        y="124"
        transform="rotate(-3 292 124)"
        fill="#386f58"
        fontFamily="Barlow,sans-serif"
        fontStyle="italic"
        fontSize="17"
      >
        hipotenusa
      </text>
      <g transform="translate(13 22) rotate(-5 340 207)">
        <rect x="260" y="184" width="161" height="53" rx="4" fill="#f6d789" />
        <path d="M264 232q65-3 151 0" fill="none" stroke="#c5953c" opacity=".7" />
        <text x="277" y="218" fontFamily="Georgia,serif" fontStyle="italic" fontSize="28" fill="#604d2c">
          a² + b² = c²
        </text>
      </g>
      <g fill="#fff" stroke="#3e4fc9" strokeWidth="2">
        {[
          [84, 83],
          [84, 218],
          [281, 218],
        ].map(([x, y]) => (
          <circle key={x + '-' + y} cx={x} cy={y} r="4" />
        ))}
      </g>
    </svg>
  );
}
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="library-shell">
      <header className="library-nav">
        <div className="nav-inner">
          <Brand />
          <div className="openstruct">
            <Layers3 size={18} />
            <span>OpenStruct</span>
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}
export function Setup({
  onOpen,
  onCancel,
  notice,
}: {
  onOpen: (s: Workspace) => void;
  onCancel?: () => void;
  notice: (s: string) => void;
}) {
  const [options, setOptions] = useState<{ default: string; recent?: string | null }>({
    default: native() ? 'Documentos / WhiteboardStruct' : 'Neste navegador',
  });
  const [busy, setBusy] = useState(false),
    pending = useRef(false);
  useEffect(() => {
    let active = true;
    workspaceOptions()
      .then((o) => {
        if (active) setOptions(o);
      })
      .catch((e) => notice(errorMessage(e)));
    return () => {
      active = false;
    };
  }, [notice]);
  async function choose(mode: Mode) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const s = await openWorkspace(mode);
      if (s) onOpen(s);
    } catch (e) {
      notice(errorMessage(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const previous = !!options.recent && options.recent !== options.default;
  return (
    <Shell>
      <main className="library-main setup-main">
        <div className="section-trail">
          <LayoutGrid size={15} /> Biblioteca <ChevronRight size={13} />
          <span>Pasta de trabalho</span>
        </div>
        <div className="welcome-card">
          <section className="welcome-copy">
            <h1>
              Escolha a pasta
              <br />
              dos seus quadros<span>.</span>
            </h1>
            <p>
              Guarde desenhos, textos, imagens e fluxogramas em um arquivo que você pode levar para outra
              aula.
            </p>
            <div className="location-card">
              <span className="folder-icon">
                <FolderOpen size={22} />
              </span>
              <div>
                <small>
                  {previous
                    ? 'Última pasta utilizada'
                    : native()
                      ? 'Pasta padrão'
                      : 'Armazenamento padrão'}
                </small>
                <strong title={options.recent || options.default}>
                  {options.recent || options.default}
                </strong>
              </div>
            </div>
            <div className="start-actions">
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => void choose(previous ? 'recent' : 'default')}
              >
                Abrir biblioteca <ArrowRight size={17} />
              </button>
              {canPick() && (
                <button className="btn outline" disabled={busy} onClick={() => void choose('choose')}>
                  <Folder size={16} /> Escolher outra pasta
                </button>
              )}
              {previous && (
                <button className="text-button" disabled={busy} onClick={() => void choose('default')}>
                  Usar {native() ? 'a pasta padrão' : 'este navegador'}
                </button>
              )}
            </div>
            {onCancel && (
              <button className="text-button cancel-space" onClick={onCancel}>
                Voltar para meus quadros
              </button>
            )}
          </section>
          <div className="plate-wrap">
            <GeometryPlate />
          </div>
        </div>
        <section className="quick-guide">
          <h2>Atalhos para começar</h2>
          <div className="quick-row">
            <div>
              <span className="quick-icon ink">
                <Pencil />
              </span>
              <span>Desenhar à mão livre</span>
              <kbd>P</kbd>
            </div>
            <div>
              <span className="quick-icon mint">
                <Type />
              </span>
              <span>Escrever no quadro</span>
              <kbd>T</kbd>
            </div>
            <div>
              <span className="quick-icon gold">
                <ClipboardPaste />
              </span>
              <span>Colar uma imagem</span>
              <kbd>Ctrl + V</kbd>
            </div>
          </div>
        </section>
      </main>
    </Shell>
  );
}
function TemplatePreview() {
  return (
    <svg viewBox="0 0 270 96" aria-hidden="true" className="template-preview">
      <g fill="none" stroke="#6f7094" strokeWidth="1.8">
        <path d="M59 49h26m-5-4 5 4-5 4m51-4h25m-5-4 5 4-5 4m40 0h24m-5-4 5 4-5 4" />
      </g>
      <ellipse cx="39" cy="49" rx="24" ry="13" fill="#dfe3ff" stroke="#6473cf" strokeWidth="2" />
      <rect
        x="85"
        y="34"
        width="46"
        height="30"
        rx="4"
        fill="#d6eadf"
        stroke="#66937b"
        strokeWidth="2"
      />
      <path d="m157 49 19-21 19 21-19 21Z" fill="#f8e4b3" stroke="#ad883f" strokeWidth="2" />
      <rect
        x="218"
        y="36"
        width="37"
        height="26"
        rx="4"
        fill="#f1dce8"
        stroke="#ac7399"
        strokeWidth="2"
      />
    </svg>
  );
}
export function Library({
  space,
  onSwitch,
  onBoard,
  notice,
}: {
  space: Workspace;
  onSwitch: () => void;
  onBoard: (b: OpenBoard) => void;
  notice: (s: string) => void;
}) {
  const [cards, setCards] = useState<LibraryEntry[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0),
    input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    listCards(space)
      .then((v) => {
        if (active) setCards(v);
      })
      .catch((e) => {
        if (active) setError(errorMessage(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [space, refresh]);
  const opening = useRef(false);
  async function open(from: Entry | File) {
    if (opening.current) return;
    opening.current = true;
    try {
      if (from.size > MAX_ARCHIVE) throw new Error('O arquivo excede 128 MiB.');
      if (from instanceof File) {
        const packed = unpack(new Uint8Array(await from.arrayBuffer()));
        onBoard({ ...packed, board: { ...packed.board, id: uid() }, imported: true });
        notice('Arquivo aberto. Salve para adicionar uma cópia à sua biblioteca.');
      } else {
        const packed = unpack(await space.read(from.name));
        onBoard({ ...packed, entry: from });
      }
    } catch (e) {
      notice(errorMessage(e));
    } finally {
      opening.current = false;
    }
  }
  const newBoard = () => onBoard({ board: blank(), camera: { ...initialCamera } });
  return (
    <Shell>
      <main className="library-main">
        <div className="section-trail">
          <LayoutGrid size={15} /> Biblioteca
        </div>
        <div className="library-title">
          <div>
            <h1>
              Meus quadros<span>.</span>
            </h1>
            <div className="library-location">
              <FolderOpen size={16} />
              <span title={space.label}>{space.label}</span>
              <button className="text-button" onClick={onSwitch}>
                Trocar pasta
              </button>
            </div>
          </div>
          <div className="library-actions">
            <button className="btn outline" onClick={() => input.current?.click()}>
              <Upload size={17} /> Abrir arquivo
            </button>
            <button className="btn primary" onClick={newBoard}>
              <Plus size={18} /> Novo quadro
            </button>
          </div>
        </div>
        <div className="library-columns">
          <section className="saved-section">
            <div className="section-heading">
              <h2>
                Quadros salvos <span className="count">{cards.length}</span>
              </h2>
              <IconButton label="Atualizar lista" onClick={() => setRefresh((n) => n + 1)}>
                <RefreshCw size={16} />
              </IconButton>
            </div>
            {error ? (
              <div className="empty-library">
                <FolderOpen />
                <h3>Não foi possível ler a pasta</h3>
                <p>{error}</p>
                <button className="btn outline" onClick={() => setRefresh((n) => n + 1)}>
                  Tentar novamente
                </button>
              </div>
            ) : loading ? (
              <div className="empty-library">
                <p>Carregando quadros…</p>
              </div>
            ) : !cards.length ? (
              <div className="empty-library">
                <div className="empty-icon">
                  <FilePlus2 size={28} />
                </div>
                <h3>Seu primeiro quadro começa aqui</h3>
                <p>Crie um quadro em branco ou abra um arquivo .wbs.</p>
                <button className="btn outline" onClick={newBoard}>
                  <Plus size={16} /> Criar quadro em branco
                </button>
              </div>
            ) : (
              <div className="board-cards">
                {cards.map((f) => (
                  <button
                    className="board-card"
                    key={f.name}
                    onClick={() => void open(f)}
                    title={f.name}
                  >
                    <div className="card-thumb">
                      {f.card?.preview ? <img src={f.card.preview} alt="" /> : <FileIcon size={30} />}
                    </div>
                    <div className="card-info">
                      <h3>{f.card?.title || f.name}</h3>
                      <small>
                        {new Intl.DateTimeFormat('pt-BR', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        }).format(f.modified)}
                        {f.card && ` · ${f.card.count} ${f.card.count === 1 ? 'objeto' : 'objetos'}`}
                      </small>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
          <aside className="template-section">
            <h2>Modelo de aula</h2>
            <button
              className="template-card"
              onClick={() =>
                onBoard({ board: lesson(), camera: { ...initialCamera, zoom: 0.9 }, imported: true })
              }
            >
              <TemplatePreview />
              <div>
                <span>
                  <strong>Roteiro de aula</strong>
                  <small>Fluxograma editável</small>
                </span>
                <ArrowUpRight size={19} />
              </div>
            </button>
          </aside>
        </div>
        <input
          ref={input}
          type="file"
          accept=".wbs,application/zip"
          hidden
          aria-label="Abrir arquivo de quadro"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void open(file);
          }}
        />
      </main>
    </Shell>
  );
}

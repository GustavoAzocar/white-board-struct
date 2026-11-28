import { useEffect, useRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { X } from 'lucide-react';

export function Mark() {
  return <img className="mark" src="/marca.svg" width="37" height="37" alt="" />;
}
export function Brand() {
  return (
    <div className="brand">
      <Mark />
      <span>
        Whiteboard<strong>Struct</strong>
      </span>
    </div>
  );
}
export function IconButton({
  label,
  children,
  active,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode; active?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className={'icon-button ' + (active ? 'active ' : '') + (props.className ?? '')}
      aria-label={label}
      aria-pressed={active}
      title={props.title ?? label}
    >
      {children}
    </button>
  );
}
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      aria-modal="true"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <IconButton label="Fechar" onClick={onClose}>
          <X size={19} />
        </IconButton>
      </div>
      {children}
    </dialog>
  );
}
export function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

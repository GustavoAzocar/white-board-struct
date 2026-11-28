import { EXT, fileStem } from './archive.ts';
import type { Entry, Workspace } from './storage.ts';

const messages = {
  changed: 'O arquivo foi alterado fora desta janela.',
  missing: 'O arquivo foi movido ou removido da pasta.',
  unavailable: 'A pasta está indisponível ou sem permissão de acesso.',
  exists: 'Já existe um item com esse nome na pasta.',
};
export type FileProblemKind = keyof typeof messages;
export class FileProblem extends Error {
  readonly kind: FileProblemKind;
  constructor(kind: FileProblemKind) {
    super(messages[kind]);
    this.kind = kind;
  }
}

export function nativeFileError(error: unknown): Error {
  if (error && typeof error === 'object' && 'kind' in error) {
    if (typeof error.kind === 'string' && Object.hasOwn(messages, error.kind))
      return new FileProblem(error.kind as FileProblemKind);
    if ('message' in error) return new Error(String(error.message));
  }
  return error instanceof Error ? error : new Error(String(error));
}

export async function writeCopy(space: Workspace, name: string, bytes: Uint8Array<ArrayBuffer>): Promise<Entry> {
  const stem = fileStem(name.trim().replace(/\.wbs$/i, ''));
  for (let index = 1; ; index++) {
    const candidate = (index === 1 ? stem : `${stem} (${index})`) + EXT;
    try {
      return await space.write(candidate, bytes);
    } catch (error) {
      if (!(error instanceof FileProblem) || error.kind !== 'exists') throw error;
    }
  }
}

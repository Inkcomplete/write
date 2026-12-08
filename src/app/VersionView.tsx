// One earlier version of a scene, note page or entry (step 8, plan Task 4, preflight F14, F36, N7):
// its text, read-only and selectable, or what changed since then; and Restore, Copy, Close.
// Restoring itself is the History tab's (it asks first and calls the reviewed restoreVersion).
import { useEffect, useId, useState, type ReactNode } from 'react';
import type { JSONContent } from '@tiptap/core';
import Modal from './Modal';
import { getStore } from './store';
import { REASON_TEXT, formatWhen } from './historyWords';
import { mdToDoc } from '../editor/markdown';
import { diffWords } from '../history/diff';
import { plainTextOfMarkdown } from '../notes/anchor';
import { readFrontMatter } from '../project/sceneFile';
import { parsePath } from '../project/paths';
import type { Version } from '../history/historyDb';

/** A file's body: its text after the front matter. */
export const bodyOfText = (text: string): string => readFrontMatter(text)?.body ?? text;

/** Whether a path is a screenplay's (.fountain): its text is shown and compared as plain lines (F36). */
export const isScriptPath = (path: string): boolean => parsePath(path)?.ext === 'fountain';

/** What `Copy the text` copies and the comparison reads: the words, marks dropped, picture lines left out (N7). */
export const plainOf = (body: string, script: boolean): string => (script ? body : plainTextOfMarkdown(body));

function inline(node: JSONContent, key: number): ReactNode {
  if (node.type !== 'text' || !node.text) return null;
  let out: ReactNode = node.text;
  for (const mark of node.marks ?? []) {
    if (mark.type === 'italic') out = <em>{out}</em>;
    else if (mark.type === 'bold') out = <strong>{out}</strong>;
  }
  return <span key={key}>{out}</span>;
}

/** A Markdown body as the editor shows it, read-only; a Fountain body as plain lines. */
export function ReadOnlyBody({ body, script }: { body: string; script: boolean }) {
  if (script) return <pre className="version-script">{body}</pre>;
  const blocks = mdToDoc(body).content ?? [];
  return (
    <>
      {blocks.map((b, i) =>
        b.type === 'picture' ? (
          <figure key={i} className="version-picture">
            <p>{String(b.attrs?.description ?? '')}</p>
            {b.attrs?.caption ? <figcaption>{String(b.attrs.caption)}</figcaption> : null}
          </figure>
        ) : (
          <p key={i}>{(b.content ?? []).map(inline)}</p>
        ),
      )}
    </>
  );
}

/** What changed from `before` to `after`: added words underlined, removed words struck through, each also coloured. */
export function DiffBody({ before, after }: { before: string; after: string }) {
  return (
    <div className="version-diff">
      {diffWords(before, after).map((part, i) =>
        part.kind === 'added' ? (
          <ins key={i}>{part.text}</ins>
        ) : part.kind === 'removed' ? (
          <del key={i}>{part.text}</del>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </div>
  );
}

export default function VersionView({
  version,
  current,
  onRestore,
  onClose,
}: {
  version: Version;
  /** The item's text now (with what is not saved yet), for `Show what changed since then`. */
  current: string;
  onRestore(): void;
  onClose(): void;
}) {
  const titleId = useId();
  const [text, setText] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [changes, setChanges] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const script = isScriptPath(version.path);
  useEffect(() => {
    let live = true;
    void getStore()
      .history.readVersion(version.id)
      .then(
        (got) => {
          if (!live) return;
          if (got) setText(bodyOfText(got.text));
          else setMissing(true);
        },
        (e: unknown) => {
          console.error(e);
          if (live) setMissing(true);
        },
      );
    return () => {
      live = false;
    };
  }, [version.id]);
  const when = formatWhen(version.at);
  const copy = async () => {
    if (text === null) return;
    try {
      await navigator.clipboard.writeText(plainOf(text, script));
      setCopied(true);
      setCopyFailed(false);
    } catch (e) {
      console.error(e);
      setCopyFailed(true);
    }
  };
  return (
    <Modal labelledBy={titleId} onClose={onClose} className="dialog scroll-dialog version-dialog" initialFocus="[data-version-switch]">
      <div className="dialog-head">
        <h2 id={titleId}>{when}</h2>
        <p className="version-reason">{REASON_TEXT[version.reason]}</p>
      </div>
      <label className="version-switch">
        <input type="checkbox" role="switch" data-version-switch checked={changes} onChange={(e) => setChanges(e.target.checked)} />
        Show what changed since then
      </label>
      <div className="version-body" role="region" tabIndex={0} aria-labelledby={titleId}>
        {missing ? (
          <p className="muted">This version is no longer on this device.</p>
        ) : text === null ? null : changes ? (
          <DiffBody before={plainOf(text, script)} after={plainOf(current, script)} />
        ) : (
          <ReadOnlyBody body={text} script={script} />
        )}
      </div>
      <p role="status" className="sr-only">
        {copied ? 'Copied the text.' : ''}
      </p>
      {copyFailed && (
        <p role="alert" className="error">
          Could not copy the text. Try again.
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn-primary" disabled={text === null} onClick={onRestore}>
          Restore this version
        </button>
        <button type="button" disabled={text === null} onClick={() => void copy()}>
          Copy the text
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

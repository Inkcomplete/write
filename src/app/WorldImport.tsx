// Rule the World's Import a document (Task 8; spec "Import a document"): a Word, Markdown or
// plain-text file, read on this device, shown as a preview of the boards and cards it would make.
// Each board can be left out and given the state its cards start in. Nothing is written until
// Import; importing only adds boards.
import { useId, useRef, useState } from 'react';
import Modal from './Modal';
import { STATE_LABELS } from './worldWords';
import { cardsCount } from './worldUi';
import { leftOutText } from './format';
import { planWorldImport, type ImportPlan } from '../world/importPlan';
import type { CardState } from '../world/types';

export const IMPORT_HELP = 'Choose a Word (.docx), Markdown or plain-text file. It is read on this device.';
const PDF_REFUSED = 'PDF files cannot be imported. Use a Word, Markdown or plain-text file.';
const OTHER_REFUSED = 'This kind of file cannot be imported. Use a Word, Markdown or plain-text file.';
const EMPTY = 'This file is empty.';
/** After what a Word file left out, when that was all it held. */
const NOTHING_ELSE = 'Nothing else is in this file.';
const READ_FAILED = 'This file could not be read. Nothing was imported.';
const WRITE_FAILED = 'Something went wrong. Nothing was imported.';

const SHAPE_SAID: Partial<Record<ImportPlan['shape'], string>> = {
  'one-level': 'This document has one level of headings, so it becomes one board with a card for each heading.',
  'no-headings': 'This document has no repeated headings, so it becomes one board with one card holding all of its text.',
};

const boardsCount = (n: number) => (n === 1 ? '1 board' : `${n.toLocaleString('en-US')} boards`);

/** `This adds 11 boards with 84 cards.` (also after: `Added 11 boards with 84 cards.`) */
export const addsSaid = (boards: number, cards: number) => `${boardsCount(boards)} with ${cardsCount(cards)}`;

class Refused extends Error {}

/** The file's rich blocks and the pictures left out; Refused with the sentence to show. */
async function read(file: File) {
  // No extension, `.txt` or `.text`: plain text.
  const ext = /\.([^.]*)$/.exec(file.name)?.[1]?.toLowerCase() ?? 'txt';
  if (ext === 'pdf') throw new Refused(PDF_REFUSED);
  if (!['docx', 'md', 'markdown', 'txt', 'text'].includes(ext)) throw new Refused(OTHER_REFUSED);
  if (file.size === 0) throw new Refused(EMPTY);
  // Loaded when used: the Word reader is large.
  const rich = await import('../io/importRich');
  if (ext === 'docx') {
    try {
      return await rich.docxToRichBlocks(await file.arrayBuffer());
    } catch (e) {
      console.error(e);
      throw new Refused(rich.NOT_A_DOCX);
    }
  }
  const text = await file.text();
  return { blocks: ext === 'txt' || ext === 'text' ? rich.textToRichBlocks(text) : rich.markdownToRichBlocks(text), dropped: null };
}

export interface ImportChoice {
  name: string;
  state: CardState;
  cards: { title: string; body: string }[];
}

export default function WorldImport({ onImport, onClose }: { onImport(boards: ImportChoice[]): Promise<boolean>; onClose(): void }) {
  const titleId = useId();
  const helpId = useId();
  const fileId = useId();
  const tableId = useId();
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [pictures, setPictures] = useState(0);
  const [left, setLeft] = useState('');
  const [ticked, setTicked] = useState<boolean[]>([]);
  const [states, setStates] = useState<CardState[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState('');
  // The latest file chosen: a slower read of an earlier one shows nothing when it ends.
  const latest = useRef(0);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    const token = ++latest.current;
    setProblem(null);
    setPlan(null);
    try {
      const { blocks, dropped } = await read(file);
      if (token !== latest.current) return;
      const next = planWorldImport(blocks, file.name);
      const said = dropped ? leftOutText(dropped) : '';
      if (next.boards.length === 0) throw new Refused(said ? `${said} ${NOTHING_ELSE}` : EMPTY);
      setPlan(next);
      setPictures(dropped?.images ?? 0);
      // Pictures have their own sentence in the preview: not said again in the list.
      setLeft(dropped ? leftOutText({ ...dropped, images: 0 }) : '');
      setTicked(next.boards.map(() => true));
      setStates(next.boards.map(() => 'idea'));
    } catch (e) {
      if (!(e instanceof Refused)) console.error(e);
      if (token !== latest.current) return;
      setProblem(e instanceof Refused ? e.message : READ_FAILED);
    }
  };

  const chosen = plan ? plan.boards.flatMap((b, i) => (ticked[i] ? [{ ...b, state: states[i] ?? 'idea' }] : [])) : [];
  const cards = chosen.reduce((n, b) => n + b.cards.length, 0);
  const submit = async () => {
    if (!chosen.length || busy) return;
    setBusy(true);
    const done = await onImport(chosen);
    setBusy(false);
    if (!done) setProblem(WRITE_FAILED);
  };

  return (
    <Modal labelledBy={titleId} onClose={onClose} className="dialog world-dialog world-import">
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2 id={titleId}>Import a document</h2>
        <p id={helpId}>{IMPORT_HELP}</p>
        <div className="field">
          <label htmlFor={fileId}>Document</label>
          <div className="world-import-file">
            <input
              id={fileId}
              className="file-input"
              type="file"
              accept=".docx,.md,.markdown,.txt,.text"
              aria-describedby={helpId}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) setFileName(file.name);
                void choose(file);
              }}
            />
            <label htmlFor={fileId} className="file-button">
              Choose a file
            </label>
            <span className="world-import-name">{fileName || 'No file chosen yet.'}</span>
          </div>
        </div>
        {problem && (
          <p role="alert" className="error">
            {problem}
          </p>
        )}
        {plan && (
          <>
            {SHAPE_SAID[plan.shape] && <p>{SHAPE_SAID[plan.shape]}</p>}
            <div className="world-import-table">
              <table aria-labelledby={tableId}>
                <caption id={tableId}>What will be made</caption>
                <thead>
                  <tr>
                    <th scope="col">Import</th>
                    <th scope="col">Board</th>
                    <th scope="col">Cards</th>
                    <th scope="col">Cards start as</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.boards.map((b, i) => (
                    <tr key={i}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Import “${b.name}”`}
                          checked={ticked[i] ?? false}
                          onChange={(e) => setTicked((t) => t.map((v, j) => (j === i ? e.target.checked : v)))}
                        />
                      </td>
                      <th scope="row">{b.name}</th>
                      <td>{cardsCount(b.cards.length)}</td>
                      <td>
                        <select
                          aria-label="Cards start as"
                          value={states[i] ?? 'idea'}
                          onChange={(e) => setStates((s) => s.map((v, j) => (j === i ? (e.target.value as CardState) : v)))}
                        >
                          {(['idea', 'settled', 'question'] as const).map((s) => (
                            <option key={s} value={s}>
                              {STATE_LABELS[s]}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>{chosen.length ? `This adds ${addsSaid(chosen.length, cards)}. It never changes or replaces a board you already have.` : 'Nothing is ticked.'}</p>
            {left && <p>{left}</p>}
            {pictures > 0 && (
              <p>
                {pictures === 1
                  ? '1 picture in the document is left out. Add it to a card afterwards.'
                  : `${pictures.toLocaleString('en-US')} pictures in the document are left out. Add them to a card afterwards.`}
              </p>
            )}
          </>
        )}
        <div className="dialog-actions">
          <button type="submit" className="btn-primary" disabled={!chosen.length || busy}>
            Import
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

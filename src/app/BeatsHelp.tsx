// About the beats (owner, step 7): an “i” in a ring beside the Beat template chooser on the plot
// grid. It opens a dialog that says where each template comes from and what each beat is for: the
// chosen template first, the others reachable in the same dialog. Escape closes it and focus goes
// back to the button. The heading and Close stay at the top while the beats scroll under them.
import { useId, useRef, useState } from 'react';
import Modal from './Modal';
import { BEAT_TEMPLATES, type BeatTemplate } from '../project/beats';
import { BEAT_NOTES } from '../project/beatNotes';

type TemplateId = BeatTemplate['id'];

function InfoIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
      <circle cx="10" cy="10" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="10" cy="6.2" r="1.1" fill="currentColor" />
      <path d="M10 9v5.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export default function BeatsHelp({ chosen }: { chosen: TemplateId | null }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} type="button" className="beats-help" aria-label="About the beats" title="About the beats" onClick={() => setOpen(true)}>
        <InfoIcon />
      </button>
      {open && (
        <BeatsDialog
          chosen={chosen}
          onClose={() => {
            setOpen(false);
            requestAnimationFrame(() => button.current?.focus());
          }}
        />
      )}
    </>
  );
}

function BeatsDialog({ chosen, onClose }: { chosen: TemplateId | null; onClose(): void }) {
  const titleId = useId();
  const first = chosen ?? 'three-acts';
  const order = [BEAT_TEMPLATES.find((t) => t.id === first)!, ...BEAT_TEMPLATES.filter((t) => t.id !== first)];
  const [shown, setShown] = useState<TemplateId>(first);
  const template = BEAT_TEMPLATES.find((t) => t.id === shown)!;
  const notes = BEAT_NOTES[shown];
  return (
    <Modal labelledBy={titleId} onClose={onClose} className="dialog beats-dialog scroll-dialog" initialFocus="[aria-pressed='true']">
      <div className="dialog-head">
        <h2 id={titleId}>About the beats</h2>
        <button type="button" className="dialog-close" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="dialog-body">
        <div className="beats-choice" role="group" aria-label="Beat templates">
          {order.map((t) => (
            <button key={t.id} type="button" aria-pressed={t.id === shown} onClick={() => setShown(t.id)}>
              {t.title}
            </button>
          ))}
        </div>
        <section className="beats-template" aria-label={template.title}>
          <p className="beats-origin">{notes.origin}</p>
          <dl className="beats-list">
            {template.beats.map((b) => (
              <div key={b.id}>
                <dt>{b.title}</dt>
                <dd>{notes.beats[b.id]}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </Modal>
  );
}

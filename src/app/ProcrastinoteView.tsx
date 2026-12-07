import ModuleName from './ModuleName';

/**
 * Procrastinote (notes): the book's fourth view, where every note, loose note and note page is listed
 * (D13). Task 7a gives the page its heading and tagline; the list itself comes with Task 7b.
 * Its filters are in the route's query (`useRoute()`, `notesFilters`).
 */
export default function ProcrastinoteView() {
  return (
    <main className="view-pane procrastinote">
      <div className="procrastinote-head">
        <h1>
          <ModuleName module="notes" />
        </h1>
        <p className="dry-line">Feels like work. Isn’t writing.</p>
      </div>
    </main>
  );
}

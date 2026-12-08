import BrandMark from './BrandMark';
import SyncStatus from './SyncStatus';
import ViewTabs from './ViewTabs';
import { bookHref, settingsHref, type BookView } from './router';
import type { ProjectKind } from '../project/types';

/**
 * A book's header: All books, the title, the four tools as its main controls, and on the right only
 * the save status (a link to the book's storage screen) and Settings. Export and Import live in the
 * Write view's left column; Storage is reached from Settings and from the save status (step 6b).
 */
export default function TopBar({
  title,
  projectId,
  kind = 'novel',
  view,
  hidden = false,
}: {
  title: string;
  projectId: string;
  kind?: ProjectKind;
  view?: BookView;
  /** Focus mode (step 10): out of sight, the tab order and the accessibility tree. */
  hidden?: boolean;
}) {
  return (
    <header className="topbar" hidden={hidden}>
      <a href="#/" className="topbar-home">
        <BrandMark />
        All books
      </a>
      <h1 className="topbar-title" title={title}>
        {/* On a screen of its own (storage, conflicts) the title leads back to the book. */}
        {view ? title : <a href={bookHref(projectId)}>{title}</a>}
      </h1>
      {view && <ViewTabs projectId={projectId} view={view} kind={kind} />}
      <div className="topbar-actions">
        <SyncStatus projectId={projectId} />
        <a href={settingsHref(projectId)} className="topbar-quiet">
          Settings
        </a>
      </div>
    </header>
  );
}

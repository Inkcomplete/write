// The path of a record of the storyline board, from the record itself.
import { columnPath, happeningPath, storylinePath } from '../project/paths';
import type { PlotRecord } from './types';

export function pathOfPlotRecord(r: PlotRecord): string {
  return r.kind === 'column' ? columnPath(r.value.id) : r.kind === 'storyline' ? storylinePath(r.value.id) : happeningPath(r.value.id);
}

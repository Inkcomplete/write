// The link targets this build offers in the Share dialog, in the order it lists them (step 11,
// preflight B). The list is here, not in src/share/: a target needs the app's sign-in
// (src/storage/providers.ts), which src/share/ does not import.
import type { LinkTarget } from '../share/targets';

export const LINK_TARGETS: readonly LinkTarget[] = [];

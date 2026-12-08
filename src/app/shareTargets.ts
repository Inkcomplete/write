// The link targets this build offers in the Share dialog, in the order it lists them (step 11,
// preflight B). The list is here, not in src/share/: a target needs the app's sign-in
// (src/storage/providers.ts), which src/share/ does not import.
//
// Google Docs uses the one Google sign-in of this tab, the same as a book kept in Google Drive
// (F17, F36): nothing is asked of Google until the writer chooses the Google radio (the sign-in
// script) and presses Share. OneDrive uses the one Microsoft sign-in of this tab, with the
// permission it has for the app's own folder and no other (preflight F1): choosing its radio makes
// the values a sign-in needs and asks Microsoft nothing. Making this list makes no request and no
// sign-in object.
import { googleShareTarget } from '../share/googleShare';
import type { LinkTarget } from '../share/targets';
import { onedriveShareTarget } from '../share/onedriveShare';
import { explainError, getGoogleAuth, getMicrosoftAuth } from '../storage/providers';

export const LINK_TARGETS: readonly LinkTarget[] = [
  googleShareTarget(
    {
      getToken: (interactive) => getGoogleAuth().getToken(interactive),
      invalidate: () => getGoogleAuth().invalidate(),
      isConfigured: () => getGoogleAuth().isConfigured(),
      preload: () => getGoogleAuth().preload(),
    },
    { explainSignIn: (error) => explainError(error, 'gdrive') },
  ),
  onedriveShareTarget(
    {
      getToken: (interactive) => getMicrosoftAuth().getToken(interactive),
      invalidate: () => getMicrosoftAuth().invalidate(),
      isConfigured: () => getMicrosoftAuth().isConfigured(),
      preload: () => getMicrosoftAuth().preload(),
    },
    { explainSignIn: (error) => explainError(error, 'onedrive') },
  ),
];

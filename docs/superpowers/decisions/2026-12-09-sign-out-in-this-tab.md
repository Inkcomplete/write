# Sign out in this tab (2026-12-09)

## What was asked

The owner: "Add a 'Sign out in this tab' button too". Since 8 December the Google Drive and OneDrive sign-ins are kept for the browser tab (sessionStorage), so a reload no longer signs the writer out, and on a shared computer there was no way to sign out on purpose.

## What it does

- The Google Drive and OneDrive cards, on a book's storage screen and on **Open a book from storage**, show **Sign out in this tab** while this tab holds a sign-in for that storage (a token in memory or the kept record). It comes and goes without a reload as the sign-in starts and ends (an event from the sign-in object, and a look every 30 s for Google's hour running out).
- Pressing it forgets the sign-in in this tab: the token(s) in memory and the sessionStorage record (`inkcomplete.gdrive.signin`, `inkcomplete.onedrive.signin`). A renewal, a sign-in window or a Google answer still on its way is discarded when it arrives (a generation count), so it cannot bring the sign-in back. The card says "Signed out in this tab. Your work is saved on this device." in a polite live region, and focus moves to the card's heading.
- Until the writer clicks to sign in again, nothing is asked quietly: no Google token request outside a click, and no hidden Microsoft attempt (prompt=none). This also holds after a reload in the tab: a marker that holds no token, `inkcomplete.gdrive.signedout` or `inkcomplete.onedrive.signedout` = `1`, stays in the tab's sessionStorage until the next successful sign-in. Without it a reload would quietly sign OneDrive back in where Microsoft still has a session.
- A book linked to that storage then behaves as when a sign-in ends: work stays on this device, and the top bar shows the amber "Not signed in to …" warning with **Sign in to keep saving** (the storage screen runs a pass at once, which finds no sign-in and asks for none).
- Code: `GoogleAuth.signOut()` (reuses `invalidate()`), `MicrosoftAuth.signOut()` (reuses `forget()`, which now also drops answers on their way), `signOutHere()`/`watchSignIn()` on the two providers, `useSignOutHere` in `src/app/StorageView.tsx`.

## What it does not do

- It does not revoke anything at Google or Microsoft and makes no network request: other tabs, other devices, and a tab duplicated earlier (which has its own copy of the sessionStorage) stay signed in. To end access everywhere, the writer withdraws it at Google or Microsoft (the privacy page says how).
- It never unlinks a book and never deletes anything on the device or in the storage.
- The existing info note on each card is unchanged: it was still true.

# Hotfix 2026-12-08 (the storage sign-in ends while a book is open): decisions

The owner linked a book with a cover to a real OneDrive, and the cover never arrived there. The owner found the cause: the Microsoft sign-in had ended ("the one hour session timeout"), after which nothing was sent, and the top bar's quiet "Sign in to keep saving" did not make that plain. The request: a notice in orange that catches the eye when OneDrive times out, and a box on the storage screen that says this is Microsoft's rule and not a fault in Inkcomplete.

## What was found

- **How the app signs in to Microsoft.** `src/storage/microsoftAuth.ts`, written by hand (no MSAL): the authorisation-code flow with PKCE for a single-page application, in a pop-up that returns to `auth.html`; the code is exchanged with a cross-origin POST and no secret. Scopes `Files.ReadWrite.AppFolder offline_access`, so Microsoft sends a refresh token. The access token and the refresh token are kept **in memory only**, never in the browser's storage.
- **Renewal that already exists.** While the tab stays open, a request made within a minute of the access token's end (or answered 401) redeems the refresh token quietly. After a reload there is no refresh token, so one hidden attempt is made (`prompt=none` in an invisible frame), which fails wherever the browser blocks third-party cookies. Nothing else renews.
- **What happens when it cannot renew.** The provider throws `AuthRequiredError` (`MicrosoftAuthRequiredError` from the sign-in, a plain one after a second 401). The text pass ends with outcome `auth`; the scheduler sets the status `auth`. It does not stop: every later pass (an edit, the window's focus, every two minutes) tries again without showing a window, fails the same way, and leaves the status as it is. No picture phase runs after a text pass that ended `auth`, so pictures (the owner's cover) wait with the text. If the sign-in ends between a good text pass and its picture phase, each picture fails with reason `auth` (after three in a row the rest wait), is not remembered as refused, and the next pass sets the status `auth`. The waiting text and pictures stay marked on the device and go up after `signIn()`, which connects inside the click, forgets the picture waits and runs a pass at once.
- **What the screen said.** Top bar: a teal button "Sign in to keep saving", the same look as "Needs your attention", with nothing read out to a screen reader. Storage screen, on the storage's card: "Sign in to keep saving", "Sign in to Microsoft again to keep saving there." and a **Sign in** button. The earlier hotfix's "Sign in to OneDrive again" (`FailureNote`) is not reached by the sign-in ending: it appears only after a click on **Sign in** (or **Use OneDrive**) that Microsoft refuses.
- **Google Drive.** `src/storage/googleAuth.ts` uses Google's token model: no refresh token at all, a token in memory for about an hour, and a renewal outside a click is a pop-up the browser may block. It ends in the same `AuthRequiredError`, the same `auth` status and the same button. It showed nothing OneDrive lacked.
- **"About an hour" could not be confirmed for OneDrive.** By the code, an open tab should renew by itself for as long as Microsoft honours the refresh token (from memory, 24 hours for a single-page application; not verified). The owner saw the sign-in end after about an hour, so on the real service either the refresh was refused, or the page was reloaded (which the app does by itself when a new version is published, and several were published that day) and the hidden attempt failed. Which one it was can only be seen with a real account (see below). The lifetime the app uses is whatever Microsoft's `expires_in` says; nothing in the code says an hour.

## A second report: signed out after a few minutes, between two private windows

While this was being built the owner saw it again when switching between two private (incognito) windows, "and it hadn't been many minutes". So the hour is not the only cause. What the code does in each case:

| Case | What happens | Signed out within minutes? | Does the warning show? |
| --- | --- | --- | --- |
| Where the token is | Fields of one `MicrosoftAuth` object per page (`accessToken`, `expiry`, `refreshToken`). Not in `sessionStorage`, `localStorage`, IndexedDB or a cookie. `expiry` is the time of the answer plus Microsoft's `expires_in` seconds. | | |
| The page is reloaded | The memory is gone: no access token, no refresh token. One hidden attempt (`prompt=none` in an invisible frame, 10 seconds at most), which needs Microsoft's cookies inside a frame on another site. | Yes, at once, wherever third-party cookies are blocked: private windows in Chrome (by default), Safari, Firefox. | Yes |
| A second window or tab | It is another page with its own empty memory; nothing is shared between windows. It makes the same single hidden attempt. | Yes, at once in that window, as above. This fits the owner's two private windows best. | Yes, in that window |
| Coming back to a tab that was in the background | The tab's memory is kept, so nothing is lost and the next pass (on focus) renews quietly if needed. Two exceptions end in a reload: the browser discarded the background tab to save memory, or the app found a newer version on coming back (since this morning's hotfix it looks on focus, at most every 30 minutes, and reloads when one is published; several were published that day). | Yes, when either exception applies. | Yes |
| Signing in in window B | Nothing window A holds is replaced: each window has its own tokens, and B's sign-in sends A nothing. Whether Microsoft withdraws A's refresh token when B signs in is not known (from memory it does not). The sign-in pop-up has one window name, so two windows signing in at the same moment would share one pop-up; one of them would then say "The sign-in window was closed." | No | Yes if it happened |
| The expiry margin | A token counts as ended 60 seconds early. With a refresh token that only means a quiet renewal a minute sooner. | No | |
| `expires_in` or the clock | A missing `expires_in` would count as 0, so every request would renew first: slower, not signed out. A device clock that jumps forward ends the access token early, again a quiet renewal. No fault was found that shortens the session. | No | |
| Microsoft refuses the refresh token | The refresh token is forgotten, one hidden attempt is made, then every pass needs the sign-in. | Only if Microsoft refuses early; not known. | Yes |

So "a few minutes" is explained without any timeout: a second window, a reload, a discarded tab or an automatic update each leave the page with no sign-in, and in a private window the hidden attempt cannot succeed. All of them end in the same `auth` status, so the warning covers each. The wording was changed for this: "Not signed in to OneDrive." is true in a window that never signed in, where "signed out" was not, and the box on the card now says that each tab or window signs in for itself.

## What was decided

- **The top bar warns in the warning colours when the book's Google Drive or OneDrive has no sign-in in this tab** (it ended, the page was reloaded, or the tab never signed in). Left of the button: a warning triangle and "Not signed in to OneDrive. Your work is saved on this device." (or "Not signed in to Google Drive. …"), on the theme's existing warning colours (`--warn-bg`, `--warn-fg`: amber, dark text on light and light text on dark, both well above 4.5:1), with a border. The button keeps its words, "Sign in to keep saving", and takes the same colours; it signs in inside the click and then syncs, as before. One mechanism for both storages: the scheduler's `auth` status. A folder that needs permission again and S3 keys that are locked keep their own words and look. Why: the old button looked like any other status and was missed. Cost if wrong: a wider top bar while signed out; on a narrow screen the warning takes a line of its own.
- **It does not blink.** The warning and its button pulse softly three times (a ring that grows and fades, 1.6 seconds each, so well under three flashes a second) when they appear, then rest. With `prefers-reduced-motion: reduce` there is no pulse at all. Why: blinking is an accessibility and seizure-safety problem and keeps distracting a writer who chooses to go on offline. Cost if wrong: a writer who looks away for five seconds sees a steady amber box rather than movement.
- **It is read out once.** The warning's place in the top bar is a polite live region (`aria-live="polite"`) that is always there and empty; the sentence arriving in it is announced once, and later passes that still need the sign-in do not change it.
- **The storage cards say it beforehand.** The Google Drive and OneDrive cards, on a book's storage screen and on "Open a book from storage", always carry a box in the warning colours with an information mark (`role="note"`). It says what happens and whose rule it is, without blame, and does not promise an hour. A folder and S3 have no sign-in and no box. Why: being asked to sign in again read as a fault in Inkcomplete. Cost if wrong: four more lines on two cards.
- **No new token flow.** Nothing sent to Microsoft or Google changed; tokens are kept where they were. Renewing without the writer is a security decision for the owner (below).
- **The home screen's book cards are unchanged.** Saying there that a book has work waiting would need each linked book's waiting count and each storage's sign-in state without opening the book; that is more than a small change and is left as a suggestion.

## Every new sentence on screen

- "Not signed in to OneDrive. Your work is saved on this device."
- "Not signed in to Google Drive. Your work is saved on this device."
- "A sign-in to OneDrive from a web app does not last. Microsoft ends it after a while (usually about an hour). Inkcomplete does not store it, so it also ends when the page is reloaded or closed, and each tab or window signs in for itself. When it ends, Inkcomplete keeps your work on this device and asks you to sign in again; nothing is lost."
- "A sign-in to Google Drive from a web app does not last. Google ends it after a while (usually about an hour). Inkcomplete does not store it, so it also ends when the page is reloaded or closed, and each tab or window signs in for itself. When it ends, Inkcomplete keeps your work on this device and asks you to sign in again; nothing is lost."

Both sentences about the sign-in were replaced later the same day, when the owner decided to keep the sign-in for the tab; the two sections at the end of this file have the new ones.

Kept as they were: "Sign in to keep saving" (the button), "Sign in to Microsoft again to keep saving there." and "Sign in to Google again to keep saving there." (the storage card), **Sign in**.

## Renewing without the writer: options left for the owner

Everything about Microsoft's and Google's rules here is from memory; their documentation could not be reached.

0. **What would have spared the owner both reports.** The second report (a few minutes, two private windows) is not an expiry: it is the sign-in living in one page's memory. Only option 3 changes that, and only its `localStorage` or IndexedDB form reaches a second window; `sessionStorage` covers a reload and an automatic update but not another window. In a private window everything is thrown away when the last private window closes, whatever is chosen.
1. **Leave it as it is (built).** Tokens in memory only. A shared or stolen device holds nothing once the tab is closed. Cost: a click after every reload and whenever the storage ends the sign-in.
2. **Find out why the open tab did not renew (recommended first; no security cost).** The refresh-token renewal is already there and should make an open OneDrive tab last about a day. If the real service refuses it, that is a fault to fix, not a rule to explain. It needs the hand check below with the browser's network panel open.
3. **Keep Microsoft's refresh token in the browser** (`sessionStorage`: survives a reload, gone with the tab; or `localStorage` or IndexedDB: survives closing the browser). The registration is already a single-page application with `offline_access`, so no change at Microsoft is needed. From memory: such refresh tokens last 24 hours, cannot be extended, and each use gives a new one with the same end, so a writer would still sign in about once a day. Cost: anyone who can open the browser profile on a shared device within that day, or any script that ever runs on the page, can read and write the Inkcomplete folder in that OneDrive (only that folder: the scope stays `AppFolder`). Encrypting it under the vault passphrase would narrow that to an unlocked vault.
4. **Renew ahead of time while the tab is open** (a timer that redeems the refresh token before the hour is up). No new storage; it only helps if option 2 shows that renewing on demand is what fails.
5. **Google Drive has no equivalent.** The token model gives a browser-only app no refresh token; keeping one needs a server holding a client secret, which Inkcomplete does not have. The hourly click stays.

## What could not be verified without a real Microsoft account

- Which of the cases in the table the owner's two private windows hit (most likely: the second window never had a sign-in).
- Whether a tab left open really loses the OneDrive sign-in after about an hour, and why: a refused refresh (what Microsoft answers to the `grant_type=refresh_token` POST), or a reload.
- The lifetimes: Microsoft's access token (`expires_in`), the refresh token's 24 hours, Google's hour.
- That the new warning appears on the real service within two minutes of the sign-in ending, and that a waiting cover arrives after signing in again (the tests prove both against the fake OneDrive).

## Decided by the owner on 8 December: keep the OneDrive sign-in for the tab

The owner was given the options above and chose, in these words: "Store the OneDrive sign-in for the tab only". This is option 3 in its `sessionStorage` form. It ships with step 10.

**What is stored and where.** One key in the tab's `sessionStorage`, `inkcomplete.onedrive.signin`. Its value is JSON with three fields: `v` (the number 1, the format's version), `clientId` (the client id the token was issued to) and `refreshToken` (Microsoft's refresh token). Nothing else: the access token and its end stay in memory only. A refresh token alone is enough to renew, and redeeming it on load costs one request; storing the access token too would put a second working token in storage to save that one request. Never `localStorage`, never IndexedDB, never a cookie. The code is in `src/storage/microsoftAuth.ts`; one function, `setRefreshToken`, changes the token in memory and in storage together, so the two cannot disagree.

**What happens on a page load.** The stored token is read when the sign-in object is made (the first time OneDrive is needed). Nothing is sent until a token is needed; then the stored refresh token is redeemed with the request that already renewed the sign-in in an open tab. No window opens and no hidden frame is used. Microsoft sends a new refresh token with each renewal; it replaces the stored one. A click that needs a token (Sync now, Look in OneDrive) also uses the stored token first, so no window opens.

**When it is removed.**

- Microsoft refuses it (`invalid_grant` or any other refusal: it ended, was withdrawn, or was already replaced). The one hidden attempt (`prompt=none`) follows in the same pass, as on a page that never signed in; when that finds no session, the amber warning and the button show. Later passes ask Microsoft for nothing more until the writer clicks.
- The writer chooses **Sign in to OneDrive again** (`forget()`), before the sign-in window opens.
- A new sign-in replaces it (another account, or the same one again). A sign-in that comes with no refresh token leaves nothing stored.
- The stored value is not one this copy made: another client id, another version, not JSON, no token. It is removed unread and nothing is sent.
- The browser empties the tab's `sessionStorage` when the tab closes.

Not removed: being offline, or Microsoft answering 5xx or 429 (the token is kept and used once Microsoft answers). **Stop syncing** does not end the sign-in today (other books may be kept in the same OneDrive), so it does not remove the stored token either; this is unchanged.

**Where storage cannot be used** (private modes that refuse it, storage switched off, no room): the sign-in lives in memory only, exactly as before the change. The writer sees no message and nothing is logged. If writing fails, any older stored token is removed, so storage never holds a token that memory has replaced.

**Nothing is logged.** The sign-in code writes nothing to the console. Its errors carry a fixed sentence and a short code (`invalid_grant`, `login_required`, …), never Microsoft's answer.

**Two tabs.** Each tab has its own `sessionStorage`. A duplicated tab starts with a copy, so two tabs can hold the same refresh token. If Microsoft lets a refresh token be used only once, the first tab to renew wins and the second is refused: its copy is removed and it shows the warning and the button, with no loop (tested against the fake by redeeming the same token twice). If Microsoft lets the old token go on working (from memory it does, until its 24 hours are up), both tabs stay signed in. Either is safe.

**One change to the quiet renewal.** When Microsoft refuses a refresh token, the hidden attempt now follows in the same pass; before, it was made on the next pass. Where Microsoft has a session it can use out of sight, the sign-in is replaced without the writer noticing; where it has none, the pass still ends with Microsoft's own refusal as its reason. Cost: where the browser blocks Microsoft's cookies, the warning can appear up to ten seconds later, once.

**What it costs.** While the tab is open, the browser holds a working sign-in to the Inkcomplete folder in the writer's OneDrive, and only that folder (`Files.ReadWrite.AppFolder`). Anyone who uses that open tab on a shared computer is signed in, also after a reload. A script that ever ran on the page could read the token (the page runs Inkcomplete's own code, and Google's sign-in script when Google Drive is used), and so could a browser extension that can read pages. Some browsers give a tab its `sessionStorage` back when a closed tab is reopened or the session is restored after a restart, so "closing the tab ends it" is the browser's rule, not a promise Inkcomplete can keep. The owner accepted this cost. The privacy page says it plainly.

**What was not chosen.** Keeping it for the whole browser (`localStorage` or IndexedDB), which would also cover a second tab or window and a closed browser: not chosen, so a new tab or window still signs in for itself. Encrypting it under the vault passphrase: not chosen. Renewing ahead of time on a timer: not built.

**For the owner to reconsider.**

- There is no way to sign out of OneDrive on purpose. **Sign in to OneDrive again** appears only after a refusal. On a shared computer the writer can only close the tab, or withdraw the app's access at Microsoft. A "Sign out of OneDrive in this tab" on the storage card would close that gap.
- The on-screen note says "closing the tab ends it". That is true of the browser's rule, and untrue where the browser brings a closed tab back with what it held. The manual and the privacy page say so; the note does not, to stay short.
- The note names no length of time for OneDrive ("after a while"), because the code cannot know it and the 24 hours could not be confirmed.

**Every changed sentence on screen.** The OneDrive card's note is now: "A sign-in to OneDrive from a web app does not last. Microsoft ends it after a while. Inkcomplete keeps it in this browser tab only, so reloading the page does not end it, but each tab or window signs in for itself and closing the tab ends it. When it ends, Inkcomplete keeps your work on this device and asks you to sign in again; nothing is lost." The amber warning and the buttons are unchanged.

**Not verified against a real Microsoft account** (the documentation could not be reached; the hand checks are in `docs/manual-checks.md`, section 15):

- That a refresh token for a single-page application lasts 24 hours and cannot be extended.
- Whether Microsoft sends a new refresh token with every renewal, and whether the old one stops working at once.
- That the renewal works after a reload in Safari, Firefox and private windows (it is a plain cross-origin POST with no cookies, so it should).
- Whether withdrawing the app's access at Microsoft ends a stored refresh token at once.
- Which browsers give a reopened or restored tab its `sessionStorage` back.

## Decided by the owner on 8 December: keep the Google Drive sign-in for the tab

The owner then decided the same for Google Drive, in these words: "Keep the one-hour sign-in in the tab for Google Drive, and add the text in the settings in the Google Drive box about the limitation as an 'info' box, same as for the OneDrive".

**What is stored and where.** One key in the tab's `sessionStorage`, `inkcomplete.gdrive.signin`. Its value is JSON with six fields: `v` (the number 1), `clientId` (the client id the token was issued to), `asked` (the scopes this version asks for: `drive.file` and `drive.appdata`), `granted` (the scopes Google granted with the token), `accessToken` (Google's access token) and `expiry` (when Google's `expires_in` runs out, as a time). Google gives a browser-only app no refresh token, so the access token itself is what there is to keep. Never `localStorage`, never IndexedDB, never a cookie. The code is in `src/storage/googleAuth.ts`; one function, `setToken`, changes the token in memory and in storage together.

**What happens on a page load.** A stored token that has not reached its end (less the 60-second margin the code already used) is used as it is: Google is not asked, no window opens, and Google's sign-in script is not needed for it. The end is the one Google gave at the sign-in; a reload does not move it. Nothing renews the token.

**When it is removed.**

- It has ended: found on a page load, or the next time a token is needed in an open tab.
- Google Drive refuses it (a 401, which calls `invalidate()`): it is removed so a reload cannot bring the refused token back.
- A new sign-in replaces it (another account, or the same one again).
- The stored value is not one this copy made or can use: another client id, other scopes asked for, `drive.file` not granted, another version, not JSON, no token, an end that is not a number or is further away than a day. It is removed unread.
- The browser empties the tab's `sessionStorage` when the tab closes.

There is no sign-out or forget for Google Drive in the app today, and **Stop syncing** does not end the sign-in, so neither removes it; this is unchanged.

**Where storage cannot be used:** memory only, exactly as before, with no message and nothing logged. **Nothing is logged** by the sign-in code, and its errors carry no token.

**Two tabs.** A duplicated tab starts with a copy of the same token, and both tabs use it until it ends; Google has no rotation, so neither disturbs the other. A 401 in one tab removes only that tab's copy, and that tab shows the warning and the button.

**The box on the card.** The Google Drive card already carried the same box as the OneDrive card (the same component, on a book's storage screen and on "Open a book from storage"). Its sentence said the sign-in ends on a reload; it now reads: "A sign-in to Google Drive from a web app does not last. Google ends it after about an hour, and gives an app with no server no way to renew it without you. Inkcomplete keeps it in this browser tab only, so reloading the page does not end it, but each tab or window signs in for itself and closing the tab ends it. When it ends, Inkcomplete keeps your work on this device and asks you to sign in again; nothing is lost." The two boxes have the same shape, so neither storage reads as singled out. "About an hour" is not in the code: the app uses whatever `expires_in` Google sends (the fake sends 3599). The suggested "with one click" was left out: what Google's window does on that click has not been seen by hand.

**What it costs.** For up to about an hour after a sign-in, while the tab is open, the browser holds a working access token for the files Inkcomplete created in the writer's Drive and for its hidden app-data folder (`drive.file`, `drive.appdata`; the app-data folder holds the settings and the encrypted Claude key, which cannot be opened without the passphrase). The same people and scripts as for OneDrive can reach it: anyone using that open tab on a shared computer, a script that ever ran on the page, an extension that reads pages, and a reopened or restored tab where the browser gives it its storage back. Unlike OneDrive's, this is a token that works by itself wherever it is copied to, until its hour is up. The owner accepted this cost.

**What was not chosen.** Renewing on a click (asking Google again inside any click once the token is near its end): left until the owner has tried by hand how Google's window behaves. An authorisation-code flow, or a server holding a client secret, which is what a refresh token would need: ruled out; Inkcomplete has no server. Hidden frames: not built.

**Not verified against a real Google account** (hand checks in `docs/manual-checks.md`, section 15):

- That `expires_in` is about 3600 seconds.
- That a reload within the hour keeps the sign-in with no window, in Chrome, Safari, Firefox and private windows.
- That after the hour the amber warning shows, and what Google's window does on the click.
- That a second tab signs in for itself.
- Whether withdrawing the app's access at Google ends a token already given before its hour is up.

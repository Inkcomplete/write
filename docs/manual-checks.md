# For you to check

Inkcomplete's tests use stand-ins for Google Drive, OneDrive and the browser's folder picker, because they cannot sign in to real accounts. The checks below are the ones that need you, your accounts and your devices. They are in order of importance: the first ones stop people using Inkcomplete at all if they fail, the later ones would cause annoyance. Together they take about half an hour.

Use a test book with two or three short scenes, not your real manuscript. If a check does not do what it says, note what you saw (the exact words on screen help most) and open an issue at https://github.com/Inkcomplete/write/issues. In every case your writing stays safe on the device.

Last updated: 5 December 2026.

## 1. Settings on GitHub and Microsoft (5 minutes)

- [ ] **Turn on private vulnerability reporting.** The README asks people to report security problems privately. On GitHub, open the repository, then Settings → Security (or "Code security") → Private vulnerability reporting → Enable. Then open https://github.com/Inkcomplete/write/security/advisories/new while signed out of the owner account, or in a private window signed in as someone else. **Should happen:** a form to report a vulnerability appears, not an error page.

- [ ] **Register the OneDrive sign-in return page.** Without this, nobody can sign in to OneDrive. Open the Microsoft Entra admin center (entra.microsoft.com) → App registrations → the app whose Application (client) ID is the value of `VITE_MICROSOFT_CLIENT_ID` in `.env.production` (it starts `aa655733`). Under Authentication, check that `https://inkcomplete.github.io/write/auth.html` is listed under **Single-page application** (not under "Web"); add it there if it is not. Under Overview or Authentication, check that the supported account types are "Accounts in any organizational directory and personal Microsoft accounts". Under API permissions, check that the list is exactly `Files.ReadWrite.AppFolder` and `offline_access` (remove `User.Read` if it is there). **Should happen:** all three are as described. `docs/microsoft-setup.md` has the full details.

## 2. Your existing books survive the update (2 minutes)

- [ ] On the computer and browser you used before this update, open https://inkcomplete.github.io/write/. If the home screen looks the same as before, reload the page once so the new version loads (a **Storage** button inside a book shows that it has). **Should happen:** every book you had is still listed, each opens, and its scenes and text are all there. The top bar of a book says "Saved on this device".

## 3. Google Drive (10 minutes)

Use Chrome on a computer for the main run, then repeat the first step in Safari and Firefox.

- [ ] **The sign-in window opens.** In a fresh tab, open a test book, choose **Storage**, then **Use Google Drive**. **Should happen:** a Google window opens straight away (not blocked by the browser). Choose your account and allow access. Repeat this first click in a fresh tab in **Safari** and in **Firefox**: the window must open there too. If a browser blocks it, the screen says "Your browser blocked the Google sign-in window…"; note which browser.

- [ ] **The first save works.** After signing in in Chrome, **should happen:** the screen says "This book is now saved to Google Drive." (or "Linked. It will be saved to Google Drive in a moment.", then the top bar changes to "Saved to Google Drive"). In Google Drive on the web, a folder **Inkcomplete** holds a folder named after the book, with `project.json` and `manuscript` inside. Type a sentence in a scene; within a minute the top bar goes "Saving…" then "Saved to Google Drive".

- [ ] **A second device can open it.** On another computer, a phone or a tablet, open the app, choose **Open a book from storage**, then **Look in Google Drive**, sign in with the same account. **Should happen:** the list "Books in Google Drive" shows the book; **Open** opens it with all its scenes and text. The top bar says "Saved to Google Drive".

- [ ] **A change reaches the other device.** Type a new sentence on the second device. Wait a few seconds, then click into the app's window on the first device (or wait two minutes). **Should happen:** the sentence appears on the first device.

- [ ] **Changing the same scene on both shows the conflict screen.** Turn off the network on the second device (aeroplane mode). Change the same paragraph of one scene differently on each device. Turn the network back on and wait a minute, or choose **Sync now** on the storage screen of each. **Should happen:** one device's top bar says "Needs your attention". Clicking it shows both versions side by side. Choose **Keep this device**. **Should happen:** the screen says the other device's version is kept in the trash; after the next sync both devices show the kept text. Export the book as a zip and look in its `trash` folder: a file whose title ends "(other device)" holds the other text.

- [ ] **The hourly sign-in.** Leave a Google-linked book open in a tab for a little over an hour, then type a sentence. **Should happen:** the top bar says "Sign in to keep saving" (it may also save without asking; note which). Click it. A Google window may open and close by itself. **Should happen:** the top bar then goes to "Saving…" and "Saved to Google Drive", and the sentence is in Google Drive.

## 4. OneDrive (10 minutes)

Do this after check 1 (the return page). Use a personal Microsoft account first.

- [ ] **The sign-in window opens and returns.** In a fresh tab in Chrome, open a test book, choose **Storage**, then **Use OneDrive**. **Should happen:** a Microsoft window opens at once, you sign in, choose **Accept**, and the window closes by itself. Repeat this first click in **Safari** and **Firefox**. If the window shows "Signing in… This window closes by itself." and then stays open, or the app says "Microsoft sign-in did not finish. Try again.", note the browser and the words.

- [ ] **The first save works.** **Should happen:** the screen says "This book is now saved to OneDrive." (or that it will be saved in a moment), then the top bar says "Saved to OneDrive". In OneDrive on the web, **Apps → Inkcomplete** holds a folder named after the book. If the folder under Apps has another name, the app registration's name is not "Inkcomplete"; note the name.

- [ ] **A second device can open it**, and **a change reaches the other device**: as for Google Drive above, with **Look in OneDrive** and "Saved to OneDrive".

- [ ] **Changing the same scene on both shows the conflict screen**: as for Google Drive above.

- [ ] **A save that would overwrite the other device is refused.** This is the most important OneDrive check: Inkcomplete relies on OneDrive refusing a save when the file has changed since Inkcomplete last read it. Open the same book on both devices with the network on. On device A, type a sentence at the end of a scene and wait for "Saved to OneDrive". Straight away, before device B shows that sentence, type a different sentence in the same scene on device B and wait. **Should happen:** device B shows "Needs your attention" with both versions, or picks up A's sentence first; it must never simply replace A's sentence. Check the file in OneDrive on the web: A's sentence must be there or be offered on the conflict screen. If A's sentence is lost without a conflict screen, stop using OneDrive for real books and open an issue.

- [ ] **After a reload.** Reload the page with a OneDrive-linked book open. **Should happen:** in Chrome it usually carries on saving without asking; in Safari and Firefox the top bar may say "Sign in to keep saving", and clicking it opens a Microsoft window and then saves.

- [ ] **A work or school account.** Repeat "The sign-in window opens and returns" and "The first save works" with a work or school Microsoft account. **Should happen:** the same as with a personal account, or Microsoft's own page saying an administrator must approve the app. If the organisation's OneDrive does not allow app folders, the top bar should say "Needs your attention" and the storage screen "OneDrive did not let Inkcomplete use its folder there. Work and school accounts may not allow it; a personal Microsoft account does. Your copy on this device is safe."; it must not keep asking you to sign in again. If it does keep asking, note it. While you are signed in with that account, also note whether a book shows "Needs your attention" when only one device has changed it, with both versions identical; that would point to a needless conflict.

- [ ] **The sign-in window keeps its link to the app window.** During "The sign-in window opens and returns": after you choose **Accept**, the Microsoft window must close by itself within a few seconds and the app must carry on saving. **If instead** the window stays open on "Signing in… This window closes by itself.", or the app says "The sign-in window was closed." although you did not close it, Microsoft's page has cut the link between the two windows (a "cross-origin opener policy"). Note the browser; OneDrive sign-in then needs another approach.

- [ ] **Saves of an existing scene carry If-Match** (needs the browser's developer tools, about 2 minutes). In Chrome, open the developer tools (F12), choose the **Network** tab and type `content` in its filter box. Change a sentence in a scene of a OneDrive-linked book and wait for "Saved to OneDrive". Click the `PUT` request whose address ends in `/content`, and look under **Request Headers**. **Should happen:** there is an `If-Match` header. Without it, the check "A save that would overwrite the other device is refused" above cannot hold; open an issue.

- [ ] **Retry-After can be read** (developer tools, only if it happens). If the Network tab ever shows a `graph.microsoft.com` request answered `429` or `503`, click it and look under **Response Headers**. **Should happen:** `Retry-After` is listed, and `Access-Control-Expose-Headers` names it (otherwise the app cannot read it and falls back to waiting 1, 2, 4 and 8 seconds, which is fine but slower). Note what you see; nothing to do otherwise.

## 5. A folder on your computer (3 minutes)

- [ ] In Chrome on a computer, open a test book, choose **Storage**, then **Use a folder**, and pick a folder such as Documents. Allow editing when Chrome asks. **Should happen:** the screen says the book is saved to a folder on this computer; in the folder you picked there is a folder named after the book, holding `project.json` and `manuscript`.

- [ ] Reload the page and type a sentence. **Should happen:** the top bar goes to "Saved to folder" by itself, or says "Sign in to keep saving"; clicking that makes Chrome ask for permission again, and after you allow it the top bar says "Saved to folder". The sentence is in the scene's file in the folder. Either way, the book must still be linked to the same folder (the storage screen says "In the folder you chose: …").

- [ ] Optional: open the same check in Edge. Open the storage screen in Safari or Firefox. **Should happen:** the folder option is greyed out with "Your browser cannot save to a folder. Use Chrome or Edge on a computer, or keep using zip export."

## 6. Optional: how it looks (2 minutes)

- [ ] Open the storage screen and the conflict screen on a phone, and on a computer with the device set to dark mode. **Should happen:** everything is readable, nothing is cut off, and the buttons are easy to press.

## Appendix: details written from memory (developer detail)

The Google and Microsoft documentation could not be reached while Inkcomplete's storage code was written, so the details below were written from memory. Each one is exercised by the checks above. If a check fails, start here. The full tables are in the task reports for this step.

| Service | Detail assumed | Most likely to matter in check |
|---|---|---|
| Google sign-in | `google.accounts.oauth2.initTokenClient({client_id, scope, callback, error_callback})`; `requestAccessToken({prompt: ''})`, and `prompt: 'consent'` only after a missing scope; response fields `access_token`, `expires_in` (seconds), `scope`, `error`; `hasGrantedAllScopes`; `revoke(token, done)`; `error_callback` types `popup_failed_to_open`, `popup_closed` | 3 (window opens, hourly sign-in) |
| Google sign-in | The token lasts about an hour; there is no silent renewal in the token model, so a call outside a click may be blocked as a pop-up | 3 (hourly sign-in) |
| Google Drive | Endpoints `www.googleapis.com/drive/v3/files` and `/upload/drive/v3/files`; multipart create (`uploadType=multipart`, metadata part first); content update `PATCH …?uploadType=media`; download `alt=media` | 3 (first save) |
| Google Drive | `q` syntax including `appProperties has { key='k' and value='v' }`, `'root' in parents`, `trashed = false`; files inside a trashed folder report `trashed: true` | 3 (first save, second device) |
| Google Drive | `files/generateIds` gives ids usable for at least 10 minutes; creating with an id that exists answers 409 | 3 (first save) |
| Google Drive | Field names `headRevisionId`, `modifiedTime`, `size` (string), `md5Checksum`, `appProperties`; error reason in `errors[0].reason` (`storageQuotaExceeded`, `userRateLimitExceeded`, `insufficientPermissions`) | 3 |
| Google Drive | A listing may briefly miss a file just created; Inkcomplete confirms such files by id. Two copies of one path can still appear after a reload within that window; the copy with the later `modifiedTime` is used and the other goes to the trash as "(duplicate in Google Drive)" | 3 (second device) |
| Microsoft sign-in | `login.microsoftonline.com/common/oauth2/v2.0/authorize` with `response_type=code`, `response_mode=query`, PKCE S256, `state`; `prompt=none` in a hidden frame after a reload (fails quietly without third-party cookies) | 4 (window opens, after a reload) |
| Microsoft sign-in | Token endpoint accepts a cross-origin form POST without a secret only for redirect URIs registered as Single-page application; refresh tokens rotate and last about 24 hours | 1, 4 |
| Microsoft sign-in | Scope string `Files.ReadWrite.AppFolder offline_access`; granted `scope` may come back with or without the `https://graph.microsoft.com/` prefix | 4 |
| Microsoft sign-in | The sign-in pop-up keeps `window.opener` and `window.closed` usable (no cross-origin opener policy that severs them) | 4 (window opens and returns) |
| Microsoft Graph | `/me/drive/special/approot` is made on first use and named after the app registration; children pages of 200 with an absolute `@odata.nextLink` | 4 (first save) |
| Microsoft Graph | Path addressing `approot:/{name}` and `items/{id}:/{path}`; `POST …/children` with `@microsoft.graph.conflictBehavior: fail` (409 `nameAlreadyExists`); `PUT …:/{name}:/content?@microsoft.graph.conflictBehavior=fail` for new files up to 4 MB | 4 (first save) |
| Microsoft Graph | `PUT /items/{id}/content` with `If-Match: <eTag>` answers 412 when the file changed. Not certain this is documented for simple uploads; the no-overwrite guarantee rests on it | 4 (save refused) |
| Microsoft Graph | The eTag changes on every content write; on work or school accounts it might also change after the upload without a content change, causing a needless conflict | 4 (work or school) |
| Microsoft Graph | `@microsoft.graph.downloadUrl` on a file item: pre-authenticated, cross-origin, about an hour, on a Microsoft file server rather than graph.microsoft.com; no token is sent to it | 4 (second device) |
| Microsoft Graph | `createUploadSession` for files over 4 MB, with If-Match on updates; chunks in multiples of 320 KiB sent without Authorization to an `uploadUrl` on a Microsoft file server | Not covered (needs a scene over 4 MB) |
| Microsoft Graph | Errors `{error:{code,message}}`; 429 and 503 with `Retry-After` in seconds (readable through CORS or not; the code falls back to 1, 2, 4, 8 s); 507 `quotaLimitReached`; 403 for a missing permission (work or school accounts without app folders), which the app shows as a plain final message, not as "sign in again" | 4 (work or school) |
| Microsoft Graph | `Files.ReadWrite.AppFolder` works for work and school OneDrive as well as personal | 4 (work or school) |
| Folder | A folder handle kept in the browser's database survives a reload, and Chrome asks for permission again (or keeps it) | 5 |

# For you to check

Inkcomplete's tests use stand-ins for Google Drive, OneDrive and the browser's folder picker, because they cannot sign in to real accounts. The checks below are the ones that need you, your accounts and your devices. They are in order of importance: the first ones stop people using Inkcomplete at all if they fail, the later ones would cause annoyance. Together they take about half an hour, plus about 40 minutes for section 7 (the Claude assistant) and about 30 minutes for section 8 (the planning tools).

Use a test book with two or three short scenes, not your real manuscript. If a check does not do what it says, note what you saw (the exact words on screen help most) and open an issue at https://github.com/Inkcomplete/write/issues. In every case your writing stays safe on the device.

Last updated: 6 December 2026.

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

## 7. The Claude assistant (step 3)

These need a real Claude API key (from console.anthropic.com), and some need a second device or a passkey. Use a test book with two or three short scenes. Use a key with a small spending limit set at Anthropic, because the checks send real requests. Nothing here can lose your writing: every change the assistant makes is one undo step.

- [ ] **Shared web address (an owner decision, nothing to click).** Every GitHub Pages site under the Inkcomplete account shares the address `inkcomplete.github.io`. Another site published there could read this app's browser storage (your books and the remembered, encrypted key) and ask for the passkey. **Should be true:** this account holds only this one site, or you have moved the app to a custom domain. If not, do one of the two before real writers use the assistant.

- [ ] **Save a key.** On https://inkcomplete.github.io/write/, open a test book, choose **Settings**, paste your key under **Claude API key**, choose a passphrase of at least 12 characters twice, and choose **Save key**. **Should happen:** the screen says "Key saved · ends in ••••" and the last four characters of your key. The three switches (Fix spelling and typos, Continue my sentence, Notes on my scene) are all **On**. In the browser's developer tools, Application tab, look at IndexedDB and Local storage for this site: your key must not appear in plain text anywhere.

- [ ] **Both models answer.** Type a paragraph with a plain slip such as "teh" in the middle of a sentence, and pause for two seconds. **Should happen:** the slip is fixed (the fast model, `claude-haiku-5-5`). Then choose the **Assistant** tab, then **Check this scene**. **Should happen:** notes appear, or "Claude has no new notes on this scene." (the deep model, `claude-opus-5-5`). If either shows "Claude could not be reached. Trying again shortly." for more than a minute, note the exact words: the model name may not be available to your key.

- [ ] **Where the key goes.** With the Network tab open, filter for `anthropic`. **Should happen:** requests go to `https://api.anthropic.com/v1/messages` and nowhere else at Anthropic; the key is in a request header (the SDK in this build sends it as `Authorization: Bearer …`; the older name is `x-api-key`; either is fine), never in the address. Requests to the deep model (`claude-opus-5-5`) also carry `anthropic-beta: server-side-fallback-2026-07-01` and `"fallbacks": "default"` in the body. Requests to the default fast model (`claude-haiku-5-5`) carry neither, because it has no fallback; a model you type in Settings carries both. Token counts (`count_tokens`) carry neither. No request leaves before you saved a key.

- [ ] **Fixes.** Type "teh cat" at the end of a paragraph and stop. **Should happen:** within a few seconds it becomes "the cat", the Assistant tab lists the fix under **Fixes**, and Ctrl+Z (⌘Z) brings back "teh cat". Choose **Ask me first** in Settings and repeat: the fix is only suggested, with **Accept** and **Dismiss**.

- [ ] **Continue.** Type half a sentence and stop for two seconds. **Should happen:** a short grey continuation appears; **Tab** accepts it; any other key makes it go away; **Ctrl+Enter** (⌘Enter) asks again at once. Reload the page after accepting: the sentence is still there.

- [ ] **Continue on a long scene is not empty.** Paste about 5,000 words into one scene, put the cursor at the very end and stop for two seconds, three times over (type a word in between). **Should happen:** a grey sentence appears each time. The fast model thinks before it answers and its thinking counts against the answer's limit (2,000 tokens); if nothing ever appears on a long scene but the usage counter goes up, note it.

- [ ] **Notes and facts.** Write 300 or more characters of new text in a scene, wait 20 seconds. **Should happen:** a note or two appear under **Notes** (or "Claude has no new notes on this scene."), and the scene card's **Facts** list may fill with short facts. A note with a suggestion has **Apply**; Ctrl+Z undoes it.

- [ ] **Ask Claude.** In the Assistant tab, type a question about the scene and choose **Ask**. **Should happen:** the answer streams in; the manuscript is not changed; **Stop** ends the answer early; "About N words sent with this question." appears under it. Ask a second question that refers to the first ("and who else is there?"): the answer should make sense of it.

- [ ] **Check the whole book.** Choose **Check the whole book**. **Should happen:** a confirmation first, with a size and a price marked "(estimated)", and nothing sent yet (check the Network tab: no request to Anthropic until you choose **Send the whole book**). After you choose it, findings are listed per scene, with links. Try **Stop checking** once on a second run.

- [ ] **The usage counter.** After the checks above, open **Settings** and look at **Usage this session**. **Should happen:** the numbers are close to what Anthropic's console shows for the same requests (console.anthropic.com, Usage), and the cost is about the same. Note any large gap; a gap on declined or stopped requests is the thing to look for (see the table below).

- [ ] **Cached tokens.** In a book with several scenes that have synopses, choose **Check this scene** twice within five minutes without changing anything. **Should happen:** after the second check, **Read from cache** in **Usage this session** has gone up. If it stays at 0 tokens, the shared part may be below the model's minimum length for caching; try a book with more scenes, and note it if it still stays at 0.

- [ ] **Wrong key and offline.** Replace the key with a made-up one (**Replace key**) and type a slip. **Should happen:** the Assistant tab says "Your API key was not accepted. Check it in Settings." and no raw error appears. Put the real key back. Then turn the network off: "You are offline. The assistant will be back when you are." Typing is never held up in either case.

- [ ] **This device remembers the key (an owner decision).** With the key saved, reload the page, or close the browser and open it again. **Should happen:** the key works with no passphrase typed ("Key saved · ends in ••••"). Then choose **Forget on this device** and reload: "Key saved · locked on this device", and the passphrase or a passkey is needed. There is no setting to make it ask every time; if you want one, that is a change to make.

- [ ] **A passkey (needs a device with a passkey that supports the PRF extension, for example Chrome with a recent phone, security key or Windows Hello).** The end-to-end tests cover this with Chromium's virtual authenticator; this check is for a real one. In Settings, with the key unlocked, choose **Also use a passkey on this device** and approve it. Choose **Forget on this device**, reload, and unlock with the passkey instead of the passphrase. **Should happen:** it unlocks. If the device cannot do this, the button does not appear, which is fine; note which browser and device.

- [ ] **Passkey edge cases.** (1) Cancel the system's passkey prompt when adding: **Should happen:** "The passkey was not added." and the key still works. (2) Cancel it when unlocking: "The passkey was not used. You can unlock with your passphrase instead." (3) On a device whose passkey does not return the PRF result when it is made, the browser may ask a second time to finish; note whether it does and whether it works. (4) Use a passkey that belongs to another key or was removed by a passphrase change: "That passkey cannot unlock your key. Your passphrase still works." (5) In Safari and Firefox, note whether **Also use a passkey on this device** appears at all. (6) With a passkey that syncs (for example in Google Password Manager or iCloud Keychain), add it on one device, then on the second device, after taking the waiting key with the passphrase, try **Use a passkey**: note whether it opens there.

- [ ] **A second device.** Keep the test book in Google Drive (section 3) or OneDrive (section 4), on a device where the key is saved. The key reaches your storage while the book or **Settings** is open; wait a few seconds after saving it before closing the tab. On the other device, open the book from storage and choose **Settings**. **Should happen:** "A Claude key from another device is waiting. Enter its passphrase to use it here." A wrong passphrase says "That passphrase did not unlock your key." and writing still works; the right one says "Key saved", and fixes work with no key typed. Then change the passphrase on the first device (**Change passphrase**): on the second, the pending text appears again and needs the new passphrase once; passkeys have to be added again there. A book kept only in a folder or a zip never carries the key. Finally choose **Remove key** on the first device, stay on **Settings** for a few seconds, and close the tab without going back to the book (do not reload the page first: after a reload Settings does not sign in, so the removal waits until the book next syncs): on the second device, after reopening the book, "Your Claude key was removed on another device, so it has been removed here too. You can add it again in Settings." Settings changes may take up to five minutes to reach a device that already has the book open.

- [ ] **The hidden app folder refused.** At your Google account (Security, Your connections to third-party apps and services), remove Inkcomplete's access, then sign in again from a Drive book and untick the permission for the hidden app folder (only the "files Inkcomplete creates" box stays ticked). **Should happen:** books still save to Drive, and **Settings** for that book says "Google Drive did not let Inkcomplete keep settings there, so they stay on this device." Sign in again with both boxes ticked to put it back.

- [ ] **Firefox and Safari.** Repeat "Save a key", "Fixes", "Continue" and "Ask Claude" in Firefox and in Safari on a computer. **Should happen:** the same. Calls from the browser to Anthropic need Anthropic to allow it (it does for keys used this way); if a request is blocked, note the browser and the words on screen.

- [ ] **Accept and Dismiss on iOS Safari.** On an iPhone or iPad (no keyboard attached), choose **Suggest the next sentence** in the Assistant tab. **Should happen:** a grey sentence appears with **Accept** and **Dismiss** buttons just under the text; **Accept** puts it in, and the keyboard and cursor stay where they were. If tapping the button makes the keyboard drop or the cursor move, note it.

- [ ] **The Assistant tab on a phone.** On a phone (about 390 px wide), in portrait, and in dark mode if the phone uses it, open a scene and its **Assistant** tab. **Should happen:** **Fixes**, **Notes** and **Ask Claude** fit the width with no text cut off or overlapping, buttons can be tapped, and the text is readable in dark mode. Take a screenshot if not.

- [ ] **Work and school keys and limits.** If your key has a low rate limit, send a few questions quickly. **Should happen:** "You have reached your Claude usage limit for now." appears in the Assistant tab, and typing is not held up.

- [ ] **The flaky end-to-end test.** `e2e/sync.spec.ts:198` failed once in one full run of the end-to-end tests and passed on every rerun; the cause is not established. It is a test of two devices syncing, not of the assistant. If it fails for you, rerun it alone three times (`npx playwright test e2e/sync.spec.ts:198`) and note what you see.

## 8. Planning tools (step 4)

These need two real devices, a screen reader or a phone. Use a test book kept in Google Drive or OneDrive, with two chapters of short scenes. Nothing here can lose your writing.

- [ ] **Two devices, Google Drive.** On device A, add a story bible entry, a plot line with two notes, a beat template with a beat, a label on a scene, a section and a note page. Wait for "Saved to Google Drive", then open the book on device B (or click into its window). **Should happen:** all of it is on B: the entry under **Sideworld · story bible**, the notes, beat and template in **Plotris · plot grid**, the label pill, the section with its number, and the note page with its pencil, left out of the word total.
- [ ] **Two devices, OneDrive.** Repeat the check above with a book kept in OneDrive. **Should happen:** the same.
- [ ] **Both devices change the same things.** With both devices open, change the same plot note on each, and put a different label on the same scene on each, before either syncs (turn one device's network off for a moment). Then let both sync. **Should happen:** the top bar says **Needs your attention**; the screen lists "A note on the plot grid was changed on both devices. It now holds both versions." and "A scene’s marks were changed on both devices. Labels from both are kept, and it is complete if either device marked it."; the note holds both texts and the scene both labels, on both devices.
- [ ] **A story bible entry changed on both devices.** Edit the same entry's text on both devices while one is offline, then sync. **Should happen:** **Needs your attention** shows the entry with **Keep this device** and **Keep other device** (no **Keep both**); the version you do not keep is in the trash of a zip export.
- [ ] **Screen reader on the corkboard.** With VoiceOver, NVDA or TalkBack, open **Make a Scene · corkboard**, move to a card's **Move…** button and choose **Move to Chapter 2 · …**. **Should happen:** the button is read with the scene's name, the list is read item by item, and after the move you hear "Moved “…” to position … in Chapter 2 · …." Focus stays on the card's **Move…** button.
- [ ] **Screen reader on the plot grid.** Open **Plotris · plot grid**, Tab into the grid and move with the arrow keys. **Should happen:** each cell is read as plot line, scene and note (or "empty"); Enter opens the note, Enter saves it; the first shaded cell of a stretch is read as plot line, scene, "empty" and then "Quiet stretch, … scenes", also when the arrow keys reach it; the **Noticed** list is read under the grid.
- [ ] **Touch drag on a real phone.** On a phone, open the corkboard, press the handle (⠿) of a card and drag it onto another card, and to the screen's bottom edge. **Should happen:** the card moves, the page scrolls gently at the edge, the page never scrolls sideways, and the binder shows the new order.
- [ ] **An older version against a new book.** Before updating, open the test book on a second device and leave it open there, without reloading. After the update, on the first device, add a note page and a beat, then type in the book on the second device and let both sync. **Should happen:** you can see what Known limits (manual section 31) describes: the old version shows the note page as an ordinary scene. Then reload the second device: the note page has its pencil again, and nothing typed is lost. Note whether the beats survived.

## Appendix: details written from memory (developer detail)

The Google and Microsoft documentation could not be reached while Inkcomplete's storage code was written, so the details below were written from memory. Each one is exercised by the checks above. If a check fails, start here. The full tables are in the task reports for each step.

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
| Claude API | Model ids `claude-haiku-5-5` and `claude-opus-5-5` answer from the browser; `dangerouslyAllowBrowser` requests are accepted (CORS) | 7 (both models answer) |
| Claude API | `fallbacks: "default"` with the beta `server-side-fallback-2026-07-01` is accepted on the deep model; multi-turn `messages` with plain string content work alongside it | 7 (both models answer, Ask) |
| Claude API | `output_config.format` (JSON schema) works with `effort: "low"` on the fast model; a schema may leave a property out of `required` (the optional note suggestion); `enum` and `type: "integer"` are accepted | 7 (fixes, notes, whole book) |
| Claude API | `count_tokens` accepts `output_config.format` and is free and rate-limited apart from messages | 7 (whole book) |
| Claude API | Billing of declined fallback attempts (`usage.iterations`) and of requests the writer stopped or that were thrown away; the app counts what the API reported by the time the request ended | 7 (usage counter) |
| Claude API | Haiku's higher price above 100,000 prompt tokens: whether "prompt" means input plus cache reads and writes (assumed) or input alone | 7 (usage counter, long book) |
| Claude API | Cache prices: Opus read $0.20 per million (from the reference), write $5 per million assumed; Haiku read $0.01 and write $0.125 assumed (0.1 and 1.25 times input). A second identical request reports cached tokens (needs a stable start above the model's minimum cacheable length) | 7 (usage counter) |
| Claude API | Opus context window 1 million tokens (basis of the 900,000-token whole-book limit) | 7 (whole book) |
| Claude API | The key is sent as `Authorization: Bearer` by the SDK version in this build (the earlier reports said `x-api-key`) | 7 (where the key goes) |
| Claude API | The fast model may think before answering even at `effort: "low"`, and thinking counts against `max_tokens`, so continuations allow 2,000 tokens; the app stops the stream once the first sentence is complete. An over-long prompt comes back as a context-window stop, not a 400 error | 7 (continue, long scene) |
| Claude API | Requests to `claude-haiku-5-5` without `fallbacks` and without the fallback beta are accepted as before | 7 (both models answer) |
| Passkey | PRF extension: `extensions.prf = { eval: { first } }` at creation and sign-in, result `prf.results.first` (32 bytes); `PublicKeyCredential.getClientCapabilities()` with `"extension:prf"`; cancellation is `NotAllowedError`; the relying-party id is the host name `inkcomplete.github.io` | 7 (passkey) |
| Google Drive | Hidden app folder: `spaces=appDataFolder` to list, `'appDataFolder' in parents` in queries, `parents: ['appDataFolder']` on create, get and update by id; a refusal without `drive.appdata` is a 403 | 7 (second device) |
| Microsoft Graph | `/me/drive/special/approot:/settings.json` (and `vault.json`) read returns 404 when absent; create with `conflictBehavior=fail` answers 409 when it exists; update with `If-Match` answers 412 when stale | 7 (second device) |

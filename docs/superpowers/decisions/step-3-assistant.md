# Step 3 (the Claude assistant): decisions made while building

The owner was away while this step was built, so the controller made these decisions on their behalf. Each line says what was decided, why, and what changes if you disagree. Rework any you disagree with.

## Notes for the owner (read these first)

- **(a) One site per account on GitHub Pages.** Every GitHub Pages site under the Inkcomplete account shares one web address, `inkcomplete.github.io`. A browser treats everything at one address as one app. So another site published under that account could read this app's browser storage (the books, and the remembered, encrypted Claude key) and could ask for the passkey. Keep the account for this one site, or move to a custom domain. This is also in the README (Security) and in `docs/manual-checks.md`. If you disagree: nothing in the code changes; the risk stays until you do one of the two things.
- **(b) How the key reaches a second device.** Only through Google Drive or OneDrive sync of the encrypted key file. The zip export never holds it, and neither does a folder on the computer. A writer who keeps books only in a folder or a zip types the key again on each device. If you disagree: putting the (still encrypted) key in the zip is a small change, but a zip travels by email and chat, so the key would travel with it.
- **(c) After a passphrase change.** The new passphrase must be typed once on each other device, and passkeys must be added again there. This is because changing the passphrase makes a new inner key, so old copies of the key file, and every passkey, stop opening it. If you disagree: the alternative is keeping the inner key and re-wrapping it, which is simpler to use but leaves old passkeys and old file versions in storage history opening the key after the writer thought it was changed.
- **(d) Limits on automatic notes.** An automatic notes run needs at least 300 characters of change since the last run, at least 5 minutes since the last run on the same scene, and at most 12 automatic runs an hour for one book. Applying a note or landing a fix does not count as a change. "Check this scene" is never held back. Without these limits, the notes reviewer would cost about $1.50 to $9 for each hour of writing; with them it costs far less. If you disagree: the numbers are in `src/assistant/defaults.ts`; lower limits make notes feel quicker and cost more.
- **(e) Nothing leaves the device before a whole-book check is confirmed.** The first size and price shown are a local estimate (the book's size counted on the device, times 1.35 to be safe). The writer then presses "Send the whole book". Only after that does the app ask Anthropic for an exact count, and it asks again if the exact figure is more than 10% above what the writer agreed to. If you disagree: asking for the exact count first is more accurate, but it sends the whole book before the writer has said yes.

## Rulings

### Plan and wiring (pre-flight, all adopted)

- Ruling: PF-all. All 17 proposed rulings in the pre-flight scan were adopted as written, because the plan was written before step 2's code existed. Examples: settings and the key file live in the hidden app folder of Google Drive or OneDrive; the assistant lives in the inspector as a tab; switches turn on when the first key is saved; a locked key gets its own idle text. If wrong: each item has its own cost in `.superpowers/sdd/2026-12-05-inkcomplete-assistant/preflight.md`.
- Ruling: U1. Checks that need a real account (Claude key, Google, Microsoft, a real passkey) cannot be done while the owner is away, so they never block a merge. They are in `docs/manual-checks.md`. If wrong: something may be broken on the live site until you try it. Books stay safe on the device.
- Ruling: PF-6 / PF-11. The Google permission `drive.appdata` was already asked for in step 2, so nothing changed there. A refusal on the hidden folder keeps settings on this device and does not nag. The privacy page gets a new section about Anthropic, and the sentences the tests pin word for word stay as they are. If wrong: wording only.

### The key vault (tasks 2 to 4)

- Ruling: T2-a. The passphrase is normalised (Unicode NFKC) before use, so one passphrase opens the key on any keyboard. If wrong: nothing before first release.
- Ruling: T2-b. A passkey result must be exactly 32 bytes, and the passphrase iteration count must be exactly 600,000 when written and at least 600,000 when read. A tampered file in cloud storage cannot weaken the key. If wrong: a future device cannot lower the cost.
- Ruling: T2-c. Changing the passphrase makes a new inner key and removes passkeys. The screen warns that older file versions in storage history still open with the old passphrase, and advises making a new API key if the old passphrase may be known. If wrong: see note (c).
- Ruling: T3-a. The key file binds its format and settings into the encryption itself, so a changed file fails to open. If wrong: nothing; free before first release.
- Ruling: T3-b. The shared-address risk of note (a) goes into the manual checks and README.
- Ruling: T4-a / T4-d. A key file from storage is untrusted. It never replaces a working key on this device until a passphrase or passkey typed here opens it. Until then it waits as "pending" and the writer sees "Your Claude key was changed on another device. Enter the new passphrase to use it here." A second choice, "Keep this device's key instead", replaces the stored key for other devices after a confirmation. A removal on another device removes the key here too, with a message. Why: whoever can write to the writer's storage must not be able to swap or destroy the key. If wrong: after a passphrase change the writer types the new one once on each other device (note (c)).
- Ruling: T4-b. Settings and key sync when a book opens, after a change here, and otherwise at most every 5 minutes. If wrong: a setting can take up to 5 minutes to reach another open device.
- Ruling: T4-c. The key file never goes in a zip (note (b)).
- Ruling: T4-e. Settings merge one setting at a time, each with its own time stamp, and the later change wins. For the per-book "Assistant off for this book" switch, a tie goes to off. A book the writer switched off must never start sending text again by accident. If wrong: a slightly larger settings file.
- Ruling: T4-f. Counters read from storage above half the maximum are treated as damaged; entering a key afresh always works, whatever is in storage; time stamps never go backwards and a stamp more than 24 hours ahead counts as now; unknown settings fields are carried through unchanged. If wrong: forged junk fields can persist in the settings file.
- Ruling: T4-g. The fix loop for the vault stopped after four rounds. Round 4 was not reviewed separately; the final review reads it. Left as known, because each needs someone who can already write to the writer's storage and none loses a key or locks a device: two devices can flip between "pending" and "replace" if a forger sits exactly at the counter's limit; a fresh key does not go above a waiting key (Keep does); an upload-over flag can outlive its attempt; a forged far-future stamp applies its value once; unknown-field clashes are settled by text.

### The provider and the panel (tasks 5 to 7)

- Ruling: T5-a. A seventh idle text for a saved but locked key: "Unlock your Claude API key to switch the assistant on." If wrong: wording.
- Ruling: T5-b / T5-c. The usage counter includes declined fallback attempts and whatever the API reported by the time a request ended, even if the request was stopped or its answer thrown away. Why: the counter must match the bill. If wrong: the counter may run slightly ahead of what the writer sees.
- Ruling: T7 (review). A "key not accepted" or "offline" status never sticks for ever: it clears when the key changes, when the device comes back online, or after 60 seconds. If wrong: a short delay before trying again.

### Quiet typo fixes (task 8)

- Ruling: T8-a / T8-b. A fix must never change meaning or style. The guard rejects: a change to a word with an apostrophe; adding an apostrophe except to a fixed list of contractions typed without one (dont, cant, im and so on); changes of capital letters except a lone "i" and the first letter of a sentence; changes to names, any word that starts with a capital mid-sentence, or any word in the story bible; added or removed accents; any change to a word with non-English letters; punctuation changes except spaces, a doubled mark reduced to one, or a missing full stop at the very end of a paragraph; and a swap between British and American spellings in either direction (colour/color, -ise/-ize, centre/center, grey/gray and the like). Why: a wrong fix in a novel is worse than a missed one. If wrong: more real slips are fixed, and some will be wrong.
- Ruling: T8-a (rest). A fix is tracked by its whole word, so Ctrl+Z and the panel's Undo never act on the wrong text; if the text changed, the row says "This text has changed since the fix." After a busy or limit answer there is one test request at a time for the whole editor, waiting longer each time (30 seconds, doubling, up to 10 minutes, or what Anthropic says if longer). A paste of more than 3 paragraphs is not checked until the writer edits those paragraphs. If wrong: some fixes arrive later.
- Ruling: T8-c. The fix loop for this feature stopped after two rounds; round 2 is read by the final review. Left as known: irregular British/American pairs and real-word slips (now for not) are not caught; a retyped identical paragraph is not rechecked.

### Continuing a sentence (task 9)

- Ruling: T9-a / T9-b. Every suggestion is announced. A continuation is never requested while a fix check for the scene is running; it comes at the later of 2 seconds after the last key and the moment the fix check ends. Accept and Dismiss buttons sit beside the grey text so touch screens can use it, and on a device where no hardware keyboard has been seen, Continue does not ask by itself: the writer taps "Suggest the next sentence". If wrong: one more control on screen.
- Ruling: T9-c. A screen reader reads the suggested sentence itself, then how to accept it. If wrong: a longer announcement.

### Notes and scene facts (task 10)

- Ruling: T10-a. The changed-note row says "This text has changed since the note." (clearer than the brief's shorter line). If wrong: trivial to change back.
- Ruling: T10-b. The automatic limits of note (d).
- Ruling: T10-c. A notes request may use up to 16,000 output tokens, because the big model always thinks, and thinking counts against the limit; at a lower limit long scenes would return nothing yet still be billed. If wrong: a run that goes long costs more.
- Rules from the fix round: the assistant's own earlier facts are sent back (after the cached part) so wording that is still true is kept; a facts result is dropped if the scene's stored copy moved during the run; a note's suggestion must match whole words and be small; the assistant never re-adds a fact the writer deleted.

### Ask Claude and Check whole book (task 11)

- Ruling: T11-a / T11-b. Note (e). The exact count is asked for only after the writer confirms.
- Ruling: T11-c. Typing does not cancel a question or a whole-book check, because they never change the text. Stop does.
- Ruling: T11-d. During an overload, one question may go once the shared waiting time has passed, or Ask would stay stuck when fixes and notes are off.
- Ruling: T11-e. The conversation is kept per book, and each earlier question is labelled with the scene it was asked in, so Claude cannot mix scenes up. It is never saved to storage.

### Tests

- Ruling: the end-to-end tests answer `api.anthropic.com` with a scripted fake (`e2e/helpers/fakeClaude.ts`) and use a made-up key. No real key is ever used. A virtual passkey is not used (headless Chromium here has no passkey with the PRF extension); the passkey path is a manual check.
- Ruling: `sync.spec.ts:198` failed once in one full run, cause not established; see `docs/manual-checks.md`.

## Known limits and left-over items (a later fix wave handles these)

- Left from the reviews, not yet fixed: a fact being typed is held only in the screen's memory until the writer leaves the field, and a blank fact can be saved; zero-width joiners are stripped from assistant text, which can break some emoji and Persian or Indic words (must be fixed); "plan B." and "so did I." are not seen as sentence ends; Continue can start before a fix that is waiting out a pause; after a reload a book with open conflicts shows "Saving…" until the first pass; a passphrase change clears a still-true "key not accepted" notice (one extra request).
- Notes, answers and whole-book findings are not saved. Nothing the assistant writes is kept except fixes, accepted continuations and applied notes, which are ordinary edits.

## Carry-forward for step 4 (planning tools)

Supply the story-bible names to the typo-fix guard. The guard already refuses to change a word equal to a bible name or alias, and the context builder already accepts bible entries; step 4 must pass the real names in.

## What was not tried against the real services

Nothing in this step was tried against a real Claude key, a real passkey or authenticator, Firefox, Safari or an iOS device. The list is in `docs/manual-checks.md` (section 7).

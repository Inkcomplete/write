# Inkcomplete user manual

This manual covers what is live today at https://inkcomplete.github.io/write/. It grows with every release. For what is coming, see [FEATURES.md](FEATURES.md).

Last updated: 6 December 2026.

## Contents

1. [Start a book](#1-start-a-book)
2. [The writing screen](#2-the-writing-screen)
3. [Chapters and scenes](#3-chapters-and-scenes)
4. [Writing](#4-writing)
5. [The scene card](#5-the-scene-card)
6. [Bring in an existing manuscript](#6-bring-in-an-existing-manuscript)
7. [Back up a book or move it with a zip file](#7-back-up-a-book-or-move-it-with-a-zip-file)
8. [Where your books are kept](#8-where-your-books-are-kept)
9. [Keep a book in your own storage](#9-keep-a-book-in-your-own-storage)
10. [Open a book on another device](#10-open-a-book-on-another-device)
11. [What the top bar says](#11-what-the-top-bar-says)
12. [When two devices changed the same scene](#12-when-two-devices-changed-the-same-scene)
13. [Copies in the trash](#13-copies-in-the-trash)
14. [Stop syncing, or move a book to another folder](#14-stop-syncing-or-move-a-book-to-another-folder)
15. [Signing in again](#15-signing-in-again)
16. [Use it offline or install it](#16-use-it-offline-or-install-it)
17. [Add your Claude API key](#17-add-your-claude-api-key)
18. [The assistant: switches and the Assistant tab](#18-the-assistant-switches-and-the-assistant-tab)
19. [Typo fixes](#19-typo-fixes)
20. [Continue from here](#20-continue-from-here)
21. [Notes and facts](#21-notes-and-facts)
22. [Ask Claude, and check the whole book](#22-ask-claude-and-check-the-whole-book)
23. [What it costs, what is sent, and the limits](#23-what-it-costs-what-is-sent-and-the-limits)
24. [If something looks wrong](#24-if-something-looks-wrong)
25. [Known limits](#25-known-limits)

## 1. Start a book

1. Open https://inkcomplete.github.io/write/. There is nothing to sign up for.
2. Type a name under **Book title** and choose **Create book**.
3. The book opens. Add a chapter, then add a scene inside it, and start typing.

The home screen lists every book kept in this browser. Choose **All books** at the top of a book to return to it. To remove a book from this device, choose **Delete** beside it on the home screen. This cannot be undone on this device, but it never touches a copy of the book in your own storage (see section 9). For a book kept in your storage, the confirmation says so: "Its copy in … is left as it is, but changes not yet saved there are lost with the book." If you have just left the book, Inkcomplete first lets its last save to your storage finish.

## 2. The writing screen

The screen has three parts.

- **Binder** (left): your book's chapters and scenes, in order. The book's total word count is at the foot of the binder.
- **Editor** (middle): the scene you are writing, with its place in the book (for example "Chapter 2 · Scene 3") and its word count above the text.
- **Inspector** (right): two tabs, **Scene card** for the open scene and **Assistant** for Claude's help (sections 17 to 23).

The bar at the top shows the book's title, the buttons **Export book**, **Import a manuscript**, **Storage** and **Settings**, and whether your work is saved (see section 11).

On a phone or a narrow window the binder and the inspector fold away so the page has room. Open them with the **Binder** and **Scene card** buttons under the top bar.

The app follows your device's light or dark setting.

## 3. Chapters and scenes

A book is a tree. Folders can be acts, parts or chapters, and can sit inside each other. Scenes hold the text.

- **Add** a chapter or a scene with **Add chapter** and **Add scene** at the top of the binder. A new chapter goes at the end of the book. A new scene goes into the chapter you have selected in the binder or, if none is selected, into the chapter of the scene you have open. A new scene is called "Untitled scene" until you name it.
- **Every row has a ⋯ button** that opens its menu: **Move up**, **Move down**, **Move into…**, **Rename** (chapters only) and **Move to trash**.
- **Rename** a chapter with **Rename** in its menu. A scene's name is its **Scene title** on the scene card.
- **Reorder** by dragging a row up or down, or onto a chapter. With the keyboard, use **Move up**, **Move down** or **Move into…** in the row's menu.
- **Remove** a scene or a chapter with **Move to trash** in its menu. If the scene has any words, Inkcomplete first asks "Move this scene to the trash?". If a chapter has scenes in it, Inkcomplete first asks whether to move the chapter and its scenes to the trash. A scene with no words goes straight away. A trashed scene leaves the binder but stays inside the book's files (see section 7), so its text is not destroyed. The app has no screen for the trash yet.

Scene numbers such as 3.2 are worked out from the order. You never type them.

## 4. Writing

Choose a scene in the binder and type. Use **Ctrl+B** (⌘B on a Mac) for bold and **Ctrl+I** (⌘I) for italic. **Ctrl+Z** (⌘Z) undoes.

**You do not save.** Inkcomplete saves as you type. Each keystroke is also noted down at once, separately, so that if the tab closes or the browser crashes before the save finishes, the text is recovered when you next open the book.

The word count for the scene and for the whole book updates as you write.

A book can be open for editing in **one tab at a time**. If you open it in a second tab you will see "This book is open in another tab". Close one of them and choose **Try again**. This keeps two tabs from overwriting each other.

## 5. The scene card

The scene card in the inspector holds what you know about a scene besides its text.

| Field | Use it for |
|---|---|
| Scene title | The name shown in the binder. |
| Synopsis | One or two sentences on what happens. |
| Status | To write, Outline, First draft, Revised or Final. |
| POV | Whose eyes the scene is seen through (point of view). |
| Place | Where it happens. |
| Word target | How long you want the scene to be. |
| Facts | Short facts about the scene, for example "Mara has a broken wrist." Claude can add them (section 21). You can edit and remove them, and add your own. |

None of it appears in the scene's text.

## 6. Bring in an existing manuscript

Inside a book, choose **Import a manuscript** and pick a file: Word (.docx), Markdown (.md) or plain text (.txt).

- A top-level heading (Heading 1, or `#` in Markdown) starts a **chapter**.
- A second-level heading (Heading 2, or `##`) starts a **scene**.
- A line with only `***` or `#` also starts a new scene.
- With no second-level headings, each chapter becomes one scene.

Paragraphs, bold and italic are kept. Comments, tracked changes, footnotes and pictures in a Word file are left out, and the import tells you how many it left out. The imported chapters are added to the book; nothing already there is replaced.

## 7. Back up a book or move it with a zip file

Choose **Export book**. You get a zip file holding the whole book.

To open it elsewhere, go to the home screen on the other device and choose **Open a book from a zip file**.

Inside the zip, every scene is a plain text file you can open in any text editor, so your writing is never locked inside Inkcomplete:

```
project.json     the book's title and the order of chapters and scenes
manuscript/      one file per scene
trash/           scenes you moved to the trash, and the copies described in section 13
settings.json    your Inkcomplete settings: the assistant switches and models
```

Each scene file starts with a few lines between `---` marks that hold the scene card, including its title. The text follows.

**Settings in the zip.** The zip also holds your settings (section 18), but never your Claude API key. When you open a zip whose settings are newer than the ones in use, Inkcomplete asks "Use the settings in this zip?". Choose **Use these settings** to take them, or **Cancel** to keep yours. If the assistant was turned off for the book where you exported it, it stays off for the opened book, without asking.

**Export the books you care about regularly**, unless you keep them in your own storage (section 9). For a book kept on this device only, the zip is the only copy outside your browser.

## 8. Where your books are kept

Every book is kept in your browser's own storage on your device. Inkcomplete has no server and no accounts, so nobody else can reach your books through Inkcomplete, and we cannot read them.

For a book kept on this device only, that also means:

- **Clearing your browser's data deletes the book.** So does removing the browser's profile.
- A browser may clear stored data by itself if you have not visited for a long time or the device runs low on space. Inkcomplete asks the browser to keep your books, but the browser decides.
- Books are not encrypted in the browser. Anyone who can use your browser on your device can open them. Lock your device.
- A book made in one browser is not visible in another browser or on another device until you move it with a zip file or keep it in your own storage.

You can also keep a book in a folder on your computer, in your Google Drive or in your OneDrive. A copy always stays on this device as well, so you can write offline. Section 9 explains how.

## 9. Keep a book in your own storage

Inside a book, choose **Storage** in the top bar. The screen is called **Where this book is kept**. It lists four places:

- **Google Drive.** "Inkcomplete can only see the files it creates in your Drive, not your other files."
- **OneDrive.** "Inkcomplete can only see its own folder in your OneDrive (Apps / Inkcomplete), not your other files."
- **A folder on this computer.** "Chrome and Edge on a computer only."
- **This device only.** Marked **In use** while the book is not kept anywhere else.

A book can be kept in one of the first three at a time. While Inkcomplete works, the screen says, for example, "Saving the book to Google Drive…". When it has finished it says "This book is now saved to Google Drive." If some files still have to be sent, it says "Linked. It will be saved to Google Drive in a moment." If you are offline it says "Linked. It will be saved to Google Drive when you are back online."

If an option is greyed out, the reason is written under it, for example "Your browser cannot save to a folder. Use Chrome or Edge on a computer, or keep using zip export."

### Google Drive

1. Choose **Use Google Drive**.
2. A Google window opens. Choose your Google account and allow Inkcomplete to use its own files in your Drive.
3. The book is saved in your Drive in a folder called **Inkcomplete**, in a folder named after the book. The storage screen shows where: "In your Google Drive: Inkcomplete / *your book's title*."

If your browser blocks the window, the screen says "Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again." Allow pop-ups for inkcomplete.github.io in your browser and choose **Use Google Drive** again. If you close the window, it says "The sign-in window was closed."

### OneDrive

1. Choose **Use OneDrive**.
2. A Microsoft window opens. Sign in with your personal, work or school Microsoft account and choose **Accept**.
3. The book is saved in your OneDrive in **Apps / Inkcomplete**, in a folder named after the book. The storage screen shows where: "In your OneDrive: Apps / Inkcomplete / *your book's title*."

If you did not choose Accept, the screen says "OneDrive access was not allowed. Try again and choose Accept." A work or school account may need an administrator to approve Inkcomplete first; Microsoft then shows its own page saying so.

### A folder on this computer

This works in Chrome and Edge on a computer. Safari, Firefox and browsers on phones and tablets cannot save to a folder.

1. Choose **Use a folder**.
2. Your browser asks you to pick a folder, for example Documents. Pick it and let the browser allow Inkcomplete to edit files there.
3. Inkcomplete makes a folder named after the book inside the folder you picked, and saves the book there. The storage screen shows where: "In the folder you chose: *the book's folder*."

If you cancel the picker, nothing happens. If the browser does not allow Inkcomplete to use the folder, the screen says "Inkcomplete was not allowed to use that folder." and offers **Choose another folder**.

### Once a book is linked

The card of the place in use is marked **In use** and shows the current status (section 11), where the book is kept, and two buttons: **Sync now**, which saves and checks for changes at once, and **Stop syncing** (section 14).

Inkcomplete sends your changes a few seconds after you stop typing, and at least every half minute while you keep typing. It looks for changes made on other devices when you open the book, every two minutes while it is open, when you come back to its window, and when you are back online.

To keep a linked book somewhere else instead, stop syncing first, then choose the new place.

## 10. Open a book on another device

1. On the other device, open https://inkcomplete.github.io/write/ and choose **Open a book from storage** on the home screen.
2. Choose **Look in Google Drive**, **Look in OneDrive** or **Choose a folder**, and sign in or pick the folder as in section 9. For a folder, pick the folder you picked on the first device, not the book's own folder inside it. (For this to work the folder has to be reachable from the second computer, for example on a shared or synced drive.)
3. A list appears, called **Books in Google Drive**, **Books in OneDrive** or **Books in the folder**. Choose **Open** beside the book.

The book is copied to this device and opens, linked to the same storage. From then on, changes made on either device reach the other.

In the list, a book that is already on this device shows **Already here** instead of **Open**. If it also says "It is on this device but not linked to this storage.", the book on this device is not kept in that storage. If the place holds no books, the list says "There are no books there yet." A folder there that does not hold a book shows "That folder has no book in it yet."

## 11. What the top bar says

The words at the right of the top bar tell you where your latest changes are.

| The top bar says | What it means | What to do |
|---|---|---|
| Saved on this device | The book is kept on this device only, and everything is saved here. | Nothing. Export a zip now and then, or keep the book in your own storage. |
| Saved to Google Drive | Everything is saved on this device and in your Google Drive. | Nothing. |
| Saved to OneDrive | Everything is saved on this device and in your OneDrive. | Nothing. |
| Saved to folder | Everything is saved on this device and in the folder. | Nothing. |
| Saving… | Your latest changes are saved on this device and are on their way to your storage. | Nothing. It changes to "Saved to …" once they arrive. |
| Offline · 1 change waiting (or "Offline · 3 changes waiting") | Inkcomplete cannot reach your storage, usually because you are offline. Your changes are safe on this device. The number counts the scenes and other book files waiting to be sent. | Keep writing. They are sent when you are back online. |
| Sign in to keep saving | Inkcomplete needs you to sign in again, or, for a folder, to allow it to use the folder again. Your changes are safe on this device meanwhile. | Click the words. A Google or Microsoft window may open, or your browser asks about the folder. Section 15 explains why this happens. |
| Needs your attention | Something needs your choice: a scene changed on two devices, book details changed on both, or a problem with the copy in your storage. | Click the words. They take you to the screen that explains what happened (section 12, or the storage screen). |
| Not saved | Inkcomplete could not save your last changes on this device. A banner says "Could not save your last changes on this device." This status shows even if the book is also kept elsewhere. | Do not close the tab. Free some space on the device, check that you are not in a private window, and export the book as a zip. Your latest typing is held for recovery. |

## 12. When two devices changed the same scene

If the same scene was changed on this device and on another before they could sync, the top bar says **Needs your attention**. Click it to open the screen of the same name. It says "These scenes were changed on this device and on another. Nothing has been lost: choose which text to keep."

Each scene has a card with its title and the two versions side by side, headed **This device** and **Other device**, with their word counts and when each was last changed. Paragraphs that differ are marked. If scene card details differ (Title, Status, Synopsis, POV or Place), they are listed above the two versions.

Choose one of these for each scene:

- **Keep this device.** The scene keeps this device's version. The other device's version is kept in the book's trash, titled "*scene title* (other device)".
- **Keep other device.** The scene takes the other device's version. This device's version is kept in the book's trash, titled "*scene title* (this device)".
- **Keep both.** The scene keeps this device's version, and the other device's version is added as a new scene right after it, titled "*scene title* (other device)".

Nothing goes to the trash if the two texts are the same, or if the trash already holds the same text. Your choice is then saved to your storage, so the other device gets it on its next check.

Two kinds of card work a little differently:

- **"This scene was removed on this device."** You moved the scene to the trash here, but the other device changed it. **Restore other device's version** brings the scene back into the book with the other device's text (at the end of the binder if it is not already there). **Keep it removed** keeps it out of the book; the other device's version is kept in the book's trash, titled "*scene title* (other device)", and saved to your storage with the rest of the trash. The screen then says "Kept “…” removed. The other device’s version is kept in the trash, titled “… (other device)”."
- **"This scene is in the trash."** The scene was changed in the trash on both devices. Choose **Keep this device** or **Keep other device**. Both versions stay in the trash: the one you do not keep is added there as "*scene title* (this device)" or "*scene title* (other device)".

If book details changed on both devices, they are listed at the top of the screen with a **Dismiss** button, for example "The book's title was changed on both devices. It keeps this device's title, "…"." For book details, this device's choice is always kept; the sentence tells you what was kept. Choose **Dismiss** once you have read it.

If the scene changes while you are deciding, the screen says "This scene changed while you were looking. Check it again." and shows the new versions. If it was settled meanwhile (for example by a check with your storage), it says "This was settled meanwhile."

A file in your storage that holds text but no scene card (for example one replaced by another program) never replaces a scene on its own: it is shown here as the other device's version, so you choose. An empty file in your storage (for example from a save that was cut off) holds no text; Inkcomplete writes this device's version back over it. When nothing is left, it says "Nothing needs your attention." with a link back to the book.

## 13. Copies in the trash

Inkcomplete never quietly throws text away. When text has to give way, it is kept as a new entry in the book's trash, with a title that says where it came from:

- **"*title* (other device)"**: the other device's version of a scene, kept when you chose **Keep this device** or **Keep it removed**, or when you settled a scene that was in the trash.
- **"*title* (this device)"**: this device's version of a scene, kept when you chose **Keep other device**, when you settled a scene that was in the trash, or when another device moved a scene to the trash while you were typing in it here (your words are kept).
- **"*title* (duplicate in Google Drive)"**: Google Drive sometimes ends up with two copies of the same scene file. The storage screen then says "Google Drive holds two copies of … Inkcomplete uses the newer one." Choose **OK** to close the note. If the two copies hold different words, the copy not used is kept in the trash under this title. "Newer" means the copy Google Drive dates later, which is not always the one with your latest words, so if a scene looks older than you expect, look at this copy.

The app has no screen for the trash yet. To read these copies, export the book (section 7) and open the files in the `trash` folder of the zip, or open the `trash` folder of the book in your storage. The title is near the top of each file.

## 14. Stop syncing, or move a book to another folder

**Stop syncing.** On the storage screen, choose **Stop syncing**, then confirm. The book stays on this device, and its files in your storage are left where they are; nothing is deleted. New changes are saved on this device only, and the screen says "This book is kept on this device only now. Its copy in … was left as it was." If some scenes still need your attention, the confirmation says so: the other version stays in your storage, but the side-by-side view is gone. Settle them first if you can.

You can link the book again later. Inkcomplete then saves the whole book again. If you choose the same place, it may find its earlier copy there and show any differences as scenes that need your attention.

**Move a book to another folder.** Stop syncing, then choose **Use a folder** and pick the new place. The old folder is left as it was.

If Inkcomplete can no longer use a book's folder, the storage screen says "Inkcomplete needs your permission to use the folder again." and shows **Allow access** and **Choose another folder**. **Allow access** asks your browser for permission again. **Choose another folder** saves the book into the folder you pick, in a folder named after the book, unless a different book already has a folder of that name there; then it says "That folder holds a different book." and nothing changes. If the folder there holds an earlier copy of this same book, any differences are shown as scenes that need your attention. Moving forgets scenes that were waiting for your choice, so settle those first: if some are still waiting, Inkcomplete asks before it moves the book, and says that the other version stays in the old folder but the side-by-side view will be gone.

If the move does not work, the screen says why. "The book was not moved." means the book is still linked to its old folder. "The book is no longer linked to its old folder; your text on this device is safe." means the book is now kept on this device only; choose **Use a folder** to link it again.

## 15. Signing in again

**Google Drive.** Google's permission lasts about an hour, and a browser-only app like Inkcomplete cannot renew it on its own. So when you write with a book kept in Google Drive, the top bar may say **Sign in to keep saving** roughly once an hour. Click it. A Google window may open and close again by itself. Your writing keeps saving on this device meanwhile, and everything waiting is sent once you have signed in.

**OneDrive.** While the tab stays open, Inkcomplete renews Microsoft's permission by itself. After you reload the page or open the book again, it checks with Microsoft once, out of sight. If Microsoft cannot answer without showing you a page, which is common in Safari and Firefox, the top bar says **Sign in to keep saving**. Click it and a Microsoft window opens.

**A folder.** After a reload, your browser may want your permission again before Inkcomplete can use the folder. The top bar then says **Sign in to keep saving**; click it and allow access when the browser asks. The storage screen says "Inkcomplete needs your permission to use the folder again." and has an **Allow access** button that does the same.

The sign-in is kept in the tab's memory only and is gone when you close the tab, so a new tab may ask once more.

## 16. Use it offline or install it

After its first visit, Inkcomplete works without an internet connection. Books kept in your storage are saved there when you are back online (section 11).

You can install it so it opens in its own window: in Chrome or Edge, use the install icon in the address bar; on an iPhone or iPad, use Share, then "Add to Home Screen".

## 17. Add your Claude API key

Inkcomplete can use Claude, an AI made by Anthropic, to help as you write. It needs your own Claude API key. You get one at console.anthropic.com, where you also set how much you are willing to spend. Anthropic bills your key; Inkcomplete does not, and has no way to see it. Everything in sections 17 to 23 is optional. With no key, nothing is sent anywhere and the Assistant tab says "Add your Claude API key in Settings to switch the assistant on."

**Add a key.**

1. Choose **Settings** in the top bar. (On the home screen, **Settings** is there too.)
2. Under **Your Claude API key**, paste the key into **Claude API key**.
3. Choose a passphrase of at least 12 characters and type it into **Passphrase** and **Repeat passphrase**. This passphrase is your backup. It unlocks your key on any device, including where a passkey is not available. If you forget it, enter your API key again. Nobody can recover it for you.
4. Choose **Save key**. The screen then says "Key saved · ends in ••••" and the last four characters of your key.

Your key is encrypted on your device before it is stored. It is sent only to Anthropic, straight from your browser, with each request. When you save your first key, **Fix spelling and typos**, **Continue my sentence** and **Notes on my scene** are switched **On**.

**This device remembers your key.** Once you have saved or unlocked your key on a device, Inkcomplete remembers how to open it there. After a reload, or the next day, it works without the passphrase. This means anyone who can use your browser profile on that device can use your key. Lock your device. To stop this on one device, choose **Forget on this device**; the passphrase or a passkey is then needed again there.

**Unlock.** After you choose **Forget on this device**, and on a new device, the screen says "Key saved · locked on this device" and the Assistant tab says "Unlock your Claude API key to switch the assistant on." Choose **Unlock**, type your passphrase and choose **Unlock** again, or choose **Use a passkey** if you have added one. A wrong passphrase says "That passphrase did not unlock your key." Your writing is never held up by a locked key.

**A passkey (optional).** A passkey is a sign-in your device keeps for you. With the key unlocked, if your device supports it, **Also use a passkey on this device** lets you unlock with your fingerprint, face, device PIN or security key instead of typing the passphrase. The button appears only where it can work. The passphrase still works. A passkey is tied to the device and browser you add it on.

**Change the passphrase.** Choose **Change passphrase**, type the current one and the new one twice. Your key is then locked in a new way, so the old passphrase no longer opens it. Your passkeys stop working and the screen says "Your passkeys were removed with the old passphrase. Add them again below." Older copies of your key file may remain in your storage's version history and still open with the old passphrase. If someone else may know the old passphrase, make a new API key at Anthropic and replace it here with **Replace key**.

**Replace or remove.** **Replace key** saves a different key and passphrase. **Remove key** asks "Remove your API key?" and, once you confirm, the assistant stops until you add a key again.

**A second device.** The encrypted key reaches your other devices only through Google Drive or OneDrive, with your settings. It is never in a zip export and never in a folder on your computer.

It is sent to your storage while a book kept there is open, and while **Settings** is open: as soon as you save or remove a key there, and when the screen opens. You do not need to go back to the book first. (**Settings** on the home screen uses the storage your books are kept in.) **Settings** never asks you to sign in. If this device is not signed in to that storage (for example, after the page was reloaded), the change is sent the next time a book kept there syncs.

On the other device, open a book from the same storage and choose **Settings**. It says "A Claude key from another device is waiting. Enter its passphrase to use it here." Type the passphrase under **Passphrase used on the other device** and choose **Use that key**. After that, the assistant works there with no key typed.

If you change the passphrase on one device, type the new passphrase once on each other device, and add passkeys again there. If you have a different key on two devices, Settings offers **Keep this device's key instead**. After a confirmation, it replaces the key stored for your other devices. If you save a new key with **Replace key** on a device while another device's key is waiting, the new key wins and goes to your other devices.

If you remove the key on one device, it is removed on the others too, and they say "Your Claude key was removed on another device, so it has been removed here too. You can add it again in Settings."

If the key in your storage was saved by a newer version of Inkcomplete, Settings says "The Claude key stored for your other devices was saved by a newer version of Inkcomplete, so this device keeps its own. Update the app to use it." Reload the page to get the newest version. The newer key is never overwritten.

**Settings travel with you.** For a book kept in Google Drive or OneDrive, Settings says "Settings follow you to your other devices through Google Drive or OneDrive. If you change the same setting on two devices, the latest change wins." A change reaches your other open devices within a few minutes. For a book kept in a folder it says "Settings stay on this device with folder storage."

## 18. The assistant: switches and the Assistant tab

In **Settings**, under **Assistant**, each help has its own switch:

| Switch | Choices | What it does |
|---|---|---|
| Fix spelling and typos | On, Ask me first, Off | Corrects obvious slips in a paragraph once you pause. It never rewords. |
| Continue my sentence | On, Off | Offers a few words to carry on from where you stopped. |
| Notes on my scene | On, Off | Leaves notes and questions about the scene once you pause. |

Under them, **Assistant off for this book** turns all of it off for the open book, whatever the switches say. A book you have switched off never sends text. This holds at once in every tab on this device, and for the book opened from a zip you export from it. Your other devices follow once your settings have synced, within a few minutes.

Under **Models**, **Model for fixes and continuations** and **Model for notes and questions** name the Claude models used. The defaults are `claude-haiku-5-5` (small and quick) and `claude-opus-5-5` (larger and more careful). Change them only if you know why; **Reset to default** puts one back.

The **Assistant** tab in the inspector has four parts: **Fixes**, **Notes**, **Ask Claude** (section 22), and, when needed, a short line saying why the assistant is not working. These are the lines you can see, and what to do:

| The tab says | What it means |
|---|---|
| Add your Claude API key in Settings to switch the assistant on. | No key is saved. See section 17. |
| Unlock your Claude API key to switch the assistant on. | A key is saved but locked on this device. Choose **Unlock**. |
| The assistant is off for this book. | **Assistant off for this book** is ticked in Settings. |
| You are offline. The assistant will be back when you are. | No connection. Nothing is sent. Writing carries on. |
| Claude could not be reached. Trying again shortly. | Anthropic is busy or unreachable. The app tries again by itself, one request at a time. Writing carries on. |
| Your API key was not accepted. Check it in Settings. | The key is wrong, expired or removed at Anthropic. Choose **Replace key**. |
| You have reached your Claude usage limit for now. | Anthropic's limit for your key. Wait a while, or raise the limit at Anthropic. |

When the assistant is back after a pause it says so to screen readers: "The assistant is back on."

The assistant never changes your words except in three ways: a typo fix, a continuation you accept, and a note's **Apply** button you press. Each is one undo step with **Ctrl+Z** (⌘Z). While you are typing in a paragraph, nothing is sent about it. Fixes, continuations and notes are not asked for while the browser tab is hidden, or when the text has not changed since the last request. A question or a whole-book check you started keeps going if you switch tabs.

## 19. Typo fixes

With **Fix spelling and typos** On, once a paragraph has been still for about a second and a half, Claude is asked whether it holds obvious slips: a misspelt word, a typing slip such as "teh", or a missing full stop at the very end. Claude sees that paragraph, and the end of the one before and the start of the one after, for context. The fix goes in as an ordinary edit, saved and synced like typing. Your cursor does not move.

The **Fixes** list in the Assistant tab shows each fix, newest first, with **Undo**. **Ctrl+Z** also undoes it. Once you have undone a fix, it is not made again in that place. If you change the word afterwards, the row says "This text has changed since the fix." and offers nothing to press. With **Ask me first**, a fix is only suggested, with **Accept** and **Dismiss**; nothing changes until you accept.

Fixes are careful on purpose. A fix never rewords, changes meaning or changes style. Claude's answer is checked on your device, and a fix is thrown away if it would:

- change a name, or any capitalised word in the middle of a sentence;
- change a word that has an apostrophe;
- add an apostrophe to an ordinary word (it will fix "dont" to "don't" but never "its" to "it's");
- change capital letters, except a lone "i" and the first letter of a sentence;
- add or remove an accent, or change a word with accented or non-English letters;
- change punctuation. Only three things are allowed: spaces around a mark, a doubled mark ("..", ",,") and a missing full stop at the very end of a paragraph. Commas, dashes, quote marks and ellipses are never touched;
- swap British and American spellings, either way ("colour" and "color", "-ise" and "-ize", "centre" and "center", "grey" and "gray").

**What the checks cannot catch.** Two kinds of slip stay as they are. **Real-word slips**, such as "now" for "not": the word is spelt correctly, so there is nothing to check it against. Claude is told to change a real word only if the sentence is broken without the change. And **irregular British and American spelling pairs** are not told apart. The checks reject the common patterns, but a pair that follows no pattern could still be swapped, so read the Fixes list now and then. Fixes are a best effort, not a proofread. Every fix is listed, and every fix can be undone.

Paragraphs shorter than 3 characters and longer than 4,000 are not checked; for a long one the Assistant tab says "A paragraph in this scene is too long to check for slips, so Claude has left it as it is." If you paste in more than three paragraphs, they are not checked until you edit them. If Claude is busy or at its limit, one test request is sent now and then for the open scene, whether a fix, a continuation or a notes check, waiting longer each time. Nothing tries again on its own in between, and writing carries on.

## 20. Continue from here

With **Continue my sentence** On, when your cursor has been at the end of your text for about two seconds, Claude is asked for the next sentence. It appears as grey text after your cursor. The grey text is not part of your book until you accept it.

- **Tab** puts it in the text. One undo step (**Ctrl+Z**) takes it out again.
- **Escape**, any other key, or **Dismiss** makes it go away.
- **Ctrl+Enter** (⌘Enter) asks at once, even for text it has already been asked about.
- **Accept** and **Dismiss** buttons sit just under the text, so a touch screen can use it too.

A continuation waits until the typo check for your last paragraph has finished. While Claude is busy or at its limit, a continuation waits its turn with the other requests for the scene (section 19), and a waiting typo check goes first. On a device where no keyboard has been used yet, such as a tablet, Continue does not ask by itself. Choose **Suggest the next sentence** in the Assistant tab instead. A screen reader says "Suggestion: …" with the sentence, then "Press Tab to accept." Very long scenes are skipped, and the tab says "This scene is too long for Claude to suggest a next sentence."

## 21. Notes and facts

With **Notes on my scene** On, Claude reads the open scene and leaves notes of three kinds in the Assistant tab: **Continuity** (something that disagrees with the story so far), **Pacing** and **Repetition**. Each note quotes the passage it is about, and has:

- **Show in text**, which finds the passage in the scene;
- **Apply**, only on a note that suggests a small change to the wording: it makes the change, as one undo step;
- **Dismiss**.

If the passage has changed since the note, the row says "This text has changed since the note." and **Apply** goes away.

Notes arrive by themselves once the scene has been still for 20 seconds, but only when there is something new to read. To keep this cheap, there are limits: at least 300 characters of change since the last check, at least 5 minutes since the last automatic check of the same scene, and no more than 12 automatic checks an hour for one book. The 5-minute wait and the hourly count start again when you reload the page. Applying a note, or a typo fix landing, does not count as a change. **Check this scene** asks at once and is never held back by these limits. Typing while a check is running stops it, and nothing is shown from it. Messages you may see: "Claude has no new notes on this scene.", "This scene is too short to check yet.", "This scene is too long for Claude to check." and "Claude declined to comment on this scene."

**Facts.** The scene card has a **Facts** list: short statements about the scene, such as who is there and what has changed. Claude keeps it up to date when it checks a scene, and other scenes' facts are part of what it reads when it answers about your book. You can change them. Edit one in its box, **Remove** one, or type a new one in the empty box at the end of the list and choose **Add**. A fact you empty is removed when you leave the list; an empty fact is never saved. A fact you remove is not added again by Claude. If you are typing in the facts, Claude's update waits.

## 22. Ask Claude, and check the whole book

**Ask Claude** is at the foot of the Assistant tab.

1. Open a scene. (With none open it says "Open a scene to ask about it.")
2. Type your question under **Your question**. **Enter** sends it; **Shift+Enter** starts a new line. Or choose **Ask**.
3. The answer appears bit by bit under your question, with "About N words sent with this question." when it is done. **Stop** ends it early.

Claude sees your question, the open scene, short notes about the other scenes (their titles, synopses and facts), the story bible entries the scene names, and the questions and answers so far in this book. The conversation is kept per book, in memory only; it is gone when you close the tab, and **Clear** empties it earlier. Each earlier question is labelled with the scene you asked it in. A question never changes your text, and typing while the answer arrives does not stop it. While the assistant is paused, **Ask** is greyed out and the reason is written beside it.

**Check the whole book** sends the whole book to Claude, with every scene's title and synopsis and every story bible entry, to look for things that disagree with each other, loose ends and repetition across scenes. Nothing is sent when you choose **Check the whole book**. You first see a confirmation, for example "This sends the whole book to Claude (claude-opus-5-5): about 80,000 words, about 160,000 tokens (estimated). It costs about $0.64 to send, up to $0.96 with the answer." If your book has story bible entries, the confirmation says so (“…, with your story bible”) and the size and price include them. (Tokens are the pieces of text Claude counts and bills by; a word is one or two.) The size is counted on your device and made 35% larger to be safe, so it is an estimate. For a very small book on a cheap model it says "It costs less than $0.01, even with the answer." Only if you choose **Send the whole book** is anything sent. **Cancel**, or **Escape**, sends nothing.

After you confirm, Inkcomplete asks Anthropic for an exact count first. If it is more than 10% above the figure you agreed to, you are asked again with the exact number. A book of more than 900,000 tokens is too long for one check, and the screen says so. While it runs, "Checking the whole book…" is shown, with **Stop checking**. The findings are listed scene by scene, with links; "Claude found nothing to point out in this book." means just that. Nothing is changed in your text.

## 23. What it costs, what is sent, and the limits

**Cost.** You pay Anthropic, at its list prices, for what the assistant sends and receives. The figures below are rough estimates worked out from those prices, not measured:

- Typo fixes and continuations use the small model on a paragraph or a scene. Each costs a small fraction of a cent.
- Notes and questions use the larger model and send the scene, short notes on the rest of the book and the story bible entries the scene names (up to about 6,000 tokens of them). A note check costs more, and is the biggest cost of everyday writing. As a rough estimate, it would be about $1.50 to $9 for an hour of writing if it ran on every pause, including the story bible entries it sends (a few entries add about a cent a check). The automatic limits in section 21 keep it well below that.
- A whole-book check costs the most. It shows its estimate before it sends anything.

**The usage counter.** **Settings**, under **Usage this session**, lists what was **Sent**, **Read from cache**, **Written to cache** and **Received**, in tokens, as Anthropic reported them, and an estimated cost: "About $0.00" or "Less than $0.01". It says "Estimate only." It counts requests you stopped, and attempts a busy model declined, because Anthropic bills them. It starts again from zero each time you open the app, and is kept in memory only. Your Anthropic console is the exact record.

**Stop.** **Stop** ends an answer to a question, and **Stop checking** ends a whole-book check. Both keep what was already received, and what was already sent is still billed. Typing in the text cancels a typo check, a continuation and a notes check that concern that text, and those results are thrown away.

**What is sent, and when.** Only with a saved key, only for a feature that is switched on, in a book where the assistant is not turned off, and online. Fixes, continuations and notes are asked for only on a visible tab; a question or whole-book check you started carries on if you switch tabs.

- a typo check sends the paragraph, with a little of the paragraphs either side;
- a continuation sends the scene so far and its title, with short notes on the other scenes (their titles, synopses and facts);
- notes and questions send the open scene, its title and synopsis, and the same short notes on the other scenes;
- a whole-book check sends the whole book, with every scene's title and synopsis, after you confirm.

The story bible goes the same way. A continuation, notes and a question include the entries of your story bible whose title or other name appears in the scene (title, other names and text); entries the scene does not name are left out, and so are entries beyond about 6,000 tokens (the ones named nearest the end of the scene stay). A whole-book check sends every entry, and the size and price it shows include them. A typo check does not send the bible; it only uses the names, here in your browser, so that a fix does not change them. In a book where the assistant is off, no bible entry is sent.

Other scenes and bible entries are read afresh for each request, so a change you made, or one that arrived by sync, is what Claude sees.

It all goes straight from your browser to Anthropic, under Anthropic's own terms and privacy policy. It never goes to Inkcomplete. Anthropic may keep what it receives under its own terms; check them before sending anything private. See also the [privacy page](../public/privacy.html).

**The limits.** Fixes are a best effort (section 19). Claude can be wrong in notes and answers: it can misread your story, so treat them as a second opinion. The assistant works one device at a time, and your conversation does not travel between devices. Notes, answers and findings are not saved; they are gone when you leave the scene or close the tab.

## 24. If something looks wrong

| You see | What it means and what to do |
|---|---|
| "This book is open in another tab" | The book is already open for editing. Close the other tab, or write there. |
| "Could not save your last changes on this device." and **Not saved** in the top bar | The browser refused to store the text. Your latest typing is still held for recovery. Free some space, check that the browser is not in a private window, and export the book as a zip. |
| "Could not save on this device. Your browser may be out of space or blocking storage." on the home screen | The browser refused to store a new or opened book. Free some space and check that the browser is not in a private window. |
| "This book was saved by a newer version of Inkcomplete. Update the app to open it." | Reload the page to get the newest version, then open the book again. |
| "This book was saved by a newer version of Inkcomplete. Update the app on this device." on the storage screen | Another device saved the book with a newer Inkcomplete. Reload the page on this device to get the newest version. |
| "That file is not an Inkcomplete book." | The zip was not made by Export book. To bring in a manuscript, use Import a manuscript inside a book instead. |
| "That file type is not supported. Use .md, .markdown, .txt or .docx." | Save the manuscript in one of those formats first. |
| "This book is not on this device." | The link points to a book that is not in this browser. Open it from a zip file or from your storage. |
| **Sign in to keep saving** in the top bar | See section 15. Your writing is safe on this device. |
| **Needs your attention** in the top bar | Click it. See section 12. |
| "The book's folder is no longer in storage. Your copy on this device is safe." | The book's folder was moved or deleted in your storage. Put it back if you can. Otherwise choose **Stop syncing**, then link the book again: Inkcomplete saves a fresh copy. |
| "The book's file in storage could not be read. Your copy on this device is safe." | A file in your storage was damaged or changed by another program. Your copy on this device is not touched and you can keep writing. Export a zip as a backup, then open an issue (below) so we can help. |
| "The last save to storage did not finish. Your copy on this device is safe; Inkcomplete will try again." | Wait, or choose **Sync now** on the storage screen. |
| "You seem to be offline. Try again when you are back online." | Check your connection and try again. |
| "Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again." (or the same for Microsoft) | Allow pop-ups for inkcomplete.github.io in your browser's settings, then try again. |
| "Google sign-in did not finish. Try again." or "Microsoft sign-in did not finish. Try again." | Try again. With Google, make sure you allow Inkcomplete to use its files in your Drive. |
| "Your Google Drive is full." or "Your OneDrive is full." | Make room in your storage. Your writing keeps saving on this device. |
| "Google Drive refused the request. Try again later." or "OneDrive refused the request. Try again later." | Try again later. If it keeps happening, open an issue (below). |
| "OneDrive did not let Inkcomplete use its folder there. Work and school accounts may not allow it; a personal Microsoft account does. Your copy on this device is safe." (on the storage screen, with **Needs your attention** in the top bar) | Signing in again does not help. Ask your administrator, use a personal Microsoft account, or use another storage. |
| "Your browser cannot save to a folder. Use Chrome or Edge on a computer, or keep using zip export." | Use Google Drive or OneDrive instead, or use Chrome or Edge on a computer. |
| "That folder holds a different book." | Pick another folder, or rename the book's folder there first. |
| "Google Drive holds two copies of …" | See section 13. |
| "Key saved · locked on this device" | The key is saved but not unlocked here. Choose **Unlock** and type your passphrase. |
| "That passphrase did not unlock your key." | Check the passphrase. If you have forgotten it, choose **Replace key** and enter your API key again. |
| "Your Claude key was changed on another device. Enter the new passphrase to use it here." | You changed the passphrase or key on another device. Type the new passphrase once here (section 17). |
| "The Claude key stored for your other devices was saved by a newer version of Inkcomplete, so this device keeps its own. Update the app to use it." | Another device has a newer Inkcomplete. Reload the page here to get the newest version. The key in your storage is not touched. |
| "Your API key was not accepted. Check it in Settings." | Anthropic refused the key. Check it at console.anthropic.com and choose **Replace key**. |
| "Claude could not be reached. Trying again shortly." | Anthropic is busy or unreachable. Nothing is lost and writing is not held up. It tries again by itself. |
| "You have reached your Claude usage limit for now." | Wait a while, or look at the limits on your key at Anthropic. |
| "This text has changed since the fix." or "… since the note." | You edited the text after Claude's change or note, so it offers nothing to press any more. |
| A grey sentence does not appear | Continue only asks after about two seconds at the end of the text, with a keyboard in use. On a tablet choose **Suggest the next sentence**. It does not ask in a very long scene, while a fix is being checked, while Claude is busy and the scene's one test request is waiting, or for text it already asked about (**Ctrl+Enter** asks again). |
| A real slip was not fixed | See "What the checks cannot catch" in section 19. |

Found a bug or want to ask for something? Open an issue at https://github.com/Inkcomplete/write/issues.

## 25. Known limits

- **Deleting files by hand in your storage.** If you delete or empty a scene's file yourself in your storage (in Google Drive, OneDrive or the folder), and another device has not synced for a while, that device can put its older text back on top of newer text when it next syncs. Delete scenes inside Inkcomplete instead, where they go to the trash.
- **A folder on your computer has no bin or version history.** Google Drive and OneDrive keep deleted files in their bin, and earlier versions of files, for a while, so you can get older text back there. A folder on your computer keeps nothing like that: a file overwritten or deleted there is gone. Keep backups: export the book as a zip now and then (section 7).
- **The assistant is a helper, not an editor.** Typo fixes miss real-word slips and some British and American spelling pairs (section 19). Notes and answers can be wrong. Nothing the assistant writes is saved except the fixes, continuations and notes you let it apply, which are ordinary edits in your book.
- **The key and a shared address.** Every site published under the same GitHub account address, `inkcomplete.github.io`, can read this app's browser storage. While your key is remembered on the device (section 17), such a site could also use it. This matters only if someone publishes another site under that account; if you run your own copy, publish it under an account or domain that holds nothing else.

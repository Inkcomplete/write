# Inkcomplete user manual

This manual covers what is live today at https://inkcomplete.github.io/write/. It grows with every release. For what is coming, see [FEATURES.md](FEATURES.md).

Last updated: 13 December 2026.

![The Inkcomplete home screen in the dark look: three books, one with its cover, then Start a new book with the choice between a novel and a screenplay, and Open a book from a zip file, Open a book from storage and Settings beside it](screenshots/overview.png)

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
24. [Sideworld: the story bible](#24-sideworld-the-story-bible)
25. [Make a Scene: the corkboard](#25-make-a-scene-the-corkboard)
26. [Plotris: storylines](#26-plotris-storylines)
27. [Labels and complete marks](#27-labels-and-complete-marks)
28. [Sections and numbering](#28-sections-and-numbering)
29. [Procrastinote: sketchpads](#29-procrastinote-sketchpads)
30. [If something looks wrong](#30-if-something-looks-wrong)
31. [Known limits](#31-known-limits)
32. [Write a screenplay](#32-write-a-screenplay)
33. [Export and import a screenplay](#33-export-and-import-a-screenplay)
34. [The assistant in a screenplay](#34-the-assistant-in-a-screenplay)
35. [Procrastinote: notes](#35-procrastinote-notes)
36. [Keep a book in S3-compatible storage](#36-keep-a-book-in-s3-compatible-storage)
37. [Send your book to someone: Word and Markdown](#37-send-your-book-to-someone-word-and-markdown)
38. [How the page looks](#38-how-the-page-looks)
39. [Pictures](#39-pictures)
40. [The cover and the Pictures page](#40-the-cover-and-the-pictures-page)
41. [Go back to an earlier version](#41-go-back-to-an-earlier-version)
42. [The trash](#42-the-trash)
43. [Find and replace](#43-find-and-replace)
44. [Book details](#44-book-details)
45. [Make an e-book](#45-make-an-e-book)
46. [Print your book or save it as a PDF](#46-print-your-book-or-save-it-as-a-pdf)
47. [Wordict: goals and progress](#47-wordict-goals-and-progress)
48. [Promise to write](#48-promise-to-write)
49. [Focus mode](#49-focus-mode)
50. [Keyboard shortcuts](#50-keyboard-shortcuts)
51. [Sharing a chapter or the book](#51-sharing-a-chapter-or-the-book)
52. [Shared copies](#52-shared-copies)
53. [Plotris, the game](#53-plotris-the-game)
54. [Lists, strike-through and underline](#54-lists-strike-through-and-underline)
55. [Rule the World: boards and cards](#55-rule-the-world-boards-and-cards)
56. [Lines between cards](#56-lines-between-cards)
57. [Import a document onto boards](#57-import-a-document-onto-boards)
58. [Send a card to Sideworld](#58-send-a-card-to-sideworld)
59. [Rule the World and Claude](#59-rule-the-world-and-claude)
60. [Rule the World with the keyboard and a screen reader](#60-rule-the-world-with-the-keyboard-and-a-screen-reader)

## 1. Start a book

1. Open https://inkcomplete.github.io/write/. There is nothing to sign up for.
2. Type a name under **Book title** and choose **Create book**.
3. The book opens. Add a chapter, then add a scene inside it, and start typing.

Under **Book title**, the question **What are you writing?** offers **A novel** (chosen unless you change it) and **A screenplay**. A screenplay opens a script editor instead of the prose editor; section 32 covers it. A book stays the kind it was made as; there is no button to turn a novel into a screenplay or back.

The home screen, under the name Inkcomplete and the line "Every book starts unfinished.", lists every book kept in this browser, and under them **Start a new book** with the **Book title** field. With no books yet, it says "No books on this device yet." above the form. **Manual**, in the top right corner, opens this manual in a new tab; **About** and **Privacy** are at the foot of the page. **About** opens a short page about Inkcomplete in a new tab, at https://inkcomplete.github.io/write/about/, for anyone you want to tell about it. Choose **All books** at the top of a book to return to it. To remove a book from this device, choose **Delete** beside it on the home screen. This cannot be undone on this device, but it never touches a copy of the book in your own storage (see section 9). For a book kept in your storage, the confirmation says so: "Its copy in … is left as it is, but changes not yet saved there are lost with the book." If you have just left the book, Inkcomplete first lets its last save to your storage finish.

## 2. The writing screen

The screen has three parts.

- **Binder** (left): your book's chapters, sections, scenes and sketchpads, in order, and under them the story bible (section 24). Under the story bible are the book's cover and **Pictures** (section 40), then, each with a small icon, **Book details** (section 44), **Find and replace** (section 43), **Export (save a copy)** (a menu: **Word document (.docx)**, **Markdown (.md)**, **E-book (.epub)**, **Printed book (PDF)** and **Book as a zip file**; sections 7, 37, 45 and 46), **Import a manuscript** (section 6), **Sharing** (in a novel; section 52) and **Trash** (section 42). Under them is **Wordict · progress** (section 47), with today's words under it, for example "120 of 500 words today". The book's total word count is at the foot of the binder.
- **Editor** (middle): the scene you are writing, with its place in the book (for example "Chapter 2 · Scene 3") and its word count above the text. Above the text are also **Aa** (how the page looks, section 38), **Insert picture** (section 39) and **Add a note**, and, once the scene has notes, **Notes · 2** (the number counts the scene's open notes); on a wide window your notes show beside the text (section 35). Under them, in a line of their own, are **Make a promise** (section 48) and **Focus** (section 49).

![The writing screen in the dark look: the binder with chapters, scenes, a sketchpad in violet and the story bible on the left, a scene in the middle with Aa, Insert picture and Add a note above it and a paused promise and Focus under them, and the scene card on the right](screenshots/write.png)
- **Inspector** (right): three tabs, **Scene card** for the open scene, **Assistant** for Claude's help (sections 17 to 23) and **History** for the scene's earlier versions (section 41).

The bar at the top shows **All books**, the book's title and its five views as large tabs: **Write** (this screen), **Make a Scene · corkboard** (section 25), **Plotris · storylines** (section 26), **Rule the World · world building** (section 55) and **Procrastinote · notes** (section 35). The one you are in is highlighted. At the right are whether your work is saved (section 11) and **Settings**. The words that say whether your work is saved are also a link to the book's storage screen (section 9). In a window between 761 and 1,499 px wide, the plain word sits under each tab's name ("corkboard" under Make a Scene) so the five fit on one row. On a phone the tabs show only the module names, smaller, and the bar takes more than one row.

A screenplay's writing screen is the same with a few differences: the first view is called **Script**, the **Export (save a copy)** menu has the screenplay's own items, the binder has **Import a Fountain file** and no **Book details** or **Find and replace**, there is no **Aa** or **Insert picture** above the script, and pages are counted in place of words (section 32).

On a phone or a narrow window the binder and the inspector fold away so the page has room. Open them with the **Binder** and **Scene card** buttons under the top bar.

The app follows your device's light or dark setting, unless you choose **Light** or **Dark** in **Settings** (section 38).

## 3. Chapters and scenes

A book is a tree. Folders can be acts, parts, chapters or sections, and can sit inside each other. Scenes hold the text. Sketchpads sit among them but are not part of the book (section 29).

- **Add** a chapter or a scene with **Add chapter** and **Add scene** at the top of the binder. **Add section** and **Add sketchpad** are there too (sections 28 and 29). A new chapter goes at the end of the book. A new scene goes into the chapter you have selected in the binder or, if none is selected, into the chapter of the scene you have open. In a novel, a folder's **⋯** menu also has **Add scene**, which adds a scene at the end of that folder. A new scene is called "Untitled scene" until you name it.
- **Every row has a ⋯ button** that opens its menu: **Move up**, **Move down**, **Move into…**, **Rename** (folders, scenes and sketchpads; not a screenplay scene), **Add section** (chapters only), **Add scene** (folders only, in a novel), **Add sketchpad** (folders only), **Labels…** (scenes, sketchpads, chapters and sections) and **Mark as complete** (scenes, chapters and sections; section 27), **Turn into a sketchpad** or **Turn into a scene** (scenes and sketchpads, section 29), **Add a note…** and, once it has notes, **See its notes** (section 35), and **Move to trash**.
- **Rename** a chapter, scene or sketchpad with **Rename** in its menu: its name in the binder becomes a box (**Chapter title**, **Scene title** or **Sketchpad title**). Type the new name and press **Enter**, or click elsewhere; **Escape** leaves the name as it was, and so does an empty box. A scene's name is its **Scene title** on the scene card, and Rename changes that same title: if the scene is open, its card shows the new name at once. If the scene's last changes could not be saved on this device yet, it is not renamed, and the page says so; try again once they are saved. In a screenplay a scene has no Rename, because its name is its first scene heading (section 32); its sketchpads have one.
- **Reorder** by dragging a row up or down, or onto a chapter. With the keyboard, use **Move up**, **Move down** or **Move into…** in the row's menu.
- **Remove** a scene or a chapter with **Move to trash** in its menu. If the scene has any words, Inkcomplete first asks "Move this scene to the trash?". If a chapter has scenes or sketchpads in it, Inkcomplete first asks whether to move the chapter and what it holds to the trash, for example "Move “The ferry” and its 2 scenes and 1 sketchpad to trash?". A scene with no words goes straight away. A trashed scene leaves the binder but stays in the book's trash, so its text is not destroyed. **Trash** in the binder shows it, and brings it back (section 42). The question says, for example, "“The Storm” has 1,204 words. You can get it back from the Trash page."

Scene numbers such as 3.2 are worked out from the order. You never type them. Section 28 explains how sections and sketchpads affect them.

## 4. Writing

Choose a scene in the binder and type. Use **Ctrl+B** (⌘B on a Mac) for bold and **Ctrl+I** (⌘I) for italic. Underline, strike-through, bullet lists and numbered lists have buttons above the text and shortcuts of their own (section 54). **Ctrl+Z** (⌘Z) undoes.

**You do not save.** Inkcomplete saves as you type. Each keystroke is also noted down at once, separately, so that if the tab closes or the browser crashes before the save finishes, the text is recovered when you next open the book.

The word count for the scene and for the whole book updates as you write. Sketchpads are not counted in the book's total.

A book can be open for editing in **one tab at a time**. If you open it in a second tab you will see "This book is open in another tab". Close one of them and choose **Try again**. This keeps two tabs from overwriting each other.

## 5. The scene card

The scene card in the inspector holds what you know about a scene besides its text.

| Field | Use it for |
|---|---|
| Scene title | The name shown in the binder. |
| Synopsis | One or two sentences on what happens. |
| Status | To write, Outline, First draft, Revised or Final: how far the draft is. |
| Complete | Your own tick, separate from Status (section 27). |
| Labels | Tick the labels the scene carries; **Manage labels…** changes the list (section 27). |
| POV | Whose eyes the scene is seen through (point of view). |
| Place | Where it happens. |
| Word target | How long you want the scene to be. |
| Facts | Short facts about the scene, for example "Mara has a broken wrist." Claude can add them (section 21). You can edit and remove them, and add your own. |

None of it appears in the scene's text. A sketchpad's card is smaller (section 29), and a story bible entry has none.

## 6. Bring in an existing manuscript

Inside a novel, on the **Write** view, choose **Import a manuscript** in the binder, under the story bible, and pick a file: Word (.docx), Markdown (.md) or plain text (.txt). A screenplay does not offer this; it has **Import a Fountain file** instead (section 33).

- A top-level heading (Heading 1, or `#` in Markdown) starts a **chapter**.
- A second-level heading (Heading 2, or `##`) starts a **scene**.
- A line with only `***` or `#` also starts a new scene.
- With no second-level headings, each chapter becomes one scene.

Paragraphs, lists, bold, italic, underline and strike-through are kept (section 54 says how a list is read). Comments, tracked changes, footnotes and pictures in a Word file are left out, and the import tells you how many it left out. The imported chapters are added to the book; nothing already there is replaced.

## 7. Back up a book or move it with a zip file

In the binder, under the story bible, choose **Export (save a copy)**, then **Book as a zip file**. You get a zip file holding the whole book. A screenplay has the same item in its **Export (save a copy)** menu (section 33). To send a novel to someone to read, use **Word document (.docx)** or **Markdown (.md)** instead (section 37); to publish it, use **E-book (.epub)** or **Printed book (PDF)** (sections 45 and 46).

To open it elsewhere, go to the home screen on the other device and choose **Open a book from a zip file**.

Inside the zip, every scene is a plain text file you can open in any text editor, so your writing is never locked inside Inkcomplete:

```
project.json     the book's title, the order of chapters and scenes, the old plot grid, the labels,
                 the list of pictures with their descriptions, which one is the cover,
                 the book details (section 44) and the goals (section 47)
manuscript/      one file per scene and sketchpad (.md for a novel, .fountain for a screenplay)
bible/           one file per story bible entry
images/          your pictures and the cover, as JPEG or PNG files (section 39)
trash/           scenes, entries and pictures you moved to the trash, and the copies described in section 13
notes/           your notes (the post-its), one small file for each change (section 35)
stats/           the word counts, one file for each device that counted words (section 47)
shares/          the list of what you have shared from the book, with the links (section 52)
world/           Rule the World: each card's text and placing, and each board (section 55)
plot/            Plotris: each column, storyline and happening of the storyline board (section 26)
settings.json    your Inkcomplete settings: the assistant switches and models
```

Each scene file starts with a few lines between `---` marks that hold the scene card, including its title. The text follows. A story bible entry's file is made the same way, with its title, type and other names at the top.

**Settings in the zip.** The zip also holds your settings (section 18), but never your Claude API key, and never your S3 storage keys or the address of your bucket. When you open a zip whose settings are newer than the ones in use, Inkcomplete asks "Use the settings in this zip?". Choose **Use these settings** to take them, or **Cancel** to keep yours. If the assistant was turned off for the book where you exported it, it stays off for the opened book, without asking.

**Shared links in the zip.** If you have shared anything from the book (section 51), the zip holds the list of what you shared, with each link, and the export says so: "The backup also holds the list of what you have shared from this book, with the links." Anyone you give the zip to can see those links, and open any that still work.

**Export the books you care about regularly**, unless you keep them in your own storage (section 9). For a book kept on this device only, the zip is the only copy outside your browser. The zip holds the book as it is now, its trash included, but not its earlier versions: those stay in this browser only (section 41).

**Pictures in the zip.** The zip holds the book's pictures and its cover, in `images/` (and the trashed ones in `trash/`), and opening the zip brings them in. If the pictures could not be read on this device, the zip holds the text alone and says so: "The zip holds the book’s text but not its pictures: they could not be read on this device." When you open a zip, a picture file larger than 4,000,000 bytes, or one that is not the kind of picture its name says, is skipped without a word; its line stays in the text and shows "Picture not on this device yet." Inkcomplete never makes such a zip; only a zip changed by hand can hold one.

## 8. Where your books are kept

Every book is kept in your browser's own storage on your device. Inkcomplete has no server and no accounts, so nobody else can reach your books through Inkcomplete, and we cannot read them.

For a book kept on this device only, that also means:

- **Clearing your browser's data deletes the book.** So does removing the browser's profile.
- A browser may clear stored data by itself if you have not visited for a long time or the device runs low on space. Inkcomplete asks the browser to keep your books, but the browser decides.
- Books are not encrypted in the browser. Anyone who can use your browser on your device can open them. Lock your device.
- A book made in one browser is not visible in another browser or on another device until you move it with a zip file or keep it in your own storage.

You can also keep a book in a folder on your computer, in your Google Drive, in your OneDrive or in S3-compatible storage of your own. A copy always stays on this device as well, so you can write offline. Section 9 explains how.

## 9. Keep a book in your own storage

Inside a book, choose the words at the right of the top bar that say whether your work is saved (for example **Saved on this device**), or choose **Settings**, then **Where this book is kept** under **Storage**. The screen is called **Where this book is kept**. To go back to writing, choose **Back to the book** above the heading, or the book's title in the top bar. It lists five places:

- **Google Drive.** "Inkcomplete can only see the files it creates in your Drive, not your other files."
- **OneDrive.** "Inkcomplete can only see its own folder in your OneDrive (in Apps), not your other files."
- **A folder on this computer.** "Chrome and Edge on a computer only."
- **S3-compatible storage.** "Amazon S3, Cloudflare R2, MinIO and others. For people who already have a bucket." Section 36 covers it.
- **This device only.** Marked **In use** while the book is not kept anywhere else.

A book can be kept in one of the first four at a time. While Inkcomplete works, the screen says, for example, "Saving the book to Google Drive…". When it has finished it says "This book is now saved to Google Drive." If some files still have to be sent, for example the book's pictures and its cover, which follow the text, it says "Linked. It will be saved to Google Drive in a moment." If you are offline it says "Linked. It will be saved to Google Drive when you are back online."

If an option is greyed out, the reason is written under it, for example "Your browser cannot save to a folder. Use Chrome or Edge on a computer, or keep using zip export."

The **Google Drive** and **OneDrive** cards always carry a small amber box that says, beforehand, what happens to a sign-in. It shows one short line: on the OneDrive card "OneDrive ends a browser sign-in after a while, and you will need to sign in again.", and on the Google Drive card "Google Drive ends a browser sign-in after about an hour, and you will need to sign in again." Choose **Read more** to see the whole explanation under it, and **Show less** to hide it again; the box starts closed each time you open the screen. In full, the OneDrive card says: "A sign-in to OneDrive from a web app does not last. Microsoft ends it after a while. Inkcomplete keeps it in this browser tab only, so reloading the page does not end it, but each tab or window signs in for itself and closing the tab ends it. When it ends, Inkcomplete keeps your work on this device and asks you to sign in again; nothing is lost." The Google Drive card says: "A sign-in to Google Drive from a web app does not last. Google ends it after about an hour, and gives an app with no server no way to renew it without you. Inkcomplete keeps it in this browser tab only, so reloading the page does not end it, but each tab or window signs in for itself and closing the tab ends it. When it ends, Inkcomplete keeps your work on this device and asks you to sign in again; nothing is lost." Section 15 says what to do when it ends.

### Google Drive

1. Choose **Use Google Drive**.
2. A Google window opens. Choose your Google account and allow Inkcomplete to use its own files in your Drive.
3. The book is saved in your Drive in a folder called **Inkcomplete**, in a folder named after the book. The storage screen shows where: "In your Google Drive: Inkcomplete / *your book's title*."

![Google Drive in a browser: My Drive, then the folder Inkcomplete, holding one folder named after a book](screenshots/google-drive-folder.png)

If your browser blocks the window, the screen says "Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again." Allow pop-ups for inkcomplete.github.io in your browser and choose **Use Google Drive** again. If you close the window, it says "The sign-in window was closed."

### OneDrive

1. Choose **Use OneDrive**.
2. A Microsoft window opens. Sign in with your personal, work or school Microsoft account and choose **Accept**.
3. The book is saved in your OneDrive in the app's own folder, inside OneDrive's **Apps** folder, in a folder named after the book. OneDrive names the app's folder after the app itself: in the picture below it shows as **Inkcomplete app**. The storage screen gives no name for it: "In your OneDrive: Apps / Inkcomplete’s own folder / *your book's title*."

![OneDrive in a browser: the folder Inkcomplete app, holding two folders named after books and a file settings.json, with "Shared" in the Sharing column of each](screenshots/onedrive-folder.png)

OneDrive may show the app's folder and the files in it as **Shared**, as in the picture. To check who has access, use **Manage access** on the folder in OneDrive.

If you did not choose Accept, the screen says "OneDrive access was not allowed. Try again and choose Accept." A work or school account may need an administrator to approve Inkcomplete first; Microsoft then shows its own page saying so.

If OneDrive or Microsoft refuses, the screen also offers **Sign in to OneDrive again**, which lets you choose the account again and tries once more. Section 30 says more.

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
2. Choose **Look in Google Drive**, **Look in OneDrive**, **Choose a folder** or **Look in S3 storage**, and sign in, pick the folder or fill in the storage form as in sections 9 and 36. For a folder, pick the folder you picked on the first device, not the book's own folder inside it. (For this to work the folder has to be reachable from the second computer, for example on a shared or synced drive.)
3. A list appears, called **Books in Google Drive**, **Books in OneDrive**, **Books in the folder** or **Books in S3 storage**. Choose **Open** beside the book.

The book is copied to this device and opens, linked to the same storage. From then on, changes made on either device reach the other.

![Open a book from storage, in the dark look: the Google Drive, OneDrive, folder and S3-compatible storage cards, and under them Books in OneDrive with one book and its Open button](screenshots/open-from-storage.png)

In the list, a book that is already on this device shows **Already here** instead of **Open**. If it also says "It is on this device but not linked to this storage.", the book on this device is not kept in that storage. If the place holds no books, the list says "There are no books there yet." A folder there that does not hold a book shows "That folder has no book in it yet."

## 11. What the top bar says

The words at the right of the top bar tell you where your latest changes are. Choose them to open the book's storage screen (section 9), except where the table says what clicking does.

| The top bar says | What it means | What to do |
|---|---|---|
| Saved on this device | The book is kept on this device only, and everything is saved here. | Nothing. Export a zip now and then, or keep the book in your own storage. |
| Saved to Google Drive | Everything is saved on this device and in your Google Drive. | Nothing. |
| Saved to OneDrive | Everything is saved on this device and in your OneDrive. | Nothing. |
| Saved to folder | Everything is saved on this device and in the folder. | Nothing. |
| Saved to S3 storage | Everything is saved on this device and in your bucket. | Nothing. |
| Saving… | Your latest changes are saved on this device and are on their way to your storage. | Nothing. It changes to "Saved to …" once they arrive. |
| Offline · 1 change waiting (or "Offline · 3 changes waiting") | Inkcomplete cannot reach your storage, usually because you are offline. Your changes are safe on this device. The number counts the scenes, pictures and other book files waiting to be sent. | Keep writing. They are sent when you are back online. |
| Sign in to keep saving | Inkcomplete needs you to sign in again, or, for a folder, to allow it to use the folder again. Your changes are safe on this device meanwhile. For Google Drive and OneDrive the words are a button in amber, with a warning beside it: "Not signed in to Google Drive. Your work is saved on this device." or "Not signed in to OneDrive. Your work is saved on this device." It pulses softly three times when it appears (not at all if your device is set to reduce motion), then stays. | Click **Sign in to keep saving**. A Google or Microsoft window may open, or your browser asks about the folder. Section 15 explains why this happens. |
| Unlock to keep saving | The book is kept in S3-compatible storage and your storage keys are locked on this device. Your changes are safe on this device meanwhile. | Click the words, choose **Unlock** and type your passphrase (section 36). |
| Enter your storage keys to keep saving | The book is kept in S3-compatible storage, but this device has no storage keys (they were removed, or this is a new device). Your changes are safe on this device meanwhile. | Click the words, choose **Enter the keys** and fill in the form (section 36). |
| Needs your attention | Something needs your choice: a scene changed on two devices, book details changed on both, or a problem with the copy in your storage. | Click the words. They take you to the screen that explains what happened (section 12, or the storage screen). |
| Not saved | Inkcomplete could not save your last changes on this device. A banner says "Could not save your last changes on this device." This status shows even if the book is also kept elsewhere. | Do not close the tab. Free some space on the device, check that you are not in a private window, and export the book as a zip. Your latest typing is held for recovery. |

![The top bar of a book kept in Google Drive, in the dark look, after the sign-in ended: an amber warning "Not signed in to Google Drive. Your work is saved on this device." and the button Sign in to keep saving beside it](screenshots/not-signed-in.png)

"Saved" means your text is saved. The day's word count (section 47) may reach your storage up to two minutes later. The top bar shows nothing about goals or promises: today's words are in the binder, and a promise is in the line above the text (sections 47 and 48).

## 12. When two devices changed the same scene

If the same scene was changed on this device and on another before they could sync, the top bar says **Needs your attention**. Click it to open the screen of the same name. It says "These scenes were changed on this device and on another. Nothing has been lost: choose which text to keep."

Each scene has a card with its title and the two versions side by side, headed **This device** and **Other device**, with their word counts and when each was last changed. Paragraphs that differ are marked. If scene card details differ (Title, Status, Synopsis, POV, Place, Labels, Complete or Page), they are listed above the two versions. If only the labels and complete marks differ, the scene does not come here: they are joined (section 27). Story bible entries can come here too (section 24).

Choose one of these for each scene:

- **Keep this device.** The scene keeps this device's version. The other device's version is kept in the book's trash, titled "*scene title* (other device)".
- **Keep other device.** The scene takes the other device's version. This device's version is kept in the book's trash, titled "*scene title* (this device)".
- **Keep both.** The scene keeps this device's version, and the other device's version is added as a new scene right after it, titled "*scene title* (other device)".

Nothing goes to the trash if the two texts are the same, or if the trash already holds the same text. Your choice is then saved to your storage, so the other device gets it on its next check.

**A card of Rule the World** (section 55) comes here when its title or text was changed on both devices: "These cards were changed on this device and on another. Nothing has been lost: choose which text to keep." Its place, state, width and lines never do; those are joined, the newer change winning. "“Keep this device” and “Keep other device” keep the version you do not choose as a card in the trash. “Keep both” adds the other device’s version as a new card beside it." A card removed on this device but changed on the other says "This card was removed on this device. “Keep it removed” keeps the other device’s version as a card in the trash."

Two kinds of card work a little differently:

- **"This scene was removed on this device."** You moved the scene to the trash here, but the other device changed it. **Restore other device's version** brings the scene back into the book with the other device's text (at the end of the binder if it is not already there). **Keep it removed** keeps it out of the book; the other device's version is kept in the book's trash, titled "*scene title* (other device)", and saved to your storage with the rest of the trash. The screen then says "Kept “…” removed. The other device’s version is kept in the trash, titled “… (other device)”."
- **"This scene is in the trash."** The scene was changed in the trash on both devices. Choose **Keep this device** or **Keep other device**. Both versions stay in the trash: the one you do not keep is added there as "*scene title* (this device)" or "*scene title* (other device)".

If book details changed on both devices, they are listed at the top of the screen with a **Dismiss** button, for example "The book's title was changed on both devices. It keeps this device's title, "…"." For book details, this device's choice is always kept; the sentence tells you what was kept. Choose **Dismiss** once you have read it.

If the scene changes while you are deciding, the screen says "This scene changed while you were looking. Check it again." and shows the new versions. If it was settled meanwhile (for example by a check with your storage), it says "This was settled meanwhile." If your last typing in the scene could not be saved on this device yet, your choice is refused and the screen says "Nothing was changed for “*title*”: its last changes could not be saved on this device yet. Try again once they are saved."

**A note in Procrastinote.** Inkcomplete never writes over one of your notes (the post-its, section 35), so two devices cannot clash over one. A card titled **A note in Procrastinote**, followed by the note's first words (for example "A note in Procrastinote: “Is this the same night?”"), appears only when a note's file in your storage was changed by another program in a way Inkcomplete cannot read. It shows both texts (for a version that is still a note, the note's text without the details Inkcomplete stores with it), says "The version you do not keep is saved as a loose note, so nothing is lost.", and has two buttons: **Keep this device** and **Keep other device**. The screen then says, for example, "Kept the version from this device. The other version is now a loose note in Procrastinote." If two devices both settle the same card, you may find two identical loose notes; move one to the trash.

A file in your storage that holds text but no scene card (for example one replaced by another program) never replaces a scene on its own: it is shown here as the other device's version, so you choose. An empty file in your storage (for example from a save that was cut off) holds no text; Inkcomplete writes this device's version back over it. When nothing is left, it says "Nothing needs your attention." with a link back to the book.

## 13. Copies in the trash

Inkcomplete never quietly throws text away. When text has to give way, it is kept as a new entry in the book's trash, with a title that says where it came from. The same goes for story bible entries (section 24):

- **"*title* (other device)"**: the other device's version of a scene, kept when you chose **Keep this device** or **Keep it removed**, or when you settled a scene that was in the trash.
- **"*title* (this device)"**: this device's version of a scene, kept when you chose **Keep other device**, when you settled a scene that was in the trash, or when another device moved a scene to the trash while you were typing in it here (your words are kept).
- **"*title* (duplicate in Google Drive)"**: Google Drive sometimes ends up with two copies of the same scene file. The storage screen then says "Google Drive holds two copies of … Inkcomplete uses the newer one." Choose **OK** to close the note. If the two copies hold different words, the copy not used is kept in the trash under this title. "Newer" means the copy Google Drive dates later, which is not always the one with your latest words, so if a scene looks older than you expect, look at this copy. If Google Drive holds two copies of a note's file that differ, the copy not used becomes a loose note in Procrastinote, not a copy in the trash (section 35).

These copies are listed on the Trash screen as **Extra copy** ("A second copy that syncing kept so no text was lost."), where you can read them, restore one as a new scene or entry, or delete it for good (section 42). They are also in the `trash` folder of a zip export (section 7) and of the book in your storage; the title is near the top of each file.

## 14. Stop syncing, or move a book to another folder

**Stop syncing.** On the storage screen, choose **Stop syncing**, then confirm. The book stays on this device, and its files in your storage are left where they are; nothing is deleted. New changes are saved on this device only, and the screen says "This book is kept on this device only now. Its copy in … was left as it was." If some scenes still need your attention, the confirmation says so: the other version stays in your storage, but the side-by-side view is gone. Settle them first if you can.

You can link the book again later. Inkcomplete then saves the whole book again. If you choose the same place, it may find its earlier copy there and show any differences as scenes that need your attention.

**Move a book to another folder.** Stop syncing, then choose **Use a folder** and pick the new place. The old folder is left as it was. A book moves to another bucket the same way: stop syncing, then choose **Use S3 storage**. A device holds one S3 connection at a time, so first choose **Remove these keys** in **Settings** and connect the other bucket (section 36). Books still linked to the old bucket then stop syncing on this device and say so.

If Inkcomplete can no longer use a book's folder, the storage screen says "Inkcomplete needs your permission to use the folder again." and shows **Allow access** and **Choose another folder**. **Allow access** asks your browser for permission again. **Choose another folder** saves the book into the folder you pick, in a folder named after the book, unless a different book already has a folder of that name there; then it says "That folder holds a different book." and nothing changes. If the folder there holds an earlier copy of this same book, any differences are shown as scenes that need your attention. Moving forgets scenes that were waiting for your choice, so settle those first: if some are still waiting, Inkcomplete asks before it moves the book, and says that the other version stays in the old folder but the side-by-side view will be gone.

If the move does not work, the screen says why. "The book was not moved." means the book is still linked to its old folder. "The book is no longer linked to its old folder; your text on this device is safe." means the book is now kept on this device only; choose **Use a folder** to link it again.

## 15. Signing in again

**Google Drive.** Google's permission lasts about an hour, and a browser-only app like Inkcomplete cannot renew it on its own. Inkcomplete keeps it in the browser tab, so within that hour it also lasts when you reload the page or when Inkcomplete reloads itself for a new version; a reload does not make the hour longer. So when you write with a book kept in Google Drive, the top bar may say **Sign in to keep saving** roughly once an hour, and in a new tab or window. Click it. A Google window may open and close again by itself. Your writing keeps saving on this device meanwhile, and everything waiting is sent once you have signed in.

**OneDrive.** Inkcomplete renews Microsoft's permission by itself, and keeps the sign-in in the browser tab, so it also lasts when you reload the page or when Inkcomplete reloads itself for a new version. Microsoft still ends the sign-in after a while, and Inkcomplete cannot make it last longer. A new tab or window has no sign-in of its own: there, and whenever Microsoft has ended the sign-in, Inkcomplete checks with Microsoft once, out of sight. If Microsoft cannot answer without showing you a page, which is common in Safari, Firefox and private windows, the top bar says **Sign in to keep saving**. Click it and a Microsoft window opens.

**What you see.** For Google Drive and OneDrive, the top bar then shows an amber warning, "Not signed in to Google Drive. Your work is saved on this device." or "Not signed in to OneDrive. Your work is saved on this device.", beside the **Sign in to keep saving** button (section 11). Nothing is sent to your storage until you sign in: the text and the pictures wait on this device, and go up once you have signed in. If you keep writing without signing in, nothing is lost.

**A folder.** After a reload, your browser may want your permission again before Inkcomplete can use the folder. The top bar then says **Sign in to keep saving**; click it and allow access when the browser asks. The storage screen says "Inkcomplete needs your permission to use the folder again." and has an **Allow access** button that does the same.

A sign-in to Google Drive or OneDrive is kept in the browser tab (in the tab's session storage, which your browser empties when the tab closes), so reloading does not end it and closing the tab does. It is also removed when Google or Microsoft ends or refuses it, and, for OneDrive, when you choose **Sign in to OneDrive again**. Each tab or window signs in for itself, so a new tab or window may ask once more. A tab you duplicate, or a closed tab your browser brings back, may start with a copy of the sign-in; it may then work there, or ask you to sign in. On a computer you share, anyone who uses that open tab is signed in to Inkcomplete's files in your Google Drive or OneDrive; the **Privacy** page says more.

**Sign out in this tab.** While the tab holds a sign-in, the Google Drive or OneDrive card on the storage screen has a **Sign out in this tab** button. It forgets the sign-in in this tab, and a reload does not bring it back; the card says "Signed out in this tab. Your work is saved on this device." A book kept there then behaves as when a sign-in ends: the top bar shows the amber warning and **Sign in to keep saving**, and your work waits on this device until you sign in again. It does not end the sign-in at Google or Microsoft, so other tabs, a tab you duplicated earlier and your other devices stay signed in; nothing is unlinked and nothing is deleted. To end Inkcomplete's access everywhere, withdraw it at Google or Microsoft (the **Privacy** page says how).

**S3-compatible storage.** There is no sign-in. Your storage keys are kept on this device, encrypted, and stay usable after a reload. After **Forget on this device** the top bar says **Unlock to keep saving**; after **Remove these keys**, or on a new device, it says **Enter your storage keys to keep saving**. Section 36 explains both.

## 16. Use it offline or install it

After its first visit, Inkcomplete works without an internet connection. Books kept in your storage are saved there when you are back online (section 11).

You can install it so it opens in its own window: in Chrome or Edge, use the install icon in the address bar; on an iPhone or iPad, use Share, then "Add to Home Screen".

**Getting the newest version.** Inkcomplete looks for a newer version when you open it, and again when you come back to a tab or window that has been open a while (at most every half hour). When it finds one while you are working, it keeps it ready and does not interrupt you: you get it the next time you open or reload Inkcomplete, where the page may reload once more by itself. To see which copy you are running, open **Settings**: at the foot it says, for example, "Inkcomplete, version of 8 December 2026 (c0689b2)". Choose **Check for a newer version** to look now and switch to it at once: every open tab of Inkcomplete reloads, and nothing you typed is lost. It says "This is the newest version.", or "A newer version is ready. The page reloads in a moment.", or, offline, "Could not check right now. Reload the page to get the newest version." If something works in a private window but not in your usual one, that tab is running an older copy: reload it.

## 17. Add your Claude API key

Inkcomplete can use Claude, an AI made by Anthropic, to help as you write. It needs your own Claude API key. You get one from Anthropic. In Settings, under **Your Claude API key**, the form starts with "No key yet? Get your key at Anthropic. Sign in or create an account there, make an API key, and set how much you are willing to spend." **Get your key at Anthropic** is a link: it opens Anthropic's site in a new tab. Anthropic bills your key; Inkcomplete does not, and has no way to see it. Everything in sections 17 to 23 is optional. With no key, nothing is sent anywhere and the Assistant tab says "Add your Claude API key in Settings to switch the assistant on."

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

**A second device.** The encrypted key reaches your other devices only through Google Drive, OneDrive or your S3-compatible storage, with your settings. It is never in a zip export and never in a folder on your computer. In S3 storage it is a file in your bucket (`.inkcomplete/vault.json` in your folder there), which anyone who can read the bucket can download; it cannot be opened without your passphrase.

It is sent to your storage while a book kept there is open, and while **Settings** is open: as soon as you save or remove a key there, and when the screen opens. You do not need to go back to the book first. (**Settings** on the home screen uses the storage your books are kept in.) **Settings** does not set out to sign you in: it uses your storage only if this device is already signed in to it. If it is not (for example, in a new tab, or after the sign-in ended), the change is sent the next time a book kept there syncs. If Google's permission runs out, or is withdrawn, while Settings is sending, you may be asked to sign in again, as in section 15.

**On the other device, the key arrives only while a book kept in that same storage is open and the device is signed in to that storage.** A device with no such book, or one that is not signed in (the top bar says **Sign in to keep saving**), does not get the key. So on the other device, open a book from the same storage (section 10), sign in if asked, and choose **Settings**. It says "A Claude key from another device is waiting. Enter its passphrase to use it here." Type the passphrase under **Passphrase used on the other device** and choose **Use that key**. You type the passphrase once on each device. After that, the assistant works there with no key typed, and the device remembers the key as described above.

If you change the passphrase on one device, type the new passphrase once on each other device, and add passkeys again there. If you have a different key on two devices, Settings offers **Keep this device's key instead**. After a confirmation, it replaces the key stored for your other devices. If you save a new key with **Replace key** on a device while another device's key is waiting, the new key wins and goes to your other devices.

If you remove the key on one device, it is removed on the others too, and they say "Your Claude key was removed on another device, so it has been removed here too. You can add it again in Settings."

If the key in your storage was saved by a newer version of Inkcomplete, Settings says "The Claude key stored for your other devices was saved by a newer version of Inkcomplete, so this device keeps its own. Update the app to use it." (or, on a device with no key of its own, "The Claude key stored for your other devices was saved by a newer version of Inkcomplete. Update the app to use it here."). Reload the page to get the newest version. The newer key is never overwritten.

**Settings travel with you.** For a book kept in Google Drive, OneDrive or S3-compatible storage, Settings says "Settings follow you to your other devices through Google Drive, OneDrive or your S3 storage. If you change the same setting on two devices, the latest change wins." A change reaches your other open devices within a few minutes. For a book kept in a folder it says "Settings stay on this device with folder storage."

## 18. The assistant: switches and the Assistant tab

In **Settings**, under **Assistant**, each help has its own switch:

| Switch | Choices | What it does |
|---|---|---|
| Fix spelling and typos | On, Ask me first, Off | Corrects obvious slips in a paragraph once you pause. It never rewords. |
| Continue my sentence | On, Off | Offers a few words to carry on from where you stopped. |
| Notes on my scene | On, Off | Leaves notes and questions about the scene once you pause. |
| Check against the world’s rules | On, Off (Off at first) | Sends your Settled cards from Rule the World with notes on a scene, questions about a scene, Continue from here and the whole-book check. Never with typo fixes (section 59). It also offers **Check the selection** in the assistant panel, which sends only the text you highlight with them. |
| Questions about your world | On, Off (Off at first) | Lets you ask Claude about a card (section 59). |

Under the two world switches, Settings says "If another of your devices still runs an older version of Inkcomplete, it may switch this back off until it updates." A world switch you turn on can be turned back off by such a device when your settings sync; it is never turned on by one. Update every device and turn it on again.

Under them, **Assistant off for this book** turns all of it off for the open book, whatever the switches say. A book you have switched off never sends text. This holds at once in every tab on this device, and for the book opened from a zip you export from it. Your other devices follow once your settings have synced, within a few minutes.

Under **Models**, **Model for fixes and continuations** and **Model for notes and questions** name the Claude models used. The defaults are `claude-haiku-5-5` (small and quick) and `claude-opus-5-5` (larger and more careful). Change them only if you know why; **Reset to default** puts one back.

The **Assistant** tab in the inspector has four parts: **Fixes**, **Claude’s notes**, **Ask Claude** (section 22), and, when needed, a short line saying why the assistant is not working. These are the lines you can see, and what to do:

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

With **Notes on my scene** On, Claude reads the open scene and leaves notes of three kinds in the Assistant tab, under **Claude’s notes**: **Continuity** (something that disagrees with the story so far), **Pacing** and **Repetition**. Each note quotes the passage it is about, and has:

- **Show in text**, which finds the passage in the scene;
- **Apply**, only on a note that suggests a small change to the wording: it makes the change, as one undo step;
- **Dismiss**;
- **Keep as a note**, which saves it in your book as one of your own notes (section 35), on the same words (or on the whole scene if the words are gone), marked **From Claude**. If Claude suggested a change, the note ends with "Suggested change: replace “…” with “…”." The row then says "Kept as a note in Procrastinote.", and the cursor moves to that line. If it cannot be saved, the row says "Could not save this note. Try again." and **Keep as a note** stays.

Claude's notes are not the same as your notes (the post-its, section 35). Claude's notes live in the Assistant tab and are gone when you leave the scene; yours are saved in the book.

If the passage has changed since the note, the row says "This text has changed since the note." and **Apply** goes away.

Notes arrive by themselves once the scene has been still for 20 seconds, but only when there is something new to read. To keep this cheap, there are limits: at least 300 characters of change since the last check, at least 5 minutes since the last automatic check of the same scene, and no more than 12 automatic checks an hour for one book. The 5-minute wait and the hourly count start again when you reload the page. Applying a note, or a typo fix landing, does not count as a change. **Check this scene** asks at once and is never held back by these limits. Typing while a check is running stops it, and nothing is shown from it. Messages you may see: "Claude has no new notes on this scene.", "This scene is too short to check yet.", "This scene is too long for Claude to check." and "Claude declined to comment on this scene."

**Facts.** The scene card has a **Facts** list: short statements about the scene, such as who is there and what has changed. Claude keeps it up to date when it checks a scene, and other scenes' facts are part of what it reads when it answers about your book. You can change them. Edit one in its box, **Remove** one, or type a new one in the empty box at the end of the list and choose **Add**. A fact you empty is removed when you leave the list; an empty fact is never saved. A fact you remove is not added again by Claude. If you are typing in the facts, Claude's update waits.

## 22. Ask Claude, and check the whole book

**Ask Claude** is at the foot of the Assistant tab.

1. Open a scene. (With none open it says "Open a scene to ask about it.")
2. Type your question under **Your question**. **Enter** sends it; **Shift+Enter** starts a new line. Or choose **Ask**.
3. The answer appears bit by bit under your question, with "About N words sent with this question." when it is done. **Stop** ends it early.

Claude sees your question, the open scene, short notes about the other scenes (their titles, synopses and facts; never sketchpads), the story bible entries the scene names, and the questions and answers so far in this book. The conversation is kept per book, in memory only; it is gone when you close the tab, and **Clear** empties it earlier. Each earlier question is labelled with the scene you asked it in. A question never changes your text, and typing while the answer arrives does not stop it. While the assistant is paused, **Ask** is greyed out and the reason is written beside it.

**Your notes with a question.** Under the question is a box, **Include the notes on this scene**: "Sends the open notes on this scene, with their replies, along with your question. Remembered for this book on this device." It starts unticked. Ticked, a question also sends your notes (the post-its, section 35) on the open scene that are open (not resolved and not in the trash), with their replies and the words they are on, but without names or dates. Notes on chapters, the story bible or the storyline board, and loose notes, are not sent. When the scene has no open notes, the box is greyed out and says "This scene has no open notes." The box is remembered for each book on this device: once you tick it, your notes go with every question you ask about that book on this device until you untick it. It is not ticked on your other devices unless you tick it there too. When notes went with a question, the line under the answer says so, for example "About 900 words sent with this question, with 2 notes." At most about 2,000 tokens of notes go with one question; if they do not all fit, it says, for example, "3 of 5 notes fitted; the rest were not sent."

**Check the whole book** sends the whole book to Claude, with every scene's title and synopsis and every story bible entry (but no sketchpad), to look for things that disagree with each other, loose ends and repetition across scenes. Nothing is sent when you choose **Check the whole book**. You first see a confirmation, for example "This sends the whole book to Claude (claude-opus-5-5): about 80,000 words, about 160,000 tokens (estimated). It costs about $0.64 to send, up to $0.96 with the answer." If your book has story bible entries, the confirmation says so (“…, with your story bible”) and the size and price include them. (Tokens are the pieces of text Claude counts and bills by; a word is one or two.) The size is counted on your device and made 35% larger to be safe, so it is an estimate. For a very small book on a cheap model it says "It costs less than $0.01, even with the answer." Only if you choose **Send the whole book** is anything sent. **Cancel**, or **Escape**, sends nothing.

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

The story bible goes the same way. A continuation, notes and a question include the entries of your story bible whose title or other name appears in the scene (title, other names and text); entries the scene does not name are left out, and so are entries beyond about 6,000 tokens (the ones named nearest the end of the scene stay). An entry goes whole or not at all, so an entry larger than about 6,000 tokens on its own is never sent with these. A whole-book check sends every entry, and the size and price it shows include them. A typo check does not send the bible; it only uses the names, here in your browser, so that a fix does not change them. In a book where the assistant is off, no bible entry is sent.

**Your notes (the post-its) are never sent** unless you tick **Include the notes on this scene** for a question (section 22); then only the open notes on the open scene go, with that question. No typo fix, continuation, notes check or whole-book check ever sends them, and earlier questions do not send them again. Notes typed into a screenplay's text between `[[` and `]]` are a different thing: they are part of the script and are sent with it (section 34).

**Rule the World** (section 59) sends nothing unless one of its two switches is on: your Settled cards with the requests above, never with typo fixes; or, when you ask about a card, that card, the cards one line away and your Settled cards. Opening or editing a board sends nothing.

**Sketchpads are never sent**: not as other scenes, not in a whole-book check, and the assistant is off while one is open (section 29). Labels, complete marks, the corkboard and the storyline board are not sent either. An older version of Inkcomplete open on another device does not know sketchpads and can send them (section 31).

**Pictures are never sent.** Where the text sent holds a picture, Claude gets only "[picture: *description*]", with the description written for the picture in that place, or "[picture]" for a picture without one: not the picture, not its caption, not its file name (section 39). Earlier versions (section 41) and the trash are never sent either. An older version of Inkcomplete, open on another device or in another tab, does not know pictures and sends a picture's line as it is written: its description, its caption and the picture's file name in the book, never the picture itself (section 31).

Other scenes and bible entries are read afresh for each request, so a change you made, or one that arrived by sync, is what Claude sees.

In a screenplay the same rules hold, and the text sent is the script as Fountain; section 34 says what that includes.

It all goes straight from your browser to Anthropic, under Anthropic's own terms and privacy policy. It never goes to Inkcomplete. Anthropic may keep what it receives under its own terms; check them before sending anything private. See also the [privacy page](../public/privacy.html).

**The limits.** Fixes are a best effort (section 19). Claude can be wrong in notes and answers: it can misread your story, so treat them as a second opinion. The assistant works one device at a time, and your conversation does not travel between devices. Claude's notes, answers and findings are not saved; they are gone when you leave the scene or close the tab, unless you choose **Keep as a note** on one of Claude's notes, which saves it in your book as a note (section 21).

## 24. Sideworld: the story bible

*In the beginning there was a map. The book came later. Much later.*

Sideworld (the story bible) keeps what you know about your book's world beside the book: its people, its places, notes and research. It sits in the binder, under the chapters, headed **Sideworld · story bible**. Its entries are not part of the book's text, its word count or its numbers.

**Add an entry.** Choose **Add to story bible**, then **Character**, **Place**, **Note** or **Research**. The entry opens at once, called "Untitled character" (or "Untitled place", and so on), with the title selected so that what you type replaces it. Entries are listed by type under **Characters**, **Places**, **Notes** and **Research**, in the binder; a type with no entries is not shown. With no entries at all, the binder says "No sidequests yet. The main quest thanks you." and "Nothing here yet. Add the people and places of your book."

**Write in an entry.** An open entry has four parts:

| Field | Use it for |
|---|---|
| Title | The name the binder shows, and the name Claude looks for (see below). |
| Type | Character, Place, Note or Research. Changing it moves the entry to that group. |
| Also called | "Other names used in the book, separated by commas." For example "Mar, the ferrywoman". |
| Entry text | As much as you like, with bold, italic, underline, strike-through and lists, in the same kind of editor as a scene. |

An entry saves as you type, exactly as a scene does: each keystroke is noted down at once, so a closed tab or a crash does not lose the last words, and they are recovered when you next open the book. While an entry is open, the **Scene card** tab says "Story bible entries have no scene card."

**No assistant inside an entry.** Typo fixes, Continue and notes do not run while you write in an entry, and **Ask Claude** says "Open a scene to ask about it."

**The entry's menu.** Each entry's row in the binder has a **⋯** button ("Actions for …") with, in this order: **Add a note…**, **See its notes** (once the entry has notes), **Rename…**, **Pin open** (it reads **Unpin** while the entry is pinned) and **Move to trash**. The arrow keys move through it and **Escape** closes it.

**Rename an entry from the binder.** Choose **Rename…**: the entry's name in the binder becomes a box, **Entry title**. Type the new title and press **Enter**, or click elsewhere; **Escape** leaves the title as it was, and so does an empty box. The new title is saved exactly as if you had typed it in the entry's **Title** field (and shows there if the entry is open), with its other names and text unchanged.

**Notes on an entry.** **Add a note…** in the entry's menu puts a note on the whole entry; once the entry has notes, **See its notes** shows them. Inside an open entry, **Add a note** sits just above **Entry text** (with **Notes · 1** beside it once the entry has notes), so you can put a note on selected words of the entry too (section 35). **Aa** (section 38) and **Insert picture** (section 39) sit there as well: an entry can hold pictures, such as a map or a face, in a screenplay's story bible too. Its earlier versions are in the **History** tab (section 41).

**Move an entry to the trash.** Choose **Move to trash** in the row above the entry's text, right after **Add a note** (an orange button), or **Move to trash** in the entry's **⋯** menu in the binder. Inkcomplete always asks first: "Move “*title*” to the trash?". The entry leaves the binder but stays in the book's trash, where **Restore** brings it back to the story bible (section 42). If it was the entry open, the writing screen then shows no entry; if another scene or entry was open, it stays open. A pinned entry moved to the trash is unpinned. If it cannot be moved, a banner says "Could not move this entry to the trash." and the entry stays as it was, with its text.

**Pin an entry open.** **Pin open** in an entry's menu shows the entry in a small panel floating over the **Write** view, so you can read it while you write a scene, a sketchpad or another entry. The panel, named "Pinned: *title*", shows the title, the type and other names ("Also called: …"), and the entry's text with its bold, italic and pictures (or a picture's description when the picture is not on this device), scrolling inside the panel. You cannot type in it. When you change the entry, its title or its text, the panel follows once the change is saved.

- The panel does not block anything: you can type in the text behind it and use the rest of the screen as usual.
- **Move** it by dragging its header with the mouse or a finger. From the keyboard, put the focus on its **Move** button ("Move the pinned entry …"; screen readers hear "Use the arrow keys to move.") and press the arrow keys: each press moves it 16 pixels. It always stays inside the window, also when the window gets smaller.
- **Resize** it with the corner handle at its bottom right (not smaller than 240 by 160 pixels). The size you give it is kept. A smaller window can squeeze it; it grows back when the window does.
- **Open** goes to the entry in the editor; the panel stays. **Unpin** closes it, and the focus goes back to where it was before you went into the panel. **Unpin** in the entry's menu does the same. **Escape** in a panel puts the focus back in the text; it does not unpin.
- Up to three entries can be pinned at once, each in its own panel; a new one opens a little below and to the left of the last. Clicking a panel brings it to the front. Pinning a fourth is refused: "Three entries can be pinned at once. Unpin one first."
- Panels show only in the **Write** view of a novel and the **Script** view of a screenplay, whatever is open there, and not on the Trash, Pictures, Find and replace and other pages reached from the binder. They hide in focus mode and on the other views, and come back when you return. On a screen narrower than 760 pixels, **Pin open** is not offered and pinned panels are not shown.
- Which entries are pinned, and where each panel is and how big, are remembered for each book on this device only. Nothing about pins is written to the book, synced, counted by Wordict, kept in History or sent to Claude.

![The entry Marit open, and the ⋯ menu beside it in the binder with Add a note…, See its notes, Rename…, Pin open and Move to trash; above the entry text, Move to trash sits beside Add a note and Notes · 1, with an orange edge](screenshots/sideworld-menu.png)

![Two pinned entries, Marit and Skerry Light, in small panels floating over the scene Supplies by Boat, each with Move, Open and Unpin in its header](screenshots/sideworld-pinned.png)

**What Claude is sent from it.** Only with the assistant on (sections 17 to 23). A continuation, notes and a question send the entries whose title or other name appears in the scene (in its title, synopsis or text, as a whole word, whatever the capital letters): each such entry's title, other names and text. At most about 6,000 tokens of entries go with one request. When more are named, the ones named nearest the end of the scene go first, and an entry is sent whole or not at all, so an entry larger than about 6,000 tokens on its own is never sent with these. A whole-book check sends every entry (section 22). A typo check sends no entry; it only uses the titles and other names, here in your browser, so that a fix does not change them.

**On two devices.** Entries sync like scenes. If the same entry was changed on two devices, the **Needs your attention** screen shows both versions, with any differences in **Title**, **Type** and **Also called** listed above them, for example "Type: “Character” on this device, “Place” on the other device." The screen then says "These story bible entries were changed on this device and on another. Nothing has been lost: choose which text to keep." (or "These scenes and story bible entries…" when both kinds are waiting). Choose **Keep this device** or **Keep other device**; there is no **Keep both** for an entry. "“Keep this device” and “Keep other device” keep the version you do not choose in the trash." An entry you moved to the trash here but that was changed on the other device says "This entry was removed on this device. “Keep it removed” keeps the other device’s version in the trash." An entry with no title is shown as "Untitled entry".

## 25. Make a Scene: the corkboard

Make a Scene (the corkboard) shows the book as cards, one per scene, so you can see its shape and move scenes around. Choose **Make a Scene · corkboard** in the bar at the top of a book. (On a phone the tab shows only "Make a Scene".) **Write** takes you back to the writing screen.

**Groups.** Cards are grouped by the folders at the top of the binder, usually chapters, in book order. Scenes that sit at the top level, outside any folder, are in a group called **No chapter**, which comes first. Each group has a heading such as "Chapter 1 · The Longest Winter · 3 scenes · 1,203 words". A group with no words yet says "outline only" instead of a word count. Once at least one scene in the group is marked complete, the heading ends with, for example, "2 of 3 complete"; until then that part is not shown. A chapter's labels show beside its heading. The scenes of a section stay in their chapter's group, each with a caption such as "Section 2.1 · The storm" (section 28).

**Cards.** Each card shows the scene's number (such as 1.2), its status, a tick if it is complete, its title, its labels, its synopsis, its point of view and its word count. Choose the title to open the scene's card in place: a window called **Scene card** (on a phone it fills the screen) with the same fields as the **Scene card** tab of the writing screen (section 5), saved as you type. **Open in Write** opens the scene's text in the writing screen; **Close** (or **Escape**) goes back to the corkboard. If the scene goes while the card is open, for example to the trash on another device, the window says "This scene is not here any more." Sketchpads have no card (section 29). A scene with open notes (section 35) shows how many at the top of the card, and up to two of them as small post-its (the first 60 characters); choose one to go to it in the scene. More than two adds a link, for example "and 3 more", to the rest on the Procrastinote page. The small **+** button on each card ("Add a note") adds a note on the whole scene.

**Move a card with the mouse or a finger.** Drag the handle (⠿) on the card. Dropping it on another card puts it before that card, or after it when you drag down within the same group. Dropping it on the empty part of a group puts it at the end of that group. Dropping it anywhere else moves nothing. Moving a card moves the scene in the book: the binder and the numbers change with it.

**Move a card with the keyboard.** Each card has a **Move…** button. It opens a short list: **Move up**, **Move down**, and **Move to** each other group, for example "Move to Chapter 2 · Town". (When the book has no scenes at the top level, the list also offers **Move to No chapter**.) Use the arrow keys or Tab to choose, and Enter. **Escape** closes the list. Focus goes back to the card's **Move…** button, and a screen reader hears, for example, "Moved “Dawn” to position 3 in Chapter 2 · Town." You can also pick up the handle with Space or Enter, move it with the arrow keys, drop it with Space or Enter, or cancel with Escape.

**The end of a group.** "The end of a group" means right after its last scene, wherever that scene sits. If the chapter ends with a section, a card moved to the end of the chapter (with **Move to** or by dropping on the group's empty part) lands inside that section, as its last scene. Its new number and caption show where it went. To put a scene after a section, use **Move into…** in the binder (section 3).

**Add scene** on the corkboard adds a scene to the last group. In a book with no scenes the corkboard says "No drama yet. Give it time." and "No scenes yet. Add a scene to start your corkboard." An empty group says "No scenes here yet."

On a phone the cards are in one column.

## 26. Plotris: storylines

Plotris (the storyline board) shows what happens in your book, thread by thread. Choose **Plotris · storylines** in the bar at the top of a book. (On a phone the tab shows only "Plotris".) The screen says "Columns are where in the book things happen. Each row is a storyline. Each card is a happening."

![The storyline board in the dark look: four columns (The storm, The wreck, Forty years on, Morning) and three storylines. Marit and the stranger each have cards in their own rows; at The wreck one card, "Pulls him from the water", is on both, and the stranger's amber line rises to it and drops back to his own row afterwards. The letter has a row of its own.](screenshots/plot-grid.png)

**Columns** are where in the book things happen: parts, acts, chapters, days, whatever you like. Choose **Add column**. The new column is called "Column 1" (or the next number), with its name ready to type over; **Enter** saves the name. A column needs a name: an empty one is not taken, and the column keeps its old name ("A column needs a name. It is still “Column 1”."). Each column has a **⋯** button with **Rename**, **Move left**, **Move right** and **Remove column**.

**Storylines** are the rows: one for each thread you follow, such as a character, a debt, a secret or a journey. Choose **Add storyline**. Each storyline has a colour, and a **⋯** button with **Rename**, **Move up**, **Move down**, a row of eight **Colour** buttons (teal, amber, red, blue, violet, green, pink and grey), **Add a note…**, **See its notes** (once it has notes) and **Remove storyline**. There are eight colours, so from the ninth storyline on, colours repeat: a new storyline takes the next one in turn, and you can choose another. The storyline names stay at the left while the board scrolls sideways, and at the top of a tall row while it scrolls down. In a narrow window, a name has the whole width and its colour and **⋯** sit below it.

**Happenings** are the cards. Choose the **+** in a cell ("Add a happening to “Marit” in “The storm”"), type a title and press **Enter**: the card is added and the field stays open for the next one. **Escape** closes the field. Choose a card's title to edit its **Title** and **Text**. They are saved when you leave a field, or when you press **Enter** in the title, which also closes the card; the status line says each save. **Escape** closes the card and drops what you typed in the field you are in; a field you already left has been saved. A title can be up to 200 characters and a text up to 2,000.

Each card says, in words, which storylines it is on ("On the storylines Marit and The stranger"), with a dot in each storyline's colour. A card linked to a scene shows the scene as a link; a scene in the trash shows no link.

**The lines.** Each storyline draws a line in its colour from one of its happenings to the next: straight to a happening level with it in the next column, and otherwise with rounded bends. Lines keep to the gaps between columns and between rows, never under a card they are not on, and lines sharing a gap run side by side. The lines are only a picture; everything they show is also on the cards in words.

**A happening's ⋯ menu**:

- **Edit**: the same as choosing its title.
- **Move…**: choose a **Column**, a **Storyline** and a **Place** in that cell, then **Move**.
- **Storylines…**: tick each storyline the happening is on. "Tick at least one storyline."
- **Merge with…**: join it with another happening in the same column. "The two become one card on all their storylines. Their titles and texts are joined."
- **Split apart**: one card on each of its storylines again, each with the same title, text and scene. Its notes stay on the card in its own (first) storyline's row.
- **Start a new storyline here…**: a new storyline, with a row of its own, that runs through this happening.
- **Link a scene…** (or **Link another scene…**) and **Unlink the scene**.
- **Add a note…** and **See its notes** (section 35).
- **Remove**. The status line says "Removed the happening “Leaves home”." with **Undo**, which brings it back.

So two storylines **join** where they share a happening (Merge with…, or Storylines…), and **part** again when the next happenings are on their own rows, or when you choose Split apart.

**Dragging.** Every card, column and storyline has a handle (⠿). Drag a card to another cell or another place in its cell; drag a column sideways or a storyline up or down. With the keyboard, go to a handle and press **Space** to pick it up, the arrow keys to move it, **Space** to put it down and **Escape** to cancel: a card moves cell to cell with **Left** and **Right**, and card to card with **Up** and **Down**. A screen reader hears where it is, for example "Over Marit in “The wreck”." **Move…** on a card, and **Move left**, **Move right**, **Move up** and **Move down** on columns and storylines, do the same without dragging. After each change, the status line says what happened, for example "Moved “Leaves home” to The stranger in “The wreck”, 1 of 2."

**Removing.** Removing a column asks first. Its happenings move to the column before it (or the next one, for the first column), and the dialog says so: "Its 3 happenings move to the column “The storm”." The only column cannot be removed while it holds happenings. Removing a storyline asks first, and says how many happenings go with it; a happening that is also on another storyline stays there ("Its other 1 happening is also on another storyline, so it stays there.").

**Words that could not be saved are kept.** If a title or text cannot be saved, nothing you typed is thrown away. The card keeps it with "Not saved. Your text is still here." and the reason, and a card with unsaved words says "Some words typed here were not saved. Edit the happening to see them." If the happening has gone meanwhile (for example, removed on another device), its words wait in a box under the board, **Words that could not be saved**, until you copy them and choose **Discard these words**. They stay when you leave Plotris or reload the page in the same tab.

**Happenings waiting for a place.** A happening whose column or storyline is not on this device (it has not arrived from another device yet, or this version cannot read it) is not thrown away. It is listed under the board, in **Happenings waiting for a place**, with what is missing, for example "Its column is not on this device." Choose **Put “…” on the board…** to give it a column and a storyline, or **Remove “…”**.

**A book from before the storyline board.** The first time Plotris opens a book that had the old plot grid, the grid is carried over: each plot line becomes a storyline with the same name, each chapter that holds a note becomes a column (scenes outside any chapter go to a column called "Other"), and each note in a cell becomes a happening on its storyline, with a link to its scene. A note of one short line (up to 200 characters) becomes the card's title, with no text; a longer note is titled by its first line and keeps the whole note as its text. Notes (post-its) on a plot line are on its storyline; notes on a cell are on the happening made from it. The old grid is left as it was in the book's details, so an older version of Inkcomplete on another device still shows it. Beat templates and the Noticed list are gone; any beats you chose are kept in the book's details, untouched. Until the grid has been carried over, **Add column** and **Add storyline** are not shown. If it cannot be done on this device, the board says "Could not bring the old plot grid onto the board on this device. Reload the page to try again."

With no columns and no storylines the board says what to do, and "The plot thickens. Any minute now."

**On two devices.** Columns, storylines and happenings are merged one by one. When both devices changed the same thing, **Needs your attention** says what happened, for example "The happening “Ball” was changed on both devices. It now holds both versions." (the titles joined with " / ", the texts with a blank line between). A column, storyline or happening removed on one device and changed on the other comes back; remove it again if you meant to.

The board is never sent to Claude, and is not in exports, e-books, printed books or shared copies. A zip backup holds it.

## 27. Labels and complete marks

**Status and complete are different things.** A scene's **Status** (To write, Outline, First draft, Revised, Final) says how far the draft is. **Complete** is your own tick, for whatever "done" means to you, and it sits right under Status on the scene card. A scene can be Final and not complete, or complete at First draft. Neither changes the other.

**Labels** are coloured tags for anything else, such as "Needs review". Every book starts with three: **Needs review** (amber), **Rework** (red) and **Sent for proofreading** (blue). You can rename, recolour and delete them, and add your own.

**Put a label on a scene, chapter or section.** Open the row's **⋯** menu in the binder and choose **Labels…**. A dialog, "Labels for “*title*”", lists the book's labels with a tick box each. Tick the ones you want and choose **Done** (or press Escape). For an open scene you can also tick them on the scene card, under **Labels**. A label shows as a coloured pill after the title in the binder and on the corkboard. On a chapter or section, a ticked label also gets a **Note for this label** box, up to 200 characters, for example why it needs review. That note shows when you point at the pill, and in the Labels… dialog.

**Manage labels.** Choose **Manage labels…** in the Labels… dialog or on the scene card. The **Manage labels** dialog lists every label with its name (up to 60 characters), a colour (Teal, Amber, Red, Blue, Violet or Grey) and **Delete**. **Add a label** adds one called "New label", ready to rename. A new name is kept when you press Enter or leave the box; the first **Escape** puts back the name as it was. **Delete** asks first, saying how many places use it: "Delete the label “Rework”? It is removed from 2 places." Choose **Done** to close.

**Show only one label.** When the book has labels, the binder has a **Show:** list at the top. Choose a label, and rows without it are dimmed. Choose **All** to show everything again.

**Mark as complete.** Tick **Complete** on the scene card, or choose **Mark as complete** in a scene's, chapter's or section's **⋯** menu (**Mark as not complete** takes it off). A complete row has a tick before its title. When every scene in a chapter is complete, the binder offers **Mark chapter as complete** under it (or **Mark section as complete**). On the corkboard, a group's heading counts its complete scenes (section 25). Sketchpads have no complete mark.

If a scene's last changes could not be saved yet, a mark is refused and a banner says "“*title*” was not marked: its last changes could not be saved on this device yet. Try again once they are saved." The banner goes once they are saved.

**On two devices.** If only the labels and complete marks of a scene differ between two devices, they are joined, with no choice to make: the scene keeps the labels from both, and it is complete if either device marked it. **Needs your attention** then says "A scene’s marks were changed on both devices. Labels from both are kept, and it is complete if either device marked it." If the marks changed on one device and the text or another part of the scene card on the other, the scene goes to the **Needs your attention** screen like any other, and **Labels** and **Complete** are listed with the other differences. Changes to the label list itself are merged label by label; for example "The label “Rework” was renamed on both devices. It keeps this device’s name, “Redo”."

## 28. Sections and numbering

A chapter can hold **sections**: a level between the chapter and its scenes, for parts of a chapter such as a day, a place or a point of view.

**Add a section.** Choose **Add section** at the top of the binder. It goes into the chapter you have selected in the binder (or the chapter of the section you have selected), otherwise into the chapter of the scene you have open. If there is no such chapter, for example when nothing is chosen or an act is chosen, the button is greyed out and the binder says "Choose a chapter first." A chapter's **⋯** menu also has **Add section**, which adds one to that chapter. A new section is called "Untitled section"; rename it with **Rename** in its menu. A section's row shows the word "Section" after its title. Put scenes into it by dragging them onto it, or with **Move into…** in their menu. In a novel, **Add scene** in the section's **⋯** menu adds a new scene at its end. A section can carry labels and a complete mark, like a chapter.

**Numbers.** Numbers are worked out from the order; you never type them, and the binder does not show them. Chapters are numbered 1, 2, 3, and their scenes 2.1, 2.2. A section in chapter 2 is numbered like 2.1, and its scenes like 2.1.3. The editor's heading says, for example, "Chapter 2 · Section 2.1 · Scene 3", and the corkboard puts "Section 2.1 · *title*" on each of its cards.

In any folder that holds sections, the loose scenes and the sections are counted in **one sequence**, in the order they sit. So a chapter holding a scene, then a section, then a scene numbers them 2.1, 2.2 and 2.3, and the section's own scenes are 2.2.1, 2.2.2. This applies wherever sections sit beside loose scenes, also at the top level of the book or inside an act. A chapter with no sections is numbered as it always was.

A folder that holds only sketchpads (at least one, and no scene anywhere inside it), such as a "Research" chapter, takes no number and does not move the numbers of the folders after it. A new, empty folder does take a number.

## 29. Procrastinote: sketchpads

Procrastinote (sketchpads) gives you pages for ideas, research and scraps that live in the binder with your scenes but are **not part of the book**. Taking notes feels like work. It isn't writing.

Procrastinote is also the name of the page that lists every note in the book: your post-it notes, your loose notes and your sketchpads. Section 35 covers that page and the notes themselves. A sketchpad is still a page; nothing about it changed. (Earlier versions of Inkcomplete called sketchpads “note pages”.)

**Add a sketchpad.** **Add sketchpad** at the top of the binder adds one at the top level; **Add sketchpad** in a folder's **⋯** menu (a chapter, section, act or part) adds one there. It opens at once, called "Untitled sketchpad". To turn an existing scene into a sketchpad, choose **Turn into a sketchpad** in its menu; **Turn into a scene** turns it back. Nothing in the text changes, but turning a page into a sketchpad (or back) clears its undo history: **Ctrl+Z** cannot go back past that point.

**How a sketchpad looks.** In the binder a sketchpad has a small sketchpad icon (a spiral-bound pad with a pencil line on it) before its title, and its title is in a colour of its own, violet, so it stands apart from the scenes (screen readers hear "Sketchpad"). **Add sketchpad** carries the same icon. A sketchpad made before they were called sketchpads keeps its title, such as "Untitled note", until you rename it (with **Rename** in its **⋯** menu, or its **Sketchpad title** on the scene card). The editor's heading says "Sketchpad" and its word count, and the text box is called "Sketchpad text". The **Scene card** tab shows the heading **Sketchpad**, then "Not part of the book." and a link, **Listed in Procrastinote · notes**, which opens the Procrastinote page (section 35). Below that are only two things: its **Sketchpad title** and its **Labels**.

![The sketchpad Ending ideas open: in the binder its row is violet with the sketchpad icon, the heading says "Sketchpad" and "25 words", and the Scene card tab shows Sketchpad, "Not part of the book.", Listed in Procrastinote · notes, Sketchpad title and Labels](screenshots/sketchpad.png)

**What a sketchpad is left out of.**

- the book's word count at the foot of the binder;
- the numbers of scenes and chapters (it has none, and it does not use one up);
- the corkboard, and the list of scenes to link a happening to on the storyline board;
- "k of n complete" and the **Mark chapter as complete** offer;
- everything sent to Claude: the short notes on other scenes and the whole-book check never include a sketchpad. While a sketchpad is open the assistant is off: no typo fixes, no continuations, no notes, and **Ask Claude** says "Open a scene to ask about it."

A sketchpad can carry labels but has no complete mark. (A complete mark it had as a scene is kept, hidden, and shows again if you turn it back into a scene.)

A sketchpad is kept in the zip export and synced to your storage like a scene. If one device turns a scene into a sketchpad while the other edits it, the **Needs your attention** screen shows both, with a **Page** row ("Scene" or "Sketchpad").

**Move to trash** asks "Move this sketchpad to the trash?" when the page has words. Moving a folder asks, counting scenes and sketchpads apart, for example "Move “The ferry” and its 2 scenes and 1 sketchpad to trash?" or "Move “Research” and its 1 sketchpad to trash?". A trashed sketchpad is listed on the Trash screen as a **Sketchpad** (section 42).

In a novel, a sketchpad has **Aa**, **Insert picture** and the **History** tab, as a scene does (sections 38, 39 and 41). In a screenplay it has the **History** tab only. Find and replace looks in sketchpads only when you tick **Sketchpads too** (section 43).

## 30. If something looks wrong

| You see | What it means and what to do |
|---|---|
| "This book is open in another tab" | The book is already open for editing. Close the other tab, or write there. |
| "Choose a chapter first." under **Add section** | A section always goes inside a chapter. Choose a chapter (or a scene in it) in the binder first, or use **Add section** in the chapter's ⋯ menu (section 28). |
| "“…” was not marked: its last changes could not be saved on this device yet. Try again once they are saved." | The scene's last typing is still waiting to be saved. Wait a moment and mark it again. If **Not saved** shows in the top bar, see that row below. |
| "Nothing was changed for “…”: its last changes could not be saved on this device yet. Try again once they are saved." on **Needs your attention** | Your last typing in that scene or story bible entry is still waiting to be saved. Wait a moment and choose again. If **Not saved** shows in the top bar, see that row below. |
| "Could not move this entry to the trash." | The story bible entry stays open with its text. Try again; if it keeps happening, export the book as a zip. |
| "This entry is not here any more. Choose another from the binder." | The story bible entry was moved to the trash, here or on another device. It is in the `trash` folder of a zip export. |
| "A scene’s marks were changed on both devices. Labels from both are kept, and it is complete if either device marked it." | Take off any label or complete mark you had removed on one device; it may have come back (section 31). |
| A card moved to the end of a chapter landed inside a section | The end of a group is after its last scene, and that scene was in a section. Use **Move into…** in the binder to put the scene after the section (section 25). |
| Scene numbers changed after you added a section or a sketchpad | Inside a folder with sections, scenes and sections share one sequence, and a folder of only sketchpads takes no number (section 28). |
| The corkboard heading has no "of … complete" | It appears once at least one scene in that group is marked complete. |
| A label pill is missing from a scene | The label was deleted, perhaps on another device. Add a label with that name again and tick it on the scene. |
| A sketchpad is counted, numbered or has a full scene card on another device | That device runs an older version of Inkcomplete. Reload the page there (section 31). |
| A storyline, column, happening, label or story bible entry you removed is back | It was changed on another device before the two synced, so it was kept. Remove it again. |
| "Could not save your last changes on this device." and **Not saved** in the top bar | The browser refused to store the text. Your latest typing is still held for recovery. Free some space, check that the browser is not in a private window, and export the book as a zip. |
| "Could not save on this device. Your browser may be out of space or blocking storage." on the home screen | The browser refused to store a new or opened book. Free some space and check that the browser is not in a private window. |
| A line you typed, such as INT. DOCK or a character's name, did not become a scene heading or a character | Typing does not change a line's type. On a new line, press **Tab** or use **Line type** (section 32). |
| **Tab** moved focus out of the script instead of changing the line type | You pressed **Escape** just before. **Escape** then **Tab** leaves the script on purpose; the next **Tab** changes the type again. |
| Lines after one you typed turned grey, and **Line type** is greyed out on them | They say "Kept as written". A line that starts a comment (`/*`) or a note (`[[`) hides what follows, as in any Fountain app, until it is closed with `*/` or `]]`. The text is still yours; close the comment to get the lines back (section 32). |
| A screen reader says "This line cannot be Dialogue here" (or another type) | The file could not keep that type in that place, for example Dialogue with no Character above it. Nothing was changed. |
| No "Page 1 of 3 · about 3 minutes" above the text | It shows for a scene of a screenplay, a moment after you stop typing. A sketchpad shows its word count instead. |
| A dialog says "2 characters cannot be printed in the PDF’s typeface and will show as “?”: …" | The PDF's typeface lacks those characters. **Export anyway** prints a "?" for each; **Cancel** goes back. The Fountain export keeps them (section 33). |
| "Could not save this note. Try again." on a note, in **Attach this note**, or beside one of Claude's notes after **Keep as a note** | The browser refused to store the change, so nothing changed. Try again; if it keeps happening, free some space and export the book as a zip. |
| "Could not export the PDF.", "Could not export the Final Draft file.", "Could not export the Fountain file.", "Could not export the Word document.", "Could not export the Markdown file." or "Could not export the book." | The file was not made. Try again. If it keeps happening, export the book as a zip file and open an issue (below). |
| "Nothing to import was found in that file." (screenplay) | The Fountain file is empty. |
| "That file type is not supported. Use .fountain or .txt." | **Import a Fountain file** takes only those two kinds. |
| "Something went wrong, and some scenes may have been added at the end of the book. Check them before you import again." | A Fountain import failed partway, and the scenes it had already added could not be removed. Look at the end of the binder and move any you do not want to the trash. |
| "The author’s name differs on the other device. This device’s is kept." or "The author’s name was removed on this device and changed on the other. The other device’s is kept." | The screenplay's **Author** was changed on two devices. Change it in **Settings** if you want the other name. |
| "This book was saved by a newer version of Inkcomplete. Update the app to open it." | Reload the page to get the newest version, then open the book again. A zip of a screenplay gives this message in a copy of Inkcomplete that is older than screenplays (section 31). |
| "This book was saved by a newer version of Inkcomplete. Update the app on this device." on the storage screen | Another device saved the book with a newer Inkcomplete. Reload the page on this device to get the newest version. A screenplay in your storage gives this message in a copy of Inkcomplete that is older than screenplays (section 31). |
| "That file is not an Inkcomplete book." | The zip was not made by **Export (save a copy)** → **Book as a zip file**. To bring in a manuscript, use Import a manuscript inside a book instead. |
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
| "OneDrive refused the request (accessDenied). Your copy on this device is safe. A work or school account may not allow apps to keep files in OneDrive; …" (the word in brackets is Microsoft's own name for the refusal) | Signing in again with the same account does not help. A work or school account may need your administrator to allow the app; or use a personal Microsoft account, or another storage. With a personal account, open onedrive.com once and check that your files load, then choose OneDrive again. |
| "Google Drive refused the request (…). Your copy on this device is safe. A Google Workspace account may not allow apps to keep files in Drive; …" | Ask your Workspace administrator, or use a personal Google account or another storage. |
| "OneDrive refused the request (…). Your copy on this device is safe. If it keeps happening, …" or the same for Google Drive | Do what the sentence says. If it keeps happening, open an issue (below) with the word in brackets. |
| "OneDrive refused the request (…)" or "Microsoft sign-in did not finish. Try again." when you choose **Use OneDrive** or **Look in OneDrive**, with "Sign in to OneDrive again, or reload the page and try once more. If it works in a private window but not here, this tab is running an older copy of Inkcomplete: reload it." under it | Choose **Sign in to OneDrive again**. Inkcomplete forgets this tab's Microsoft sign-in (it is removed from the tab's storage too), Microsoft asks which account to use, and Inkcomplete tries again. If you close the window instead, nothing changes: the book stays on **This device only**. If it still fails, reload the page (section 16) and try once more. |
| "Your browser cannot save to a folder. Use Chrome or Edge on a computer, or keep using zip export." | Use Google Drive or OneDrive instead, or use Chrome or Edge on a computer. |
| "That folder holds a different book." | Pick another folder, or rename the book's folder there first. |
| "Google Drive holds two copies of …" | See section 13. |
| "Key saved · locked on this device" | The key is saved but not unlocked here. Choose **Unlock** and type your passphrase. |
| "That passphrase did not unlock your key." | Check the passphrase. If you have forgotten it, choose **Replace key** and enter your API key again. |
| "Your Claude key was changed on another device. Enter the new passphrase to use it here." | You changed the passphrase or key on another device. Type the new passphrase once here (section 17). |
| "The Claude key stored for your other devices was saved by a newer version of Inkcomplete, so this device keeps its own. Update the app to use it." or "The Claude key stored for your other devices was saved by a newer version of Inkcomplete. Update the app to use it here." | Another device has a newer Inkcomplete. Reload the page here to get the newest version. The key in your storage is not touched. |
| "Your API key was not accepted. Check it in Settings." | Anthropic refused the key. Check it at console.anthropic.com and choose **Replace key**. |
| "Claude could not be reached. Trying again shortly." | Anthropic is busy or unreachable. Nothing is lost and writing is not held up. It tries again by itself. |
| "You have reached your Claude usage limit for now." | Wait a while, or look at the limits on your key at Anthropic. |
| "This text has changed since the fix." or "… since the note." | You edited the text after Claude's change or note, so it offers nothing to press any more. |
| A grey sentence does not appear | Continue only asks after about two seconds at the end of the text, with a keyboard in use. On a tablet choose **Suggest the next sentence**. It does not ask in a very long scene, while a fix is being checked, while Claude is busy and the scene's one test request is waiting, or for text it already asked about (**Ctrl+Enter** asks again). |
| A real slip was not fixed | See "What the checks cannot catch" in section 19. |
| "The words this note was on have changed or gone." on a note | The words were changed or deleted, here or on another device, and Inkcomplete could not find them for sure. The note is kept, at the top of the notes. Select the words it belongs to and choose **Attach to the selected words**, or choose **Make it a note on the whole scene** (section 35). |
| "The words have changed since this note was made." on a note | The note is still on its words, but some of them changed. Check that it still fits. |
| "Another wording, from another device:" under a note | You edited the same note or reply on two devices before they synced. Both wordings are kept. Choose **Use this wording** or **Keep the one above**. |
| A note is under "No longer in the book" on the Procrastinote page | Its scene or story bible entry is in the trash, or its chapter, section, storyline or happening was removed. A note on a trashed scene comes back by itself if the scene does. Otherwise choose **Make it a loose note** or **Attach to…** (section 35). |
| A conflict card says "A note in Procrastinote" | A note's file in your storage was changed by another program. Choose **Keep this device** or **Keep other device**; the other version becomes a loose note (section 12). |
| A note shows a version you did not write as a loose note | A note's file was changed outside Inkcomplete, and the version you did not keep on the conflict screen was saved as a loose note so it is not lost. Move it to the trash if you do not need it. |
| "1 note file could not be read. It is kept as it is." (or "… note files could not be read. They are kept as they are.") on the Procrastinote page | A note file in the book's `notes` folder was changed by another program and is no longer a note Inkcomplete can read. It is never changed or deleted (section 35). |
| A highlight is gone, but the note is still beside the text with its words quoted | See "When the words change" in section 35. |
| "Your unsaved note is back." | A note you were typing was not added before the tab closed or you left. Its text was kept on this device. Finish it, or choose **Cancel** and **Discard note**. |
| "This note is too long. Shorten it to 10,000 characters or fewer." | A note or reply can hold up to 10,000 characters. |
| A tab keeps saying **Saving…**, or that the save failed, in a book with notes | It may be a tab of an older Inkcomplete left open in the same browser. Reload that tab (section 31). |
| "There is nothing to export yet." | The book, or the chapter chosen under **What to export**, has no scene with text. Sketchpads and the trash do not count. Choose another chapter, or write something first (section 37). |
| "Unlock to keep saving" in the top bar, or "Unlock your storage keys to keep saving there." on the storage screen | Your S3 storage keys are locked on this device. Choose **Unlock** and type your passphrase. Your writing is safe on this device (section 36). |
| "Enter your storage keys to keep saving" in the top bar, or "Enter your storage keys again to keep saving there." on the storage screen | This device has no S3 storage keys. Choose **Enter the keys** and fill in the form again (section 36). |
| "That passphrase did not unlock your keys." | Check the passphrase for your storage keys. If you have forgotten it, choose **Remove these keys** in **Settings** and enter the keys again with a new passphrase. |
| "The storage refused these keys. Enter them again. Your copy on this device is safe." | Your S3 storage no longer accepts the keys: they were deleted or deactivated at your provider, or are wrong. Make a new access key there if needed, choose **Remove these keys** in **Settings**, and connect again. |
| "The storage did not allow this. The access key may not have permission to list, read, write or delete in this bucket. See the setup guide." | The access key's permissions at your provider are too narrow. Check the policy in the [setup guide](s3-setup.md), step 3. |
| "This device’s clock is wrong, so the storage refused the request. Set the clock and try again." | Turn on automatic date and time on this device. |
| "The storage has no bucket with that name." | The bucket was deleted or renamed at your provider, or the name was mistyped when you connected. |
| "The storage says this bucket is somewhere else. Check the endpoint and the region." | The endpoint or region does not match the bucket's region. Remove the keys in **Settings** and connect again with the bucket's own region. |
| "The storage did not answer the browser. The address may be wrong, or the bucket’s CORS settings do not allow this site. See the setup guide." | Shown when you connect. Check the endpoint, then the bucket's CORS rule ([setup guide](s3-setup.md), step 2). |
| "If you are online, the storage is not answering this browser. Check the bucket’s CORS settings." on the storage screen, with **Offline** in the top bar | Your changes are waiting safely on this device. If you are online, the bucket's CORS rule may have changed; check it against the setup guide. |
| "The storage answered, but the browser may not read the ETag header. Add ETag to the exposed headers in the bucket’s CORS settings. See the setup guide." | Add `ETag` to **ExposeHeaders** in the bucket's CORS rule, then connect again. |
| "This storage cannot refuse a save when the file has changed on another device, so Inkcomplete cannot keep your text safe there. It was not connected." | That storage does not support conditional writes, so it could let two devices save over each other's words. Use another storage. Nothing was stored. |
| "This storage does not keep a steady version mark on files, so Inkcomplete cannot sync with it safely." | That storage gives one file different version marks. Use another storage. Nothing was stored. |
| "The storage refused the request. Try again later." | Your S3 storage said no for another reason. Try again later. If it keeps happening, open an issue (below), without your keys. |
| "The storage keeps sending a listing that cannot be read." | Something between you and your bucket, such as a Wi-Fi sign-in page or a proxy, answers in its place. Your copy on this device is safe. Sign in to the network, or try another one. |
| "This book is kept in another bucket (…). To keep saving there, remove the storage keys in Settings and enter that storage’s keys, or stop syncing. Your copy on this device is safe." (or "another folder" or "another storage") | This device is now connected to a different bucket, folder or address than the one the book was saved to. In **Settings**, choose **Remove these keys**, then **Enter the keys** of the book's own storage (section 36); or choose **Stop syncing** and link the book to the storage you use now. |
| "Your S3 storage did not let Inkcomplete keep settings there, so they stay on this device." in **Settings** | The access key may not write in the folder's `.inkcomplete` part. Check the policy in the setup guide. Your books still sync. |
| "This book is kept in a storage this version of Inkcomplete does not know. Reload the page to update." | The book was linked by a newer Inkcomplete. Reload the page to get the newest version. Nothing is sent or lost meanwhile (section 31). |
| "Could not save the keys on this device." | The browser refused to store your storage keys. Check that you are not in a private window and that the device has space, then connect again. |
| The storage screen is blank in a tab of an older Inkcomplete | The book is kept in S3-compatible storage, which that older copy does not know. Reload the page. Nothing is lost (section 31). |
| A picture shows an empty frame with "Picture not on this device yet." | The picture has not arrived from your storage yet, or it was moved to the trash. Wait for the book to sync; if it stays, look in **Trash** (section 42). Its line in the text is kept either way. |
| A picture shows an empty frame with "This picture is not in the book." | The text names a picture the book does not hold, for example after importing a Markdown file exported with pictures. Remove the frame, or insert the picture again (section 39). |
| A picture shows an empty frame with "This picture is in the trash. Restore it from the Trash screen." | The picture was moved to the trash, or replaced (section 39), and this text still names it. Restore it on the Trash screen (section 42), or insert another picture. |
| "This file is not a picture Inkcomplete can use. Try a JPEG or PNG." | The file is not a picture this browser can read. HEIC pictures from an iPhone open in Safari only; elsewhere, save them as JPEG first. |
| "This picture is too large to open in the browser." or "This picture is too large to store, even scaled down." | The file is over 60 MB or 40 megapixels, or it cannot be made small enough. Make it smaller in another program first (section 39). |
| "There is not enough room in this browser’s storage for this picture." | Free some space on the device, or empty the book's trash (section 42). |
| "This book’s pictures have reached 150 MB, the trash included. Empty the trash to make room." (or "… No more can be added for now.") | A book holds up to 150 MB of pictures, and pictures in the trash count. Delete pictures in the trash for good (section 42), or move unused pictures to the trash and then empty it. |
| "The copy of this picture in your storage is too large to use. It is left as it is." or "… is not a picture Inkcomplete can use. It is left as it is." | The file in the book's `images` folder in your storage was put there or changed by another program. Inkcomplete does not touch it. Put the right file back, or insert the picture again. |
| "This picture could not be copied to or from your storage. It will be tried again." | Nothing to do: it is tried again by itself. The storage screen counts such pictures. |
| "A picture was changed in two places. Both are kept in Pictures." on **Needs your attention** | A picture file was changed outside Inkcomplete. Both are kept; move the one you do not want to the trash on the Pictures page (section 40). |
| A picture you moved to the trash is back in Pictures | Another device restored it, or a device still runs an older Inkcomplete (section 31). Move it to the trash again if you meant to. |
| A version you expected is not in **History** | Earlier versions are kept on the device where the writing happened, at most one every ten minutes while you write, and older ones are thinned out (section 41). Look on the device you wrote on. A book opened from a zip or from storage starts with no history on this device. |
| "This browser is short of space, so the oldest earlier versions were removed. Your current text is safe." (or "… earlier versions can no longer be kept.") | Free some space on the device, clear the history of books you do not need it for (**Settings**, **History on this device**), or empty the trash. Your text keeps saving either way. |
| "Nothing was restored, because you were typing in it. Stop typing and try again." | Your typing won, and both texts are in **History**. Stop typing and choose **Restore this version** again. |
| "Could not clear this history. Try again.", "Could not change this version. Try again." or "Could not copy the text. Try again." in **History**; "Could not read this text. Try again." or "Could not read this version. Try again." on the Trash screen | The browser did not answer as it should, and nothing was changed. Try again; if it keeps happening, free some space on the device or reload the page. |
| The trash came back after you emptied it, or something you deleted for good is back | Another device still runs an older Inkcomplete, or was offline when you emptied it, and put its copy back (section 31). Nothing is lost. Reload Inkcomplete on every device, then empty the trash again. |
| A scene came back at the end of the book | A device restored it from the trash where the scene's old place was not known, or it came back from another device's trash (section 42). Drag it to where it belongs. |
| Items under "Removed from the trash on another device" | Another device deleted them for good, and this device kept their text in its history (section 42). Choose **Delete for good** here too if you want them gone. |
| A note says "The words have changed since this note was made." after a replace | Find and replace changed words the note was on. The note stays on them; check that it still fits (section 43). |
| A paragraph looks the same but your storage shows it changed after a replace | A replace writes the paragraphs it changes in the editor's usual form, for example `_x_` as `*x*` (section 43). The words and emphasis are the same. |
| **Find and replace** is not in the binder | It is offered in novels only, not in a screenplay (section 43). |
| The printed PDF has no page numbers or running heads | Only Chrome and Edge, version 131 or later, print them. The print view says so under **In this browser** (section 46). |
| The PDF came out on A4 or Letter paper, not the book's size | In the print dialog, keep the paper size the browser suggests. Safari before version 18.2 may not set the book's size: choose it yourself, or use Chrome or Edge (section 46). |
| The date, the page's address or its title are printed at the top or foot of each page | That is the browser's own header and footer. In the print dialog, turn off "Headers and footers" (section 46). |
| Words are not divided at the ends of lines in the PDF | Choose the book's language in **Book details** (section 44). Some browsers cannot divide words in some languages: Chrome cannot in Finnish, Polish, Turkish, Catalan or Icelandic. |
| Some letters in the PDF look different from the rest | The typeface does not have them, so they print in one of your device's own typefaces. The print view lists them before you print (section 46). |
| "Could not read the book to print it. Try again." | The print view could not read the book on this device. Try again; if it keeps happening, reload the page. |
| "The typeface could not be loaded. Check your connection and try again." | The print view could not load a typeface file, and does not print. Check your connection and try again. |
| The cover shows twice in a Kindle or another reader | Some readers and shops put the cover in front themselves. Export again without **Include the cover** for them (section 45). |
| A picture is missing from the e-book | It was not on this device yet when you exported. Before the file is made, the dialog says, for example, "1 picture is not on this device yet and will be left out." Choose **Cancel**, wait for the book to sync, and export again (section 45). |
| "The word count from this device could not be read, so new words are not being counted. The file is stats/….json in the book’s folder." on the Wordict page | This device's word count file in your storage was changed by another program, or by a newer Inkcomplete. Nothing is counted on this device until it is fixed. The file is left exactly as it is. Reload the page on this device to get the newest version. If the notice stays, open an issue (below). Your text is not affected, and other devices keep counting (section 47). |
| Today's words look too low after you wrote on another device | That device has not synced yet. Its words are added once it has (section 47). |
| Words you wrote late yesterday count for today, or the other way round | Words go to the day the device you typed on believes it is. Check that device's clock and time zone (section 47). |
| Focus mode did not use the full screen | Tick **Use the full screen** in **Focus settings** or in **Settings**. Some browsers refuse it, and an iPhone cannot do it; focus mode works without it (section 49). |
| **Ctrl+Alt+F** (Cmd+Option+F) does nothing | A window, such as a question, is open over the book, or your browser or system took the keys. Use **Focus** above the text instead (section 49). |
| The promise clock is not running | It runs only while you type in a scene of the book, and stands still a minute after your last key. Typing in a sketchpad or in Sideworld does not run it. With counting switched off on this device, no promise is offered (section 48). |
| **Sharing** is not at the foot of the binder | It is offered in novels only, not in a screenplay. On a phone or a narrow window the binder is folded away: open it with **Binder** (section 2). |
| The email has no attachment | Your browser cannot attach a file to an email by itself. The Word file was downloaded when you chose **Share**: attach it to the email yourself, or choose **Download again** (section 51). |
| **The copy is in your OneDrive** instead of a link | Microsoft did not let Inkcomplete make a link with the narrow access it has, and Inkcomplete does not ask for more. The copy is in your OneDrive: choose **Open in OneDrive**, find the copy and choose Share there (section 51). |
| "Google did not allow a link that anyone can open. If this is a work or school account, your organisation may have turned such links off. …" (or the same for Microsoft) | Your organisation does not allow links that anyone can open. The copy is in your Drive or OneDrive, not shared. Share by email, or ask your administrator. |
| "This copy is too large for Google Docs. Share one chapter at a time, or share by email." | Do what it says. Nothing was uploaded. |
| "The link may have been made" | The connection was lost before Google or Microsoft said whether the link was made. Treat it as working: the copy is on the Sharing page, where **Stop sharing** removes the link if there is one (section 52). |
| "The link could not be removed, so it still works. Try again." | Stop sharing did not finish, so the link still works. Check that you are online and signed in, and choose **Stop sharing** again. |
| The shared link still works after **Stop sharing** said it no longer works | The link Inkcomplete made is gone, but the copy can be reached another way: a folder that holds it is shared, someone was added by name, or (OneDrive) you made a link yourself. Check **Manage access** on the copy and its folders in Google Drive or OneDrive (section 52). |
| "Inkcomplete cannot find this shared copy in the Google Drive you are signed in to. It may have been deleted there, or shared from another account." (or the same for OneDrive) | You may be signed in to another account than the one you shared from: sign in to that account and try again. If the copy was deleted, choose **Remove from this list**; it asks first, because Inkcomplete could not check whether the link still works (section 52). |
| "Updated “…”, but Google had to make a new copy, so the link has changed. …" | Google could not replace the copy in place, so the old link no longer works. Send the new link to anyone who should still read it. |
| "The link to this copy still works, so the copy was not deleted. Stop sharing it first." | Google or Microsoft says a link to the copy still works, although the list says it was stopped: someone shared it again in Google Docs or OneDrive, or a link asked for earlier was made late. The entry now says **Link active** and offers **Stop sharing**: choose it, then **Delete the copy** (section 52). |
| "This copy’s link was changed in Google Docs, so Inkcomplete did not update it. Check its sharing there." | The link's access was changed in Google Docs (to **Editor**, for example), so Inkcomplete leaves the copy as it is. Open it in Google Docs and check who can open it (section 52). |
| "This copy is not shared by a link any more, so nothing was changed." | The copy has no link any more (it was stopped on another device, or in Google Docs). Nothing was changed. Wait for your devices to sync, then look at the entry again. If it still says **Link active**, choose **Stop sharing**: the list then says the link is removed (section 52). |
| "Inkcomplete could not check whether this book has shared links that still work. …" when deleting a book | The book's list of shared copies could not be read on this device. Choose **Cancel**, open the book and look at **Sharing** before you delete it (section 52). |
| "This chapter is no longer in the book, so the shared copy cannot be updated." | The chapter was moved to the trash or removed. The shared copy stays as it was; stop sharing it if you no longer want it read. |
| "Link: not available" on the Sharing page | The list holds a link that does not look like one Google or Microsoft makes, so it is not shown or opened. Open the copy in your Drive or OneDrive, in **Shared copies**, to see its sharing there. |
| "This list could not be updated to say so." | What you asked was done at Google or Microsoft, but the book's list could not be saved. Reload the page and look at the entry again; if it still shows the old state, do it again. |
| A shared copy does not show on your other device | The list syncs with the book. Wait for both devices to sync, then click into the other device's window (section 52). |
| "The backup also holds the list of what you have shared from this book, with the links." | Nothing is wrong: the zip holds your shared links. Keep it as private as the links (section 7). |
| "This note is no longer in the trash, so it was not deleted." | Another device restored the note before this one deleted it. It is back among your notes. Move it to the trash and delete it again if you meant to. |
| "Could not delete this note. Try again." or "Could not delete the notes. Try again." | Nothing was deleted. Try again; if it keeps happening, reload the page. |
| A note you deleted for good is in the trash again on another device, or its words came back as a loose note | The other device runs an older Inkcomplete, or restored or replied to the note at the same moment (section 31). Reload Inkcomplete there, and delete it for good again. |

Found a bug or want to ask for something? Open an issue at https://github.com/Inkcomplete/write/issues.

## 31. Known limits

- **Deleting files by hand in your storage.** If you delete or empty a scene's file yourself in your storage (in Google Drive, OneDrive, the folder or your bucket), and another device has not synced for a while, that device can put its older text back on top of newer text when it next syncs. The newer text is not lost: it is in **History** on the device it was overwritten on (section 41), but only there. If a device holds an older copy of that scene in its trash, the scene can instead come back at the end of the book, or stay in the trash with the newer text kept beside it as "(this device)". Pictures are different: a trashed picture whose file you remove from the storage's `trash` folder is gone on every device, because pictures have no history. Delete scenes and pictures inside Inkcomplete instead, with **Move to trash** and the Trash screen (section 42).
- **A folder on your computer has no bin or version history.** Google Drive and OneDrive keep deleted files in their bin, and earlier versions of files, for a while, so you can get older text back there. A folder on your computer keeps nothing like that: a file overwritten or deleted there is gone. Nor does an S3 bucket, unless you turn on versioning there (the [setup guide](s3-setup.md) recommends it). Keep backups: export the book as a zip now and then (section 7).
- **The assistant is a helper, not an editor.** Typo fixes miss real-word slips and some British and American spelling pairs (section 19). Notes and answers can be wrong. Nothing the assistant writes is saved except the fixes, continuations and notes you let it apply, which are ordinary edits in your book.
- **The key and a shared address.** Every site published under the same GitHub account address, `inkcomplete.github.io`, can read this app's browser storage. While your key is remembered on the device (section 17), such a site could also use it. The same goes for your S3 storage keys while they are remembered (section 36), and the address of your bucket is stored in plain form. This matters only if someone publishes another site under that account; if you run your own copy, publish it under an account or domain that holds nothing else.
- **An older version of Inkcomplete on another device, or in a tab left open.** Reload Inkcomplete on every device, and in every open tab, after an update. An older version knows nothing of what this step added. When it merges the book's details with a change from this device, it leaves out the beats of the old plot grid, the book's list of labels, and the labels, label notes and complete marks on chapters and sections. This version notices and keeps them, so with one older copy and one current copy nothing is dropped. With a third device that has not synced since, a beat, a label, or a label or complete mark on a chapter or section can still be lost, or one you removed can come back; check them once every device has reloaded. It can bring back a story bible entry you moved to the trash on this device; move it to the trash again. It shows sections as plain folders, and starts the scene numbers again inside them. It shows sketchpads as ordinary scenes: it counts them in the word total, numbers them, runs the assistant inside them, and **may send them to Claude** as other scenes and in a whole-book check. With two devices on different versions, that is a privacy point: a sketchpad you never meant for Claude can reach it from the older device. It does not show your notes (the post-its) at all; see below.
- **Something trashed or deleted for good can come back.** No text is lost in any of these; move it to the trash, or delete it for good, again:
  - A device that was offline while you moved a scene to the trash and then deleted it for good puts its live scene back when it comes online.
  - A device on the version of Inkcomplete before the Trash screen puts trash files back into your storage when they are gone from it. While any device runs that version, an emptied trash or an item deleted for good can come back, a restored picture can go back to the trash, a deleted picture can return, and a picture can show in Pictures and in the trash at the same time. Reload Inkcomplete on every device after an update.
  - If you move a picture to the trash and delete it for good before another device has synced, that device still has the picture in the book and sends it back. It returns everywhere with an empty description, and the room is freed on this device only. Let the other device sync between the two steps.
  - After another device deletes a picture for good, a copy left in the storage (if that device's removal failed, or it runs an older version) can come back into the book with an empty description.
  - A picture restored on a device that did not move it to the trash has an empty description there. Describe it again on the Pictures page (section 40).
- **Earlier versions are kept on one device only.** History (section 41) lives in this browser on this device. It is not synced, not in the zip and not in your storage, and clearing the browser's data, or deleting the book from this device, removes it. Each device keeps its own versions of what changed there and of what arrived from other devices.
- **"Delete for good" is for good on this device.** Another device that had the same thing in its trash keeps its text in its own history and lists it under **Removed from the trash on another device** until you delete it for good there too (section 42). Google Drive and OneDrive also keep deleted files in their own bin for a while, and a bucket with versioning keeps old versions; Inkcomplete does not use them.
- **The last words of a happening.** A happening's title and text are saved when you leave the field or press Enter in the title, not on every keystroke like a scene. If the browser crashes while you are typing in one, the words typed since you went into that field can be lost.
- **A label deleted on one device while it is used on the other.** If you delete a label on one device while the other device puts that label on a scene, the label disappears from view on both. The scene's file still names it, but no pill shows. Make the label again and tick it on the scene.
- **A label or complete mark taken off can come back.** If you take a label or a complete mark off a scene on one device, and the other device changed that scene's marks (or saved the scene) before the two synced, the mark comes back, because marks from both devices are joined (section 27). Take it off again.
- **Marks on one device, text on the other.** A label or complete mark changed on one device while the scene's text or card was changed on the other goes to the **Needs your attention** screen (section 12), with **Labels** and **Complete** rows, and a **Page** row for a sketchpad.
- **A chapter or section removed while a scene moves.** If one device moves a chapter or section to the trash while the other moves a scene out of it, or to a new place within it, that scene can end up in the trash. Its text is kept there (section 13). **Needs your attention** then says, for example, "A scene in “Storm” was moved on this device but moved to the trash on the other device. It is now in the book’s trash." On the device that removed it, it says "A scene in “Storm” was moved on the other device but moved to the trash on this device. It is now in the book’s trash."
- **Marks on a chapter inside an act.** The corkboard groups by the folders at the top of the book. When a chapter sits inside an act, the chapter's labels and complete mark are not shown on the corkboard; they show in the binder.
- **A starter label's pill can go missing.** In one rare case, when two copies of an older book are first synced together, a starter label ("Needs review", "Rework" or "Sent for proofreading") used on a chapter can drop out of the label list, and its pill is no longer shown. Make the label again and tick it on the chapter.
- **Text left by a closed tab holds up its scene.** If a tab closed with unsaved words in a scene, that scene is not synced from this device until you reload the page here (the words are then recovered and saved).
- **Rule the World in an older version of Inkcomplete.** A device still on a version from before Rule the World does not show it: it leaves the `world` folder alone, never changes or removes a file in it, and keeps syncing the book's text. A tab of such a version left open in the same browser, in a book that has a world and is kept in Google Drive, OneDrive or S3-compatible storage, stops each sync at "Invalid path" before your notes and the book's details are saved there. Nothing is lost; this version's tab finishes the job. Reload the old tab. Such a version can also turn the two world switches back off (section 18).
- **Rule the World's limits.** **Fit** stops at 25%, so a very wide board is not shown whole. An undo is refused with "That could not be undone." when another device changed the same thing since. A new card can no longer be undone once edited. **What is sent** is built from the cards as last saved. Word footnotes, comments and tracked changes, and pictures, are left out of an import (and counted), and a Markdown code block arrives as plain paragraphs. Sections 55 to 59 say more.
- **A screenplay in an older version of Inkcomplete.** A screenplay's `project.json` says it was saved in format 2, so that a copy of Inkcomplete from before screenplays cannot mistake it for a novel and quietly strip its scenes out of the binder. That older copy refuses it instead. Opening a screenplay's zip there says "This book was saved by a newer version of Inkcomplete. Update the app to open it." and, for a screenplay in your storage, the storage screen says "This book was saved by a newer version of Inkcomplete. Update the app on this device." Reload the page to get the newest version. Nothing is imported or changed meanwhile. A novel is not affected. A tab of the older copy left open in the same browser where a screenplay is already kept says "Something went wrong reading this book. Reload the page to try again." when it opens that screenplay; reloading the tab fixes it.
- **A book ignores files of the other kind.** A novel does not show a `.fountain` file that finds its way into the book's files, and a screenplay does not show a `.md` scene file. They stay in the zip export and in your storage, untouched, but the app does not list them. If a scene has both a `.md` and a `.fountain` file, the book opens the one that matches its kind and leaves the other alone.
- **The PDF typeface cannot print some characters.** The PDF uses the standard Courier typeface and embeds no font. A character it lacks, such as a Greek, Cyrillic, Arabic, Hebrew, Chinese, Japanese or Korean letter, an emoji or many Central European letters, prints as `?`. (A letter stored as a plain letter plus a separate accent is printed as the accented letter.) The export tells you how many and which before it downloads. The Fountain export keeps every character (section 33).
- **The Fountain export may add a closing `*/`.** If a scene ends inside a comment that was never closed, the export adds a line holding `*/` after that scene, so the comment does not swallow the scenes after it. This is the only change the export makes to your words. The last scene is left as written. Importing that file gives the scene back with the extra line.
- **A title page typed at the top of a scene is plain text in the Fountain file.** The app does not print such lines, but in one file they come after the book's own title block, where other Fountain apps read them as action and print them. Importing the file into Inkcomplete gives them back as they were.
- **Importing a Fountain file splits it at scene headings.** A file made from a script whose scene files each held several scene headings comes back as more, smaller scenes. The words are all there, in the same order.
- **Exports leave things out.** The PDF, Final Draft and Fountain files leave out sketchpads and the names of folders (acts, chapters and sections). The PDF and Final Draft files also leave out comments between `/*` and `*/`, notes in `[[` and `]]`, section lines starting with `#`, synopsis lines starting with `=`, a title page typed at the top of a scene, and scene numbers such as `#12#` typed in a heading; the Fountain file keeps those in the text. The zip export holds everything.
- **Final Draft files have not been tested in Final Draft.** The Final Draft export follows the file format as far as it could be checked here, but nobody has yet opened one in Final Draft itself. If you try it, the list of what to look for is in the owner's checks (docs/manual-checks.md, section 9), and an issue telling us what you saw helps.
- **The script page and the PDF use different typefaces.** The script is shown in Courier Prime, which comes with the app, whatever you chose under **How the page looks** (section 38). The PDF is set in the standard Courier of whatever reads it and embeds no typeface, so its lines can break a little differently from the screen.
- **Notes in an older version of Inkcomplete.** An older version, on another device, does not show your notes (section 35) at all, but leaves them alone and keeps syncing the book's text. A zip it exports has no notes, and if it moves the book to another folder, the notes stay in the old folder (and on your updated devices). A zip from this version opened in an older version loses its notes there. Update every device and nothing is lost: the notes are still in your storage.
- **A tab of an older Inkcomplete left open in the same browser.** It does not know notes. In a book that has notes it cannot finish saving to your storage when the book is kept in Google Drive or OneDrive: it says the save failed, every time it tries. (With a folder on your computer it saves as before.) Nothing is lost. Reload that tab.
- **A book with many notes takes longer to open on a new device the first time.** Each note change is its own small file, and each is fetched once.
- **A note deleted for good, and an older version of Inkcomplete.** A device or tab still running a version from before notes could be deleted for good shows such a note as an ordinary note in the trash, and puts its files back in your storage while it still holds them. Each updated device removes them again on its next sync (with Google Drive or OneDrive, each round puts the files in the storage's bin again). This stops once the older device or tab is reloaded and updated. Reload Inkcomplete on every device after an update.
- **A note deleted for good while it was restored elsewhere.** Inkcomplete brings the book up to date before it deletes, and does not delete a note that is no longer in the trash. In a rare crossing, when another device restores the note, or adds a reply or an edit, at the very moment it is deleted, those words come back as a loose note (one that has lost its note says "The note this reply belonged to is missing."), sometimes twice, once from each device. Nothing you wrote is lost; delete the loose note for good again if you do not want it.
- **Two identical loose notes.** When a note's file was changed outside Inkcomplete and two devices both settled it, or Google Drive held two copies of it, the same text can come back as two loose notes. Nothing is lost; move one to the trash.
- **A highlight can be lost when a word changes.** Inkcomplete would rather lose a note's highlight than put it on the wrong words. A note on a whole paragraph, or on a short line of speech on its own, has no words around it to be found by, so changing a word in it can lose the highlight. The note stays on the scene, with its words quoted (section 35).
- **Tab does not reach every line type everywhere.** It skips a type the saved file could not keep in that place, for example Dialogue with no Character above it, and a second Parenthetical straight under another cannot be reached with it. Type the brackets yourself, or use **Line type**, which refuses a type the file cannot keep and says so to screen readers.
- **An older Inkcomplete and a book kept in S3-compatible storage.** A copy of Inkcomplete from before S3 storage does not know it. On another device, nothing happens: it does not sync the book and changes nothing in the bucket. In a tab of an older copy left open in the same browser, the book's text keeps saving on this device, nothing is sent and nothing is lost, but its storage screen goes blank. Reload the page to get the newest version; the book then syncs as before.
- **A book kept in a storage this version does not know** (from a newer Inkcomplete) says "This book is kept in a storage this version of Inkcomplete does not know. Reload the page to update." and has no **Stop syncing** button until you reload.
- **S3-compatible storage was tested only against a stand-in.** Amazon S3, Cloudflare R2, Backblaze B2 and MinIO have not yet been tried with real accounts by us. Connect checks what matters before it stores anything, and refuses a storage that could lose words. If yours behaves oddly, tell us in an issue.
- **Temporary S3 keys do not work.** Keys that come with a session token (from single sign-on or a role) are not supported. Use a long-term access key made for Inkcomplete.
- **A storage that lists files late.** Some self-hosted storage shows a new or deleted file in its listing only after a while. On such a storage, a scene you moved to the trash can come back on another device. No text is lost. Amazon S3 lists what was written at once.
- **A renamed book in "Look in S3 storage".** The list of books in your bucket shows each book's title as it was when the book was first saved there. If you stop syncing a renamed book and link it to the same bucket again, Inkcomplete may make a second folder for it there instead of finding the first. Nothing is lost; the old folder stays as it was.
- **A Word or Markdown file made by Export is for reading.** Importing it again (section 6) gives chapters and scenes, but sections become scenes and the Word file's title page becomes a first chapter. To move a book, use the zip (section 7).
- **Right-to-left text in Word.** Hebrew or Arabic paragraphs go into the Word file with every character, but are not marked as right-to-left, so Word may set them left to right. The Word file names its fonts (Times New Roman) but does not include them.
- **The Word file has not been opened in Microsoft Word by us.** It was checked against the file format and in LibreOffice. If Word asks to repair it, please open an issue.
- **Your S3 storage costs what your provider charges.** Inkcomplete makes small requests every few seconds to minutes while a book is open (the [setup guide](s3-setup.md) has the detail). Your provider bills them, not Inkcomplete.
- **Pictures in an older version of Inkcomplete.** A device or tab still on the version before pictures shows a picture's line as text, such as `![A lighthouse at night](images/…)`, and keeps it as it is, but does not sync or zip the pictures themselves. If its assistant is on, it sends that line to Claude as written: the description, the caption and the picture's file name, never the picture. Reload Inkcomplete on every device after an update.
- **A Markdown export with pictures cannot be imported with them.** It is a zip (section 37). Importing its `book.md` keeps the picture lines, which then show "This picture is not in the book." To move a book with its pictures, use the book zip (section 7).
- **A large export is made in memory.** Every picture is read and copied into the file at once. Near the 150 MB limit, a phone browser may run out of memory and say only "Could not export …".
- **Colours of a picture.** The browser writes its own colour profile into a stored JPEG, not the camera's, so colours on a wide-colour screen can differ slightly from the original.
- **Letters outside the Latin alphabets** (Greek, Cyrillic and others) are shown in your device's own typeface, whatever you chose under **How the page looks**: the typefaces that come with Inkcomplete hold Western and Central European letters only.
- **The printed book is made by your browser.** What a browser cannot do, the PDF cannot have:
  - Page numbers and running heads come out only in Chrome and Edge, version 131 or later.
  - A chapter's first page carries the running head and the page number too; a browser cannot leave them off.
  - The front pages (title, copyright, dedication and contents) carry no number but are counted, so the first chapter may start on page 5.
  - The printed contents have no page numbers and no links.
  - Chapters cannot be made to start on a right-hand page.
  - With **Plain scene breaks**, a break that falls at the foot or head of a page cannot be seen.
  - Firefox does not keep single lines off the tops of pages.
  - Chrome rounds A5 and B-format a little, by about half a point.
- **Book details and an older version of Inkcomplete.** A device still on the version before Book details keeps the details when it saves the book, but treats them as one whole. In a rare case, a detail you changed on an updated device can then disappear from every device without a message. Reload Inkcomplete on every device after an update.
- **A renamed book keeps its folder's first name in your storage.** Renaming a book in **Book details** changes its title everywhere in Inkcomplete, but its folder in Google Drive, OneDrive, a folder on your computer or your bucket keeps the name the book had when it was first linked.
- **A book opened from a zip makes a new e-book.** Opening a zip gives the book a new identity, so its e-book gets a new identifier too. A shop may take it for a different book.
- **Right-to-left books.** The e-book and the printed book do not set a reading direction, so Hebrew or Arabic books are set left to right.
- **A large e-book is made in memory**, like the Word export. Near the 150 MB limit for pictures, a phone browser may run out of memory and say only "Could not export the e-book."
- **Goals and an older version of Inkcomplete.** A device still on the version before Wordict counts nothing, and its words are missing from the sums until it is updated. When it saves the book it keeps the goals as one whole, so in a rare case a goal you changed on an updated device can go back to what it was, without a message. Your text and counts are not affected.
- **An older version open in another tab.** A tab of an older Inkcomplete left open in the same browser cannot finish syncing a book that has word counts until it is reloaded. Nothing is lost. Inkcomplete reloads its open tabs by itself when it updates; reload any that did not.
- **The focus bar in a screenplay, with the keyboard.** In a script Tab changes the line type, so in focus mode the bar at the foot (the promise, **Focus settings**, a sign-in button) cannot be reached with the keyboard alone. Press **Escape** to leave focus mode first.
- **One browser profile on two computers.** If a browser profile is copied to a second computer, the two count words as one device. For each day the larger of the two counts is kept, not their sum.
- **Undoing Claude's change counts as words taken out**, although Claude's words were never counted as written (section 47).
- **Recovered words count on the day they are recovered.** If a tab closed with unsaved words, they are counted once, on the day you open the book again, not on the day you typed them. Words typed in the last moments before a tab closed may not be counted at all.
- **The word counts cannot be deleted or edited in Inkcomplete.** You can delete a device's file from the book's `stats` folder in your storage, but any device that still holds a copy of it puts it back.
- **"Saved" means the text.** The day's word count follows with the next sync, up to two minutes later. A tab closed straight after typing keeps its last count on the device until the book is next opened there.
- **Sharing has not been tried with real accounts yet.** Sharing as a Google Docs or OneDrive link was built and tested against stand-ins for Google and Microsoft, not against real accounts; the owner's checks (docs/manual-checks.md, section 17) list what is still to be tried. In particular, it is not yet known whether Microsoft lets Inkcomplete make a OneDrive link with the narrow access it has (section 51): you may always get **The copy is in your OneDrive** instead, and the Sharing page can then neither show nor stop a link you make there.
- **Stop sharing cannot take back what has left.** It removes the link Inkcomplete made, and nothing else (section 52): not a copy someone opened, downloaded, printed or copied (a reader of a Google Doc can make their own copy), not an email already sent, not people you added by name in Google Drive or OneDrive, not a link you made yourself in OneDrive on a copy Inkcomplete left there without one, and not access that comes from a shared folder holding the copy. A Google Doc in a folder that is itself shared with anyone who has the link cannot be stopped from Inkcomplete: **Stop sharing** does not say it stopped for as long as the folder's link opens the copy. In OneDrive it is the other way round: **Stop sharing** removes the copy's own link and says the link no longer works, even while a folder you shared with a link still opens the copy. Stop sharing that folder in OneDrive. A folder shared with named people does not prevent stopping the link, but those people keep their access. Nor does it touch what Google's or Microsoft's bin still holds.
- **Deleting a book, clearing the browser's data or restoring an old zip does not stop a link.** Deleting a book deletes its list of shared copies with it; links you did not stop first keep working, and can then be stopped only in Google Drive or OneDrive, in **Shared copies**. Before you delete a book, stop its links on the Sharing page (the delete question reminds you when the book has links that still work). The reminder counts only what the list says: an entry you removed from the list after "cannot find", and a link you made yourself in OneDrive, are not counted.
- **A zip holds the list of shared copies, with the links.** Opening that zip makes a new book that holds the same list, from which those links can still be stopped (section 7).
- **The Sharing page shows what the book's list says.** It asks Google and Microsoft nothing until you press a button, so a change made on another device shows only once that device has synced, and a device whose clock is far wrong can make the list show a link as working after it was stopped (never the other way round). **Stop sharing** always acts on the real copy and says what Google or Microsoft answered.
- **"Cannot find" is not remembered.** When a copy cannot be found (it is in another account, or was deleted by hand), **Remove from this list** is offered only until you reload the page; press **Stop sharing** again to get it back. A change of access whose answer was lost, and **Stop sharing** offered after "The link to this copy still works, so the copy was not deleted. …", are likewise not remembered after a reload.
- **Closing the Share dialog while it says "Making the link…" does not stop the link.** The link is made all the same, and the copy is listed on the Sharing page as shared, where you can stop it.
- **A link whose answer never came is listed as working.** If the connection is lost after the link was asked for, the copy is listed as shared although the link may not have been made, so that you can stop it.
- **A Google link changed in Google Docs is not followed.** If you change a link's access in Google Docs (to **Editor**, for example), the Sharing page still shows what you chose in Inkcomplete, and **Update the shared copy** leaves such a copy alone when Google would need a new one: "This copy’s link was changed in Google Docs, so Inkcomplete did not update it. Check its sharing there."
- **Passing over the Google choice loads Google's sign-in code.** In the Share dialog, choosing **As a Google Docs link** loads Google's sign-in code from `accounts.google.com`, so that its window can open when you press **Share**. Moving through the choices with the arrow keys, from **By email** to **As a OneDrive link**, passes over it and loads it too. Nothing else is sent before you press **Share**.
- **An older version of Inkcomplete and shared copies.** A device or tab still on the version before sharing does not show the Sharing page, and may write an older copy of an entry of the list back until it is reloaded. Reload Inkcomplete on every device after an update.
- **One sign-in per tab.** A tab has one Google sign-in and one Microsoft sign-in, and Inkcomplete shares into that account. A copy shared from another account cannot be found from this one.
- **Sharing a Google Doc asks for both of Google's permissions**, as keeping a book in Google Drive does (section 9), even when you only share.
- **Size.** Google decides how large a file it turns into a Google Doc; a whole long book, or one with many pictures, may be too large ("This copy is too large for Google Docs. Share one chapter at a time, or share by email."). OneDrive takes a copy of up to 250 MB.
- **Two clicks for the share menu.** On a device whose share menu can take the Word file, **Share** makes the copy and **Send it…** opens the menu: browsers open the menu only straight after a click. On a computer, Chrome and Edge usually cannot pass a Word file to the menu, so the file is downloaded and you attach it yourself.
- **Open in OneDrive on the Sharing page opens OneDrive's start page**, not the copy, because the list keeps no address for it: go to Apps, then Inkcomplete's folder, then **Shared copies**. It opens `onedrive.live.com`, which is the start page of a personal account; a work or school account has its own.
- **Each OneDrive copy has a folder of its own**, named with twelve letters and digits, inside **Shared copies**. The name is how Inkcomplete knows the copy is the one it made.
- **A private copy can be left behind.** If a share stops halfway (the connection drops after the upload, or the link was refused), the copy can stay in **Shared copies** without a link. It is not public; delete it from the Sharing page or in your Drive or OneDrive.
- **A new OneDrive book called "Shared copies".** A brand new, still empty OneDrive book with that exact title can be hidden from **Open a book from storage** for a moment before its first sync. Give it another title, or wait for it to sync.
- **An older tab on the same device.** A tab still running the version before sharing cannot finish syncing to Google Drive, OneDrive or S3-compatible storage once this device holds a list of shared copies: scenes still save, but some changes wait in that tab until it is reloaded. Inkcomplete reloads its open tabs by itself when it updates; reload any that did not.
- **Notes in the Word file.** The comments carry each note's name and date, and the names and dates of its replies; a reply's date follows the time zone of the device that made the file. A note on the whole of a scene that holds only pictures is left out. The comments have been checked against the file format and in tests, not yet in Microsoft Word or Google Docs by us; whether Google Docs keeps them as comments is one of the owner's checks.

## 32. Write a screenplay

A screenplay is written in a script editor, where **Tab** changes a line's type and **Enter** starts the line that usually follows. Inkcomplete keeps it as plain Fountain text, a format most screenwriting programs read.

**Start one.** On the home screen, give the book a title, choose **A screenplay** under **What are you writing?**, and choose **Create book**. In the list of books it has the word "Screenplay" under its title. Add a chapter and a scene as in section 3 (the folders can be acts; they are not printed). The editor's placeholder is "Start writing…", and the first line of a new scene is a scene heading. Selecting all the text and deleting it leaves that same first line (on a sketchpad, an action line).

**What is different from a novel.**

- The first view is **Script**, not **Write**. **Make a Scene · corkboard** and **Plotris · storylines** work as before; **Sideworld · story bible** and **Procrastinote · notes** too. A sketchpad in a screenplay is also written in the script editor, with no assistant, and stays out of the page count and every export.
- The **Export (save a copy)** menu has the screenplay's own items (PDF, Final Draft, Fountain and the zip) in place of a novel's, and the binder has **Import a Fountain file** in place of **Import a manuscript** (section 33).
- The scene's name in the binder, the corkboard and a happening's scene link is its first scene heading, without a scene number such as `#12#` at its end. A scene with no heading is called "Untitled scene". The scene card has no **Scene title** and no **Word target**, and the scene's **⋯** menu in the binder has no **Rename**: change its scene heading to rename it. Its other fields are the same. A line under the card says the scene is stored as a Fountain text file.
- Pages are counted in place of words (below).
- **Wordict · progress**, goals, **Make a promise** and **Focus** work in a script as in a novel (sections 47 to 49), and count words, not pages: every word of the script, character names and scene headings included. The binder still shows the page total. In focus mode a script fades line by line.
- **Settings** has an **Author** field for the book (section 33).
- There is no **Aa**, **Insert picture** or **Find and replace** for the script. The script page is always in Courier Prime and does not follow **How the page looks** (section 38); a screenplay's sketchpads are in the script editor too. Story bible entries work as in a novel, pictures and look included. A screenplay can have a cover and a Pictures page (section 40), and its **History** tab and **Trash** work as in a novel (sections 41 and 42): a version, or a scene in the trash, is shown as plain lines of script, and the trash names a scene by its scene heading.

**The line types.** The picker offers seven.

| Type | What it is | How it looks |
|---|---|---|
| Scene heading | Where and when a scene happens: INT. DOCK - NIGHT | Bold, in capitals |
| Action | What is seen and heard | Full width |
| Character | The name of who speaks, above their dialogue | Indented, in capitals |
| Parenthetical | A direction inside dialogue: (quietly) | Indented, in brackets |
| Dialogue | What is said | A narrower column |
| Transition | CUT TO: and the like | At the right |
| Centred | A line centred on the page | Centred |

Other lines Fountain allows are kept exactly as you wrote them and shown in a muted style: notes between `[[` and `]]`, comments between `/*` and `*/`, section lines starting with `#`, synopsis lines starting with `=`, page breaks (`===`) and a title page at the very top. A screen reader hears "Kept as written". You can edit them as plain text, but **Tab** does nothing on them and **Line type** is greyed out. They are not printed.

**The keys.**

| Key | What it does |
|---|---|
| **Tab** | Changes the line you are on to the next type: Scene heading, Action, Character, Dialogue, Parenthetical, Transition, then Scene heading again. It skips a type the file could not keep there, for example Dialogue with no Character above it. On a Centred line it gives Action. If a continuation is showing in grey, **Tab** accepts it instead (section 34). |
| **Shift+Tab** | The same, backwards. |
| **Enter** | Starts the line that usually follows: after a Scene heading, Action; after Action, Action; after a Character, Dialogue; after a Parenthetical, Dialogue; after Dialogue, Action; after a Transition, a Scene heading; after Centred, Action. A new block gets a blank line before it, except a Character with its Parenthetical and Dialogue, which stay together. **Enter** on an empty Dialogue or Character line turns it into Action. |
| **Shift+Enter** | A line break inside the same block, for example two lines of one action. |
| **Escape**, then **Tab** | Leaves the script. See below. |
| **Ctrl+Z** (⌘Z) | Undoes, including a change of type. |

Choosing Scene heading, Character or Transition for a line puts its text in capitals. Choosing Parenthetical puts it in brackets. What you type afterwards stays as you type it. Emphasis stays as you type it too: `*italic*`, `**bold**` and `_underline_` show their marks on screen and print as italic, bold and underline.

**The Line type picker.** On a wide screen, **Scene card** has a group called **Line type** with a radio button for each type; it shows the type of the line your cursor is in, and choosing another changes that line (or each line you have selected). A click, **Enter** or **Space** puts the cursor back in the text; the arrow keys change the type and stay in the group, so you can step through the types with the keyboard. Each step starts again from the line as it was before your first arrow key: a type you pass on the way leaves no capitals or brackets behind, so stepping from "Rain on the boards." to Centred gives "Rain on the boards.", as a click on Centred does, and stepping back to the type you started from gives the line back exactly. Stepping to a type the file could not keep there leaves the line as it was before the run. One **Ctrl+Z** (⌘Z) undoes the whole run of arrow keys. A new run starts once you leave the group, or the line has changed in another way. Clicking the type a line already shows makes it your choice (see below). On a phone, a narrow window or a touch screen, the same control is a **Line type** select above the text, because a touch keyboard has no **Tab**. If the file could not keep the type in that place, nothing changes. In that select, the up and down arrow keys step through the types one by one, past a type the file cannot keep there; on a Mac they no longer open the list, so use **Space** or **Alt+Down arrow** (Option+Down arrow) to open it. Under the radio buttons, the help reads: "Tab changes the line type. Enter starts the line that usually follows. On a new line, use Tab or the Line type picker for a scene heading or a character name: typing one does not change the type. Press Escape, then Tab, to leave the script."

**Leaving the script from the keyboard.** **Tab** is used for line types, so it cannot also move focus away. Press **Escape**, then **Tab**, to go to the next control; **Escape**, then **Shift+Tab**, goes back. Only that one **Tab** is affected. If a grey continuation is showing, **Escape** first dismisses it and the next **Tab** leaves.

**What you choose, and what Inkcomplete reads from the text.** Fountain has a mark for few line types. A line is a scene heading because it begins with INT. or EXT., and a character because it is in capitals with dialogue under it. So there are two ways a line gets its type.

- *You chose it.* You used **Tab**, **Shift+Tab** or the **Line type** picker, or pressed **Enter** and took the type it gave the new line. That choice is kept. Where Fountain would otherwise read the line differently, Inkcomplete writes a small hidden mark in the file, such as a `!` before an action line that begins with INT. You never see the mark. Typing more on that line does not change its type, so a typed `INT. DOCK` on an action line stays action. On a new line, press **Tab** or use the picker for a scene heading or a character name; typing the words is not enough.
- *It is read from the text.* A line that was already in a file (a book you open, a Fountain file you import, lines in the middle of a paste) has no choice behind it, so it is read the way any Fountain app would read it. If you edit such a line so that it reads differently, it takes the new type at once, and if you edit it back, it goes back. The screen always shows what you would see after a reload.

Typing a marker is read as the marker. Typing `/*` opens a comment, and every line after it, up to a line with `*/`, turns muted and "Kept as written" until you close it; nothing is lost, and closing it brings the lines back. Typing `[[` does the same for a note until `]]`. A note or comment inside a line, such as `She waits [[check this]] for the bus.`, leaves the line as it is and is not printed. `Title:` on the very first line of a scene starts a title page, which is kept as written.

**Pages.** A page is 55 lines, and a script runs about a minute to a page. Above the text of a scene, the status reads, for example, "Page 3 of 12 · about 12 minutes" (or "Page 1 of 1 · about 1 minute"): the page the open scene starts on, how long the whole script is, and the time that makes. It appears a moment after you stop typing. At the foot of the binder, the word total is replaced by the page total, such as "12 pages" or "1 page". On **Make a Scene · corkboard**, a group's heading and each card show pages in place of words: "under 1 page", "1 page", "3 pages". A group keeps "outline only" when it has no text and "2 of 3 complete" once a scene is marked complete.

Pages are laid out as they will print. A scene heading or a character name is never the last line on a page. When dialogue runs over the foot of a page, the page ends with (MORE) and the next begins with the name and (CONT'D). A line of three or more equals signs, `===`, on its own forces a new page, as in other Fountain apps; inside a comment (`/*` … `*/`) or a note that runs over lines it is commented out like the rest and forces nothing. A forced break is ignored straight after a scene heading or a character name on its own, so those stay with what follows them; it is also ignored at the top of a page, and one at the very end adds no page. The title page, sketchpads and folders are not counted.

**Copy and paste.** Text pasted from another program keeps every character, including a leading `!`, `@` or `.`. When you paste several lines, the first and last pieces join the text where your cursor is, and the lines between are read as Fountain would read them: a pasted line that begins with INT. is a scene heading. Copy whole lines in Inkcomplete and paste them back, in this script or another, and they keep their types. Copy only part of a line and you get just the words you selected.

**Two devices.** A screenplay syncs and keeps both versions of a scene changed on two devices exactly as a novel does (section 12). The screen names the scene by its scene heading and shows each version as plain script text, with each line's leading spaces. **Keep both** makes a second scene, named in the binder by its heading followed by "(other device)".

## 33. Export and import a screenplay

**Author.** Choose **Settings** in the top bar. A screenplay has a section called **This screenplay** with a field **Author**: "Printed under “Written by” on the title page of the PDF." The name is saved when you leave the field or press Enter, and is kept in the book's details. The Final Draft and Fountain files carry it too. A novel has no author field. If two devices change the name, this device's is kept and the top bar asks for your attention with "The author’s name differs on the other device. This device’s is kept." (or "The author’s name was removed on this device and changed on the other. The other device’s is kept.").

**Export.** Choose **Export (save a copy)** in the binder, under the story bible. A menu opens with four items. Your latest typing is saved first. Each file is named after the book's title, with characters a file name cannot hold replaced by "-".

- **PDF.** US Letter paper, Courier 12 point, 55 lines to a page, in the standard screenplay layout. The first page is a title page with the book's title in capitals and, only if you have set an author, "Written by" and the name; it is not numbered or counted. Page numbers, such as "2.", are at the top right from the next page. Scene headings are bold; `*italic*`, `**bold**` and `_underline_` print as they say. Lyric lines starting with `~` and dual-dialogue names ending in `^` print as ordinary dialogue.
- **Final Draft (.fdx).** The file Final Draft and other screenwriting programs open. Each scene heading, block of action, character, parenthetical, dialogue and transition is a paragraph of its own type, a line break inside a block is kept, a Centred line is a centred paragraph, `===` starts a new page, and there is a title page. It has not been tested in Final Draft itself (section 31).
- **Fountain (.fountain).** One plain text file: `Title:` and, with an author, `Author:` lines, a blank line, then every scene in book order with one blank line between them. It holds your words exactly, with every character, including comments and notes, so it is the file to use when the PDF cannot print something. It adds nothing from the scene card.
- **Book as a zip file.** The whole book, as in section 7, with its scenes as `.fountain` files. It is the only export that holds sketchpads, the trash and your settings.

All three script files leave out sketchpads and folder names. The PDF and Final Draft files also leave out comments, notes, section and synopsis lines and scene numbers typed in headings, which the Fountain file keeps (section 31).

**Characters the PDF cannot print.** If the book holds characters the PDF's typeface lacks, a message appears before anything downloads, for example: "2 characters cannot be printed in the PDF’s typeface and will show as “?”: ☺ (2), ★ (1). The Fountain export keeps them." (a character that would show as blank, or an accent on its own, is listed by its code, such as U+200B). A letter stored as a plain letter plus a separate accent, as some Mac apps write it, is printed as the one accented letter; your text is not changed. Choose **Export anyway** to download the PDF with a "?" in each place, or **Cancel**. The typeface is the standard Courier, which is part of every PDF reader and is not stored in the file. It covers the letters of Western European languages, ordinary punctuation, curly quotes, dashes, the ellipsis and the euro sign, and does not cover most other alphabets or emoji (section 31).

**Import a Fountain file.** In a screenplay, choose **Import a Fountain file** in the binder, under the story bible, and pick a `.fountain` or `.txt` file. The result says, for example, "Imported 3 scenes."

- The file is split into scenes before every scene heading. Text before the first heading becomes a first scene unless it is blank, and a file with no heading becomes one scene. A forced heading (one that begins with a full stop) counts, and a heading inside a comment or a note does not.
- A title page at the top (lines such as `Title:` and `Author:`) is not imported as text. The author is read from it and put in **Author**, but only if the book has none; the book's title is not changed. Any other line before the first blank line is imported as text.
- The scenes are added at the end of the book, outside any chapter. Nothing already in the book is replaced.
- If a script was exported from Inkcomplete with several scene headings in one scene, importing it again splits that scene (section 31).
- A blank file says "Nothing to import was found in that file." Any other failure says "Something went wrong. Nothing was imported." If the scenes made before the failure could not be moved to the trash either (for example, when storage is full), it says "Something went wrong, and some scenes may have been added at the end of the book. Check them before you import again."

## 34. The assistant in a screenplay

The assistant works in a screenplay under the same switches, key and limits as in a novel (sections 17 to 23). A sketchpad has none. Typo fixes, continuations, notes and questions read the script as Fountain text.

- **Typo fixes** (section 19) are made only in Action, Dialogue and Parenthetical lines. They never change capitals or brackets, never add a full stop at the end of a line, and are thrown away if they would change any line's type. A fix is still one undo step and is listed with **Undo**.
- **Continue from here** (section 20) offers at most the first sentence of one line: more of the line you are on, or one new line after it. On a new, empty line it offers that line's text in its type, for example Dialogue under a Character. **Tab** accepts it when it is showing; with none showing, **Tab** changes the line type as usual. **Escape** drops it, and the next **Tab** leaves the script. A new scene heading is offered whole, to the end of its line. A continuation that would change another line, would be a note or comment, would add `/*`, `*/`, `[[` or `]]` anywhere in a line, or is a character's name alone, is not shown. A line the continuation adds is read from its text, like a pasted line.
- **Claude’s notes** (section 21) have a fourth kind in a screenplay, **Unfilmable**, for action that states a thought or feeling the camera cannot show. Its text is always: “…” tells us a thought. Show it with an action? (with the quoted words in the curly quotes). An Unfilmable note is shown only on action. Notes with an **Apply** button are offered only for words in action, dialogue or parentheticals, and not where applying would change a line's type or add `/*`, `*/`, `[[` or `]]`.
- **Ask Claude** and **Check the whole book** (section 22) get the scenes as Fountain, the way you wrote them. Everything in a scene is sent, including notes in `[[` and `]]` and commented-out passages in it, so do not leave in a scene what you would not send. Those notes are part of the script; your post-it notes (section 35) are not, and go only when you tick **Include the notes on this scene**. Sketchpads are never sent.
- **Facts** and **Sideworld · story bible** work as in a novel. A story bible name in capitals in a script, such as MARA, still matches the entry for Mara.

## 35. Procrastinote: notes

*Feels like work. Isn’t writing.*

A note is a post-it you stick on your book: on some words, a scene, a chapter or section, a story bible entry, a storyline or a happening, or on nothing at all (a loose note). Notes are for you: questions, reminders, things to check. They are never part of the text, never counted, never printed or exported (except in the zip, and in a Word file when you tick **Include open notes**, sections 37 and 51), and never sent to Claude unless you ask (below). **Procrastinote · notes** is the page that lists them all.

**Not to be confused with** the other things called notes in Inkcomplete: sketchpads (section 29), which are pages in the binder; **Claude’s notes** in the Assistant tab (section 21); the happenings' own titles and texts on the storyline board (section 26); the **Notes** type in the story bible (section 24); and notes typed into a screenplay between `[[` and `]]` (section 32). In this section, "note" means the post-it.

### Add a note

- **On words in a scene, a sketchpad or a story bible entry.** Select the words and choose **Add a note** above the text, or press **Ctrl+Alt+M** (Cmd+Option+M on a Mac). A box called **Note on the selected words** opens beside the text. Type, and choose **Add note**. The words get a highlight with an underline.
- **On a whole scene, sketchpad or entry.** Choose **Add a note** (or press **Ctrl+Alt+M**) with nothing selected. The box is called **Note on the whole scene** (or **… sketchpad**, **… entry**).
- **On a chapter, section, scene or sketchpad from the binder.** Choose **Add a note…** in its **⋯** menu. For a story bible entry, the **⋯** button on its row ("Actions for …") has the same item.
- **On a storyline or a happening.** A happening's or a storyline's **⋯** menu has **Add a note…**, or press **Ctrl+Alt+M** (Cmd+Option+M on a Mac) on a card or a storyline's name (section 26).
- **On a scene, from the corkboard.** Choose the small **+** button on its card ("Add a note", section 25).
- **A loose note,** attached to nothing: choose **Add a loose note** on the Procrastinote page.

From a menu or a card, a dialog called **Add a note** opens. It says what the note will be on, for example "On 2.3 Night ferry", and has a **Note** box, a **Colour** choice and **Add note** and **Cancel**. Screen readers hear "Note added." when it is saved.

A note can hold up to 10,000 characters of plain text, with line breaks. If you leave while typing one, the text is kept on this device (until you add it, discard it, or delete the book from this device), and the next time you open the same box it says "Your unsaved note is back." **Cancel** on a box with text asks "Discard this note? It cannot be brought back." first.

### Notes beside the text

When a scene, sketchpad or entry with open notes is open on a wide window, its notes show beside the text, like the comments in a word processor, each lined up with its words where there is room. Notes on the whole scene, and notes whose words were not found, come first. The column is called "Notes on this scene" (or "… sketchpad", "… entry") for screen readers. Choosing highlighted words opens their note; **Ctrl+Alt+N** (Cmd+Option+N on a Mac) moves you from the text to the note at the cursor, or says "No note here." **Tab** from the text reaches the notes. On a note, **Go to text** (or **Escape**) takes you back to its words, selected.

**Notes · 3** above the text says how many notes are open. It is there once the scene has a note (open or resolved); a scene with no notes shows only **Add a note**. On a wide window it shows or hides the notes beside the text. They are shown unless you hide them; hiding them is remembered on this device for every book. On a phone or a narrow window there is no room beside the text, so **Notes · 3** opens the notes as a panel over the text, and **Close notes** closes it. Once every note there is gone, the panel says, for example, "No notes on this scene. Select some words and choose Add a note, or press Ctrl+Alt+M."

Resolved notes are hidden there; **Show resolved (2)** shows them and **Hide resolved** hides them again.

Elsewhere, notes are counted: on binder rows (a chapter counts its own notes, not its scenes'), story bible rows, storylines, happenings and corkboard cards. A storyline counts its own notes, not its happenings'. Screen readers hear, for example, "The Storm, 2 notes". Where something has notes, its menu also has **See its notes**, which opens the Procrastinote page showing only those.

### What you can do with a note

Choose a note, or move to it with **Tab**, to open it. Its buttons are:

- **Reply**: adds a reply under it, in the same post-it.
- **Resolve**: marks it done. It is drawn with a dashed edge and says **Resolved** with the date. **Reopen** undoes it.
- **Edit**: changes the text. An edited note says "(edited)" after its date. Replies have **Edit** and **Move to trash** too.
- **Colour**: **Yellow** (the default), **Green**, **Blue** or **Pink**; the cursor goes to the colour it has now. Colour means whatever you want it to mean; Inkcomplete gives it no meaning.
- **Attach to…**: moves the note to something else (below).
- **Move to trash**: asks first, for example "Move this note and its 2 replies to the trash?". The note disappears from everywhere except the **In the trash** list on the Procrastinote page. There, **Restore** brings it back where it was, and **Delete for good** removes it for good (below). Notes are not on the book's Trash screen (section 42).
- **Go to text** beside the text, or **Go to** on the Procrastinote page, takes you to its words or to what it is on.

A long note shows its first lines and **Show all**. A note that came from Claude (**Keep as a note**, section 21) says **From Claude** and carries the name Claude.

When a note leaves the list it is in (resolved under **Show: Open**, moved to the trash, or attached elsewhere), the cursor goes to the next note, or the one before, or the line that says the list is empty. If a change to a note cannot be saved (the browser is out of space, say), the note says "Could not save this note. Try again." and nothing has changed; the button works again.

If you edit the same note on two devices before they sync, both wordings are kept: the post-it shows one, then "Another wording, from another device:" and the other, with **Use this wording** and **Keep the one above**.

**Delete a note for good.** Under **Show: In the trash** on the Procrastinote page, open a note: beside **Restore** is **Delete for good**. It asks first: "Delete this note for good? Its replies go too. It is removed from this device, from your storage, and from your other devices when they next sync. This cannot be undone." For a book kept in Google Drive or OneDrive, the question also says that the storage keeps deleted files in its own bin for a while. **Cancel** is chosen at first. Choose **Delete for good**: it says "Deleting…" while it first brings the book up to date with your storage (a few seconds at most), then "Deleted the note for good." The cursor goes to the next note, or the line that says the list is empty.

![Procrastinote with Show set to In the trash: a loose note in the trash, open, with Restore and Delete for good, and above the list the button Delete the 1 note in the trash for good…](screenshots/notes-trash.png)

![The question before a note is deleted for good: Delete this note for good? Its replies go too. It is removed from this device, from your storage, and from your other devices when they next sync. This cannot be undone. With Delete for good and Cancel](screenshots/notes-delete-for-good.png)

Above the list, **Delete all 3 notes in the trash for good…** (or **Delete the 1 note in the trash for good…**) does the same for every note in the trash, after asking "Delete all 3 notes in the trash for good? Their replies go too. They are removed from this device, from your storage, and from your other devices when they next sync. This cannot be undone." It deletes only the notes the question counted (one that reaches the trash while the question is open is not deleted), and says, for example, "Deleted 3 notes for good." A reply in the trash goes with its note; it has no button of its own.

If the note was restored on another device meanwhile, it is not deleted, and the screen says "This note is no longer in the trash, so it was not deleted." (or, after **Delete all …**, how many were not deleted). If something goes wrong, it says "Could not delete this note. Try again." (or "Could not delete the notes. Try again.") and nothing is deleted.

Unlike a scene deleted for good (section 42), a note deleted for good goes from **every** device, not only this one: notes have no **History** to keep them in. There is no way to bring it back in Inkcomplete. Google Drive and OneDrive keep the deleted files in their own bin for a while. A few rare cases, mostly while a device runs an older version of Inkcomplete, are in section 31.

### Attach to…

Every note has **Attach to…**, loose notes included. A dialog, **Attach this note**, asks what to attach it to: **A scene or sketchpad**, **A chapter or section**, **A story bible entry**, **A storyline**, **A happening**, or **Nothing: make it a loose note**. Then pick which one from the list below it, and choose **Attach**. Screen readers hear "Note attached." For a note on highlighted words, the dialog says "The note will leave the words it is on." once you pick anything other than where it is.

A note on words that you attach to something else leaves the words behind: it becomes a note on the whole of its new scene, chapter, entry, line or cell. If you pick the scene it is already on, nothing changes and it keeps its words. To put a note on other words, use **Attach to the selected words** (below).

### When the words change

Inkcomplete looks for a note's words again each time the text is shown, so a note follows its words when you write before or after them, move the scene, renumber it or turn it into a sketchpad. A note never changes your text, and adding one is not a step for **Ctrl+Z**.

- If some of the words changed, the note stays on them and says "The words have changed since this note was made."
- If the words were deleted, or changed so much that Inkcomplete cannot be sure where they are, the highlight goes. The note stays on the scene, at the top of its notes, with the words it was on quoted, and says "The words this note was on have changed or gone." Select the right words and choose **Attach to the selected words**, or choose **Make it a note on the whole scene** (or **… sketchpad**, **… entry**). If you undo the deletion, the highlight comes back.
- Inkcomplete would rather lose a highlight than put it on the wrong words: a note whose words were deleted is never moved to other words that look like them. A note on a whole paragraph, or on a short line of speech on its own, has no words around it to be found by, so changing a single word in it can lose the highlight, even though the rest is still there. The note itself is never lost.

If the thing a note is on goes away, the note stays. A note on a scene or entry in the trash, or on a chapter, section, storyline or happening that was removed, is listed under **No longer in the book** on the Procrastinote page, with a sentence such as "The scene this note was on is in the trash." and "It was on: 2.3 Night ferry". A note that was on words keeps them in its line, for example "On “the old lamp” in 2.3 Night ferry". If the scene comes back, so does the note. Otherwise choose **Make it a loose note**, or **Attach to…**.

### The Procrastinote page

Choose **Procrastinote · notes** in the bar at the top of a book. (On a phone the tab shows only "Procrastinote".) It lists every note in the book and every sketchpad, in book order:

- **Loose notes** first, newest first (notes made at the same moment on two devices are always shown in the same order);
- then each chapter (or other top-level folder) as on the corkboard, with **No chapter** for scenes outside any folder: the chapter's own notes, then those on its scenes and sections;
- **Plotris · storylines**: each storyline's notes, then the notes on its happenings, in order along the row;
- **Sideworld · story bible**: notes on entries;
- **Sketchpads**: a card for each sketchpad, with its title, its first 140 characters and **Open**, followed by the notes on it;
- **No longer in the book**: notes whose scene, chapter, entry, storyline or happening has gone (above).

At the top, a line counts them, for example "4 open · 1 resolved · 2 sketchpads". **Add a loose note** opens a box called **Loose note**. The filters are **Show** (**Open**, **Resolved**, **In the trash**, **Everything**), **On** (**Anything**, **Scenes**, **Chapters and sections**, **Story bible**, **Storylines**, **Loose notes**, **Sketchpads**, **No longer in the book**), **Label** (notes on scenes, chapters and sections that carry a label, or whose chapter or section does) and **Search notes**. **See its notes** elsewhere shows "Only the notes on …" here, with **Show all notes**. With nothing listed it says "No notes match."; in a book with no notes, "Nothing to procrastinate on yet." The page's address keeps the filters, so **Back** in your browser steps back through them.

### Your name on notes

Notes carry no name unless you give one. In **Settings**, under **Your notes**, type it into **Your name on notes**: "Shown on the notes you write on this device. Leave it empty to show no name." It is kept on this device only, never synced and never in a zip. Notes you write afterwards show it before the date, for example "Ana · 6 Dec 2026".

### Notes and Claude

Your notes are never sent to Claude, unless you tick **Include the notes on this scene** under **Ask Claude** (section 22). Then each question you ask about that book on this device also sends the open notes on the open scene (not resolved notes, not notes in the trash, not notes on anything else), with their replies and the words they are on, up to about 2,000 tokens of them. The box is remembered for each book on this device until you untick it, or delete the book from this device. No other request sends notes. Claude's own notes become yours only if you choose **Keep as a note** (section 21).

### Notes and your storage

Notes are saved in the book, like the rest of it: in your browser, and in your own storage when the book is kept there, in a folder called `notes` inside the book's folder. Each change to a note (adding it, a reply, an edit, resolving, a colour, attaching, moving to the trash, restoring) is a new small file there. Inkcomplete never changes those files, and deletes them only when you delete a note for good (above), so two devices never write over each other's notes, and a note added on each of two devices simply arrives on both. Deleting a note for good adds one more small file, which says which files went and holds none of your words. (If a note's file is emptied outside Inkcomplete, it writes its own copy back, as with a scene.) The zip export holds the `notes` folder (section 7); opening a zip brings in only note files named as Inkcomplete names them (twelve lower-case letters and digits), so a file of your own in `notes` stays out of a book opened from a zip.

Each change is stamped with the time, and the newest change wins. If one device's clock is ahead of another's, a change you make is still stamped after every change the book already holds, so **Reopen**, **Restore** and **Attach to…** always take effect, whatever the clocks say.

The `notes` folder in a book belongs to Inkcomplete. It syncs every file there, including files of your own you put there, and never changes any of them, nor deletes any but the files of a note you delete for good; keep your own files elsewhere. A note file Inkcomplete cannot read (its name is one Inkcomplete gives, but its contents were changed by another program) is counted on the Procrastinote page ("1 note file could not be read. It is kept as it is."). A file of your own with another name is not counted. If another program changes a note's file so that it cannot be read while this device has its own copy, the **Needs your attention** screen asks which to keep; its card is called "A note in Procrastinote" with the note's first words, shows the note's text, and the version you do not keep becomes a loose note with that text (section 12).

An older version of Inkcomplete does not show notes; see section 31, which also explains what a tab of an older version left open does.

### Notes in a screenplay

Notes work the same way in a screenplay: on words in a script line, on a scene, and everywhere else. Changing a line's type does not move a note, and notes typed into the script between `[[` and `]]` are a different thing (section 32).

## 36. Keep a book in S3-compatible storage

S3-compatible storage is a bucket of your own at a storage provider: Amazon S3, or another service that works the same way, such as Cloudflare R2, Backblaze B2 or MinIO. It is for writers who already have one, or want one. Google Drive and OneDrive are easier to set up (section 9). The storage is yours, under your provider's terms, and your provider bills you for it, not Inkcomplete.

**Before you start**, set up the bucket: it needs a CORS rule that lets this site reach it, and an access key for that bucket. The [setup guide](s3-setup.md) gives each step, with the settings to paste. The link **How to set up a bucket** in the form opens it too.

**Connect.**

1. Inside a book, open the storage screen (section 9), then choose **Use S3 storage** under **S3-compatible storage**.
2. The form **Connect S3-compatible storage** opens. Fill in **Endpoint** ("The address of your storage, for example https://s3.eu-north-1.amazonaws.com."), **Region** ("Use “auto” for Cloudflare R2."), **Bucket**, **Folder in the bucket** (it starts as `inkcomplete`), **Access key ID** and **Secret access key**. Leave **Use path-style addresses** as it is unless the guide says otherwise.
3. Choose a passphrase of at least 12 characters and type it in **Passphrase** and **Repeat passphrase**.
4. Choose **Connect**. The form says "Checking the storage…", then "Saving your keys on this device…".

Before anything is saved, Inkcomplete checks the storage with a small test file in your folder, which it deletes again. It checks that the keys work, that the browser may read the storage's version mark on a file (the ETag), and that the storage **refuses a save when the file has changed on another device**. A storage that cannot do that could let two devices save over each other's words, so it is refused: "This storage cannot refuse a save when the file has changed on another device, so Inkcomplete cannot keep your text safe there. It was not connected." Every refusal leaves nothing stored on this device. Section 30 and the setup guide list each message and what to do.

When it works, the screen says "Connected to *your bucket*." and saves the book there, as for the other places: "This book is now saved to S3 storage." The card shows where: "In your bucket *bucket*: *folder* / *the book's folder*." and "Keys saved for *bucket* · unlocked on this device". The top bar says **Saved to S3 storage**. Syncing, **Sync now**, **Stop syncing** and the **Needs your attention** screen work as for the other places (sections 9 to 14).

**On another device**, choose **Open a book from storage** on the home screen, then **Look in S3 storage**. The same form opens: type the same endpoint, bucket, folder and keys, and a passphrase for that device (it may differ). The list **Books in S3 storage** shows the books in your folder; choose **Open**. Your keys are kept on each device separately: they never travel with the book, your settings or a zip.

**Your keys and the passphrase.** As the form says: "Your keys are encrypted on this device before they are stored, and are sent only to the storage address above." This device then remembers how to open them, so they work after a reload without the passphrase. This means anyone who can use your browser profile on this device, or a script running in this site's address in your browser, can use the keys while they are remembered. Lock your device.

**Settings** has a block called **Storage keys**:

- **Forget on this device** locks the keys here: "Forget on this device locks your storage keys here. Your passphrase unlocks them again." The top bar of a book kept in your bucket then says **Unlock to keep saving**. Your writing keeps saving on this device. Click the words, choose **Unlock**, and type the passphrase in **Unlock your storage keys**. A wrong one says "That passphrase did not unlock your keys."
- **Remove these keys** asks **Remove your storage keys?**: "The keys and the connection to *bucket* are removed from this device. Books kept in S3 storage stay on this device, but stop syncing until you enter the keys again. Nothing in the bucket is changed." Afterwards it says "Your storage keys were removed from this device.", and those books' top bar says **Enter your storage keys to keep saving**.
- The passphrase cannot be recovered. If you forget it: "Forgotten your passphrase? Remove the keys in Settings and enter them again."

Neither button changes anything in your bucket. To withdraw access for good, delete or deactivate the access key at your provider.

**One bucket per device.** A device is connected to one bucket, folder and address at a time. A book saved to another one says "This book is kept in another bucket (…). To keep saving there, remove the storage keys in Settings and enter that storage’s keys, or stop syncing. Your copy on this device is safe."

**What is in your bucket.** Inside your folder, each book has its own folder, named after its title when it was first saved there, holding the same plain files as a zip export (section 7). Your folder also holds `.inkcomplete/settings.json`, your settings, so they follow you to your other devices, and, if you have saved a Claude API key, `.inkcomplete/vault.json`, that key in encrypted form (section 17). Anyone who can read the bucket can read your books and download the encrypted key file; the key cannot be opened without its passphrase. Your storage keys are never in the bucket. Settings and the encrypted key follow the bucket this device is connected to now: if you remove the storage keys and enter another bucket's keys, settings are read from and saved to that bucket, and the old bucket's copy is left as it was.

**What leaves your browser.** With a book kept in S3 storage, your browser sends requests only to the endpoint you typed: to list, read, save and delete the book's files, your settings and the encrypted key file. Each request carries your access key ID and a signature made with the secret key; the secret itself is never sent, and never put in a web address, a log or an error message. Nothing passes through Inkcomplete, because there is no Inkcomplete server. See also the [privacy page](../public/privacy.html).

**Costs.** Inkcomplete lists the book's folder each time it checks for changes and uploads each scene you change. A day of writing may come to a few thousand small requests. Your provider's prices apply.

**No bin in a bucket.** A bucket keeps no earlier versions of a file unless you turn on versioning there. The setup guide recommends it.

## 37. Send your book to someone: Word and Markdown

A novel's **Export (save a copy)** menu has five items: **Word document (.docx)**, **Markdown (.md)**, **E-book (.epub)**, **Printed book (PDF)** and **Book as a zip file**. The zip is the whole book, for a backup or a move (section 7). The e-book and the printed book are for publishing (sections 45 and 46). Word and Markdown make one file for someone to read: an editor, an agent, a friend, or another program.

**Export.**

1. In the binder, under the story bible, choose **Export (save a copy)**, then **Word document (.docx)** or **Markdown (.md)**. A dialog opens, called **Export as a Word document** or **Export as Markdown**. It says: "For sending to someone to read. Sketchpads, notes, the story bible and the trash are left out."
2. Under **What to export**, choose **The whole book**, or one of the book's top-level chapters (or acts or parts). A chapter that holds only sketchpads is not listed.
3. Tick **Include scene titles** if you want each scene's title printed as a small heading. It is off at first; then scenes are separated by a break.
4. For Word only: choose the **Paper size**, **A4** (chosen at first) or **US Letter**, and type an **Author** if you want one on the title page. The field starts with the name this device remembers from an earlier Word export, or else the author in **Book details** (section 44). When you export the whole book and the book has a cover (section 40), **Include the cover** is there too, ticked at first.
5. Choose **Export**. While the file is made it says "Exporting…". The file downloads, and the line beside **Export** says, for example, "Exported 4,512 words to My Book.docx." The count is the words of the scenes in the file; headings are not counted.

Your latest typing is saved first, so the file has what is on screen. Exporting changes nothing in the book and sends nothing anywhere: the file is made in your browser. If there is nothing to put in the file, the dialog says "There is nothing to export yet." and makes no file.

**What the file holds.** Your scenes' text in the order of the binder, with bold, italic, underline, strike-through and lists (section 54), and the names of your chapters and sections as headings. A scene with no text is left out. A scene outside any chapter is printed where it stands in the binder: after a chapter, it reads as part of that chapter, and a file imported again puts it there.

**Pictures.** The pictures in the scenes exported go into the file, where they stand in the text (below). A picture not on this device yet, or one the book does not hold, is left out, and the line beside **Export** says so, for example "1 picture not on this device yet was left out." or "2 pictures not in the book were left out." Each picture goes in exactly as it is stored in the book.

**Your notes in a Word file.** In the Word dialog, under the author and the cover, is **Include open notes**: "Open notes on the text become Word comments in the margin, with their replies. Resolved notes are left out." It is off each time the dialog opens, and is not among the choices remembered on this device. Ticked, the dialog's first line says "For sending to someone to read. Sketchpads, the story bible and the trash are left out. Open notes are included as comments." The open notes on words of the scenes in the file, and on whole scenes in the file, become comments: on the words they are on, or, for a note on a whole scene, on that scene. A note whose words were not found starts with "(The words this note was on have changed.)". A note's replies (not those in the trash) follow it in the same comment, each with its date and, if it has one, its name. Each comment carries the note's name, or "Claude" for one of Claude's notes you kept, or else the Word file's author, or else "Note", and the note's date. Notes on a chapter, the story bible, the storyline board, loose notes, resolved notes and notes in the trash never go in. The Markdown file never holds notes. The comments have been checked against the file format, not yet in every version of Word (section 31).

**What it never holds.** Sketchpads, your notes (unless you tick **Include open notes**, above), Claude's notes, the story bible, scenes in the trash, the scene card (synopsis, status, labels, POV, place, facts), the storyline board, your settings and any key.

**Chapter headings.** A chapter's heading is its title exactly as the binder shows it. Only when the title is empty, or is still "Untitled chapter" (or "Untitled act", "Untitled part", "Untitled section"), the heading is the word and number instead, such as "Chapter 3", "Act 1" or "Section 2.1", numbered as in section 28. A folder that holds only sketchpads prints nothing and takes no number. An empty chapter prints its heading. No scene numbers are printed.

**The Word file.** A title page with the book's title and, if you typed one, the author. Each top-level folder (a chapter, or an act or part) starts on a new page as a Heading 1; a folder inside it (a section, or a chapter inside an act) is a Heading 2, and anything deeper a Heading 3, so Word's navigation pane shows your structure. With **Include scene titles**, a scene's title is a heading one level below its folder. Scenes are separated by a centred `* * *`. The text is set as a manuscript: Times New Roman 12 point, double-spaced, the first line of each paragraph indented 1.27 cm, except the first paragraph after a heading or a break. Page numbers are at the top right from the second page. A file of one chapter has no title page and starts with the chapter. A picture is a centred paragraph, made to fit the page, with its description as the alt text that screen readers read, and its caption, if it has one, centred under it. With **Include the cover**, the cover is the first page, before the title page. The file is named after the book, for example "My Book.docx", or "My Book - Chapter 2.docx" for one chapter.

**The Markdown file.** One plain text `.md` file. When the part you export has pictures, you get a zip instead, named after the book (for example "My Book.zip"), holding `book.md` and a folder `images` with the pictures; in `book.md` each picture is a standard Markdown picture line, `![description](images/… "caption")`, that most Markdown programs show. The cover is not in it. Such a zip is for reading: it cannot be imported back with its pictures (section 31). Top-level folders are `#` headings, folders inside them `##`, deeper ones `###`, and scenes are separated by a line `***`. With **Include scene titles**, a scene's title is a heading one level below its folder. The text of each scene is written as Inkcomplete stores it, with `**bold**` and `*italic*`. There is no title and no author line. One thing is added: a backslash in front of anything a Markdown program would read as something other than your words, so the file shows the same text as the Word file. At the start of a line that is `#`, `>`, a dash, plus or star before a space (dialogue that starts with a dash stays dialogue, not a list), a number before `.` or `)` (`1986. That year`), and a line made only of dashes, `=`, `***` or `___`; anywhere in a line it is `<` (so `<Run>` is not taken for a tag and dropped), a backtick, `[`, `~`, `|`, and an `&` that would start a character such as `&copy;`. Inkcomplete and its own import read `\-` as `-`, so nothing changes in the book. Two things are left out because a Markdown program would not show them anyway: white space at the end of a line, and an indent of four spaces or a tab at the start of one (it would turn the paragraph into code).

**Remembered on this device.** Your choices in the dialog, the author included, are remembered for each book on this device. They are not saved in the book, not synced to your other devices and not in a zip. If a chosen chapter is gone, the dialog goes back to **The whole book**.

**Screenplays** keep their own **Export (save a copy)** menu (PDF, Final Draft, Fountain and the zip; section 33). Word, Markdown, the e-book and the printed book are offered for novels only.

Importing a Word or Markdown file made this way gives the chapters and scenes back, but not everything (section 31).

## 38. How the page looks

Choose **Aa** in the line above the text of a scene, a sketchpad or a story bible entry. A small window, **How the page looks**, opens with four controls; **Escape**, or a click outside it, closes it. The same controls are in **Settings**, under **How the page looks**, with a sample paragraph that shows your choice.

- **Typeface**: **Literata** (the usual one), **Source Serif 4**, **EB Garamond**, **IBM Plex Sans**, **Atkinson Hyperlegible**, **Courier Prime (typewriter)**, **OpenDyslexic**, **Your device's serif** or **Your device's sans-serif**.
- **Text size**: a slider from 14 to 28 px, with the size beside it, for example "18 px".
- **Line spacing**: **Tight**, **Normal**, **Loose** or **Double**. **Double** also indents the first line of each paragraph and leaves no gap between paragraphs, like a typed manuscript.
- **Page width**: **Narrow**, **Normal** or **Wide**, the width of the column of text.

**Back to the usual look** puts back Literata, 18 px, **Normal** spacing and **Normal** width. It is greyed out while the usual look is in use.

The look is saved as you choose it, and it is one of your settings, so it follows you to your other devices with them (section 17), and a size chosen at a desk applies on your phone too. It changes only how the text looks on your screen: never the text itself, and never an export. It applies to scenes, sketchpads and story bible entries in a novel, and to story bible entries in a screenplay. The script page of a screenplay, and a screenplay's sketchpads, stay in Courier Prime (section 32).

**Light or dark.** In **Settings**, under **How the page looks**, **Light or dark** offers **Same as this device** (chosen at first), **Light** and **Dark**. It changes the whole app. Unlike the look, it is "Kept on this device only.": a phone at night and a screen at a desk can differ. This manual and the privacy page follow your device's own light or dark setting, not this choice.

**The typefaces come with Inkcomplete.** They are downloaded once with the app, about 1.5 MB, and work offline; nothing is fetched from another site to show your text. They hold the letters of Western and Central European languages; other alphabets are shown in your device's own typeface (section 31). The interface itself is set in IBM Plex Sans. All the typefaces are free, under the SIL Open Font License; the README lists them with their makers, and the licence of each is in the app's `fonts` folder.

## 39. Pictures

A scene, a sketchpad or a story bible entry can hold pictures: a map, a face, a photo of a place. A picture is a line of its own in the text, with a description and, if you like, a caption under it. The script of a screenplay holds no pictures, but its story bible entries can.

**Insert a picture.**

1. Put the cursor where the picture should go, or select some words: the picture then goes after the paragraph they are in, and the words stay. With no words selected, the picture goes at the cursor; in the middle of a paragraph it splits the paragraph there.
2. Choose **Insert picture** above the text. A window, **Insert a picture**, opens. You can also paste a picture, or drop a picture file on the text: the same window opens with it.
3. Choose **Choose a file**, or one of the **Pictures in this book** to use a picture the book already has. "Location and camera details are removed from pictures you add."
4. Type a description under **Describe the picture**: "Read aloud by screen readers and shown if the picture cannot load." For a picture that is only there to look nice, tick **This picture is decoration only** instead.
5. Type a **Caption (optional)** if you want words shown under the picture.
6. Choose **Insert**. While the picture is made ready it says "Getting the picture ready…". **Cancel** inserts nothing.

Without a description or the tick, it says "Describe the picture, or tick “This picture is decoration only”."; without a picture, "Choose a file or a picture in this book." If it could not be stored, "Could not add the picture. Try again."

**A picture in the text.** Choose a picture to select it. A bar called **Picture** appears with:

- **Edit description**: changes the description and caption of this one use of the picture. The same picture elsewhere keeps its own.
- **Replace picture…**: puts another picture in its place, here and everywhere else the book uses it (see **Replace a picture** below).
- **Remove from this scene** (or **Remove from this page**, **Remove from this entry**): takes it out of the text. The picture stays in the book, on the Pictures page.
- **Move to trash**: moves the picture itself to the book's trash. If it is used anywhere, Inkcomplete first says, for example, "This picture is used in 2 places. They will show an empty frame." Those places keep the picture's line and show an empty frame with "This picture is in the trash. Restore it from the Trash screen."; the picture shows again if you restore it from the trash (section 42).

**Replace a picture.** To change a picture without inserting it again in every place, select it and choose **Replace picture…** in its bar (in a scene, a sketchpad, a story bible entry or a card), or choose **Replace picture…** in its **⋯** menu on the Pictures page (section 40). Your browser's file chooser opens, the same one as for inserting a picture, and the file you choose goes through the same steps, with the same limits and the same sentences when a file cannot be used (below); a file that cannot be used changes nothing.

- The new picture takes the old one's place **everywhere the book uses it**: every scene, sketchpad, entry and card, and the cover if it was the cover. You cannot replace it in one place only; to show a different picture in one place, insert the new picture there instead.
- Each place keeps **its own** description, caption, size and position: only the picture changes. The picture's description on the Pictures page is kept too.
- When the picture is used in more than one place and you started in the text, Inkcomplete asks first, for example "This picture is used in 3 places. Replacing it changes all of them.", with **Replace** and **Cancel**. From the Pictures page it asks whenever the picture is used at all ("This picture is used in 1 place. Replacing it changes it there." for one place). **Cancel** changes nothing.
- Anything you had typed is saved first. Afterwards it says "Picture replaced. It changed in 3 places." (or "Picture replaced." for a picture not used anywhere): in the text, in the picture's bar, under its buttons; on the Pictures page, above the pictures. The focus goes back to the picture (on the Pictures page, to its **⋯** button).
- While a picture is being replaced, **Replace picture…** is not available for any picture in that tab.
- Each scene, sketchpad, entry or card it changed keeps its text from before in **History**, as "Before you replaced a picture" (section 41).
- **The old picture goes to the trash**, exactly as **Move to trash** leaves it: it is listed on the Trash screen with its description, and **Restore** brings it back (section 42). There is no **Undo**. To go back, you need both: restore the old picture from the trash, **and** restore each place's earlier text from **History** (or insert the old picture again where you want it). Restoring only the earlier text shows an empty frame with "This picture is in the trash. Restore it from the Trash screen."; restoring only the picture brings it back to the Pictures page, but the places still show the new one.
- If it cannot be done, nothing is changed and the old picture stays everywhere. It says why when it knows:
  - "This book is open in another tab. Close it there to replace a picture here."
  - "Some of your text has not been saved yet. Wait for it to save, then replace the picture."
  - "History could not keep the text as it was, so the picture was not replaced. Nothing was changed."
  - otherwise "The picture could not be replaced. Nothing was changed."
- A replace that was refused part-way can leave "Before you replaced a picture" versions in **History** although nothing was replaced. They are copies of the text as it was, and can be left alone.

**What happens to a picture on the way in.** Your browser draws the picture again, and only that new picture is kept: its location, camera make and model, date and every other detail stored inside the file are removed, and the original file is not kept. It is stored as a JPEG (or as a PNG when it has see-through parts), at most 2,400 pixels on its longest side (3,000 for a cover), and scaled down further if it would be larger than 4,000,000 bytes. You can bring in JPEG, PNG, WebP, GIF (its first frame), AVIF, and HEIC where the browser can read it (Safari); never SVG.

**The limits.**

| The limit | What it says |
|---|---|
| A file of up to 60 MB, and up to 40 megapixels | "This picture is too large to open in the browser." |
| Each picture at most 4,000,000 bytes once scaled down | "This picture is too large to store, even scaled down." when even a small version is too large |
| 150 MB of pictures in a book, the pictures in the trash included | "This book’s pictures have reached 150 MB, the trash included. Empty the trash to make room." when the trash holds a picture; otherwise "… No more can be added for now." |
| Room in this browser's storage | "There is not enough room in this browser’s storage for this picture." |
| A file that is not a picture | "This file is not a picture Inkcomplete can use. Try a JPEG or PNG." |

**Pictures and your storage.** Pictures are part of the book, like its text, and are synced to your storage, in a folder called `images` inside the book's folder. The text goes first and pictures follow, so on another device a picture can show an empty frame with "Picture not on this device yet." for a while; the count of changes waiting in the top bar includes pictures (section 11). A picture's file is never changed in place: **Replace picture…** stores the new picture as a new file, points every place at it, and moves the old file to the trash. Another device sees those as ordinary changes at its next sync: the changed scenes, the new picture and the old one in its trash, so after it syncs it shows the new picture everywhere too. If that device was offline and someone changed the words of a scene that shows the picture there meanwhile, that scene is a conflict, as for any two edits of one scene (section 12): nothing is lost; keeping that device's text keeps the old picture's line, which shows an empty frame with "This picture is in the trash. Restore it from the Trash screen." until you restore the old picture from the trash or insert the new one. The same happens to a scene that already had a conflict waiting when you replaced the picture: it is changed with the others, and if you then settle the conflict by keeping the other device's text, the old picture's line comes back with it. If a picture's file in your storage was changed by another program, both are kept, with "A picture was changed in two places. Both are kept in Pictures." on **Needs your attention**. A file there that is too large, or not a picture, is left as it is, and the picture says so. If a picture could not be copied to or from your storage, the picture says "This picture could not be copied to or from your storage. It will be tried again.", and the storage screen counts them: "1 picture could not be copied to or from your storage yet. The picture itself says why."

A picture whose line names a picture the book does not hold shows an empty frame with "This picture is not in the book." One whose picture is in the book's trash says "This picture is in the trash. Restore it from the Trash screen."

**Pictures and Claude.** Claude never gets a picture. Where the text sent holds one, Claude gets only "[picture: *description*]", with the description written for the picture in that place, or "[picture]" without one: not the picture, its caption or its file name (section 23). Continue offers nothing when a scene ends with a picture, and a suggestion that would write a picture's marker or file name into your text is thrown away.

**Pictures in exports.** The book zip holds every picture and the cover (section 7). The Word export puts the pictures in, with their descriptions as alt text and their captions, and, if you like, the cover; the Markdown export of a part with pictures is a zip with the pictures beside it (section 37).

## 40. The cover and the Pictures page

**The cover.** In the binder, under the story bible, choose **Add a cover**. A window, **Cover**, offers **Choose a file** or one of the **Pictures in this book**. Choose one of those small pictures to see it large; then **Use as cover** takes it, and **Back** returns to the others. A cover from a file is described "Cover of *your book's title*". Once a book has a cover, a small picture of it takes the button's place; choose it to change the cover, or choose **No cover** in the window to have none. The cover also shows at the start of the book's row on the home screen. It can be the first page of a Word export (section 37). If it cannot be changed, the window says "Could not change the cover. Try again."

**The Pictures page.** Beside the cover, **Pictures** (with the number of pictures, for example **Pictures (3)**) opens a page listing every picture in the book, with a line such as "3 pictures · 147 kB". With none, it says "No pictures yet. Add cover art or pictures for your scenes."

- **Add pictures** adds one or more picture files at once, to use later. They have no description yet, and say **Needs a description** until you give one.
- The cover is marked **Cover**.
- Each picture's **⋯** menu has:
  - **Use as cover**, or **Stop using as cover**;
  - **Edit description**: "This changes the description in Pictures only. Scenes keep the description they were given.";
  - **Replace picture…**: puts another picture in its place everywhere the book uses it, the cover included, and moves the old one to the trash (see **Replace a picture** in section 39). It asks first when the picture is used anywhere, for example "This picture is used in 2 places. Replacing it changes all of them.", then says "Picture replaced. It changed in 2 places." on the page. While a replace runs, it is not available for any picture;
  - **Where it is used**: the scenes, sketchpads, entries and cards that show it (a card opens on its board, an untitled one listed as "Untitled card"), or "Not used in any scene, sketchpad, entry or card yet.";
  - **Download**, when the picture is on this device: the picture as it is stored in the book;
  - **Move to trash**: asks "Move this picture to the trash?", or, when it is used, says how many places will show an empty frame.

If a change cannot be saved, the page says "Could not change the picture. Try again." A picture moved to the trash is listed on the Trash screen, where you can restore it or delete it for good (section 42).

## 41. Go back to an earlier version

Inkcomplete keeps earlier versions of your scenes, sketchpads and story bible entries **on this device**, so you can go back. A card of Rule the World keeps its text's earlier versions the same way, under **History** in its side panel (section 55). Open one and choose the **History** tab in the inspector: "Earlier versions of this scene, kept on this device only."

**What is kept, and when.**

- **While you write:** when you start changing a scene, and then at most once every ten minutes while you keep changing it. The text as it stood before the change is kept. So typing within ten minutes of the last version changes the text without a new version.
- **Before anything else replaces the text**, whatever the time: changes that arrive from another device, a scene removed on another device, settling a conflict (section 12), Claude's change (at most one version a minute), restoring an earlier version, and find and replace (section 43).
- A blank page is not kept, except when another device removed the text or a replace emptied it.

Each row says when it was kept (for example "Today 14:32", "Yesterday 09:10" or "3 March 2027 21:05", with the clock as your device shows it), why ("While you were writing", "Before changes arrived from another device", "Before it was removed on another device", "Before you settled a conflict", "Before Claude’s change", "Before you restored an older version", "Before find and replace" or "Before you replaced a picture") and how many words it had. The list shows 50 at a time; **Show older versions** shows more. With none yet, it says "No earlier versions yet. Inkcomplete keeps one when you start changing a scene, and every ten minutes while you write."

**Thinning.** Everything from the last 24 hours is kept. Older versions are thinned out: one an hour for the last week, one a day for the last month, then one a week. A book's history is kept under 50 MB of text; past that, the oldest versions go first. **Keep this version** on a row marks it with a pin and **Kept**: a kept version is never thinned out, and **Stop keeping** takes the mark off.

**Look at a version.** **View** opens it: when and why it was kept, and its text. **Show what changed since then** marks what has changed between that version and the text now. **Copy the text** copies its words as plain text, without bold, italic or pictures.

**Restore a version.** In the version's window, choose **Restore this version**. Inkcomplete asks, for example, "Replace the current text with the version from today 14:32? The current text is kept as a version first." Choose **Restore this version** again, and the tab says "Restored the version from today 14:32." Restoring brings back **the text only**: the title, synopsis, status, labels and the rest of the scene card stay as they are now. The current text is kept as a version first ("Before you restored an older version"), so a restore can itself be undone from History. **Ctrl+Z** cannot undo a restore: the editor starts afresh. When the text has notes on words (section 35), the question adds "Notes on words that are not in that version stay in the book and say so." A restore reaches your other devices like any change.

If the text is already the same as that version, nothing changes and the tab says "The text is already this version." A restore is refused, and says why, if you are typing in the text at that moment ("Nothing was restored, because you were typing in it. Stop typing and try again."), while your last changes are still being saved, or while the book is open in another tab.

**Where history lives.** Only in this browser, on this device. It is not synced to your storage or your other devices, not in the zip, and never sent to Claude or anywhere else. It is not encrypted, like the book itself in the browser (section 8). Clearing the browser's data removes it, and so does deleting the book from this device. A book opened on a new device, from your storage or from a zip, starts with no history there. Each device keeps its own: the versions on your laptop are of what changed on your laptop, and of what arrived there from your other devices.

**Clear history.** **Clear this scene’s history** at the foot of the tab (with "2 versions · 2 kB on this device") deletes every earlier version of that scene on this device, the kept ones too, after asking: "Delete all 2 earlier versions of “The Storm”? Versions you chose to keep are deleted too." In **Settings**, **History on this device** lists every book with its versions and their size, each with **Clear history**, which asks, for example, "Delete all 40 earlier versions in “Salt”? Versions you chose to keep are deleted too. Your current text, the trash and unsettled conflicts are not touched." It also empties **Earlier replaces on this device** (section 43), so those replaces can no longer be undone as a whole. It leaves alone the text of things removed from the trash on another device (section 42), and does not count them in its question. When only those are left, the row still counts them, **Clear history** is not offered, and the row says, for example, "Kept: the text of 2 things removed from the trash on another device. Delete them on the Trash page." If clearing fails, it says "Could not clear the history of “Salt”. Try again." The same section links to the book's trash and says how large it is.

**When the browser is short of space.** Your current text always comes first. If the browser has no room for a version, Inkcomplete thins out the history and tries again, and if there is still no room, it saves your text without a version. A notice says so once: "This browser is short of space, so the oldest earlier versions were removed. Your current text is safe." or "This browser is short of space, and earlier versions can no longer be kept. Your current text is safe." Choose **Dismiss** to close it. Free some space, clear the history of books you no longer need it for, or empty the trash.

## 42. The trash

Choose **Trash** in the binder (it says, for example, **Trash · 3** when the trash holds 3 things). "Things you moved to the trash stay here until you delete them for good." Nothing in the trash is ever emptied by itself.

The screen lists what is in the book's trash, with its size, for example "3 items · 31 kB", and a table: **Name**, **Kind** (**Scene**, **Sketchpad**, **Story bible entry**, **Picture** or **Extra copy**), **Moved to trash** (when; a thing moved to the trash before this screen existed shows "—", and one that arrived from another device shows when it arrived) and **Size**. A picture shows a small copy of itself and its description. An **Extra copy** is "A second copy that syncing kept so no text was lost." (section 13). With nothing in the trash it says "Nothing regretted. Yet." and "The trash is empty."

Your notes (the post-its) are not here: "Notes you moved to the trash are on the Procrastinote page, under “In the trash”." They are deleted for good there, and differently: from every device (section 35).

**View** shows what is in the trash: the text (or the picture), and, for a text, its **Earlier versions** on this device.

**Restore** puts it back, and says where, with a link, **Open it**:

- A scene or sketchpad goes back after the scene that was before it, if this device moved it to the trash and that scene is still there ("Restored “The Storm” to its place in “Chapter 2”."); else to the end of its old chapter; else to the end of the book. A scene moved to the trash on another device goes to the end of the book. The scenes of a trashed chapter come back one by one.
- A story bible entry goes back to the story bible.
- A picture goes back to the pictures, and every place that showed it shows it again. Its description is the one this device remembers, or none, and it is not made the cover again.
- An extra copy comes back as a new scene at the end of the book, or as a new entry.
- A board of Rule the World (section 55) is one row, for example "Board: Magic, 12 cards"; its cards are not listed one by one. It comes back with its areas, its cards and their lines, lines to other boards included: "Restored the board “Magic” with its 12 cards."
- A card trashed on its own is a row of its own (**Kind**: **Card**). It goes back to its board: "Restored “Devourers” to the board “Magic”." If that board is in the trash or gone, it goes to the first board, in free space, and the screen says so: "Restored “Devourers” to the board “Places”. Its own board is in the trash." (or "Its own board is gone."). With no board at all, a board named "Restored cards" is made: "Restored “Devourers” to a new board, “Restored cards”. Its own board is gone."

Restoring never writes over the book. If the book already has that scene with other text, the copy from the trash comes back as a new scene at the end of the book. If the text is the same, only the trash copy goes, and the screen says "“The Storm” is already in the book."

**Delete for good** asks first, for example "Delete “The Storm” for good? This cannot be undone. Its earlier versions are deleted too." (for a board, "Delete the board “Magic” and its 12 cards for good? This cannot be undone.") (for a picture, "Delete this picture for good? This cannot be undone."). **Empty the trash** deletes everything in it for good, after asking "Delete all 3 items in the trash for good? This cannot be undone." These are the only things in Inkcomplete that cannot be undone. They reach only what is in the trash: never the book, a note or another book. After it, the screen says, for example, "Deleted “The Storm” for good." or "Deleted 3 items for good."

**What "for good" means.**

- **On this device**, the text is gone, with its earlier versions.
- **In your storage**, the file is removed from the book's `trash` folder at the next sync. Google Drive and OneDrive keep deleted files in their own bin for a while, and the screen says so under **Empty the trash** for a book kept there. A bucket with versioning keeps old versions. Inkcomplete does not use either.
- **On your other devices**, a picture deleted for good goes from their trash too. A scene, sketchpad or entry goes from their trash, but each other device keeps its text in its own history, so that a file removed from the storage by mistake never takes your words with it. It is listed there under **Removed from the trash on another device**: "Another device deleted these for good. This device kept their text." Each has **View**, **Restore as new** and **Delete for good**. To remove a text from every device, delete it for good here on each device; **Clear history** in Settings leaves these texts alone (section 41).

Something another device restored is back in the book, so it is not listed here; its old text is in that scene's **History**.

**Pictures in the trash count** toward the book's 150 MB of pictures (section 39). Empty the trash, or delete pictures there for good, to make room.

If something goes wrong partway, the screen says "Something went wrong. What is still listed here is still in the trash."

A few rare cases can bring something back after you deleted it for good or emptied the trash, mostly while a device runs an older version of Inkcomplete. Nothing is lost when that happens; section 31 lists them.

## 43. Find and replace

*Find the word you used forty times.*

In a novel, choose **Find and replace** in the binder, under the story bible, or press **Ctrl+Shift+F** (⌘⇧F on a Mac) anywhere in the book. It is the key that types F, wherever your keyboard has it; on a keyboard that types no Latin F (Greek or Cyrillic, for example), use **Find and replace** in the binder. It does nothing while a window, such as a question, is open over the book. Your browser's own **Ctrl+F** is left alone. In Firefox on a Mac, ⌘⇧F is also the browser's full-screen key: while a novel is open, Inkcomplete takes it for **Find and replace**, so use Firefox's **View** menu for full screen. A screenplay has no **Find and replace**.

1. Type what to look for under **Find**, and the new words under **Replace with** (leave it empty to remove what you find).
2. Tick **Match case** to find only the same capital letters, and **Whole words only** to skip the word inside longer words.
3. **What is searched.** The text of every scene, always. Tick **Sketchpads too** and **Sideworld (story bible) too** to search those as well. Titles, synopses and the rest of the scene card, a picture's description and caption, the storyline board, your notes (the post-its), the trash and other books are never searched. If you opened the page from a scene, sketchpad or entry, **Look in** offers **The whole book** and **This scene** (or **This sketchpad**, **This entry**).
4. Choose **Find**. The page says, for example, "3 matches in 3 scenes." or "Nothing found.", and lists the matches scene by scene, in book order, with the words around each and the match marked. At most 5,000 matches are listed ("Showing the first 5,000 of …"); **Replace all** still replaces every one.

If the search fails, the page says "Could not search the book. Try again."

**Open** beside a scene or a match opens the scene with the match selected. When you come back to **Find and replace** in the same book, the page shows your last words and ticks again and finds them afresh, until you reload the page or close the tab.

**Replace** beside a match replaces that one; **Replace in this scene** replaces every match in that scene. **Replace all…** asks first, for example "Replace 12 matches of “Mara” with “Marta” in 5 scenes? Each scene’s text is kept as a version first, and you can undo the whole replace afterwards." Its counts leave out scenes with an unsettled conflict, and it says how many those are: "1 scene with an unsettled conflict will be left alone." If notes are on words the replace changes, it says how many: they stay in the book and say the words have changed (section 35). Choose **Replace all**, or **Cancel**, which is selected first.

After a replace, the page says, for example, "Replaced 12 matches in 5 scenes.", with **Undo this replace**, and finds again by itself. If you change the words in **Find** or the ticks meanwhile, the buttons wait: "Press Find again to replace with these settings."

**Undo.** Every scene a replace changes keeps its text in **History** first ("Before find and replace", section 41), so any scene can be put back from there. **Undo this replace** puts back the whole replace at once, and **Earlier replaces on this device**, at the foot of the page, keeps the last 5 replaces with **Undo this replace** on each; older ones are not kept there, only in each scene's History. An undo leaves alone any scene you have changed since, and says so ("1 scene was left alone because you changed it since.").

**What a replace does to the text.**

- It replaces your words exactly as you typed them, in the paragraphs where they were found. It never matches across two paragraphs, and never changes a picture.
- A paragraph it changes is written again in the editor's usual form. On screen nothing looks different, but in the file in your storage, `_word_` becomes `*word*`, and lines of one paragraph are joined into one line. Links, code and HTML typed into the text are plain text to Inkcomplete, so their words are found and replaced too.
- A scene that changed between **Find** and the replace is left alone, and so is a scene waiting on **Needs your attention** ("This scene has an unsettled conflict, so a replace leaves it alone."). The page says how many were left alone.
- Replacing words with the same words changes nothing: "Nothing was changed, because the replacement is the same as the text found."
- Your latest typing is saved first. A replace is refused while the book is open in another tab: "This book is open in another tab. Close it there to replace text here."
- If this device has no room to keep a scene's text as a version first, the replace stops there and changes nothing after it, and the page says so: "Replaced in 2 of 5 scenes. It stopped at “The ferry”, because this device has no room to keep the old text first. Nothing after it was changed." If it stops for another reason, it says "Replaced in 2 of 5 scenes. Then something went wrong, so nothing after that was changed."

A replace is an ordinary change: it reaches your other devices when the book syncs.

## 44. Book details

*What goes on the title page.*

In a novel, choose **Book details** in the binder, under the story bible. The page says: "What goes on the title page and into the e-book’s details. Saved in the book as you type." There is no Save button.

![Book details, with the title, author, language and copyright notice of an invented novel](screenshots/book-details.png)

- **Title.** The book's name. Changing it here renames the book everywhere. It cannot be empty: "Give the book a title first."
- **Subtitle** and **Author.** If this device remembers an author from a Word export (section 37) and **Author** is empty, the page says, for example, "This device remembers “Elin Harrow” from the Word export." Choose **Use this name** to fill it in.
- **Language.** "Used for hyphenation and by e-readers and screen readers." Choose one of the 14 languages in the list, or **Other…** and type a **Language code** ("A code such as pt-BR or is."). A code that is not one says "This does not look like a language code. Use one such as en-GB or sv." With **Not chosen**, the e-book and the printed book use your browser's language.
- **Copyright notice.** While it is empty, **Use the usual wording** fills in "© 2026 Elin Harrow. All rights reserved." with this year and your author name. You can change the words.
- **Dedication.**
- **About the author**, with its **Heading** (if you leave it empty, the heading is "About the author").
- **Publisher.**
- **ISBN.** "Optional. If you have one, type it with or without hyphens." A number that cannot be an ISBN says "This does not look like an ISBN. Check the digits."

If a field cannot be saved, the page says "Could not save the book details. Try again."

The details are part of the book: they are in a zip and in your storage, and reach your other devices when the book syncs. A screenplay has no **Book details**.

## 45. Make an e-book

*An EPUB file for e-readers and shops.*

1. In the binder, choose **Export (save a copy)**, then **E-book (.epub)**.
2. The window **Export as an e-book** opens. It says: "For e-readers, phones and e-book shops. The reader chooses the typeface and size. Sketchpads, notes, the story bible and the trash are left out."
3. Under **What to export**, keep **The whole book**, or choose one part (a top-level chapter, act or part), for example to send a sample.
4. Tick **Include scene titles** if you want them as headings. If the book has a cover, **Include the cover** is ticked.
5. Look at the list **Before you publish** (see below), then choose **Export**.

![Export as an e-book, with the list Before you publish](screenshots/ebook.png)

The page then says, for example, "Exported 84,210 words to The Lighthouse Keeper's Daughter.epub." If the export fails, it says "Could not export the e-book."

**Before you publish** shows what the e-book has and what it lacks:

- "Author: Elin Harrow", or "No author yet."
- "Language: English (United Kingdom)", or, for example, "No language chosen. This export will say English (United States)."
- "Copyright notice", or "No copyright notice yet."
- "Cover", or "No cover yet. Choose one with the cover button in the left column."
- If you marked pictures as decoration only (section 39), for example "1 picture is marked as decoration only. A screen reader will skip it."

**Open Book details** takes you to section 44 to fill in what is missing. Nothing stops you exporting without it.

If some pictures are not on this device yet, or are missing from the book, Inkcomplete asks first and says how many will be left out; choose **Export anyway** or **Cancel**.

**What is in the e-book.** A title page always. A copyright page when there is a copyright notice or an ISBN. The dedication, if any. A table of contents, always. Your chapters and scenes, with their pictures. The page about the author, if any. The e-book holds no typefaces of its own: the reader's device chooses. A valid ISBN is written into the e-book's details.

**Kindle.** The window says: "Amazon Kindle accepts EPUB files when you upload a book for sale. To read it on your own Kindle, use Send to Kindle."

Inkcomplete has not checked its e-books with EPUBCheck, the tool many shops use. Before you sell a book, open the file in an e-reader app and look through it.

## 46. Print your book or save it as a PDF

*A book-sized interior for a proof copy.*

1. In the binder, choose **Export (save a copy)**, then **Printed book (PDF)**.
2. The page **Printed book** opens: "A typeset interior in a real book size, for a proof copy or a print service. The PDF is made by your browser’s own print dialog; Chrome and Edge give the best result." On a small screen it adds "Printing a book works best on a computer."
3. Choose the **Book size**: 5 × 8 in, 5.25 × 8 in, 5.5 × 8.5 in (chosen unless you change it), 6 × 9 in, A5 or B-format.
4. Choose the **Typeface** (Literata, Source Serif 4 or EB Garamond) and the **Text size** (10 to 12 pt; 11 pt unless you change it).
5. Tick what you want: **Running heads (author and title at the top)** (ticked unless you change it), **Plain scene breaks**, **Table of contents** and **Include scene titles**.
6. Choose **Print or save as PDF**. In your browser's print dialog:
   1. Choose “Save as PDF” as the printer.
   2. Set margins to “Default” and turn off “Headers and footers” if your browser shows them.
   3. Keep the paper size the browser suggests.

![The Printed book page, with the book size, typeface and a preview of the first page](screenshots/print.png)

The preview "shows the page width, typeface and text size. Page breaks are made when you print." Your choices are remembered for this book on this device only.

**In this browser.** Some browsers cannot do everything. The page says so under **In this browser**, for example "This browser cannot print page numbers or running heads. Chrome and Edge can." or "This browser may not set the paper to the book’s size. Choose it yourself in the print dialog, or use Chrome or Edge."

**What else the page may say.**

- "No language is chosen in Book details, so words are divided as in English (United States)." Choose the language in **Book details** (section 44).
- If some letters are not in the typeface, it names them: they print in one of your device's own typefaces.
- "The typeface could not be loaded. Check your connection and try again."
- "There is nothing to print yet." / "Preparing the pages…" / "Could not read the book to print it. Try again."

At the foot: "This is the inside of the book. A print service also asks for a separate cover file, which Inkcomplete does not make yet."

The printed book has the title page, copyright page, dedication, contents (if ticked), your chapters, and the page about the author, with pictures. Running heads put the author on left pages and the title on right pages. **Back to the book** returns to the book. A screenplay prints from its own **PDF** item instead (section 33).

## 47. Wordict: goals and progress

*How much you wrote. And how much you didn't.*

Under the binder's links is **Wordict · progress**, with today's words under it: "120 words today", or, with a daily goal, "120 of 500 words today", and "Goal met today" once you reach it. Choose it to open the **Wordict** page: "The numbers on the writing that happened. And on the writing that didn’t." **Back to the book** returns.

![The Wordict page, with today's words, the book's target and the words written each day](screenshots/wordict.png)

**Today.** For example "320 of 500 words today.", "Streak: 4 days." (days in a row that reached today's daily goal; today counts once you reach it) and "This session: 180 words since 09:40."

**This book.** For example "84,210 of 90,000 words · 93%", or "84,210 words. No target set." With a deadline: "Deadline: 20 March 2027 · 102 days left." and "To finish on time, write about 57 words a day."

**Set goals.** Choose **Set goals…** (or **Change goals…**). In **Goals for this book**:

- **Target for the book** (words). "Leave empty for no target."
- **Deadline.** "Optional. Inkcomplete works out how many words a day would finish the book by then." It must be today or later.
- **Daily goal** (words a day). "Words added in a day, less words taken out. Counted on each device and added together once they have synced."

Choose **Save**. The goals are part of the book and reach your other devices.

![Goals for this book](screenshots/goals.png)

**Words written each day.** A chart of the last 14, 30 or 90 days (**Show**), with a sentence such as "2,140 words in the last 14 days, about 153 a day. 5 of those days reached today’s daily goal." **Show these days as a table** lists them. Before anything is counted it says "Nothing counted yet. Words you write from now on are counted here."

**Un-progress.** Six honest numbers:

- **Days since last sentence.** "Today. Carry on.", or the day of the last counted word.
- **Lore-to-story ratio.** Words in Sideworld (the story bible), and on the cards of Rule the World (section 55), against words in the book. "The map is winning." when the lore is ahead. Card words are lore, never progress.
- **Projected finish date.** For example "At this pace: May 2027." It needs a target and a week of counting ("Too early to say.").
- **Darlings killed.** "Words taken out, edit by edit, since counting began. Cutting a paragraph and pasting it elsewhere counts as a killing."
- **Procrastinote time.** Time in your notes against time in the book, on this device. "Pauses longer than a minute are left out." Time on the Rule the World tab counts as planning, like the corkboard and Plotris: neither book time nor notes time.
- **Word debt.** What the daily goal has asked for, less what you wrote. "The interest is purely emotional." **Declare bankruptcy** clears it: "Debt cleared. It counts again from today."

**The promise** shows today's promise and your excuses (section 48).

**What is counted.** From the page's own **What these numbers are**:

- Words are counted as you type in a scene on this device: words added, and words taken out.
- Pasted text counts as written.
- Not counted: sketchpads, Sideworld, imports, changes that arrive from another device, a version restored from History, find and replace, and anything Claude wrote.
- Days follow the clock of the device you typed on. Earlier days, before counting began, are unknown, not zero.
- The counts are in the book's files (the `stats` folder), and in your own storage if the book is kept there. They are never sent to Claude or to anyone else.

**Turn counting off.** In **Settings**, under **Wordict · progress**, untick **Count the words I write on this device**. "When this is off, nothing is counted on this device and the promise clock is not offered. Words already counted stay in the book’s files. Kept on this device." The Wordict page then says "This device is not counting words." with **Turn counting on in Settings**.

## 48. Promise to write

*A deal with yourself, with a clock.*

Above the text, choose **Make a promise**. The window **A promise** says: "Say how long you will write, how many words, or both. The clock runs only while you type in the book."

1. Type a **Time** in minutes (from 1 to 480), a number of **Words**, or both. "Leave either one empty."
2. Tick **Promise the same every day** if you want it to start again each day.
3. Choose **Promise**.

![The promise above the text: "You can pause in: 0:44:50 · 284 words to go", with Focus beside it](screenshots/promise.png)

**Make a promise** becomes the promise itself, for example "You can pause in: 0:44:53 · 284 words to go". The clock runs while you type. If you stop typing for a minute, it waits: "Paused at 0:44:50. It runs when you type." Words count as in Wordict (section 47). After **Promise** the cursor is back in the text: where you left it, or at the end of the text if you had not clicked in it yet.

A sketchpad has no **Make a promise** above it, and does not show a running promise: typing there does not run the clock.

When you have done it, it says "Promise kept. You may now procrastinate with a clear conscience." If you keep typing, that stays for ten seconds, and then it counts "Unpaid overtime" (from the moment the promise was kept).

**Stop early.** Choose the promise, then **Stop early…**. **Stopping early** says what is still owed and asks "An excuse, for the record?" Choose **Research**, **The cat** or **Needed a snack**, or type your own under **Or your own** and choose **Log it and stop**. Or choose **Stop without an excuse**, or **Keep writing**.

**The log.** On the Wordict page, **The promise** shows today's promise ("No promise today." when there is none), **Excuses, most used first**, and **Days that got away**, such as "4 December 2026: 12 minutes of 25 minutes. No excuse given." Each has **Add an excuse** (or **Change the excuse**) and **Remove from the log**. A standing promise you did not keep on a day says, for example, "promised 25 minutes, wrote nothing on this device"; at most the last 14 such days are added. A promise you made yourself and then typed nothing for says "wrote nothing after promising". **Stop promising** ends a standing promise. **Clear promises and excuses…** removes them all; the book and its word counts are not touched.

"Promises and excuses are kept on this device only. They are not in the book’s files or in a zip, and are never sent anywhere."

While today's promise is still running, you cannot make another. With counting turned off (section 47), **Make a promise** is not offered.

## 49. Focus mode

*Just the text.*

Above the text of a scene or sketchpad, choose **Focus**, or press **Ctrl+Alt+F** (Cmd+Option+F on a Mac). The binder, the tabs and the rest of the page go away; the text keeps its look. A bar at the foot shows your promise (section 48; not on a sketchpad), the words of this session (for example "19 words this session"), whether the book is saved, **Focus settings** and **Leave focus mode**.

![Focus mode: the text alone in the middle of the screen, and a bar at the foot with the promise clock, "6 words this session", Focus settings and Leave focus mode](screenshots/focus.png)

**Focus settings** (also in **Settings**, under **Focus mode**):

- **Use the full screen** (ticked unless you change it). Not on an iPhone.
- **Keep the line you are typing in the middle of the screen** (ticked unless you change it).
- **Fade all paragraphs but the one you are in.** In a screenplay it fades line by line.

They are kept on this device.

To leave, press **Escape**, press **Ctrl+Alt+F** again, choose **Leave focus mode**, or leave the full screen. Opening another scene or view also leaves it, and so does adding a note with **Ctrl+Alt+M** or going to one with **Ctrl+Alt+N** (section 35), so that you can see the note. Focus mode is not offered for a story bible entry.

## 50. Keyboard shortcuts

On a Mac, use ⌘ for Ctrl and Option for Alt.

| Keys | What they do | Section |
|---|---|---|
| **Ctrl+B** / **Ctrl+I** | Bold / italic | 2 |
| **Ctrl+U** | Underline | 54 |
| **Ctrl+Shift+X** | Strike through | 54 |
| **Ctrl+Shift+8** / **Ctrl+Shift+7** | Bullet list / numbered list | 54 |
| **Tab** / **Shift+Tab** | In a list: makes a sub-item / brings it back out | 54 |
| **Ctrl+Z** | Undo | 2 |
| **Ctrl+Alt+F** | Focus mode on and off | 49 |
| **Escape** | Leaves focus mode | 49 |
| **Ctrl+Shift+F** | Find and replace (in a novel) | 43 |
| **Ctrl+Alt+M** | Add a note (leaves focus mode) | 35 |
| **Ctrl+Alt+N** | Go to the note at the cursor (leaves focus mode) | 35 |
| **Tab** | Accepts a grey continuation | 20 |
| **Ctrl+Enter** | Asks for a continuation now | 20 |
| **Tab** / **Shift+Tab** | In a script: changes the line type | 32 |
| **Enter** / **Shift+Enter** | In a script: next line / line break in the same block | 32 |
| **Escape**, then **Tab** | In a script: leaves the script | 32 |
| Arrow keys / **Alt** and an arrow key | On a card of Rule the World: go to the nearest card / move the card | 60 |
| **Enter** / **Delete** | On a card of Rule the World: open its panel / move it to the trash | 60 |
| **+** / **−** / **0** | On a board of Rule the World: zoom in / zoom out / Fit | 60 |
| **Ctrl+Shift+Z** | On a board of Rule the World: redo | 55 |

## 51. Sharing a chapter or the book

In a novel you can give someone a copy of one chapter, or of the whole book, as a Word file: by email, or behind a Google Docs or OneDrive link. A shared copy is a copy of the text **as it is now**. What you write afterwards is not in it until you choose **Update the shared copy** (section 52), and an emailed copy never changes. A screenplay cannot be shared this way; export a PDF and send it yourself (section 33).

**Open the Share dialog** in one of two ways:

- In the binder, choose a chapter's **⋯** menu, then **Share this chapter…**. It is in the menu of the book's top-level chapters (or acts or parts), the ones **Export (save a copy)** offers.
- At the foot of the binder, choose **Sharing**, then **Share…** (section 52).

The dialog is called **Share “…”**, with the book's title, or the book's title and the chapter's, for example "Share “My Book - The Crossing”".

![The Share dialog in the dark look, for one chapter: What to share, How to share with By email, As a Google Docs link (chosen, with Anyone with the link can View or Comment, and the line that comments stay in the Google Doc) and As a OneDrive link, the warning that anyone who has the link can open this copy without signing in, Include scene titles, Include open notes (ticked), the paper size, what is left out, the line that this shares a copy of the text as it is now, and Share and Cancel](screenshots/share-dialog.png)

- **What to share**: **The whole book**, or one chapter.
- **How to share**:
  - **By email**, with "A copy sent by email cannot be taken back." under it.
  - **As a Google Docs link**. Under it, **Anyone with the link can**: **View** or **Comment**, and "Comments stay in the Google Doc. Inkcomplete does not bring them back."
  - **As a OneDrive link**, with "Anyone with the link can view."
  - A copy of Inkcomplete that has no Google or Microsoft sign-in set up says, for example, "Google Docs links are not set up on this copy of Inkcomplete." and the choice cannot be picked.
- Choosing **As a Google Docs link** (or passing over it with the arrow keys) loads Google's sign-in code, so that its window can open when you press **Share**; nothing else is sent before that (section 31).
- As soon as you choose a link, and before you can press **Share**, the dialog says: **"Anyone who has the link can open this copy without signing in, and can pass the link on."**
- **Include scene titles**, **Include the cover** (for the whole book, when it has a cover), **Include open notes** ("Open notes on the text become Word comments in the margin, with their replies. Resolved notes are left out.") and **Paper size** (**A4** or **US Letter**), as in the Word export (section 37).
- Under them it says what is left out: "Sketchpads, notes, the story bible and the trash are left out." (with the notes ticked, "Sketchpads, the story bible and the trash are left out. Open notes are included as comments."), and "This shares a copy of the text as it is now. Changes you make later are not sent until you choose “Update the shared copy”." (by email: "… Changes you make later are not in it.").

**Nothing in the dialog is remembered.** Each time it opens, **By email** is chosen, **View** is chosen, **Include open notes** and **Include scene titles** are off, the paper is A4 and the cover is in. So a link is never made, and your notes never go out, unless you choose so that time.

Choose **Share**. While the copy is made it says "Making the Word copy…". **Cancel**, or closing the dialog before the copy has been uploaded, shares nothing. Once it says "Making the link…", closing the dialog no longer stops it: the link is made, and the copy is listed on the Sharing page as shared, where you can stop it (section 52).

**What the copy holds.** It is the same Word file the Word export makes (section 37): the chapter or the book, with its pictures, the cover if chosen, and the author from the Word export on this device or else from **Book details**. Your open notes go in as comments only when **Include open notes** is ticked; the done screen and the Sharing page then say "Includes your open notes". Sketchpads, the story bible, the trash, the scene cards and the storyline board never go in. If a picture is not on this device yet, the copy is made without it, and the dialog says so.

### By email

Inkcomplete sends nothing over the network for an email: the file goes to your device or its share menu, and you send it.

- **Where your device's share menu can take the file** (on many phones and tablets), the dialog says "The copy is ready." Choose **Send it…** and pick your mail app (or any other) in the menu. If you close the menu, you are back at **Send it…**. When the menu says it went, the dialog says "Shared “…”." Choose **Done**.
- **Elsewhere** (on a computer, usually), the file is downloaded at once and the dialog **Send it by email** says: "Your browser cannot attach the file to an email by itself. The file “…” has been downloaded. Choose “Write the email”, then attach the file to it yourself." **Write the email** opens your mail program with the title as the subject and one sentence: "I am sending you “…” as a Word document. It is attached to this email." Your text is never put in the email itself. **Download again** downloads the file again.

Either way the copy is listed on the Sharing page as **Email** or **Your device’s share menu**, with "A copy sent by email cannot be taken back." The list says that a copy was handed over; it cannot know whether you sent it.

### As a Google Docs link

Choose **As a Google Docs link**, **View** or **Comment**, and **Share**. If you are not signed in to Google in this tab, Google's sign-in window opens, asking for the same two permissions as keeping a book in Google Drive (section 9). The book itself does not have to be kept in Google Drive; if it is, the copy goes to the same account.

The dialog says "Uploading to your Google Drive…", then "Making the link…". Google turns the Word file into a Google Doc. Then **Shared as a Google Doc**:

![Shared as a Google Doc: the Link field with a docs.google.com address, Copy link and Open, the lines that anyone who has this link can view and comment on this copy and that comments stay in the Google Doc, Includes your open notes, that this shares a copy of the text as it is now, and that it is kept in your Google Drive in Inkcomplete › Shared copies, with Done and See everything you have shared](screenshots/share-google-docs.png)

- **Link**, with **Copy link** ("Copied.") and **Open** (a new tab). If the browser will not copy it, the link is selected for you: "The link could not be copied for you. It is selected: copy it yourself."
- "Anyone who has this link can view this copy." or "Anyone who has this link can view and comment on this copy."
- "It is kept in your Google Drive, in Inkcomplete › Shared copies."
- **Done**, and **See everything you have shared**, which opens the Sharing page.

Send the link to whoever should read the copy. Anyone who has it can open the copy, also people you did not send it to.

Before uploading, Inkcomplete asks Google how large a file it will turn into a Google Doc. If the copy is larger, it says "This copy is too large for Google Docs. Share one chapter at a time, or share by email." and uploads nothing.

### As a OneDrive link

Choose **As a OneDrive link** and **Share**. If you are not signed in to Microsoft in this tab, Microsoft's sign-in window opens. The dialog says "Uploading to your OneDrive…", then "Making the link…".

Inkcomplete keeps to its own folder in your OneDrive, as for your books (section 9), and asks Microsoft once, with that access, for a link anyone can view. Microsoft may or may not make one:

- **If Microsoft makes the link**, the dialog says **Shared as a OneDrive link**, with the link, **Copy link** and **Open** as for Google Docs, "Anyone who has this link can view this copy." and "It is kept in your OneDrive, in Inkcomplete’s own folder in Apps, in Shared copies." A OneDrive link is always view only.
- **If Microsoft does not**, the dialog says **The copy is in your OneDrive**: "Microsoft does not let Inkcomplete make a sharing link with the access it has, and Inkcomplete will not ask for access to all your files. Open the copy in OneDrive and choose Share there." and "Inkcomplete cannot see or remove a link you make in OneDrive. If you make one, remove it there." **Open in OneDrive** opens the copy in OneDrive in a new tab (or OneDrive's start page, if Inkcomplete has no address for the copy). Nothing is shared until you share it there yourself.

![The copy is in your OneDrive: the sentences that Microsoft does not let Inkcomplete make a sharing link with the access it has, and that Inkcomplete cannot see or remove a link you make in OneDrive, where the copy is kept, and Open in OneDrive and Done](screenshots/share-onedrive.png)

Which of the two you get has not yet been tried with real Microsoft accounts, and it may differ between a personal account and a work or school one (section 31).

In OneDrive, each copy is in a folder of its own inside **Shared copies**, named with twelve letters and digits (for example `k3f9x0a1b2c4`), in Inkcomplete's folder in **Apps**. Leave those folders as they are: the name is how Inkcomplete knows the copy is the one it made.

### When something goes wrong

- "Google did not allow a link that anyone can open. If this is a work or school account, your organisation may have turned such links off. The copy is in your Drive, not shared." (or the same for Microsoft and your OneDrive). Your organisation does not allow such links.
- "Your Google Drive is full." or "Your OneDrive is full."
- **The link may have been made**: "The copy is in your Google Drive, but the connection was lost before Google said whether the link was made. Treat the link as working: anyone who has it may be able to open this copy." The copy is on the Sharing page as shared, so that you can stop it.
- "You seem to be offline. Try again when you are back online."
- A copy that could not be added to the book's list gets no link: "This copy could not be added to the list of what you have shared from this book, so no link was made."

Section 30 has more.

## 52. Shared copies

Choose **Sharing** at the foot of the binder, under **Import a manuscript** (in a novel). The page **Shared copies** says: "Everything you have shared from this book. This list is saved in the book, so it is the same on all your devices." **Share…** opens the Share dialog (section 51). With nothing shared yet it says "You have not shared anything from this book yet."

![The Shared copies page in the dark look, with four entries: a chapter sent by email; the whole book as a copy in OneDrive to share there, with Open in OneDrive, Update the shared copy and Delete the copy; a chapter on Google Docs with Link removed · copy deleted and Remove from this list; and a chapter on Google Docs that anyone with the link can view and comment on, with its open notes, its link, Link active, and Copy link, Open, Update the shared copy, Change to View and Stop sharing](screenshots/sharing.png)

The newest is first. Each entry says:

- what it is: **The whole book**, or **Chapter: …** with the chapter's title as it is now;
- **Where:** **Google Docs**, **OneDrive**, **Email** or **Your device’s share menu**;
- for a working link, **Anyone with the link can:** **View** or **View and comment**;
- "Includes your open notes", if they went in;
- **Shared:** and, for a link, **Last updated:** with the date of the last update of the copy;
- for a working link, the **Link** itself;
- its state: **Link active**, **Link removed**, **Link removed · copy deleted**, or, for a OneDrive copy Inkcomplete could not make a link for, **Copy in OneDrive · share it there** with "If you made a link in OneDrive, remove it there." (and **Copy deleted** once it is deleted);
- where the copy is kept, or, for an email, "A copy sent by email cannot be taken back."

If the list holds a link that does not look like one Google or Microsoft makes (it was changed outside Inkcomplete), the entry says "Link: not available" and does not open it.

**Opening this page asks Google and Microsoft nothing.** Only a button on an entry does, when you press it; if you need to sign in, the sign-in window opens then. While one button of an entry works, its other buttons wait, and the entry says what is happening.

**The buttons.** An entry shows only those that apply.

- **Copy link** and **Open**, for a working link.
- **Open in OneDrive**, for a OneDrive copy Inkcomplete could not make a link for. It opens OneDrive's start page, not the copy itself: go to **Apps**, Inkcomplete's folder, **Shared copies** (section 31).
- **Update the shared copy** makes the Word copy again, from the text as it is now, with the choices you made when you shared it (notes included, if you ticked them then), and puts it in place of the old one. It says "Updated the shared copy of “…”. The link is the same." or, with notes, "Updated the shared copy of “…”, with your open notes as they are now. The link is the same." For a OneDrive copy without a link of Inkcomplete's, "Updated the copy of “…” in your OneDrive." If Google cannot replace a Google Doc in place, Inkcomplete makes a new copy, gives it a link, and removes the old link and copy: "Updated “…”, but Google had to make a new copy, so the link has changed. Send the new link to anyone who should still read it. The old link no longer works." If the link was changed in Google Docs (made **Editor**, for example) and Google would need a new copy, Inkcomplete leaves it alone: "This copy’s link was changed in Google Docs, so Inkcomplete did not update it. Check its sharing there." If the copy has no link any more: "This copy is not shared by a link any more, so nothing was changed." If the chapter has gone from the book: "This chapter is no longer in the book, so the shared copy cannot be updated."
- **Change to View** or **Change to Comment**, for a Google Docs link. It says, for example, "Anyone who has this link can view this copy." If Google's answer is lost, the entry says it cannot tell which applies, and offers both.
- **Stop sharing**, for a working link (and for a copy Google or Microsoft says still has one, see **Delete the copy**). It asks **Stop sharing “…”?**: "The link will stop working for everyone. Anyone who has already opened or downloaded the copy may still have it." Tick **Also delete the shared copy from your Google Drive** (or **… from your OneDrive**) to delete the copy too. **Cancel** is chosen at first. Choose **Stop sharing**: the entry says "Removing the link…", then "Stopped sharing “…”. The link no longer works." and, with the box ticked, "The copy was moved to your Google Drive trash." (or "… to your OneDrive recycle bin."). If the link could not be removed, it says "The link could not be removed, so it still works. Try again.", and the copy is not deleted.
- **Delete the copy**, only for a copy whose link is already removed, or a OneDrive copy Inkcomplete never made a link for. It asks **Delete the shared copy of “…”?**: "The copy will be moved to your Google Drive trash." (or "… to your OneDrive recycle bin."), and for a OneDrive copy without a link of Inkcomplete's also "If you made a link in OneDrive, it stops working when the copy is deleted." (what Microsoft is expected to do; not yet tried with a real account). A copy whose link still works is never deleted: stop sharing first. If Google or Microsoft says a link to it still works (it was shared again in Google Docs or OneDrive, say), Inkcomplete says "The link to this copy still works, so the copy was not deleted. Stop sharing it first.", and the entry says **Link active** and offers **Stop sharing** instead of **Delete the copy** and **Remove from this list**.
- **Remove from this list**, for an entry with no working link: an email, a stopped link, a deleted copy. It takes the entry off the list on all your devices and changes nothing else. It is not offered for a link that works, nor for a OneDrive copy that still exists without a link of Inkcomplete's (you may have shared it yourself).

![The question Stop sharing “…”?, saying that the link will stop working for everyone and that anyone who has already opened or downloaded the copy may still have it, with Also delete the shared copy from your Google Drive ticked, and Stop sharing and Cancel](screenshots/stop-sharing.png)

**A copy that cannot be found.** If **Stop sharing** or **Delete the copy** says "Inkcomplete cannot find this shared copy in the Google Drive you are signed in to. It may have been deleted there, or shared from another account." (or the same for OneDrive), nothing was changed and the entry does not say stopped. You may be signed in to another account than the one you shared from (a tab has one Google and one Microsoft sign-in); sign in to the right one and try again. If the copy is truly gone, the entry now offers **Remove from this list**, which asks first: **Remove from this list?** "Inkcomplete could not find this copy, so it could not check whether the link still works. If it does, removing it here does not stop it." After a reload, press **Stop sharing** again to get the offer back.

### What Stop sharing can and cannot do

**It can** remove the link that anyone could open, the one Inkcomplete made, at Google or Microsoft. The entry says it is stopped only once Google or Microsoft has answered that the link is gone. With the box ticked, it then moves the copy to your Google Drive trash or OneDrive recycle bin.

**It cannot**:

- take back a copy someone has already opened, downloaded, printed or copied (a reader of a Google Doc can make their own copy), or an email you already sent;
- remove access you gave another way: people you added by name in Google Drive or OneDrive, a link you made yourself in OneDrive on a copy Inkcomplete left there without one, or a folder you shared that holds the copy. If you shared such a folder, people it is shared with can still open what is in it: check **Manage access** on the folder in Google Drive or OneDrive. A Google Doc in a folder that is itself shared with anyone who has the link cannot be stopped from Inkcomplete at all: **Stop sharing** does not say it stopped while the folder's link opens the copy. In OneDrive it is the other way round: **Stop sharing** removes the copy's own link and says the link no longer works, even while a folder you shared with a link still opens the copy. Stop sharing that folder in OneDrive. A folder shared with named people does not prevent stopping the link, but those people keep their access;
- act without a sign-in to the account that holds the copy;
- know about a change another device made that has not synced yet;
- remove what Google's or Microsoft's own bin still holds.

Deleting the book, clearing the browser's data or restoring an old zip stops nothing. The copies and their links stay in your own Google Drive or OneDrive, in **Shared copies**, where you can always find them and stop sharing them yourself.

### Where the list is kept

The list is part of the book, in a folder called `shares` (section 7): in your browser, in your own storage when the book is kept there, and so on your other devices once they sync, and in a zip export, links included (the export says so). It holds what was shared, when, how, and the link, never a sign-in or your text. Another device shows a change once both have synced; click into its window to make it look.

**Deleting a book with working links.** On the home screen, the question before deleting a book adds, when the book has links that still work, for example: "This book has 1 shared link that still works. Deleting the book does not remove it. To remove it first, choose Cancel, open the book and choose Sharing." It is there as soon as the question opens, and **Cancel** is chosen at first, so pressing Enter keeps the book. If the list could not be read, the question says instead: "Inkcomplete could not check whether this book has shared links that still work. If it has any, deleting the book does not remove them." Deleting the book deletes its list too: a link you did not stop first can then be stopped only in Google Drive or OneDrive.

## 53. Plotris, the game

*The board comes loose.*

Plotris (the storyline board, section 26) hides a small game. It is original to Inkcomplete: its pieces, rules and look were made for it, and it copies no other game.

**Opening it.** On the storyline board, double-click (on a phone or tablet, double-tap) the word **Plotris** in the heading **Plotris · storylines**. Or, with the cursor anywhere on the board but not in a text field, type the letters `p l o t r i s` one after the other within 3 seconds. It works in novels and screenplays. The window **Plotris, the game** opens on a start screen: "Scene cards are falling. Fill a row to tie up a plot line.", the keys, and **Start**. Nothing falls until you choose **Start**.

**Playing.** Clusters of scene cards fall into a grid of plot lines, 8 squares wide and 14 high. There are eight pieces, of one to five cards. A full row is a plot line tied up: it clears, and the rows above it move down. **Next** shows the piece that comes after this one. The cards fall faster every 5 lines tied up.

![Plotris, the game, over the storyline board: a few scene cards stacked at the foot of the board, Next with the piece to come, "Words: 54" and "Lines tied up: 0", and the Left, Rotate, Right, Down, Drop and Pause buttons under the board](screenshots/plotris-game.png)

The keys (also listed on the start screen and while paused):

- **Left and Right arrows**: move;
- **Up arrow**: turn;
- **Down arrow**: drop faster while held;
- **Space**: drop;
- **P**: pause or go on;
- **Escape**: close.

Under the board are buttons for a phone or tablet, which work with a mouse too: **Left**, **Rotate**, **Right**, **Down**, **Drop** and **Pause**. While paused, choose **Resume** (on the board, or the **Pause** button, which then reads **Resume**) or press **P** to go on. The game pauses itself when you switch to another tab or window.

**Words.** The score is counted in words: 100 words for a plot line tied up, 400 for two at once, 900 for three, and 1 word for each row a piece falls when you drop it with **Space**. The side of the board shows, for example, "Words: 1,200" and "Lines tied up: 12".

**The end.** When a new piece has no room, the game ends: "The plot got away from you. 1,200 words." The cursor is on that sentence, so a key still pressed from the last drop does nothing; choose **Play again** or **Back to the storylines** (Tab reaches them).

**Loose ends.** If promises got away from you in the last seven days (section 48), the game starts with up to three rows of loose ends at the bottom of the board, each with two gaps. It then says "Loose ends from this week are already on the board."

**Time in the game.** While a promise of time is open today (section 48), the time you spend playing (not while paused, or while the page is hidden) is added to it: "Time in here is added to today’s promise." The promise then reads, for example, "You can pause in: 0:24:12 (Plotris: +4:12)". The time counts as game time on the Wordict page, not as time in Plotris. With no promise open, or a promise of words only, the game says nothing about it.

**What it keeps.** Only your best score, on this device: "Best on this device: 1,200 words". It is kept in your browser's local storage, never in the book, never synced and never sent anywhere. The game changes nothing in your book.

## 54. Lists, strike-through and underline

Above the text of a scene, a sketchpad or a story bible entry, after **Aa**, is a group of six buttons called **Text formatting**:

| Button | Shortcut | What it does |
|---|---|---|
| **Bold (Ctrl+B)** | **Ctrl+B** | Bold |
| **Italic (Ctrl+I)** | **Ctrl+I** | Italic |
| **Underline (Ctrl+U)** | **Ctrl+U** | Underline |
| **Strike through (Ctrl+Shift+X)** | **Ctrl+Shift+X** | Strikes a line through the words |
| **Bullet list (Ctrl+Shift+8)** | **Ctrl+Shift+8** | Makes a list with a dot before each item |
| **Numbered list (Ctrl+Shift+7)** | **Ctrl+Shift+7** | Makes a list numbered 1, 2, 3 |

On a Mac the buttons say **Cmd** and the shortcuts use ⌘. A screenplay has none of them.

Each button shows whether the text at the cursor has that format: it looks pressed, and a screen reader says so. In a numbered list inside a bullet item, only **Numbered list** is pressed. A click on a button does the same as its shortcut, and the cursor and your selection stay in the text. A button is greyed out when it cannot act, for example the list buttons while only a picture is chosen. If a shortcut does nothing on your keyboard (on some layouts the digits need Shift already), use the button.

**Strike-through and underline.** Select the words and choose the button, or press the shortcut, as for bold. Choose it again to take the format off. **Ctrl+Shift+S** also strikes through, and typing `~~words~~` strikes them, as typing `**words**` makes them bold.

**Make a list.** Choose **Bullet list** or **Numbered list** on a line, or on several lines you have selected: each line becomes an item. Choose the same button again to turn the items back into paragraphs; choose the other list button to change the kind of list. Typing a dash and a space does not start a list: use the button. Typing `1. ` does not start one either.

**In a list.**

- **Enter** makes the next item. **Enter** on an empty item leaves the list (or, in a sub-item, brings it out one level). **Shift+Enter** does what **Enter** does.
- **Tab** makes the item a sub-item of the one above it; **Shift+Tab** brings it back out. They work on several selected items too.
- A list has at most three levels. On the third level, or on a list's first item, **Tab** does nothing.
- Inside a list, **Tab** and **Shift+Tab** stay in the text and never move you to the next button or field. To move on with **Tab**, put the cursor in a paragraph outside the list first.
- **Backspace** at the start of an item brings it out one level. In a paragraph straight after a list, **Backspace** at its start joins the paragraph to the last item.
- **Delete** at the end of an item that has sub-items joins the first sub-item's words on to the item. **Delete** and **Backspace** never move words past each other.
- A numbered list always counts from 1.

**Two lists next to each other.** Two lists of the same kind, one after the other, stay two lists, even when you delete the paragraph between them: a second numbered list starts again at 1. A numbered list you start on the line right under a numbered list continues it; to start a new list at 1, leave a paragraph between them. Inside an item, a sub-list joins a sub-list of the same kind next to it.

**Pasting.** Lists, struck and underlined text you paste from a web page or Word keep their formatting. A pasted list deeper than three levels is brought up to the third level, with no words lost, and a pasted numbered list counts from 1. A pasted list item that holds two paragraphs shows the second paragraph as a sub-item. Plain text is pasted as paragraphs: a line starting `1.` or `- ` stays a paragraph.

**Elsewhere in Inkcomplete.** Find and replace finds words inside items, but never a match that runs from one item into the next. The word count counts the words of each item; the numbers and dots of a list are not counted. History shows lists, struck and underlined text, and **Show what changed since then** compares words, so a change of format alone shows no difference. Notes stick to words in items. **Insert picture** with the cursor in a list puts the picture after the whole list. In focus mode the whole list the cursor is in stays bright. Continue (section 20) does not offer a sentence while the scene ends in a list. What is sent to Claude is the text as it is stored (below).

**How a list is stored.** The scene's file stays plain text. A list starts with a line `<!-- list -->`, and each item is its own paragraph, with a blank line between items; a sub-item is indented four spaces:

```
<!-- list -->

- Aldar

    - his hammer

- Brea
```

A numbered item is written `1. ` (then `2. `, and so on). A line `<!-- end list -->` is added only where the next paragraph would otherwise read as one more item. Struck words are written `~~words~~` and underlined ones `<u>words</u>`. Text you wrote before this version that already held `~~words~~` or `<u>words</u>` now shows struck or underlined; its file does not change. If you wanted to see the tildes, select the words and choose **Strike through** to take the format off. The screen **Needs your attention** (section 12) shows a list in this stored form, as `- ` lines.

**On a device not yet updated.** An older version of Inkcomplete shows a list as paragraphs starting `- ` or `1. ` under a line `<!-- list -->`, and struck or underlined words with their `~~` or `<u>` marks. It keeps them as they are, so the list is still a list when the scene comes back to an updated device. Update every device you write on (reload the page once) to see lists. If you type `~~words~~` and take the strike off, so the tildes show, and then edit that scene on a device not yet updated, the words can come back struck.

**What each export does.**

- **Word** (section 37) and shared copies (section 51): real Word lists, and each numbered list starts at 1. Struck and underlined words are struck and underlined. The paragraph after a list is not indented.
- **E-book** (section 45) and **printed book** (section 46): real lists, struck and underlined words. Two lists of the same kind that meet stay two.
- **Markdown** (section 37): a list is written as Markdown programs expect, `- item` or `1. item`, with no blank line between items and sub-items indented under their item. `~~words~~` and `<u>words</u>` stay as marks; a strike Markdown programs would not read is written `<s>words</s>`. Two lists of the same kind that meet are kept apart by a line `<!-- end list -->`, which Markdown programs do not show. An empty item is written `- &nbsp;`.
- A screenplay's exports are unchanged.

**Importing** (section 6). A Word file keeps its lists, struck and underlined words; a list item in Word that holds two paragraphs becomes two items (where a paste makes the second a sub-item). In a Markdown file, two or more item lines in a row (`-`, `*`, `+`, `1.` or `1)`) make a list; an item may wrap onto lines indented further than its dash or number. Each two to four spaces, or a tab, of indent is one level deeper, up to three levels. A numbered line is an item only when the numbers count 1, 2, 3 in order (a sub-list from 1 too): other numbers, such as years at the start of lines or a list that starts at 5, stay ordinary text with every character: `5. five` and `6. six` on two lines arrive as one paragraph, `5. five 6. six`. A single `- ` line, and items with blank lines between them, stay paragraphs. So a list of exactly one item, exported to Markdown and imported again, comes back as a paragraph starting with a dash (a list of one empty item comes back as the paragraph `-`). The exception is Inkcomplete's own stored form: a line `<!-- list -->` followed by items with blank lines between them (as in "How a list is stored" above) is read as that list, up to a line `<!-- end list -->` or the first paragraph that is not its next item. `~~words~~`, `<s>words</s>` and `<u>words</u>` become struck and underlined words. A code block or a table in a Markdown file is read as ordinary paragraphs and lists, with no word lost. In a Word file, the text around a table inside a list item may run together. A book exported to Word and imported again has two lists of the same kind that meet joined into one list, and its empty items removed; no word is lost. A plain text (.txt) file never makes a list, and keeps a line such as `<!-- list -->` as text.

**On a phone.** On a narrow phone the six buttons wrap onto a second row if there is no room, and the **Binder**, **Scene card**, **Assistant** and **History** buttons under the top bar sit two by two.

## 55. Rule the World: boards and cards

Rule the World (world building) is a board for the world your book is set in: cards you move around, group in areas and join with lines. Its tab at the top of a book, **Rule the World · world building**, sits between Plotris and Procrastinote. It works the same in a novel and a screenplay.

![Rule the World in the dark look: the board Skerry Light at 50%, with two areas, The tower and The keeper’s rules, cards in them joined by lines labelled turns, feeds, asks about and needs, the card The lamp oil selected with a tag “← brings, from The ferry · Harrowby” at its edge, the cards it does not touch dimmed, and the card's side panel open on the right](screenshots/world-board.png)

**The first time.** A book with no boards says "No world yet. The book has been waiting anyway." and "Add a board, or import a document you already have.", with **Add a board** and **Import a document…** (section 57).

**Board and Outline.** Two buttons at the top right of the tab switch between them. **Board** shows the cards where you put them; **Outline** lists the same cards (section 60). With nothing remembered, the tab opens in **Board**; on a screen narrower than 760 px it opens in **Outline**, and **Board** is still there.

**Boards.** A book can have as many boards as you like, for example one for magic, one for places and one for people.

On the **Board**, in a window at least 900 px wide, the boards are listed in a column on the left of the board, like slides, in their order. Each board is a miniature with its name under it (a long name is cut short; point at it to read it all), and the open board's miniature has a thicker outline in the accent colour. A miniature shows the whole board at a glance: areas as faint outlines, cards as small rectangles where they sit and as large as they are, Settled cards tinted like their ✓ mark and Open questions like their ? mark, and the lines between cards along the same routes as on the board. It has no words, and it is drawn from the board itself, so nothing extra is stored. The open board's miniature catches up when you drop a card. Press a miniature to open that board; **↑** and **↓** go from one miniature to the next, and **Enter** opens it. Each miniature has the board's **⋯** menu ("Menu for the board “Magic”"), **Add a board** is at the foot of the column (the list scrolls above it), and **Import a document…** is at the end of the board's toolbar.

**Hide boards**, at the top of the column, hides it: the boards are then tabs above the board, as below, with **Show boards** first in the row to bring the column back. This device remembers the choice for every book; it is not synced. When a card's side panel would leave the board narrower than 360 px, the column makes way for the tabs until the panel is closed.

In the **Outline**, in a window narrower than 900 px (on a phone, for example), or with the column hidden, the boards are listed as before: tabs above the board, each with a **⋯** menu, then **Add a board** and **Import a document…**. With more than eight boards, or in a window narrower than 760 px, the list is a select called **Board**, with the open board's menu beside it. A board's menu, on a miniature and on a tab alike, has:

- **Rename**: type the name and press **Enter**. A board with no name is called "Untitled board".
- **Move up** and **Move down**: the board's place in the list ("Moved the board “Magic” to place 2 of 4."), with **Undo**; **Ctrl+Z** undoes it too. They are greyed out on the first and the last board, and the menu's **⋯** button keeps the focus, so you can move a board several places from the keyboard. You can also drag a miniature up or down the column, or a tab along the row, with the mouse or a finger (on a touch screen, press and drag the miniature's picture: its name scrolls the column); a line shows where the board will go, and a press without a drag still opens it. While one move is being saved, another is not taken: Move up and Move down are greyed out and a drop does nothing. If the new place cannot be saved, it says "The board “Magic” could not be moved." and the order stays as it was; if the boards were reordered on another device meanwhile, it says "That could not be done: the board has changed." The order is part of the book and syncs (section 9): if two devices reorder different boards while offline, both show the same order once they have synced.
- **Merge into…**: every card of this board moves to the board you choose, into a new area named after this board, in free space. "Every card of “Magic” moves to the board you choose, into a new area named “Magic”. Lines are kept. The board “Magic” is then removed. Its own areas are not kept." (draw them again on the board you merged into if you want them; **Undo** brings the board back with its areas) It says "Merged “Magic” into “Lore”.", with **Undo**. It is greyed out when the book has only one board.
- **Mark all cards as…**: one state (below) for every card on the board, for example after an import. Greyed out on a board with no cards.
- **Move to trash**: the board goes to the trash with its cards (section 42), with **Undo**.

**Cards.** A card has a title, text, a state, a width and a place on its board.

- **Add a card** with **Card** in the board's toolbar (the card appears in the middle of what you see) or by double-clicking empty board (it appears there). A new card is called "Untitled card", and its side panel opens with the title selected, so you can type the real one.
- **State**, shown by a mark and a word, never by colour alone: **Idea** (the default, a lightbulb), **Settled** (✓) and **Open question** (?). Settled cards are the rules of your world; only they can be sent to Claude as rules (section 59).
- **Width**: **Narrow**, **Medium** (the default) or **Wide**. A card on the board is at most 240 px tall and shows the start of its text; open it to read the rest.
- **Move** a card by dragging it. **Shift+click** adds a card to the selection, and **Shift** and a drag on empty board draws a box that selects the cards in it; dragging one of several selected cards moves them together. The toolbar then says, for example, "3 cards selected".

**The side panel.** Click a card, or press **Enter** on it, to open its panel beside the board (over the board on a phone). It has the card's **Title**, **State** and **Width**, **Insert picture**, and its text, in the same editor as a story bible entry: bold, italic, underline, strike-through, lists and pictures with descriptions (sections 39 and 54). The text saves as you type, like a scene. Under it are the card's area ("Area: Places" or "Not in an area") with **Move to area…**, its **Connections** (section 56), **Ask Claude** (section 59), and **Link to…**, **Send to Sideworld…** (section 58), **Move to board…** and **Move to trash**. **History** at the foot holds the card text's earlier versions (section 41). **Close**, or **Escape**, closes the panel and puts you back on the card.

**Move to board…** puts the card on another board, in free space, and keeps its lines. New arrivals on a board (a moved, restored, merged or imported card, a new area) go to the right of everything already on it, so nothing lands on top of a card.

**Areas.** An area is a named rectangle on a board, such as "Magic" or "Maps". Choose **Area** in the toolbar, then drag on the board to draw it ("Drag on the board to draw the area. Escape stops."); a click without a drag makes one of a usual size. Name it and press **Enter**; an area with no name is "Untitled area". A card belongs to the area its middle is in (the middle of its top part, so a long card does not change area as its text grows); where areas overlap, the smallest one wins. Drag an area by its name bar to move it with its cards, and by a corner to resize it. Its **⋯** menu ("Menu for the area “Places”") renames or deletes it. Deleting an area leaves its cards where they are: "Deleted the area “Places”. Its cards stay where they are.", with **Undo**.

**Moving around.**

- Drag empty board to pan, or use two fingers on a trackpad or touch screen. The mouse wheel pans too.
- Zoom with **Ctrl** (⌘ on a Mac) and the wheel, a pinch, or the **−** and **+** buttons, from 25% to 200%. **Fit** shows the whole board, but stops at 25%: on a board wider than about four screens, **Fit** shows the middle of it at 25% and you pan for the rest.
- Each board remembers its last view (where you panned and how far you zoomed), and the book remembers whether you were in **Board** or **Outline**, on this device only. Nothing of it is synced.

**Undo.** **Ctrl+Z** (⌘Z) undoes what you did on the board during this visit: moves, new and trashed cards, areas, lines, state changes, merges, moves between boards and changes to the order of the boards. **Ctrl+Shift+Z** (⌘⇧Z) redoes it. The line under the tabs says what happened, often with an **Undo** button. An undo never writes over a newer change from another device: if a card was changed there since, it says "That could not be undone." (or "Some of that could not be undone." when part of it could). A new card can no longer be undone once you have edited its title or text: move it to the trash instead. With nothing left, it says "Nothing to undo."

**Where it is kept.** Rule the World is part of the book, in a folder called `world` beside your scenes. Each card is two files: `world/<id>.md`, its title and text, as plain text like a story bible entry; and `world/<id>.place.json`, a small file of where it sits, its width, its state, its lines and the Sideworld entry it was sent to. Each board is one file, `world/<id>.board.json`, with its name, its place in the list and its areas. All of them can be read in a text editor, without Inkcomplete. They sync with the book (section 9), go in the zip (section 7), and have their place in the trash and History. They are left out of the Word and Markdown exports, the e-book, the printed book, a screenplay's exports and shared copies.

If the tab says "1 file in this book’s world folder could not be read and is left as it is.", a file there was changed by hand or damaged; Inkcomplete leaves it alone. "1 card or board was made by a newer version of Inkcomplete and is not shown. Update the app to see it." means another device runs a newer version: reload the page. A card whose text has arrived before its board is listed under **Not on a board yet** in the Outline until the rest arrives.

## 56. Lines between cards

A line says how two cards are joined: Devourers *feeds* The Emptiness.

**Draw a line.** Hover over a card: a small round handle shows on its right edge, near the bottom. Drag from it to another card. The line runs from the side of one card to the side of the other, with an arrowhead at the far end, and the line under the tabs says "Linked “Devourers” to “The Emptiness”." The field **Label of the line** opens at once: type a word or two ("feeds", "becomes", "needs", up to 40 characters) and press **Enter**, or press **Escape** to leave it without a label. Drawing the line and labelling it are two undo steps.

**How a line runs.** Inkcomplete chooses the shape of each line by itself; there is nothing to set. When two cards face each other, side by side or one above the other, the line is straight; when they nearly do, it steps across between them, and the step flattens into the straight line as they come level. Otherwise it bends at right angles with rounded corners, leaving a side of one card and arriving square on a side of the other, with as few bends as fit. A line always meets a card clear of its rounded corners. A line never runs through either of its own cards, but it does not go around other cards in the way: it passes under them, and behind a card it can run beside another line for a while. When several lines leave or arrive at the same side of a card, they are spread along that side, each from its own point, in an order that keeps them from crossing as they leave. Move a card and its lines, and the lines that share a side with them, are drawn again as you drag, straightening once the cards are level. A line's label sits on its longest stretch, never on a corner; where two labels would cover each other or a card, one moves along its line, toward the card it starts from. Two lines in opposite directions run side by side all the way, each with its label on its own side.

**Change a line.** Double-click a line to change its label. Click it to select it: **Flip** turns it round ("The line now runs from “The Emptiness” to “Devourers”."), and **Delete**, or the **Delete** key, removes it ("Removed the line from “Devourers” to “The Emptiness”."). There is at most one line in each direction between two cards; drawing it again says "“Devourers” was already linked to “The Emptiness”, so nothing was added."

**Across boards.** **Link to…** in a card's panel opens "Link “Devourers” to…": search every card in the book by title (each is listed as "The Emptiness · Multiverse", the first 50 at a time), choose one, add a **Label (optional)** and choose **Link**. On the board, a line to a card on another board ends in a small tag at the card's edge naming the other end: "feeds → The Emptiness · Multiverse", or, for a line coming in, "← feeds, from Devourers · Magic". Activating the tag goes to that board and selects that card.

**What a selected card touches.** Select a card and the lines it has, and the cards at their other ends, stay at full strength; the rest of the board is dimmed. A dimmed card shows in full again while it has focus or the pointer is over it. The panel's **Connections** list each line as a sentence that is also a link to the other card: "feeds → The Emptiness" going out, "← becomes, from Devourers" coming in, with the board named when it is another one ("feeds → The Emptiness · Multiverse"). Each has its label field, **Flip** and **Remove**. With none, it says "No connections yet."

**Cards in the trash.** A line to a card in the trash is not shown. It comes back when the card is restored.

## 57. Import a document onto boards

**Import a document…** turns a world bible you already have into boards and cards. It reads a Word (.docx), Markdown (.md) or plain-text (.txt) file on this device; nothing is sent anywhere. Press **Choose a file**; the file's name is shown beside the button. A PDF is refused: "PDF files cannot be imported. Use a Word, Markdown or plain-text file."

![Import a document: Skerry Light notes.md chosen, and under What will be made three boards, The sea with 2 cards, The village with 3 cards and People with 1 card, each ticked, People's cards to start as Settled, and "This adds 3 boards with 6 cards. It never changes or replaces a board you already have." above Import and Cancel](screenshots/world-import.png)

**How the document becomes boards.**

- The highest level of heading that appears more than once makes the boards; the next level down makes the cards. So a document with one `#` title, a `##` heading for each chapter and `###` headings under them gives a board per chapter and a card per `###` heading. The title at the top makes nothing.
- The text under a card's heading is the card's text. Text between a board's heading and its first card becomes a card named after the board. Text before the first board heading becomes the first card of the first board.
- A deeper heading stays in the card's text as a paragraph in bold, its words only. Any other heading above the board level is kept the same way, at the start of the next card, so no heading is lost.
- With only one level of headings that repeats, you get one board, named after the single heading above them or else the file, with a card for each heading: "This document has one level of headings, so it becomes one board with a card for each heading." With no repeated headings at all, one board with one card holding the whole text: "This document has no repeated headings, so it becomes one board with one card holding all of its text."
- Titles and names are plain text of at most 200 characters; a heading of only marks such as `***` is "Untitled".

**What the text keeps.** The same readers as Import a manuscript (section 6, and section 54 for lists): bold, italic, struck-through and underlined words are kept, and so are lists, as real lists of up to three levels. In a Markdown file, two or more item lines in a row make a list; a numbered line is an item only when the numbers count 1, 2, 3, so lines starting with years stay text. A plain-text file never makes a list. A table becomes plain paragraphs (in Markdown, a paragraph for each line; in Word, one for each cell). In Markdown, the lines of a code block become plain paragraphs, exactly as typed (a `#` there never makes a heading), and the fences are left out. A break line (`***`) makes nothing. Pictures, comments, tracked changes and footnotes in a Word file are left out and counted in the preview, for example "Left out: 1 comment, 1 footnote." and "1 picture in the document is left out. Add it to a card afterwards." Add the pictures to a card by hand afterwards.

**The preview.** Before anything is made, **What will be made** lists each board with its number of cards. Each row has a tick (import it or not) and **Cards start as**: **Idea** (the default), **Settled** or **Open question**. Under it: "This adds 3 boards with 10 cards. It never changes or replaces a board you already have." Choose **Import**. The line under the tabs says "Added 3 boards with 10 cards.", and each board's cards are laid out in a grid of four across, in the document's order. Nothing is linked: draw the lines yourself (section 56). Importing only adds boards; it never changes or replaces one you have. **Mark all cards as…** in a board's menu changes a whole board's state later.

A file that holds nothing says "This file is empty."; a Word file that cannot be read says "This file is not a valid .docx document." Nothing is made either way.

## 58. Send a card to Sideworld

When a card has grown into a character or a place, **Send to Sideworld…** in its panel makes a story bible entry of it (section 24). Choose the **Kind of entry** (character, place, note or research; note unless you choose another) and **Send**. "This makes a story bible entry with the card’s title and text. It is a copy: later changes to one do not change the other." It says "“Mara” is now a story bible entry."

The card then shows **Open in Sideworld** instead, and the entry shows "Sent from Rule the World." with **Open the card**, which takes you back to the card while it is on a board. If the entry is deleted, the card offers **Send to Sideworld…** again. Sideworld itself is unchanged.

## 59. Rule the World and Claude

Nothing on a board is ever sent by opening or editing it. Claude reads your world only when you have your own key (section 17), the book's assistant is on (section 18), and one of two switches in **Settings** is on. Both are **Off** until you turn them on.

| Switch | What it sends, and when |
|---|---|
| **Check against the world’s rules** | "Sends your Settled cards from Rule the World with notes on a scene, questions about a scene, Continue from here, the whole-book check and Check the selection. Ideas and open questions are not sent. A card a Settled card has a line to is named by its title and state, never its text. Never with typo fixes." |
| **Questions about your world** | "Lets you ask Claude about a card. The card, the cards one line away and your Settled cards are sent when you ask." |

If another of your devices still runs an older version of Inkcomplete, it can turn a world switch you turned on back off when your settings sync, as Settings says under the switches: "If another of your devices still runs an older version of Inkcomplete, it may switch this back off until it updates." Update every device (reload the page) and switch it on again. It never turns one on.

**The world's rules.** With **Check against the world’s rules** on, every Settled card on a board (not in the trash) goes with notes on a scene, questions about a scene, Continue from here and the whole-book check, never with typo fixes. For each card Claude gets its board's name, its title, its text (a picture as its description only, never the picture), and its lines going out as plain sentences: "Devourers feeds The Emptiness." A card a Settled card has a line to is named by its title and state, never its text: "Devourers feeds The Emptiness (an idea, not settled)." Ideas and open questions are never sent as rules, and a line to a card in the trash is not sent. The rules go in the part of the request Claude keeps for a few minutes, so a second request soon after reads them at the cheaper cached rate. They also go with **Check the selection** (below), and there with only the text you highlighted.

**The limit.** About 12,000 tokens of rules. Over it, whole cards are left out, never part of one: boards in their order, cards on a board by title, each card whole or not at all, so tidying a board never changes which cards go. The assistant panel says once, for example, "2 settled cards did not fit and were not sent to Claude. Rule the World shows which.", and the Outline marks each one "Not sent to Claude: over the limit". The tab says what Claude would read, for example "Claude reads 23 settled cards, about 5,400 tokens", or "Claude reads 21 of 23 settled cards, about 12,000 tokens. The rest do not fit." With the switch off, it says "Claude reads nothing from your boards. To change that, switch on “Check against the world’s rules” in Settings."; with no Settled card, "Claude reads nothing yet: no card is marked Settled."

**The world note.** With the rules sent, a margin note can be of a new kind, **world**: the scene breaks a rule of the world. It names the card, "Rule: Rule 3: Only the living cast", and **Show the rule** opens that card in Rule the World. A finding of the whole-book check can name a rule the same way. The limits on automatic notes are unchanged, and it works in screenplays too. A rule that has since left its board says "This rule is no longer on a board."

**Check the selection.** With **Check against the world’s rules** on, the assistant panel has **Check the selection**, under Claude's notes and **Check this scene**. Highlight some words in a scene, then press it: Claude says whether those words break one of your Settled cards. Until you highlight some words the button is unavailable and says "Highlight some text in the scene first." (a picture or spaces alone do not count). With the switch off, the panel says instead "To check highlighted text against your world, switch on “Check against the world’s rules” in Settings." It works in prose scenes and in screenplays, but not in sketchpads, which the assistant does not read.

What it sends is exactly this: its own short instructions, your Settled cards as the rules (the same block, within the same limit, that goes with notes on a scene), and the highlighted text as plain text, one line per paragraph or list item, a picture as its description. Nothing else: not the rest of the scene, not its title, not other scenes, not your outline and not your Sideworld story bible. What goes is what is on screen when you press, saved or not. **What is sent** says it before you press, for example "Sent: the highlighted text (128 words) and 23 settled cards. The rest of the scene is not sent.", with " 2 settled cards do not fit and are not sent." added when some are over the limit. It always describes what pressing now would send, from what you have highlighted now; with nothing highlighted it says "Nothing is highlighted, so nothing would be sent." Opening it sends nothing.

The answer is either "Nothing in the highlighted text breaks a settled rule." or a list: the words that break a rule, Claude's sentence about them, "Rule: …" and **Show the rule**, which opens the card. If Claude's quoted words are not exactly in what you highlighted, a line under them says "Claude’s quote is not word for word in your text." If you highlight something else or change the highlighted words while Claude checks, or after the answer is shown, the answer stays, under the line "This is for the text you highlighted earlier." One check at a time, with **Stop**; a new check replaces the last answer. The answer is not kept: it goes when you change scene or close the panel, and switching off **Check against the world’s rules** (or the book's assistant) stops a check on its way and clears the answer; it makes no margin notes and it never changes your text. With no card marked Settled it says "No card is marked Settled yet, so there is nothing to check against." and sends nothing. More than 3,000 highlighted words are refused before anything is sent: "That is a long passage. Highlight up to 3,000 words, or use Check this scene."

Why only the highlighted text: a scene can be long, and every word sent is paid for at your own key's rate. When only one passage is in question, sending only that passage costs less and the answer comes faster. Your Settled cards go in the part of the request Claude keeps for a few minutes, the same part notes on a scene use, so checking a second passage soon after reads them at the cheaper cached rate. The trade-off, plainly: Claude sees only the words you highlighted, so it cannot know what the lines before them established. A sentence that is fine because of something said a paragraph earlier may be flagged, and one that breaks a rule only in the light of earlier lines may be missed. Highlight enough to stand on its own, or use **Check this scene** when the context matters. A contradiction with a Sideworld entry is not caught here either; **Check this scene** sends the story bible entries the scene names.

![Ask Claude in a card's panel: the card The lamp oil with its connections "feeds → The lens" and "← brings, from The ferry · Harrowby", the three ready questions, Your own question and Ask, and under them Claude's answer to What does this contradict? with Keep as a card](screenshots/world-ask.png)

**Ask Claude on a card.** With **Questions about your world** on, a card's panel has **Ask Claude**: three ready questions, **What does this contradict?**, **What is missing here?** and **What follows from this?**, and **Your own question** with **Ask**. Claude gets the card, every card one line away in either direction (on any board, in any state, each marked with its state so an idea is not taken for a rule), the lines between them, and your Settled cards within the limit above, whatever **Check against the world’s rules** says. A Settled card's line goes only when the card at its other end is sent too, named by its title and state, never its text. A card two lines away is not sent. **What is sent** lists it all by title, before or after you ask ("This card", "Cards one line away", "Settled cards"). The list is built from the cards as last saved, so a word typed in the last second may go but not yet show there. The answer streams, with **Stop**, and never changes a card. **Keep as a card** makes a new Idea card beside it with the answer, called for example "Claude on “Devourers”: What does this contradict?", linked to the card you asked about by a line labelled "about": "Kept as a card, linked to “Devourers”." One question at a time; nothing of the conversation is kept, and closing the panel stops it.

Asking about one card, then another, costs a little more than asking twice about the same card: the cached part of the request leaves out the card asked about and its neighbours, so it differs from card to card.

**What could mislead Claude.** A card title written to look like a state marker, such as "Fake (board: X; settled)", is sent as written; the card's true state is always the last one on its heading line. Only you write titles, so this matters only if you mislead Claude yourself.

## 60. Rule the World with the keyboard and a screen reader

Everything in Rule the World can be done without a mouse. What needs dragging on the board (drawing a line, the selection box, resizing an area) has a button in the side panel or the Outline.

**On the board.**

| Keys | What they do |
|---|---|
| **Tab** | Goes from card to card in reading order (top to bottom, then left to right), then to the tags of lines to other boards |
| Arrow keys, on a card | Go to the nearest card in that direction |
| **Alt** and an arrow key | Moves the card 20 px; a run of moves is one undo step |
| **Enter** or **Space** | Opens the card's side panel |
| **Escape** | In the panel: closes it and returns to the card. On a card: clears the selection |
| **Delete** (or **Backspace**) | Moves the card to the trash, with **Undo**; on a selected line, removes the line |
| Arrow keys, on the board itself | Pan |
| **+** / **−** | Zoom in / out |
| **0** | **Fit** |
| **Ctrl+Z** / **Ctrl+Shift+Z** | Undo / redo (⌘ on a Mac) |

**The Outline.** The same boards and cards, as a list: each board a section, each area a group inside it, and cards outside any area under **Not in an area**. Cards are in reading order of their place on the board. A row reads, for example, "Devourers, Settled, 1 connection"; opening it gives the same side panel as on the board. Each board is a section you can open and close, with **Add a card** and **Add an area**; an area's menu has **Rename** and **Delete area**. Tick cards with their **Select “Devourers”** boxes to act on several at once from the bar "3 cards selected": **Change state…**, **Move to area…**, **Move to board…** and **Move to trash**. Every action of the board is here as a button, so nothing needs dragging.

![The Outline of the board Skerry Light: the areas The tower and The keeper’s rules as groups, each card a row with its title, state and number of connections](screenshots/world-outline.png)

**With a screen reader.** The board is a list of cards. Each card is read with its title, state, area and number of connections, for example "The lens. Settled. In the area The tower. 2 connections." Moves, new lines, states and undos are announced in the line under the tabs ("Moved “The lens” to the area “The tower”.", "Linked “Devourers” to “The Emptiness”."). The tab's name is always read with its plain words: "Rule the World world building". The marks of the states are read as words, and the dimming of what a card does not touch is never the only way to tell: the panel's **Connections** says it in sentences.

**Moving or reduced motion.** With **Reduce motion** set on your device, panning, zooming and dimming happen at once, with no movement on screen.

# Inkcomplete user manual

This manual covers what is live today at https://inkcomplete.github.io/write/. It grows with every release. For what is coming, see [FEATURES.md](FEATURES.md).

Last updated: 5 December 2026.

## Contents

1. [Start a book](#1-start-a-book)
2. [The writing screen](#2-the-writing-screen)
3. [Chapters and scenes](#3-chapters-and-scenes)
4. [Writing](#4-writing)
5. [The scene card](#5-the-scene-card)
6. [Bring in an existing manuscript](#6-bring-in-an-existing-manuscript)
7. [Back up a book or move it to another device](#7-back-up-a-book-or-move-it-to-another-device)
8. [Where your books are kept](#8-where-your-books-are-kept)
9. [Use it offline or install it](#9-use-it-offline-or-install-it)
10. [If something looks wrong](#10-if-something-looks-wrong)

## 1. Start a book

1. Open https://inkcomplete.github.io/write/. There is nothing to sign up for.
2. Type a name under **Book title** and choose **Create book**.
3. The book opens. Add a chapter, then add a scene inside it, and start typing.

The home screen lists every book kept in this browser. Choose **All books** at the top of a book to return to it.

## 2. The writing screen

The screen has three parts.

- **Binder** (left): your book's chapters and scenes, in order.
- **Editor** (middle): the scene you are writing.
- **Inspector** (right): the scene card for the open scene.

The bar at the top shows the book's title, its word count and whether your work is saved.

On a phone or a narrow window the binder and the inspector fold away so the page has room. Open them with their buttons in the top bar.

The app follows your device's light or dark setting.

## 3. Chapters and scenes

A book is a tree. Folders can be acts, parts or chapters, and can sit inside each other. Scenes hold the text.

- **Add** a chapter or a scene with the buttons in the binder. A new scene is called "Untitled scene" until you name it.
- **Rename** a chapter in the binder. A scene's name is its **Scene title** on the scene card.
- **Reorder** by dragging a row up or down, or into another chapter. With the keyboard, use the row's move controls to place it.
- **Remove** a scene with its trash control. Inkcomplete asks "Move this scene to the trash?" first. A trashed scene leaves the binder but stays inside the book's files (see section 7), so its text is not destroyed.

Scene numbers such as 3.2 are worked out from the order. You never type them.

## 4. Writing

Choose a scene in the binder and type. Use **Ctrl+B** (⌘B on a Mac) for bold and **Ctrl+I** (⌘I) for italic. **Ctrl+Z** undoes.

**You do not save.** Inkcomplete saves as you type. Each keystroke is also noted down at once, separately, so that if the tab closes or the browser crashes before the save finishes, the text is recovered when you next open the book.

The word count for the scene, its chapter and the whole book updates as you write.

A book can be open for editing in **one tab at a time**. If you open it in a second tab you will see "This book is open in another tab". Close one of them. This keeps two tabs from overwriting each other.

## 5. The scene card

The scene card in the inspector holds what you know about a scene besides its text.

| Field | Use it for |
|---|---|
| Scene title | The name shown in the binder. |
| Synopsis | One or two sentences on what happens. |
| Status | To write, Outline, First draft, Revised or Final. |
| Point of view | Whose eyes the scene is seen through. |
| Place | Where it happens. |
| Word target | How long you want the scene to be. |

None of it appears in the scene's text.

## 6. Bring in an existing manuscript

Inside a book, choose **Import a manuscript** and pick a file: Word (.docx), Markdown (.md) or plain text (.txt).

- A top-level heading (Heading 1, or `#` in Markdown) starts a **chapter**.
- A second-level heading (Heading 2, or `##`) starts a **scene**.
- A line with only `***` or `#` also starts a new scene.
- With no second-level headings, each chapter becomes one scene.

Paragraphs, bold and italic are kept. Comments, tracked changes, footnotes and pictures in a Word file are left out, and the import tells you how many it left out. The imported chapters are added to the book; nothing already there is replaced.

## 7. Back up a book or move it to another device

Choose **Export book**. You get a zip file holding the whole book.

To open it elsewhere, go to the home screen on the other device and choose **Open a book from a zip file**.

Inside the zip, every scene is a plain text file you can open in any text editor, so your writing is never locked inside Inkcomplete:

```
project.json     the book's title and the order of chapters and scenes
manuscript/      one file per scene
trash/           scenes you moved to the trash
```

**Export the books you care about regularly.** Today the zip is the only copy outside your browser.

## 8. Where your books are kept

Your books are kept in your browser's own storage on your device. Inkcomplete has no server and no accounts, so nobody else can reach them, and we cannot read them.

That also means:

- **Clearing your browser's data deletes your books.** So does removing the browser's profile.
- A browser may clear stored data by itself if you have not visited for a long time or the device runs low on space. Inkcomplete asks the browser to keep your books, but the browser decides.
- Books are not encrypted in the browser. Anyone who can use your browser on your device can open them. Lock your device.
- A book made in one browser is not visible in another browser or on another device until you move it with a zip file.

Storage in a folder, in Google Drive and in OneDrive, with syncing between devices, is the next release.

## 9. Use it offline or install it

After its first visit, Inkcomplete works without an internet connection.

You can install it so it opens in its own window: in Chrome or Edge, use the install icon in the address bar; on an iPhone or iPad, use Share, then "Add to Home Screen".

## 10. If something looks wrong

| You see | What it means and what to do |
|---|---|
| "This book is open in another tab" | The book is already open for editing. Close the other tab, or write there. |
| "Could not save on this device. Your browser may be out of space or blocking storage." | The browser refused to store the text. Your latest typing is still held for recovery. Free some space, check that the browser is not in a private window, and export the book as a zip. |
| "This book was saved by a newer version of Inkcomplete. Update the app to open it." | Reload the page to get the newest version, then open the book again. |
| "That file is not an Inkcomplete book." | The zip was not made by Export book. To bring in a manuscript, use Import a manuscript inside a book instead. |
| "That file type is not supported. Use .md, .markdown, .txt or .docx." | Save the manuscript in one of those formats first. |
| "This book is not on this device." | The link points to a book that is not in this browser. Open it from a zip file. |

Found a bug or want to ask for something? Open an issue at https://github.com/Inkcomplete/write/issues.

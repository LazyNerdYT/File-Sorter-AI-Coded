# File Sorter

A Windows desktop app that gives each loose file its own folder.

For example, `Budget.xlsx` goes into a folder called `Budget`. `Quarterly report.pdf` goes into an existing folder called `Quarterly reports`, if one is there. You see the whole plan before anything moves.

## Download and run

1. Download FileSorter-Windows-x64.
2. Unzip it to any folder.
3. Open `File Sorter.exe`.

No install is needed. The app is a portable folder. It runs on Windows 10 or 11, 64-bit.

The app is not signed, so Windows SmartScreen can show a warning. Select **More info**, then **Run anyway**.

## How to use it

1. **Choose a folder to tidy.** Select **Choose folder**, or paste a path into the box and press Enter. The scan starts when you pick the folder.
2. **Review the move plan.** Each loose file gets a destination folder and a status.
   - **Ready**: the file has a folder to go into.
   - **Check**: two existing folders are equally close. The file is left unticked. You choose the folder yourself.
   - **Left alone**: the file name cannot be a folder name. For example, a name that is only dots.
3. **Move the files.** Tick the files you want. Select **Move files**.

You can change any destination in the list before you move. Each file is ticked by default only when its status is **Ready**.

If a file with the same name is already in the destination folder, the moved file gets a number, such as `Report (2).pdf`. No file is overwritten.

## What the app does

- It looks only at loose files at the top level of the chosen folder. Files that are already inside folders stay where they are.
- For each loose file, it first looks for an existing folder with the same or a close name. It looks inside subfolders too, unless you turn that option off.
- If no close folder exists, it plans a new folder with the file name, without the extension. For example, `Budget.xlsx` goes to a new `Budget` folder. The list marks this folder as **New folder**.
- A new folder is made only when the move runs. It sits at the top level of the chosen folder.
- Two files with the same name but different extensions, such as `Report.pdf` and `Report.docx`, share one `Report` folder. If a folder called `Report` already exists, the new one is called `Report (2)`.
- If the new folder already exists, the app uses it.
- The **Folder name match** setting controls how close an existing folder name must be:
  - **Strict**: near-identical names only.
  - **Balanced**: extra words, dates and small typos are allowed.
  - **Loose**: a wider net. Review the plan closely.

## Undo

Right after a move, select **Undo** in the message or in the result dialog. The app puts the files back and removes the empty folders that it made. Undo brings back the last move only.

## Your files stay on your PC

The app has no network access and no accounts. It reads and moves files only in the folder you choose. It does not collect data.

## Build from source

You need Node.js 22 or later.

```bash
npm install
npm start          # run the app with Electron
npm test           # run the tests
npm run package:win
```

`npm run package:win` builds the portable app for Windows 64-bit and creates `dist/FileSorter-Windows-x64.zip`. It downloads the Electron runtime for Windows one time. It also needs `zip` and `unzip` on the PATH.

## Project layout

| Path | Purpose |
| --- | --- |
| `main.js` | Electron main process, window and file access |
| `preload.js` | Safe bridge between the window and the main process |
| `renderer/` | The window: HTML, CSS and browser scripts |
| `src/core/matcher.js` | Name comparison and folder matching |
| `src/core/planner.js` | Scan, move plan, move and undo |
| `scripts/package-win.js` | Builds the Windows zip |
| `tests/` | Node test files |

## Limits

- It moves only loose files at the top level of the chosen folder. It does not move folders or files inside subfolders.
- One move can hold up to 10,000 files.
- It skips hidden files and Windows system files such as `desktop.ini` and `Thumbs.db`.
- It does not follow symbolic links.
- It does not run on Windows 32-bit, macOS or Linux.

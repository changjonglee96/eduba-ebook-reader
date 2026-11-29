# Eduba Reader

A local macOS ebook reader built with Electron, React, and TypeScript. Its centered paper surface is designed for comfortable reading on wide monitors.

## Version 2.0.6

Scroll mode requests continuous chapter loading when wheel input reaches a clamped chapter boundary. This handles endpoints where the renderer's silent position adjustment consumed the final scroll event.

## Version 2.0.5

Book-content arrow keys turn pages after selecting a highlight. The focused Highlights and Notes list keeps its own arrow navigation. Highlights are displayed in document order, including EPUB CFI ranges and text source positions.

## Version 2.0.4

Reading settings and defaults are stored per device. Set as Default includes theme and backdrop. Scroll mode shows page and chapter information in the right margin when there is enough space.

## Version 2.0.3

EPUBs with Roman-numbered appendices retain the final Arabic page number in the footer. A book numbered 13 through 552 shows `13/552` on its first numbered page. The appendix retains its Roman labels.

## Version 2.0.2

Scroll search moves directly to the matched text without a visible chapter-start jump. Reading information stays in actual exterior space beside the page, shown only with Reading Settings open. EPUBs prioritize embedded printed pages; otherwise Scroll shows current/final virtual page numbers, recalculated for typography and viewport changes. Per-mode width/height Fill buttons retain manual values, and long Library titles fade before the format column.

## Version 2.0.0

Fixes book/tab search and font isolation, printed-page spread labels (including repeated labels), concurrent export artifacts, malformed settings and delayed titlebar hover IPC. Keeps existing Reader design, reading modes and data compatibility.

Maintenance separates search/inactivity/annotation responsibilities, introduces a checked EPUB geometry adapter and privacy-safe local diagnostics, lazy PDF page-size discovery, bounded EPUB pagination caching, contextual text annotation anchors with legacy fallback, durable Library snapshots/backups with explicit recovery, readable CSS without superseded geometry rules, and a canonical shipped-icon generator. Original files and existing annotations remain preserved.

Run the complete serial QA suite with a test Python environment containing pypdf:

```sh
EDUBA_TEST_PYTHON=/path/to/test-venv/bin/python npm run test:all
```

The release is Apple Silicon, ad-hoc signed, not notarized.

## Run

Requires macOS and Node.js 22 or later. From this directory:

```sh
npm install
npm run build
npm start
```

For development with live reload:

```sh
npm run build
npm run dev
```

Run the two-device filesystem sync simulation with:

```sh
npm run test:sync
```

The app stores imported book copies, cover images and its atomic JSON library index under Electron's user data directory (`Folio/books`, `Folio/covers`, `Folio/library.json`). Removing a book deletes only the app's copy; the file you imported is never changed.

## Features

- **Formats:** EPUB, PDF, Markdown and TXT. MOBI is converted to a managed EPUB by the built-in converter (Mobipocket 6, PalmDOC/HUFF-CDIC, metadata, cover, images, internal links); Calibre's `ebook-convert` is preferred when installed and is required for KF8-only files.
- **Reading modes:** single page, facing pages and continuous scroll for EPUB, Markdown/TXT (CSS-column pagination) and PDF (PDF.js with a selectable text layer, shown without a paper sheet). Typography and theme are per book; content size and margins are per reading mode.
- **Typography:** separate Korean and Latin fonts, size (Cmd +/- / Cmd 0), line and paragraph spacing, letter spacing, margins, alignment; paper, white, linen and dark themes, with a default or black backdrop. Korean, English, Hebrew/RTL and general Unicode text.
- **Navigation:** table of contents with the current entry and its parents marked, printed-page or virtual page numbers, chapter progress in the footer, keyboard paging, Cmd+W to close a book.
- **Annotations:** highlights in four colours, notes, footnote popups (including publisher footnotes without EPUB markup).
- **Search:** in-book search for EPUB, Markdown/TXT and PDF (Cmd+F, Cmd+G / Shift+Cmd+G, arrow keys through results); Library search across all folders.
- **Library:** clickable Finished/Reading status with subtle transitions, dimmed completed covers in Grid and whole rows in List, grid and list views, nestable folders drawn as bookcases, multi-selection (Select, Select All, Cmd/Shift-click) with bulk move and delete, drag books in from Finder and out to Finder, book export and PDF export.
- **Editing:** EPUB edits saved as a separate managed copy; Markdown edited in place on the page; TXT edited in place.
- **Sync:** optional two-Mac sync through a folder you choose (iCloud Drive, Dropbox, network share…), no account or server: books, reading positions, highlights and notes, Library folders and which folder each book is in. Read-only import from Apple Books (books you added, reading positions, highlights and notes; deletions mirrored) when the app starts.
- Korean and English interface.

## Current limitations

- PDF has no highlights, notes or footnote popups (search and text selection work).
- MOBI files with DRM cannot be converted; KF8-only MOBI files need Calibre. Apple Books store purchases (DRM) cannot be imported.
- Apple Books import is one-way and needs Full Disk Access for Eduba Reader; nothing is written back to Books.
- Reading-surface dimensions are kept per Mac and are not part of folder sync.
- The library index is atomic JSON rather than a database; it serializes writes and preserves stable IDs.
- The current build is ad-hoc signed, without a Developer ID or notarization (see packaging).

## Tests

`npm run build`, then the suites in `tests/` (each creates an isolated temporary Library): `markdown`, `mobi`, `settings`, `syncService`, `bookExport`, `libraryFiles`, `libraryFolders`, `localization`, `editor`, `pdfReader` (needs a Python with `pypdf` via `EDUBA_TEST_PYTHON`), `readerRegression`, `appleBooks`, `covers`, `persistence`, `windowInteraction.electron.cjs`, and `packageSmoke.electron.cjs` after `electron-builder --mac --dir`. `tests/perf.test.mjs` is a benchmark, not a pass/fail suite. Run Electron suites one at a time.

## DMG packaging

On Apple Silicon macOS, run `npm run dmg` to build `release/Eduba-Reader-2.0.6-arm64-adhoc.dmg`. The app and its Frameworks/Helpers are ad-hoc signed and strictly verified after extraction from the DMG. The package includes the app icon and an Applications shortcut. It is **not notarized or approved by Gatekeeper**; downloading it may still trigger macOS security restrictions. Full Disk Access may need to be granted again after an update. Eject the disk image after installing so Launch Services does not keep a second copy of the app. See [macOS signing](docs/MACOS_SIGNING.md) for verification and the future Developer ID/notarization configuration.

## Version 1.1.4

- Click a book's reading status to toggle Finished/Reading; completion is remembered and synced. Finished covers dim in Grid and whole rows dim in List.
- Status text fades out before its replacement fades in, without moving/overlapping glyphs or flashing another label; reduced motion changes it immediately.
- Reading-surface interactions (including selection, links, footnotes, highlights, editing and scrollbars) close reading controls. Ordinary scrolling leaves them open; page interaction never reveals them, while margin toggle and top hover remain.
- Correct the English folder count for a single book.
- Prevent a late sync snapshot from replacing a locally saved reading/completion state: reconcile against the authoritative store after queued local saves.

## Version 1.1.3

- Full screen: the bars slide below the revealed menu bar (Preview-style); the page stays put. Cmd+Ctrl+F is full screen again.
- Book scrollbar no longer draws over side panels; margin wheel scrolls the shown tab; hidden tabs never show through.
- Arrow keys step through highlights after choosing one in Highlights and Notes. Cmd+W in a folder goes to its parent.
- Data safety: single app instance and per-process temp files (two running copies once corrupted library.json).
- A file dropped on the Library after dragging a book out is imported again.

## Version 1.1.2

- Justify now reaches paragraphs whose publisher set left alignment; hard-wrapped plain text reflows.
- Per-mode text settings (size, spacing, alignment, margins, content size) and a per-mode "Set as Default" (kept on this Mac only).
- Multi-tab reading: Cmd+T, Cmd+1–9, Cmd+W, a + beside the TOC toggle, and a Safari-style tab bar.

## Version 1.1.1

- Books can be dragged onto "Library" or a parent folder in the folder path to move them out of a folder.
- Books imported while a folder is open (drop or Import Books) go into that folder; books already in the Library keep their place.
- The window reopens at its last size and position (per Mac); a maximized window reopens maximized without a zoom animation.

## Version 1.1.0

- Exported books carry their highlights and notes (Export menu, drag to Finder, and PDF export): EPUB copies get coloured highlights and EPUB footnotes for notes (shown as popups in readers such as Apple Books), Markdown gets `==highlight==` and `[^n]` footnotes (Obsidian/Typora), TXT gets note markers and a notes list. The library file itself is never changed. Markdown with `==highlight==` and footnotes also reads back in Eduba Reader.
- Reading settings: a separate backdrop choice behind the page — Default (follows the theme) or Black.
- Overlapping highlights merge into one highlight instead of stacking; highlights spanning bold or linked text now render in Markdown/TXT.
- New White paper theme (pure white page on a grey backdrop) replaces Sepia; books that used Sepia switch to Paper.
- The two-page spine no longer shows the backdrop through it, and no focus line appears around the window after clicking the page background.

## Version 1.0.1

- New application icon: a golden open book on deep green.
- Library folders sync between Macs (create, rename, nest, delete, book moves; the newer change wins). Both Macs need 1.0.1 or later; older versions ignore folders without losing them.

## Version 1.0.0

Final release: no new features, the existing ones optimized and checked.

- Cmd +/- / Cmd 0 change the reading text size (PDF: zoom); window zoom and, in packaged builds, reload/developer tools are no longer in the View menu.
- Covers are stored as files (`Folio/covers`) instead of inline in `library.json` (about 100× smaller at 300 books); the old file is backed up once as `library.pre-1.0.0.json`.
- The renderer receives the whole Library only when it changed outside it; plain sync status changes no longer re-render the Library.
- In-book search waits for a pause in typing, ignores superseded queries and stops them early; EPUB sections and PDF page text are parsed once per book instead of on every keystroke.
- Faster Library sorting, lazily decoded covers, lighter list rows for large Libraries.
- Two-page PDF view drawn as an open book (pages meet at the spine with a soft fold shadow).
- Folder zoom animation only plays when navigating folders (it also ran on the first Library render).
- Renderer processes run sandboxed. The renderer code is split into Reader, Library panels, EPUB pagination and shared modules.

## Version 0.3.1

- Library folders: create, rename and nest folders (drawn as bookcases that fill up with the number of books inside); entering and leaving a folder animates. Deleting a folder moves its contents up and never deletes books. Folders are kept per Mac.
- Multi-selection: Select mode, Select All, Cmd-click and Shift-click ranges; move the selection to a folder (menu or drop onto a folder) or delete it at once.
- Drag one or several selected books out to the Desktop or a Finder folder to export copies.
- The app version is shown at the bottom of Settings.
- Books deleted in Apple Books are removed from the Library too (books whose download was only removed are kept).

## Version 0.3.0

- Import from Apple Books (toggle in Sync settings, "Also sync with Apple Books", and in the app menu; read-only): books you added to Books, their reading positions (offered as "Continue" when newer), and highlights and notes with their colors. Requires Full Disk Access for Eduba Reader; data is read when the toggle is turned on and once at each launch. Store purchases (DRM) are skipped, and nothing is written back to Books.
- Cmd+W closes the book in the Reader and closes the window in the Library.
- The highlight color swatches line up with the menu below (no empty slot on the left).

## Version 0.2.9

- The table of contents marks the current entry (bold, shaded) and its parent entries, in EPUB and Markdown, in every reading mode.
- EPUB footnotes without explicit EPUB markup (for example a superscript number linking to a back-linked note) open as popups showing the full note instead of jumping to the notes page.

## Version 0.2.8

- Cmd+W (Window ▸ Close Book) returns from the Reader to the Library; in Edit Mode it leaves editing with the unsaved-changes guard.
- Cmd+F / Cmd+G / Shift+Cmd+G open search and step through results, independent of the input source and of focus inside the book; arrow keys step through results after one is visited.
- Faster settings changes on long Markdown/TXT in Scroll mode (40-step font-size drag 6.8 s → 1.0 s): only blocks near the viewport are laid out, and note markers no longer force a full layout when a book has no notes.
- Library saves are coalesced: 200 rapid saves take 14 ms instead of 5.7 s, and scrolling writes library.json about 5 times instead of ~100; pending saves are flushed on quit.
- Code cleanup: merged duplicated editor/import code, removed unused styles and strings.

## Version 0.2.7

- New application icon: a golden leaf on deep green.

## Version 0.2.6

- New books open larger: Scroll mode, 23px text, justified; Scroll 960px wide with 80px side margins; Single Page 960×1250px with 52px side and 58px top/bottom margins; Two Pages 1600×1250px with 50px side margins. Existing books keep their saved settings.
- Page margins are now saved per reading mode; Scroll mode no longer has a top/bottom margin setting. Margins saved by earlier versions carry over to each mode.
- Import MOBI files without Calibre using a built-in converter; Calibre is still preferred when installed and is now found even though packaged apps do not inherit the shell `PATH`. DRM-protected and KF8-only files report a specific message.
- Long MOBI texts are split into sections so pagination stays fast.
- Stop toolbar hover sampling while the window is hidden.

## Version 0.2.5

- Edit Markdown directly on the Reader page: the clicked block becomes editable in place, with no separate editor box.
- Keep the Reader toolbar (TOC, search, notes, reading settings, modes) usable while editing Markdown; edit controls sit in the toolbar.
- Fix Markdown drafts: saving with an active block no longer replaces the document, and discarding restores the saved text.
- Cross-fade the footer between the chapter title and remaining chapter pages.
- Show PDF pages directly on the reading background without the Reader paper sheet; EPUB page geometry settings no longer apply to PDF. Single, facing-page and scroll modes remain.
- Avoid repainting annotations on unrelated Reader UI updates.

## Version 0.2.4

- Clear EPUB and Markdown text selection after annotation persistence and rendering.
- Render note annotations with a red underline while retaining the saved highlight color.
- Save edited EPUB copies into managed Library storage with a separate book identity and source relationship.
- Edit Markdown blocks in place while preserving the current Reader mode and location.
- Close Reader toolbar, TOC and reading settings after five seconds of inactivity.

## Version 0.2.3

- Restores Scroll Mode TOC navigation without waiting on unrelated EPUB assets and allows wheel scrolling from the page margins.
- Keeps Markdown editing inside the Reader surface near the current reading position; MD/TXT saves update the current managed file and close edit mode.
- Remembers PDF export paper/font choices and the last successful save directory locally on this Mac.
- Adds unobtrusive paginated footers with book title, top-level chapter title, and chapter pages remaining while Reading Settings is open.
- Uses background-only EPUB highlights so text remains sharp, and opens the existing annotation menu after a Reader text selection.
- Registers EPUB, MOBI, PDF, Markdown, and TXT document types with macOS and accepts Finder Open With events through the existing import pipeline.

## Version 0.2.2

- Restores PDF opening with matching legacy PDF.js/worker builds and offline resources; adds reliable single/spread/scroll reading, fit/zoom, selectable text/search, lazy Retina rendering, passwords, errors/retry, and logical position restoration.
- PDF export supports A4/A5/B5/Letter/Legal paper and 8–36pt text; includes EPUB covers without duplication and closes book settings after successful export.
- Double-clicking Reader backgrounds or page padding no longer selects the document; normal text selection remains available.
- TOC navigation closes the toolbar, TOC and reading settings together while preserving their animations.
- Includes all 0.2.1 editing, file management, Markdown TOC/pagination and reader improvements.

## Version 0.2.1

- Reader and Library titlebar space uses native macOS draggable regions, with controls excluded and title text non-selectable. Native titlebar double-click follows macOS behavior; no custom window-position loop or maximize IPC was added. Reader hover is sampled through read-only IPC because native drag regions do not emit DOM hover events. Hidden headers release their drag regions. Use the small **Hide Reading Controls** button to dismiss all Reader panels when a wide book leaves no margins.
- Drop one or more EPUB/MOBI/PDF/MD/TXT files onto the Library. File Picker and Finder drops use the same serialized import pipeline and content-hash deduplication. Mixed batches report imported, duplicate, unsupported, and unreadable files separately. Reader drops cannot navigate away or import. Folder recursion is intentionally unsupported. Cloud reads use the provider's normal filesystem hydration with a bounded read wait; download locally and retry if unavailable. MOBI still requires Calibre when conversion is necessary.
- Drag a Grid cover or List thumbnail out to Finder, or open a book's gear menu to **Share**, **Show File in Finder**, or **Export File**. Native drag/share receive a temporary copy with a readable filename, not the managed library original. Original MOBI is preferred when retained. Temporary copies are reused during the session and left in the OS temporary directory so ongoing Finder/share operations can finish after the app closes.
- The book gear also edits title and author. These are library metadata edits, not changes to the EPUB/PDF file itself. They use existing persistence and folder sync; manual values are protected from later automatic metadata extraction.

EPUB metadata extraction and short-lived pagination probes now wait for resource replacement completion before teardown, preventing a CSS-resource race during rapid open/close operations.

### Edit Mode

Open a book’s gear menu in the Library and choose **Open in Edit Mode** (EPUB, converted MOBI, Markdown, TXT; PDF is excluded). Editing is a separate scrolling session. MD/TXT also have an Edit button in the Reader’s upper right and return directly to reading; EPUB/PDF do not have that button. Reading preferences and existing notes remain attached to the same library item.

- EPUB editing changes existing text runs in place. The editor iframe preserves chapter markup, styles, images, Unicode/RTL, and TOC targets. It is not a whole-body `contenteditable` editor: only mapped text nodes are editable, and export applies their values to the original XML. Structural formatting changes, paragraph insertion, and rich-text Bold/Italic commands are not included in this first EPUB editor. Existing formatting is preserved. Use the TOC for chapter navigation; Cmd-click an internal link to navigate in the editor.
- Markdown has source and rendered preview tabs; source syntax is not reformatted. TXT is a plain text editor. Their **Save** action atomically updates the existing managed Library file, rather than creating a copy or another Library item. The originally imported external Finder file is not tracked or overwritten. Concurrent external/sync changes to the managed file are detected and block an unsafe save. Edited content reloads in Reader, including search and Markdown TOC. File revision hashes are kept separately from stable sync identities so two Macs update the same document. Cmd+Z / Cmd+Shift+Z undo/redo, and Cmd+S saves (in place for MD/TXT, as a new EPUB for EPUB/MOBI). Markdown also supports Cmd+B / Cmd+I around the selected source. Find/Replace is not yet included in Edit Mode.
- For EPUB/MOBI, **Save Edited Copy** opens the native save dialog. Every destination must be new: original paths, symlinks, hard links, and all other existing files are rejected with exclusive filesystem creation. Saved EPUBs keep untouched archive entries byte-for-byte, preserve OPF/nav/NCX/spine/cover/resources, and put an uncompressed `mimetype` entry first. Internal ZIP/XML/reference validation runs before writing; EPUBCheck is not bundled.
- MOBI continues to use the existing Calibre-to-EPUB reading copy. Editing exports a real EPUB with a visible notice; no MOBI encoder is claimed.
- After saving an EPUB/MOBI copy, choose **Add to Library** or **Done**. Import uses the existing hash-based pipeline and sync path; the original stays in place and annotations are never copied. MD/TXT retain existing notes; notes whose quoted text was removed remain available in the notes list but are not painted onto unrelated text.
- Draft text changes are kept under the app’s local `Folio/drafts` directory. After an interrupted session, reopening that book in Edit Mode offers recovery if the source still matches. Leaving or quitting with changes offers Continue Editing, Discard Changes, or the appropriate Save / Save Edited Copy action. Drafts are local and not synced.

`npm run test:editor` checks immutable originals (including filesystem aliases), packaging and resource preservation, draft recovery, EPUB iframe editing/undo/TOC, native save routing, separate library identity and annotation namespace, Markdown preview, reopening exported EPUB and edited Markdown in the real Reader, and in-place text edits across two simulated sync devices. Tests use isolated generated fixtures; editing encrypted/DRM EPUBs is not supported.

### PDF Reader

PDF import normalizes extensions (including `.PDF`), copies bytes into the managed library, and records the content hash, filename-derived title, format and reading preferences. A successful import is not considered a successful render. PDF opening reads an ArrayBuffer through the existing preload/IPC boundary and uses the separate `PdfReader` component; it does not embed Chromium's native viewer or navigate to a user file URL.

The previously installed PDF.js 5.7.284 modern build failed in Electron 34 with `UnknownErrorException: a.toHex is not a function`. The reader and worker now use the matching official legacy build, with the dependency pinned. CMaps, standard fonts and decoder WASM are served locally in development and copied into the production ASAR. This follows PDF.js's [legacy build guidance](https://mozilla.github.io/pdf.js/getting_started/). Missing/empty/unreadable files and parsing/render failures have visible localized states, retry and diagnostic logging. Password-protected PDFs prompt for a password.

PDF modes share the existing shell, themes and book transition. Single/spread modes fit the actual page ratios; spread navigation moves by two pages. Continuous mode uses dimensioned placeholders and renders only nearby canvases, with selectable text layers and page search. Canvas resolution follows Retina density with a 12-megapixel cap per page. Zoom and fit are PDF-specific preferences; reflowable typography controls are hidden. Positions are `{type:"pdf",pageIndex,pageOffset}` rather than raw scroll pixels; legacy numeric page positions still restore. Native PDF fonts/content are never modified. Scanned pages display without OCR.

`npm run test:pdf` generates an isolated 12-page mixed Korean/English/image/landscape PDF, tests import, special filenames, all modes, Retina canvases, lazy rendering, text selection/search, zoom/resize, password/corrupt/missing files, and restart restoration. The password fixture requires Python with `pypdf`; set `EDUBA_TEST_PYTHON` to that interpreter if it is not `python3`. To run against production files, build with `electron-builder --mac --dir --arm64 --config.directories.output=release/pdf-reader-check`, then set `EDUBA_PDF_PACKAGE` to the absolute generated `.app` path when running the tests. This runs the app's ASAR and bundled resources under the same Electron runtime without creating a DMG. `VITE_DEV_SERVER_URL` selects a running Vite server for the development-path check. Real third-party cloud hydration is not simulated by these tests.

### PDF export and Markdown TOC

The Library book gear provides **Export as PDF** for Markdown, TXT, EPUB, and converted MOBI. A separate hidden print document uses the existing Markdown parser and reading fonts, with selectable A4/A5/B5/Letter/Legal paper, independent 8–36pt text sizing, dark text on white paper, and chapter breaks for EPUB. Options do not change Reader preferences. Successful export closes the book settings menu; cancel or failure leaves it open. EPUB 3 cover-image, EPUB 2 cover metadata, and guide cover references supply a cover page when the image is not already present in the printed chapters. It waits for fonts/images/styles before Electron’s [printToPDF](https://www.electronjs.org/docs/latest/api/web-contents#contentsprinttopdfoptions) runs. It does not capture the Reader UI or change its location. EPUB images/styles are loaded from the archive. External/relative Markdown images without a managed resource location are represented by their alt text; this version does not fetch remote resources. PDF output is a reflowed reading copy, not a facsimile of publisher pagination. Internal EPUB navigation links are not guaranteed as PDF links. Existing destination files are protected from overwrite.

Markdown headings (ATX `#` through `######`, and Setext headings) populate the existing Reader TOC. Parser tokens provide hierarchy and visible labels, Unicode-safe IDs, and unique anchors for duplicate headings. Code fences and escaped heading syntax are excluded. Navigation works in all three reading modes; saving Markdown refreshes the TOC. No new panel design is introduced.

MD/TXT single and facing-page modes use fixed-height CSS column pagination, with discrete horizontal page/spread navigation; only Scroll mode uses continuous vertical flow. TOC and search target the containing page. Text offsets preserve logical location across geometry changes, mode changes and restart; older pixel locations are migrated on opening. Fonts, margins and viewport resizing repaginate without remounting the document.

Run `npm run test:window` and `npm run test:files` for the new Electron integration tests. They verify computed drag regions, hit testing, native hover IPC/auto-hide, stable geometry, actual file-backed Chromium drops, metadata editing, copy integrity and sync. Native drag/share/Finder calls are intercepted in tests to avoid controlling the user's desktop; physical macOS drag/double-click gestures and third-party cloud hydration are not automated end-to-end tests. Existing localization, reader, Markdown, and sync suites remain available.

Implementation uses Electron's [custom draggable regions](https://www.electronjs.org/docs/latest/tutorial/custom-window-interactions), preload [webUtils.getPathForFile](https://www.electronjs.org/docs/latest/api/web-utils), and [native file drag API](https://www.electronjs.org/docs/latest/tutorial/native-file-drag-drop) without enabling renderer Node integration.

## Version 0.2.0

App Settings (the gear at the top right of the Library) contains Language and Sync. Choose 한국어 or English to update the interface immediately. Language is stored per installation, independently of book settings and folder sync. The Korean font selector is hidden in English, but its saved value and Korean rendering remain unchanged.

Translations are centralized in `src/shared/locales/ko.ts` and `en.ts`, shared by React and Electron. Book text, titles, authors, TOC entries, and notes are never translated. Reading Settings contains only reading controls; Sync now lives exclusively in App Settings. Language and Sync controls are not shown in Reader mode. macOS app menu labels also follow the selected language; system-owned file dialog controls follow macOS language settings.

Run `npm run test:i18n` for the automated Electron localization and process-restart regression test. It uses a temporary Korean/English/Hebrew EPUB, checks all reading modes and existing context menus/notes/footnotes, and leaves the personal library untouched.

### Additional reader fixes in 0.2.0

- Cover images retain their natural aspect ratio in Grid/List views and the opening/closing animation. The image layer has its own uniformly scaled geometry; only the separate paper layer expands into the reading surface. The placeholder gradient is used only when a book has no cover, and the animation root does not inherit the Reader background.
- Scroll-mode TOC navigation waits for the target and adjacent cached chapters’ final font/image layout, expands their iframes, and aligns both fragments and chapter starts within the actual scroll container. Saved scroll locations use the same stabilization when reopening. Native scroll anchoring is disabled on that container because epub.js already adjusts for chapter resizing; applying both caused the target to move again. Requests are serialized so the most recent TOC selection wins.
- Markdown continues through raw source → markdown-it → DOMPurify → Reader DOM. Standalone `**내용 (내용)**` already worked; the reproduced parser failure was punctuation beside unspaced CJK text, such as `**내용 (내용)**입니다`. The [markdown-it-cjk-friendly](https://github.com/tats-u/markdown-cjk-friendly/tree/main/packages/markdown-it-cjk-friendly) parser extension handles those delimiter boundaries without string-replacement workarounds. Escapes, code spans, nested emphasis, and tables remain supported.

`npm run test:markdown` verifies parsing fixtures. `npm run test:reader` verifies the final Markdown DOM, EPUB 2/3 TOC navigation in all modes, restart/resize, and Grid/List cover motion at device scale 2, including reduced motion. These tests use generated books in isolated temporary libraries. Original files from a user’s library are not modified.

## Version 0.1.9

The Reader toolbar background dismisses the toolbar and open panels even when a wide page leaves no exposed margins. Toolbar buttons retain their individual actions. Product name is now Eduba Reader.

## Version 0.1.8

Renamed to Eduba Reader. Existing Folio Reader application data and bundle identity are retained so installed libraries, notes, and sync settings remain available. Storage errors no longer block all later saves, invalid library files are preserved, and folder sync restores missing local book files.

## Version 0.1.7

- Arrow-key page navigation remains available while Reader menus and panels are open, while focused text fields and controls keep their native keyboard behavior.
- Single and facing-page readers display page indicators from EPUB publisher page maps when available, with renderer-based global virtual pagination as a fallback. Scroll view omits virtual indicators and can show publisher page labels.
- Pagination totals are rebuilt from epub.js layout data when typography, geometry, mode, or window size changes; stale virtual indicators are hidden during recalculation.

## Version 0.1.6

EPUB footnotes open and close from the clicked marker without changing the reading location; clicking elsewhere dismisses the popup. Scroll-mode overlay scrollbars support dragging, track clicks, and keyboard control. EPUB 2/3 TOC links now resolve relative to their navigation document, retain fragments, validate target IDs, and fall back to the chapter start when an ID is missing. Default reading fonts are Apple SD Gothic Neo for Korean and Georgia for English.

## Version 0.1.5

The reader now moves a selected cover to the center before opening it into the reading surface, with a matching closing transition. Margin clicks reveal the toolbar, TOC, and settings together; edge hover still reveals only the toolbar. TOC and settings panels slide fully in and out from their respective screen edges. Content width and height are saved separately for single-page, spread, and scroll modes, with legacy dimensions migrated to single-page.

## Version 0.1.4

Korean and Latin fonts can now be chosen independently through a Unicode-range composite font. Reading surface width and height can use nearly the entire window, and EPUB pagination recalculates when the surface changes size. Horizontal text padding no longer changes epub.js page geometry. Arrow-key page navigation remains available while the reading settings panel is open unless a form control has focus.

## Version 0.1.3

EPUB navigation now exposes its embedded TOC in a left panel. Paginated page height and a unified vertical text margin can be adjusted independently. Two-page mode always requests a spread, including narrow windows. Scrolling views use an overlay thumb, annotated notes show a small marker, and all four arrow keys navigate paginated pages. EPUB footnotes open by the clicked marker without changing the reading location. Search results use exact CFI ranges and a temporary highlight inside the EPUB iframe. Content width owns the outer book geometry; horizontal margin changes only the text inset. The former center-gap preference is ignored during migration and no longer shown. The reader toolbar fades out after 2.7 seconds of inactivity and returns from the top edge or a click outside the page without resizing the reading surface.

## Version 0.1.2

Reading preferences now have one book-level source of truth. EPUB typography is injected into each chapter iframe, and mode changes recreate the EPUB rendition with the appropriate page or continuous-scroll manager while preserving its CFI location. The reader adds a selection context menu with highlight colors and note editing, a persistent grid/list library toggle, independent top and bottom margins, and removes the bottom page control.

# Eduba Reader

<img src="assets/Eduba-Reader-App-Icon-1024.png" alt="Eduba Reader app icon" width="100">

Eduba Reader is a local-first ebook reader for macOS, with a paper-like reading layout and a library you can organize with folders.

**[Download Eduba Reader for Apple Silicon](https://github.com/changjonglee96/eduba-reader/releases/latest/download/Eduba-Reader-2.0.6-arm64-adhoc.dmg)**

Open the DMG and drag Eduba Reader into Applications. This build is ad-hoc signed and has not been notarized by Apple.

## Reading modes

Open **Reading Settings** to switch between three layouts.

- **Single Page** shows one page at a time. Use the arrow keys to turn pages.
- **Two Pages** shows facing pages side by side, like an open book.
- **Scroll** lets you read vertically through chapters in one continuous view. Page and chapter information appears beside the text when the right margin has enough room.

![Eduba Reader showing two facing pages and the Reading Settings panel](docs/reading-settings.png)

## Customize the page

For reflowable books, adjust the font size, line height, letter spacing, paragraph spacing and text alignment. Choose Korean and Latin fonts separately. Adjust the **left and right margins** to change the space around the text, and set the **page width and height** to fit your reading window. Each reading mode remembers its own layout. Scroll has adjustable width, while the paged modes also offer adjustable height and vertical margins.

Choose a paper, white, linen or dark theme and a default or black backdrop. Use **Set as Default** to save the current mode’s page settings, theme and backdrop on your Mac. PDFs keep their original layout and offer zoom and page-fitting controls.

## Library and reading tools

- Read EPUB, PDF, Markdown and TXT. MOBI imports are converted to EPUB.
- Search within books, browse the table of contents, and use highlights, notes and footnote popups in supported formats.
- Organize your library with folders, track completed books, and export books or PDFs.
- Optionally sync books, reading positions and annotations through a folder you choose. Reading preferences stay on each Mac.
- Use the interface in Korean or English.

To build from source on macOS with Node.js 22 or later, run `npm install`, `npm run build`, then `npm start`. See [macOS packaging](docs/MACOS_SIGNING.md) for signing and verification.

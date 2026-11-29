# Eduba Reader

Eduba Reader is a local-first ebook reader for macOS, with a paper-like reading layout and a library you can organize with folders.

**[Download Eduba Reader for Apple Silicon](https://github.com/changjonglee96/eduba-reader/releases/latest/download/Eduba-Reader-2.0.6-arm64-adhoc.dmg)**

Open the DMG and drag Eduba Reader into Applications. This build is ad-hoc signed and has not been notarized by Apple.

- Read EPUB, PDF, Markdown and TXT. MOBI imports are converted to EPUB.
- Switch between single-page, facing-page and continuous-scroll layouts. Adjust Korean and Latin fonts, spacing, margins and themes.
- Search within books, browse the table of contents, and use highlights, notes and footnote popups in supported formats.
- Organize your library with folders, track completed books, and export books or PDFs.
- Optionally sync books, reading positions and annotations through a folder you choose. Reading preferences stay on each Mac.
- Use the interface in Korean or English.

To build from source on macOS with Node.js 22 or later, run `npm install`, `npm run build`, then `npm start`. See [macOS packaging](docs/MACOS_SIGNING.md) for signing and verification.

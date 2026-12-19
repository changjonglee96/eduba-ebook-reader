# Eduba Ebook Reader

<img src="assets/Eduba-Ebook-Reader-Icon.png" alt="Eduba Ebook Reader bookshelf app icon" width="112">

Eduba Ebook Reader is a local-first macOS ebook reader with a paper-like reading surface, a folder-based library, and optional sync between Macs. Version 3 uses Swift and AppKit for the macOS app and WKWebView for reading.

**[Download 3.0.5 for Apple Silicon](https://github.com/changjonglee96/eduba-ebook-reader/releases/download/v3.0.5/Eduba-Ebook-Reader-3.0.5-arm64.dmg)** · [All releases](https://github.com/changjonglee96/eduba-ebook-reader/releases) · [한국어](#한국어)

## Install and move an existing library

Open the DMG and drag **Eduba Ebook Reader** into Applications. Version 3.0.5 requires an Apple Silicon Mac running macOS 14 or later. The installer is ad-hoc signed and has not been notarized by Apple.

**First launch on macOS.** Because this build is not notarized, macOS may block it the first time you try to open it. If you downloaded it from this official GitHub release:

1. Copy **Eduba Ebook Reader** to **Applications**, then try opening it from there. Dismiss the warning.
2. Go to **System Settings → Privacy & Security**, scroll to **Security**, and click **Open Anyway** next to Eduba Ebook Reader.
3. Confirm **Open** or **Open Anyway** when prompted. macOS remembers this choice for the app.

See [Apple’s first-open instructions](https://support.apple.com/en-us/102445).

On first launch, the app copies an existing Electron library into its own storage. Books, folders, highlights, notes, and reading positions come across. The original library and **Eduba Reader 2.0.6** remain available. Sync starts disabled in the new app. Review the copied library before enabling sync.

## Read and navigate

- Choose **Single Page**, **Two Pages**, or **Scroll** in Reading Settings. Paged views use the arrow keys to turn pages. Scroll reads continuously through the chapters.
- EPUBs with publisher-supplied page numbers show those labels, including Roman numerals or a sequence beginning above 1. When the final printed number is available, the footer can show a range position such as `150/301`. Other EPUBs show virtual pages calculated from your current reading layout. Facing pages have individual numbers, and Scroll shows page and chapter information when the right margin is wide enough.
- Enter a page number in the toolbar field beside Search and press **Return**. You can also use the table of contents, in-book search, or the Highlights and Notes panel. The app resumes from your saved reading position when you reopen a book.
- Each tab can hold a separate book and reading position. Use the tab strip or keyboard shortcuts to switch between open books. Select text to show the highlight and note menu. In supported EPUBs, click a footnote marker to read the note in place.
- In an EPUB or PDF with a table of contents, use the arrow beside a heading to expand that section. The button beside **Table of Contents** expands or collapses the whole list. Eduba remembers this choice for each book.

### Preview EPUBs in Finder

Select an EPUB in Finder and press **Space**. Read on a paper-colored background and click the table of contents on the right to jump to a chapter or subsection. Scroll in either direction to read across sections without clicking a heading. The contents panel and text share the same paper background. The preview shows text and the cover when available. Open the book in Eduba for the original layout and illustrations. A second extension supplies Finder cover thumbnails. If there is no declared cover, it looks for a suitable image near the start of the book. macOS chooses which extension handles each request. Apple Books may supply the thumbnail even when Eduba shows the preview.

### Screenshots

The three reading modes below show the same original sample story, *The Orchard*.

#### Single Page

![Single Page view with one centered page and its page number](docs/native-single-page.png)

#### Two Pages

![Two Pages view with facing pages and individual page numbers](docs/native-facing-pages.png)

#### Scroll

![Scroll view with a continuous reading column and page and chapter information in the right margin](docs/native-scroll.png)

#### Table of Contents

![The table of contents open beside the reader](docs/native-contents.png)

## Customize the page

**Eduba** brings the white pages, charcoal text and burnt orange links of Eduba Note to the reader. In Markdown, `##` headings and their entries in the table of contents share numbered badges. Quotations fill the text column with a sand-colored background. Your font choices stay in effect. Eduba replaces Linen in saved settings.

Adjust Korean and Latin fonts, font size, line height, letter spacing, paragraph spacing, and alignment for reflowable books. Page width, height and margins are adjustable where supported. Each mode remembers its layout independently. **Fill Width** and **Fill Height** follow the window size; turning them off restores the corresponding manual setting. Choose Paper, White, Eduba, or Dark, or change the backdrop separately. **Set as Default** saves preferences on your Mac. PDFs keep their fixed layout and offer zoom and fit controls.

![Reading Settings with typography, theme, and page size controls](docs/native-layout-settings.png)

## Read EPUB in a PDF layout

Open an EPUB and choose **Reading Settings → Page Style → PDF** to read it on numbered sheets with running headers and footnotes at the bottom of the page. Choose Single Page, Two Pages, or Scroll. Adjust the type and margins across all three views, and use Fit Height, Fit Width, or manual zoom. You can switch back to EPUB view at any time. The PDF layout has its own reading settings.

**Single Page** shows the whole sheet, including its running header, page number, and footnote.

![The complete EPUB sheet in Single Page view](docs/epub-pdf-single.png)

**Scroll** lets you move through the sheets continuously. Here the viewport starts partway down one page and shows its footnote and the beginning of the next sheet.

![Midway through an EPUB sheet in Scroll view, with the footnote and next sheet visible](docs/epub-pdf-scroll.png)

## Library, editing, and export

Import EPUB, PDF, Markdown or TXT with the file picker or by dropping files from Finder. MOBI imports are converted to EPUB. Organize books in folders, switch between grid and list views, mark books as finished, and edit their library title and author. You can reveal, share, export, or drag books out to Finder.

![Library grid with sample books](docs/native-library.png)

### Folder bookshelves

In grid view, each folder looks like a small bookshelf. As you add or remove books, the illustrated spines change to match the folder’s book count, filling the shelves from the bottom up. The illustration shows up to 24 spines, and the label underneath shows the actual book count.

![Four folder bookshelves showing 0, 4, 12, and 24 books](docs/native-folders.png)

Edit EPUB content as a new library copy. Markdown and TXT support in-place editing. Use the Library’s book settings to export supported documents to PDF and choose the paper size and font size. Supported EPUB exports can include highlights and notes.

## Sync and language

Open the gear menu at the top right of the Library. Choose Korean or English and, if desired, point each Mac at the same synced folder. Sync can carry reading locations, annotations, and library metadata. Enable book-file sync to include the books themselves. Page layout and **Set as Default** preferences stay on each Mac.

After a deletion syncs, Eduba removes verified copies of the deleted book, its annotations and reading positions from the sync folder. From 3.0.4, one shared file tracks deleted books while registered Macs catch up. Update every Mac sharing the folder before resuming sync. Older versions may recreate folders or miss deletions. Keep an independent backup of books you want to retain.

**Updating from 3.0.0?** Download [3.0.5](https://github.com/changjonglee96/eduba-ebook-reader/releases/tag/v3.0.5) manually. The repository rename prevents 3.0.0 from recognizing the new release. Versions 3.0.1 and later check the current address.

## Build the native macOS app

Start at the repository root on macOS 14 or later with Xcode Command Line Tools, Python 3, Node.js 22, npm and pnpm 11. The build downloads a checksum-verified Node runtime and installs locked PDF dependencies.

```sh
(cd shared && pnpm install --frozen-lockfile --ignore-scripts)
zsh build.sh
```

The output is `Eduba-build.zip`. Tests unpack a temporary app and unregister it from Finder at exit. Run `zsh smoke.sh` to test it with disposable data or `zsh package-release.sh` to build and verify a locally signed DMG. Both checks require a second display. Local app builds use the same library as the installed reader when opened normally.

[Native.swift](Native.swift) owns the window and WKWebView. [QuickLook](QuickLook) contains the Swift preview and thumbnail extensions. [shared](shared) contains the React reader, TypeScript services and legacy Electron tools. The native build stages the reader with `build-renderer.py` and bundles the services through `HostAdapter.cjs` using Node.js. Electron is not bundled in the native app.

## Keyboard shortcuts

In EPUBs, ⌘0 and ⌘9 turn on independent height and width settings for the current view. Scroll already fills the height. Turn off the corresponding option in Reading Settings to restore your manual size.

| Shortcut | Action |
| --- | --- |
| ← / ↑, → / ↓ | Previous/next page in paged views, or move in Scroll. Focused search or annotation results use arrows for result navigation. |
| ⌘T | Open a new tab |
| ⇧1–⇧9 | Switch tabs by number. In text fields and editors, Shift still types symbols. |
| ⌘1 / ⌘2 / ⌘3 in EPUB and PDF | Single Page / Two Pages / Scroll |
| ⌘0 / ⌘9 in EPUB and PDF | Fit height / fit width |
| ⌘W | Close the open book, or close its tab from the Library |
| ⌘F | Search the current book |
| ⌘G / ⇧⌘G | Next / previous search result |
| ⌘+ or ⌘= / ⌘− | Adjust text size or zoom a PDF |
| ⌘0 outside EPUB and PDF | Reset reading font size |
| Esc | Dismiss a footnote or close open reader controls |

## Related projects

- [Eduba Scriptorium](https://github.com/changjonglee96/Eduba-Scriptorium) for Bible and Ancient Near Eastern studies.
- [Eduba Note](https://github.com/changjonglee96/eduba-note-Obsidian-Theme), an Obsidian theme for reading and academic writing.

---

## 한국어

Eduba Ebook Reader는 종이책처럼 읽을 수 있는 화면, 폴더로 정리하는 서재, Mac 간 선택적 동기화를 제공하는 로컬 중심 전자책 앱입니다. 3.x는 macOS 앱을 Swift와 AppKit으로 구성하고, 본문을 WKWebView로 표시합니다.

**한 페이지**에서는 머리말과 페이지 번호, 하단 각주를 포함한 한 면 전체를 볼 수 있습니다.

![EPUB 한 페이지 전체가 보이는 PDF 레이아웃](docs/epub-pdf-single.png)

**스크롤**에서는 페이지를 연속으로 읽을 수 있습니다. 아래 화면은 페이지 중간에서 보이는 하단 각주와 다음 페이지 시작 부분을 보여 줍니다.

![EPUB 스크롤 보기에서 페이지 중간과 하단 각주, 다음 페이지가 함께 표시된 화면](docs/epub-pdf-scroll.png)

### 설치와 서재 이전

[Apple Silicon용 3.0.5 DMG](https://github.com/changjonglee96/eduba-ebook-reader/releases/download/v3.0.5/Eduba-Ebook-Reader-3.0.5-arm64.dmg)를 열고 **Eduba Ebook Reader**를 응용 프로그램 폴더로 옮기세요. Apple Silicon Mac과 macOS 14 이상이 필요합니다. 이 설치 파일은 ad-hoc 서명되었으며 Apple 공증은 적용되지 않았습니다.

**macOS에서 처음 열기.** Apple 공증이 적용되지 않아 처음 실행할 때 macOS가 앱을 차단할 수 있습니다. 이 GitHub 공식 릴리스에서 내려받은 경우 아래 순서로 여세요.

1. **Eduba Ebook Reader**를 **응용 프로그램**에 복사한 뒤, 해당 폴더에서 앱을 한 번 열어 보고 경고창을 닫습니다.
2. **시스템 설정 → 개인정보 보호 및 보안**에서 **보안** 항목까지 내려가 Eduba Ebook Reader 옆의 **그래도 열기**를 누릅니다.
3. 확인 창에서 **열기** 또는 **그래도 열기**를 눌러 승인합니다. 이후에는 같은 앱을 평소처럼 열 수 있습니다.

[Apple의 앱 열기 안내](https://support.apple.com/ko-kr/102445)를 참고하세요.

처음 실행하면 기존 Electron 서재의 책, 폴더, 하이라이트, 메모, 읽던 위치가 별도 저장소에 복사됩니다. 원본 서재와 **Eduba Reader 2.0.6**도 계속 사용할 수 있습니다. 새 앱에서는 동기화가 꺼진 상태로 시작합니다. 복사된 서재를 확인한 뒤 필요하면 켜세요.

### 읽기와 이동

- 읽기 설정에서 **한 페이지**, **두 페이지**, **스크롤**을 선택합니다. 페이지 보기에서는 화살표로 넘기고, 스크롤에서는 장을 이어 읽을 수 있습니다.
- EPUB에 출판본 페이지 정보가 있으면 로마 숫자나 1이 아닌 시작 번호를 그대로 표시합니다. 마지막 인쇄 페이지 번호를 확인할 수 있으면 `150/301`처럼 표시합니다. 원본 페이지 정보가 없는 EPUB에는 현재 레이아웃 기준 가상 페이지 번호가 나옵니다. 두 페이지 보기에서는 양쪽에 개별 번호가 표시되며, 스크롤에서는 오른쪽 여백이 충분할 때 페이지 정보와 목차 제목이 보입니다.
- 상단 검색 아이콘 옆 입력칸에 페이지 번호를 쓰고 **Return**을 누르면 이동합니다. 목차, 책 안에서 검색, 하이라이트·메모 목록으로도 이동할 수 있습니다. 책을 다시 열면 읽던 위치를 복원합니다.
- 탭마다 다른 책을 열어 둘 수 있습니다. 탭 표시줄이나 단축키로 전환하세요. 본문을 선택하면 하이라이트와 메모 메뉴가 열립니다. 지원되는 EPUB에서는 각주 번호를 눌러 현재 위치에서 각주를 읽을 수 있습니다.
- 목차가 있는 EPUB과 PDF에서는 항목 옆 화살표로 하위 목차를 펼치거나 접습니다. **목차** 제목 옆 버튼으로 전체 목록을 펼치거나 접을 수 있습니다. 책마다 마지막 상태를 기억합니다.

### Finder에서 EPUB 미리보기

Finder에서 EPUB을 선택하고 **스페이스바**를 누르세요. 종이색 화면 오른쪽의 목차를 클릭하면 장이나 세부 항목으로 이동합니다. 목차를 누르지 않아도 스크롤로 앞뒤 내용을 이어 읽을 수 있습니다. 목차 배경도 본문 종이색과 같습니다. 미리보기는 텍스트와 표지 중심이며 원래 서식과 삽화는 앱에서 확인하세요. 별도의 확장 기능이 Finder용 표지 썸네일을 제공합니다. 표지가 지정되지 않은 책은 앞부분에서 적절한 이미지를 찾습니다. macOS가 요청마다 사용할 확장 기능을 선택하므로 미리보기를 Eduba가 표시하더라도 썸네일은 Apple Books가 제공할 수 있습니다.

### 읽기 화면 조절

**에두바**는 Eduba Note의 흰 바탕과 먹색 글씨, 주황색 링크를 사용합니다. Markdown의 `##` 제목과 목차에 같은 번호가 붙고 인용문은 본문 너비를 채우는 모래색 상자로 표시됩니다. 기존 리넨 설정은 에두바로 바뀌며 선택한 본문 글꼴은 유지됩니다.

리플로우 문서는 한글·영문 글꼴, 글자 크기, 줄 간격, 자간, 문단 간격, 정렬을 조절할 수 있습니다. 모드에서 지원하는 내용 너비·높이와 여백을 조절할 수 있고 모드별로 값이 기억됩니다. **너비/높이 꽉 차게**는 창 크기를 따라가며 해제하면 이전 수동 값으로 돌아옵니다. 종이, 흰색, 에두바, 어두운 테마와 별도의 배경을 선택할 수 있습니다. **기본으로 설정**은 현재 Mac에 저장됩니다. PDF는 원본 페이지 형식을 유지하며 확대와 맞춤 보기를 지원합니다.

### EPUB을 PDF 레이아웃으로 읽기

EPUB을 열고 **읽기 설정 → 페이지 스타일 → PDF**를 선택하세요. 페이지 번호와 머리말이 표시되고 각주는 해당 페이지 아래에 배치됩니다. 한 페이지, 두 페이지, 스크롤 보기에서 글꼴과 여백 설정을 공유합니다. 높이 맞춤, 너비 맞춤, 직접 배율 조절을 지원하며, 언제든 EPUB 보기로 돌아갈 수 있습니다. PDF 레이아웃의 읽기 설정은 별도로 저장됩니다.

### 서재, 편집, 내보내기

EPUB, PDF, Markdown, TXT는 파일 선택 창이나 Finder에서 끌어다 놓아 가져올 수 있습니다. MOBI는 EPUB으로 변환해 가져옵니다. 폴더, 격자·목록 보기, 다 읽음 표시를 지원하고 서재에서 책 제목과 저자를 수정할 수 있습니다. 파일을 공유하거나 Finder에 표시하고, 내보내거나 Finder로 끌어낼 수 있습니다.

격자 보기에서 폴더는 작은 책장으로 표시됩니다. 폴더에 책을 넣거나 빼면 책장에 보이는 책등의 개수도 바뀌며, 아래 선반부터 채워집니다. 그림에는 책등이 최대 24개까지 보이고, 책장 아래에는 실제 책 수가 표시됩니다.

EPUB을 편집하면 서재에 별도의 수정본이 생성됩니다. Markdown과 TXT는 현재 파일에 저장할 수 있습니다. 서재의 책 설정에서 지원되는 문서를 PDF로 내보낼 때 용지와 글자 크기를 선택할 수 있습니다. 지원되는 EPUB 내보내기에는 하이라이트와 메모를 포함할 수 있습니다.

### 동기화와 언어

서재 오른쪽 위 톱니바퀴에서 한국어 또는 영어를 선택하고, 필요하면 여러 Mac에 같은 동기화 폴더를 지정하세요. 읽던 위치, 하이라이트·메모, 서재 정보를 동기화할 수 있습니다. 책 파일도 함께 옮기려면 책 파일 동기화를 켜세요. 페이지 레이아웃과 **기본으로 설정** 값은 각 Mac에 저장됩니다.

책 삭제가 동기화되면 동기화 폴더에서 삭제된 책의 사본과 주석, 읽던 위치를 확인한 뒤 정리합니다. 3.0.4부터는 등록된 Mac들이 삭제를 확인할 때까지 공통 파일 하나에 삭제 기록을 보관합니다. 구버전에서는 삭제된 폴더를 다시 만들거나 삭제를 인식하지 못할 수 있으므로 동기화를 재개하기 전에 같은 폴더를 쓰는 모든 Mac을 업데이트하세요. 보관할 책은 따로 백업해 두세요.

**3.0.0 사용자는 [3.0.5](https://github.com/changjonglee96/eduba-ebook-reader/releases/tag/v3.0.5)을 직접 다운로드하세요.** 저장소 이름이 바뀌어 3.0.0에서는 새 릴리스를 인식하지 못합니다. 3.0.1부터 변경된 주소로 확인합니다.

### 네이티브 macOS 앱 빌드

macOS 14 이상에서 Xcode 명령줄 도구, Python 3, Node.js 22, npm, pnpm 11을 준비하고 저장소 최상위 폴더에서 실행하세요. 빌드 과정에서 Node 런타임을 내려받아 체크섬을 확인하고 PDF 관련 의존성을 설치합니다.

```sh
(cd shared && pnpm install --frozen-lockfile --ignore-scripts)
zsh build.sh
```

빌드 결과는 `Eduba-build.zip`입니다. 테스트에서는 임시 앱을 꺼내 실행하고 종료할 때 Finder 등록을 해제합니다. `zsh smoke.sh`는 임시 서재에서 실행을 검사하고, `zsh package-release.sh`는 로컬 서명된 DMG를 만들고 검증합니다. 두 검사 모두 보조 화면이 필요합니다. 빌드한 앱을 일반 실행하면 설치된 앱과 같은 서재를 사용합니다.

[Native.swift](Native.swift)는 창과 WKWebView를 관리하고 [QuickLook](QuickLook)에는 Finder 미리보기와 썸네일 확장이 있습니다. [shared](shared)에는 React 읽기 화면, TypeScript 서비스와 기존 Electron 도구가 있습니다. 네이티브 앱은 Node.js로 공통 서비스를 실행하며 Electron은 포함하지 않습니다.

### 단축키

EPUB에서 ⌘0과 ⌘9는 현재 보기의 높이와 너비를 각각 창에 맞춥니다. 스크롤 보기는 항상 높이를 채웁니다. 읽기 설정에서 해당 ‘꽉 차게’를 해제하면 이전 크기로 돌아갑니다.

| 단축키 | 동작 |
| --- | --- |
| ← / ↑, → / ↓ | 페이지 보기에서 이전·다음 페이지, 스크롤 보기에서 화면 이동. 검색·하이라이트 목록에 초점이 있으면 결과 사이를 이동합니다. |
| ⌘T | 새 탭 |
| ⇧1–⇧9 | 번호로 탭 전환. 입력창과 편집기에서는 기호를 입력합니다. |
| EPUB과 PDF에서 ⌘1 / ⌘2 / ⌘3 | 한 페이지 / 두 페이지 / 스크롤 |
| EPUB과 PDF에서 ⌘0 / ⌘9 | 높이에 맞추기 / 너비에 맞추기 |
| ⌘W | 열린 책 닫기. 서재에서는 해당 탭 닫기 |
| ⌘F | 현재 책에서 검색 |
| ⌘G / ⇧⌘G | 다음 / 이전 검색 결과 |
| ⌘+ 또는 ⌘= / ⌘− | 글자 크기 조절 또는 PDF 확대 / 축소 |
| EPUB과 PDF 외 문서에서 ⌘0 | 글자 크기 초기화 |
| Esc | 각주 팝업 또는 열린 읽기 메뉴 닫기 |

### 자매 프로그램

- 성서와 고대 근동 연구 도구 [Eduba Scriptorium](https://github.com/changjonglee96/Eduba-Scriptorium)
- 독서와 학술 글쓰기를 위한 Obsidian 테마 [Eduba Note](https://github.com/changjonglee96/eduba-note-Obsidian-Theme)

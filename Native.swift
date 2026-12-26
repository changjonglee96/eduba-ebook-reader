import AppKit
import Darwin
import UniformTypeIdentifiers
import WebKit

typealias Record = [String: Any]

struct HostError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

final class RendererAssets: NSObject, WKURLSchemeHandler {
    let root: URL
    var openBook: ((WKWebView, WKURLSchemeTask, URL) -> Bool)?
    var stopBook: ((WKURLSchemeTask) -> Void)?
    init(root: URL) { self.root = root }
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "app" else {
            task.didFailWithError(URLError(.badURL)); return
        }
        if openBook?(webView,task,url) == true { return }
        let file = root.appendingPathComponent(url.path).standardizedFileURL.resolvingSymlinksInPath()
        guard file.path.hasPrefix(root.path + "/"), var data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist)); return
        }
        if url.path == "/print.html", let html = String(data: data, encoding: .utf8) {
            let policy = html.replacingOccurrences(of: #"<script type="module"[^>]*></script>"#,
                                                   with: "", options: .regularExpression)
            data = Data(policy.utf8)
        }
        let type: String
        switch file.pathExtension {
        case "js", "mjs": type = "text/javascript"
        case "css": type = "text/css"
        case "html": type = "text/html"
        case "wasm": type = "application/wasm"
        default: type = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: [
            "Content-Type": type, "Access-Control-Allow-Origin": "*",
            "Content-Security-Policy": "default-src 'self' data: blob: eduba-edit: eduba-cover:; script-src 'self' blob:; style-src 'self' 'unsafe-inline' blob: eduba-edit:; img-src 'self' data: blob: eduba-edit: eduba-cover:; frame-src 'self' blob: about:; connect-src 'self' blob: data: eduba-edit: eduba-cover:; worker-src 'self' blob:; object-src 'none'"
        ])!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) { stopBook?(task) }
}

extension Data {
    // Each JSON message ends with a literal LF. Escaped newlines are two bytes.
    func lineBreaks(_ found: (Int) -> Void) {
        withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
            guard let base = bytes.baseAddress else { return }
            var offset = 0
            while offset < bytes.count,
                  let match = memchr(base.advanced(by: offset), 10, bytes.count - offset) {
                offset = base.distance(to: UnsafeRawPointer(match))
                found(startIndex + offset)
                offset += 1
            }
        }
    }
}

final class ServiceConnection {
    let process = Process()
    private let output = Pipe()
    private let input = Pipe()
    private var pending = [Int: (Any?, String?) -> Void]()
    private let incoming = DispatchQueue(label: "eduba.service.incoming", qos: .userInitiated)
    private let outgoing = DispatchQueue(label: "eduba.service.outgoing", qos: .userInitiated)
    private var sequence = 0
    var event: (Record) -> Void = { _ in }

    func start(_ resources: URL, vault: URL, migrationSources: [URL]) throws {
        process.executableURL = resources.deletingLastPathComponent()
            .appendingPathComponent("MacOS/EdubaNode")
        process.arguments = [resources.appendingPathComponent("Host.cjs").path]
        var environment = ProcessInfo.processInfo.environment
        environment.removeValue(forKey: "NODE_OPTIONS")
        environment.removeValue(forKey: "NODE_PATH")
        environment["EDUBA_NATIVE_VAULT"] = vault.path
        environment["EDUBA_NATIVE_MIGRATION_SOURCES"] = String(decoding: try JSONEncoder().encode(migrationSources.map(\.path)), as: UTF8.self)
        process.environment = environment
        // The helper can close its input between isRunning and a queued write.
        // Let FileHandle report EPIPE instead of terminating the app.
        guard fcntl(input.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1) != -1 else {
            throw HostError("Could not configure the native service pipe.")
        }
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.standardError
        try process.run()
        incoming.async { [weak self] in self?.readMessages() }
    }

    func send(_ fields: Record, reply: ((Any?, String?) -> Void)? = nil) {
        guard process.isRunning else { reply?(nil, "Native service is unavailable."); return }
        sequence += 1
        let id = sequence
        if let reply { pending[id] = reply }
        let message = fields.merging(reply == nil ? [:] : ["id":id]) { _, value in value }
        // Large EPUB/PDF payloads must never encode or write to the pipe on the UI thread.
        outgoing.async { [weak self] in
            guard let self else { return }
            do {
                var data = try JSONSerialization.data(withJSONObject: message)
                data.append(10)
                try self.input.fileHandleForWriting.write(contentsOf: data)
            } catch {
                let reason = error.localizedDescription
                DispatchQueue.main.async { self.pending.removeValue(forKey:id)?(nil,reason) }
            }
        }
    }

    private func readMessages() {
        let file = output.fileHandleForReading
        var partial = Data()
        while true {
            let chunk = file.availableData
            if chunk.isEmpty { break }
            var start = chunk.startIndex
            // Only inspect new bytes. Searching the whole accumulated message for
            // every pipe read made book-sized JSON responses quadratic.
            chunk.lineBreaks { end in
                partial.append(contentsOf: chunk[start..<end])
                start = chunk.index(after:end)
                if let value = (try? JSONSerialization.jsonObject(with:partial)) as? Record {
                    DispatchQueue.main.async { self.deliver(value) }
                }
                partial.removeAll(keepingCapacity:false)
            }
            partial.append(contentsOf: chunk[start...])
        }
        // Deliver the last replies first, then notify UI clients that the worker stopped.
        process.waitUntilExit()
        let status = process.terminationStatus
        DispatchQueue.main.async {
            let callbacks = Array(self.pending.values)
            self.pending.removeAll()
            callbacks.forEach { $0(nil,"Native service stopped.") }
            self.event(["stopped":status])
        }
    }

    private func deliver(_ value: Record) {
        if let id = value["reply"] as? Int {
            pending.removeValue(forKey:id)?(value["value"],value["error"] as? String)
        } else { event(value) }
    }

}

final class ServiceAssets: NSObject, WKURLSchemeHandler {
    let connection: ServiceConnection
    private let covers: URL
    private let coverReads = DispatchQueue(label:"eduba.covers.read",qos:.userInitiated,attributes:.concurrent)
    private var active = Set<ObjectIdentifier>()

    init(_ connection: ServiceConnection, covers: URL) {
        self.connection = connection
        self.covers = covers
    }
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { task.didFailWithError(URLError(.badURL)); return }
        let key = ObjectIdentifier(task as AnyObject)
        active.insert(key)
        if url.scheme == "eduba-cover" {
            readCover(url, task:task, key:key)
            return
        }
        connection.send(["action": "resource", "url": url.absoluteString]) { [weak self] result, _ in
            guard self?.active.remove(key) != nil else { return }
            guard let info = result as? Record, let code = info["status"] as? Int,
                  let headers = info["headers"] as? [String: String], let encoded = info["data"] as? String,
                  let data = Data(base64Encoded: encoded),
                  let response = HTTPURLResponse(url: url, statusCode: code, httpVersion: nil, headerFields: headers) else {
                task.didFailWithError(URLError(.resourceUnavailable)); return
            }
            task.didReceive(response)
            task.didReceive(data)
            task.didFinish()
        }
    }
    private func readCover(_ url: URL, task: WKURLSchemeTask, key: ObjectIdentifier) {
        let fileName = url.lastPathComponent
        guard url.host == "cover", url.path == "/" + fileName, url.query == nil, url.fragment == nil,
              fileName.range(of:#"^[0-9a-f]{64}\.(jpg|png|gif|webp|svg|bmp)$"#,options:.regularExpression) != nil else {
            active.remove(key)
            task.didFailWithError(URLError(.badURL))
            return
        }
        let directory = covers
        coverReads.async { [weak self] in
            let root = directory.resolvingSymlinksInPath()
            let file = root.appendingPathComponent(fileName).resolvingSymlinksInPath()
            let data: Data?
            if root.lastPathComponent == "covers",
               root.deletingLastPathComponent().path == directory.deletingLastPathComponent().resolvingSymlinksInPath().path,
               file.deletingLastPathComponent().path == root.path,
               (try? file.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile) == true {
                data = try? Data(contentsOf:file,options:.mappedIfSafe)
            } else { data = nil }
            DispatchQueue.main.async {
                guard self?.active.remove(key) != nil else { return }
                let mime = UTType(filenameExtension:file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
                let response = HTTPURLResponse(url:url,statusCode:data == nil ? 404 : 200,httpVersion:nil,headerFields:[
                    "Content-Type":mime, "Cache-Control":data == nil ? "no-store" : "private, max-age=31536000, immutable",
                    "Content-Security-Policy":"default-src 'none'; sandbox"
                ])!
                task.didReceive(response)
                if let data { task.didReceive(data) }
                task.didFinish()
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        active.remove(ObjectIdentifier(task as AnyObject))
    }
}

// Serial access to a single Quartz document, independent of the UI and PDF.js.
// Reuse only data already authorized by a one-shot book read.
private final class PDFPreviews {
    private let queue = DispatchQueue(label:"eduba.pdf.preview",qos:.userInitiated)
    private var document: CGPDFDocument?
    private var bytes: Data?
    private let cache = NSCache<NSNumber, NSData>()
    let byteCount: Int
    init(_ data: Data) {
        byteCount = data.count
        bytes = data
        cache.countLimit = 72
        cache.totalCostLimit = 5_000_000
    }
    func request(_ number:Int, completion:@escaping (Data?)->Void) -> DispatchWorkItem {
        let work = DispatchWorkItem { [weak self] in
            let image = autoreleasepool { self?.render(number) }
            DispatchQueue.main.async { completion(image) }
        }
        queue.async(execute:work)
        return work
    }
    private func render(_ number:Int)->Data? {
        let key = NSNumber(value:number)
        if let hit = cache.object(forKey:key) { return hit as Data }
        if let bytes {
            defer { self.bytes = nil }
            if let provider = CGDataProvider(data: bytes as CFData) { document = CGPDFDocument(provider) }
        }
        guard let document, document.isUnlocked, number > 0, number <= document.numberOfPages,
              let page = document.page(at:number) else { return nil }
        let size = page.getBoxRect(.cropBox).size
        let longest = max(size.width,size.height)
        guard longest.isFinite, min(size.width,size.height)>0 else { return nil }
        let sideways = page.rotationAngle % 180 != 0
        let width = max(1,Int((sideways ? size.height : size.width)/longest*400))
        let height = max(1,Int((sideways ? size.width : size.height)/longest*400))
        guard let ctx = CGContext(data:nil,width:width,height:height,bitsPerComponent:8,bytesPerRow:0,
            space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        let rect = CGRect(x:0,y:0,width:width,height:height)
        ctx.setFillColor(gray:1,alpha:1)
        ctx.fill(rect)
        ctx.interpolationQuality = .low
        ctx.concatenate(page.getDrawingTransform(.cropBox,rect:rect,rotate:0,preserveAspectRatio:true))
        ctx.drawPDFPage(page)
        guard let image = ctx.makeImage(),
              let data = NSBitmapImageRep(cgImage:image).representation(using:.jpeg,properties:[.compressionFactor:0.72]) else { return nil }
        cache.setObject(data as NSData,forKey:key,cost:data.count)
        return data
    }
}

final class BookBytes {
    // Keep fast scrolling available when switching between open PDF tabs.
    // Bound retained inputs; an evicted tab still renders through PDF.js.
    private var previews = [String:PDFPreviews]()
    private var recent = [String]()
    private func remember(_ id:String, data:Data) {
        recent.removeAll { $0 == id }
        previews[id] = PDFPreviews(data)
        recent.append(id)
        while recent.count > 1 && (recent.count > 3 || previews.values.reduce(0, { $0 + $1.byteCount }) > 128*1024*1024) {
            releasePreviews(recent[0])
        }
    }
    private var jobs = [ObjectIdentifier:DispatchWorkItem]()
    func releasePreviews(_ id:String) {
        previews[id] = nil
        recent.removeAll { $0 == id }
    }

    private let root: URL
    private var tickets = [String:URL]()
    private var active = Set<ObjectIdentifier>()
    private let reads = DispatchQueue(label:"eduba.books.bytes",qos:.userInitiated,attributes:.concurrent)

    init(root: URL) { self.root = root }
    func issue(_ path: String) -> String? {
        let url = URL(fileURLWithPath:path).standardizedFileURL.resolvingSymlinksInPath()
        guard url.deletingLastPathComponent().path == root.resolvingSymlinksInPath().path else { return nil }
        let id = UUID().uuidString
        tickets[id] = url
        DispatchQueue.main.asyncAfter(deadline:.now()+30) { [weak self] in self?.tickets.removeValue(forKey:id) }
        return "eduba-ui://app/__book/" + id
    }

    func start(_ task: WKURLSchemeTask, url: URL) {
        if let query = url.query {
            let id = url.lastPathComponent
            guard let preview = previews[id], let number = Int(query), number > 0 else {
                task.didFailWithError(URLError(.resourceUnavailable))
                return
            }
            let key = ObjectIdentifier(task as AnyObject)
            if recent.last != id {
                recent.removeAll { $0 == id }
                recent.append(id)
            }
            jobs[key] = preview.request(number) { [weak self] image in
                guard self?.jobs.removeValue(forKey:key) != nil else { return }
                guard let image else { task.didFailWithError(URLError(.cannotDecodeContentData)); return }
                task.didReceive(URLResponse(url:url,mimeType:"image/jpeg",expectedContentLength:image.count,textEncodingName:nil))
                task.didReceive(image)
                task.didFinish()
            }
            return
        }
        guard let file = tickets.removeValue(forKey:url.lastPathComponent) else {
            task.didFailWithError(URLError(.noPermissionsToReadFile))
            return
        }
        let key = ObjectIdentifier(task as AnyObject)
        active.insert(key)
        reads.async { [weak self] in
            let result = Result { () throws -> Data in
                let values = try file.resourceValues(forKeys:[.isRegularFileKey])
                guard values.isRegularFile == true else { throw URLError(.cannotOpenFile) }
                let data = try Data(contentsOf:file, options:.mappedIfSafe)
                guard !data.isEmpty else { throw URLError(.zeroByteResource) }
                return data
            }
            DispatchQueue.main.async {
                guard self?.active.remove(key) != nil else { return }
                switch result {
                case .success(let data):
                    if file.pathExtension.lowercased() == "pdf" {
                        self?.remember(url.lastPathComponent,data:data)
                    }
                    let response = HTTPURLResponse(url:url,statusCode:200,httpVersion:nil,headerFields:[
                        "Content-Type":"application/octet-stream", "Content-Length":String(data.count),
                        "Access-Control-Allow-Origin":"*", "Cache-Control":"no-store",
                        "Content-Security-Policy":"default-src 'none'; sandbox"
                    ])!
                    task.didReceive(response)
                    task.didReceive(data)
                    task.didFinish()
                case .failure(let error): task.didFailWithError(error)
                }
            }
        }
    }
    func stop(_ task: WKURLSchemeTask) { jobs.removeValue(forKey:ObjectIdentifier(task as AnyObject))?.cancel(); active.remove(ObjectIdentifier(task as AnyObject)) }
}

final class LibraryWebView: WKWebView {
    var watchFinderDrop: (([URL]) -> Void)?

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if sender.draggingSource == nil {
            let files = sender.draggingPasteboard.readObjects(forClasses:[NSURL.self],
                options:[.urlReadingFileURLsOnly:true]) as? [URL] ?? []
            watchFinderDrop?(files)
        }
        return super.performDragOperation(sender)
    }
}

final class FinderDragFiles: NSObject, NSFilePromiseProviderDelegate {
    private let queue = OperationQueue()

    override init() {
        super.init()
        queue.name = "eduba.finder.copy"
        queue.maxConcurrentOperationCount = 2
    }

    func provider(for file: URL) -> NSFilePromiseProvider {
        let type = UTType(filenameExtension:file.pathExtension) ?? .data
        let promise = NSFilePromiseProvider(fileType:type.identifier,delegate:self)
        promise.userInfo = file
        return promise
    }

    func filePromiseProvider(_ promise: NSFilePromiseProvider, fileNameForType fileType: String) -> String {
        (promise.userInfo as? URL)?.lastPathComponent ?? "Eduba Document"
    }

    func operationQueue(for filePromiseProvider: NSFilePromiseProvider) -> OperationQueue { queue }

    func filePromiseProvider(_ promise: NSFilePromiseProvider, writePromiseTo url: URL,
                             completionHandler: @escaping (Error?) -> Void) {
        guard let file = promise.userInfo as? URL else {
            completionHandler(URLError(.fileDoesNotExist))
            return
        }
        do {
            try FileManager.default.copyItem(at:file,to:url)
            completionHandler(nil)
        } catch { completionHandler(error) }
    }
}

final class ReaderHost: NSObject, NSApplicationDelegate, WKScriptMessageHandlerWithReply,
                        WKNavigationDelegate, WKUIDelegate, NSWindowDelegate, NSDraggingSource {
    private let environment = ProcessInfo.processInfo.environment
    private let resources = Bundle.main.resourceURL!
    private let connection = ServiceConnection()
    private lazy var bookBytes = BookBytes(root:vault.appendingPathComponent("books"))
    private lazy var localAssets: RendererAssets = {
        let assets = RendererAssets(root:resources.appendingPathComponent("Renderer").resolvingSymlinksInPath())
        assets.openBook = { [weak self] view, task, url in
            guard url.path.hasPrefix("/__book/") else { return false }
            guard let self, view === self.web else {
                task.didFailWithError(URLError(.noPermissionsToReadFile))
                return true
            }
            self.bookBytes.start(task,url:url)
            return true
        }
        assets.stopBook = { [weak self] in self?.bookBytes.stop($0) }
        return assets
    }()
    private lazy var serviceAssets = ServiceAssets(connection, covers:vault.appendingPathComponent("covers"))
    private let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    private let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "Eduba Native Services"
    private var releaseStorage: Bool {
        Bundle.main.bundleIdentifier == "local.eduba.ebookreader" && environment["EDUBA_NATIVE_TEST_DATA"] == nil
    }
    private lazy var previewVault = support.appendingPathComponent("Eduba Native Services")
    private lazy var vault = environment["EDUBA_NATIVE_TEST_DATA"].map { URL(fileURLWithPath: $0) }
        ?? (releaseStorage ? support.appendingPathComponent("Eduba Ebook Reader/Library") : previewVault)
    private let window = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 1100, height: 800),
                                  styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                                  backing: .buffered, defer: false)
    private var bridgeSource = ""
    private lazy var web = makeView()
    private var lock: Int32 = -1
    private var quitting = false
    private var serviceStopped = false
    private var ready = false
    private var startupReplies: [(Any?, String?) -> Void] = []
    private func resolveStartup(_ error: String? = nil) {
        let callbacks = startupReplies
        startupReplies.removeAll()
        for callback in callbacks { callback(error == nil ? true : nil, error) }
    }
    private var appLocale = "ko"
    private var updateCheckInProgress = false
    private var startupUpdateChecked = false
    private var updateStateURL: URL { vault.appendingPathComponent("native-update-notice.json") }

    private func saveUpdateNotice(_ state: UpdateNoticeState) {
        do { try JSONEncoder().encode(state).write(to: updateStateURL, options: .atomic) }
        catch { NSLog("Could not save the update notification preference.") }
    }

    private func checkForUpdate(manual: Bool, completed: @escaping () -> Void = {}) {
        guard let tag = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
              let current = ReleaseVersion(tag), current >= ReleaseVersion("3.0.0")!,
              !updateCheckInProgress, smoke == nil else { completed(); return }
        let state = (try? JSONDecoder().decode(UpdateNoticeState.self,
                     from: Data(contentsOf: updateStateURL))) ?? UpdateNoticeState()
        guard manual || state.automatic else { completed(); return }
        updateCheckInProgress = true
        var request = URLRequest(url: EdubaRelease.endpoint, cachePolicy: .reloadIgnoringLocalCacheData,
                                 timeoutInterval: 10)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("Eduba-Reader/\(tag)", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
            let release: EdubaRelease?
            if (response as? HTTPURLResponse)?.statusCode == 200, let data {
                release = try? JSONDecoder().decode(EdubaRelease.self, from: data)
            } else { release = nil }
            DispatchQueue.main.async {
                guard let self else { completed(); return }
                let finish = { self.updateCheckInProgress = false; completed() }
                guard !self.quitting else { finish(); return }
                let ko = self.appLocale == "ko"
                let alert = NSAlert()
                if let release, release.isNewer(than: current), let page = release.trustedPage,
                   state.allows(release.tag_name, manual: manual) {
                    alert.messageText = ko ? "\(self.appName) 새 버전" : "\(self.appName) update available"
                    alert.informativeText = ko
                        ? "\(release.tag_name) 버전이 나왔습니다. GitHub에서 DMG를 내려받을 수 있습니다."
                        : "\(release.tag_name) is available. Download the DMG from GitHub."
                    alert.addButton(withTitle: ko ? "GitHub에서 보기" : "View on GitHub")
                    alert.addButton(withTitle: ko ? "취소" : "Cancel").keyEquivalent = "\u{1b}"
                    var shown = state
                    shown.record(release.tag_name, cancelled: false)
                    self.saveUpdateNotice(shown)
                    alert.beginSheetModal(for: self.window) { choice in
                        let cancelled = choice != .alertFirstButtonReturn
                        var next = state
                        next.record(release.tag_name, cancelled: cancelled)
                        if cancelled { self.saveUpdateNotice(next) }
                        if !cancelled { NSWorkspace.shared.open(page) }
                        finish()
                    }
                } else if manual {
                    if release == nil {
                        alert.messageText = ko ? "업데이트를 확인할 수 없습니다." : "Could not check for updates."
                    } else {
                        alert.messageText = ko ? "현재 최신 버전입니다." : "You’re up to date."
                    }
                    alert.addButton(withTitle: ko ? "확인" : "OK")
                    alert.beginSheetModal(for: self.window) { _ in finish() }
                } else { finish() }
            }
        }.resume()
    }

    private var pendingFiles = [String]()
    private var pointerMonitor: Any?
    private let readerArrowKeys: [UInt16:String] = [123:"ArrowLeft", 124:"ArrowRight", 125:"ArrowDown", 126:"ArrowUp"]
    private var lastDragEvent: NSEvent?
    private struct WindowDrag {
        let pointer: NSPoint
        let origin: NSPoint
        var expectedOrigin: NSPoint
    }
    private var windowDrag: WindowDrag?
    private lazy var windowStateFile = vault.appendingPathComponent("native-window.json")
    private var normalFrame: NSRect?
    private var stateSave: DispatchWorkItem?
    private var fullscreenTimer: Timer?
    private var fullscreenOffset: CGFloat = 0
    private var menuHeights: [NSNumber:CGFloat] = [:]
    private var fullscreenTransition = false
    private var rememberWindow: Bool { smoke == nil || environment["EDUBA_NATIVE_TEST_WINDOW_STATE"] == "1" }
    private static let printQueue = DispatchQueue(label:"eduba.pdf.compose", qos:.userInitiated)
    private var selectionStart: NSPoint?
    private var lastSelectionMotion: TimeInterval = 0
    private var windowDragRegions = [NSRect]()
    private var windowDragExcluded = [NSRect]()
    private var epubContextRegions = [NSRect]()
    private var epubContextExcluded = [NSRect]()
    private var queuedDrags = false
    private var finderDrop: (urls:[URL], at:TimeInterval)?
    private let finderDragFiles = FinderDragFiles()
    private var printJobs = [ObjectIdentifier: PrintJob]()
    private var testDialogs: Record = [:]
    private lazy var smoke = environment["EDUBA_NATIVE_SMOKE"]
    private var presentOnSecondary: Bool { environment["EDUBA_NATIVE_PRESENT_SECONDARY"] == "1" }
    private struct PrintJob {
        let token = UUID()
        let window: NSWindow
        let id: Int
        let reply: (Any?, String?) -> Void
        let paper: String
        let margin: CGFloat
        let isolated: Bool
        let destination: URL
        var pages = [PDFPrintPage]()
    }
    private struct PDFSlice {
        let start: Double
        let height: Double
        let tag: Record
        var data: Data? = nil
    }
    private struct PDFPrintPage {
        let origin: Double
        let height: Double
        var slices: [PDFSlice]
        let links: [Record]
        var data: Data? = nil
    }

    private func makeView(printSource: String? = nil) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(localAssets, forURLScheme: "eduba-ui")
        config.setURLSchemeHandler(serviceAssets, forURLScheme: "eduba-cover")
        config.setURLSchemeHandler(serviceAssets, forURLScheme: "eduba-edit")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "reader")
        config.userContentController.addUserScript(WKUserScript(source: bridgeSource, injectionTime: .atDocumentStart,
                                                               forMainFrameOnly: true))
        if let source = printSource {
            config.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentEnd,
                                                                   forMainFrameOnly: true))
        }
        let view = LibraryWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        if printSource == nil {
            view.uiDelegate = self
            view.watchFinderDrop = { [weak self] urls in
                self?.finderDrop = (urls,ProcessInfo.processInfo.systemUptime)
            }
        }
        return view
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if #available(macOS 26.0, *),
           let artwork = NSImage(contentsOf: resources.appendingPathComponent("App.icns")) {
            // Use the wood artwork directly in the running Dock tile.
            NSApp.applicationIconImage = artwork
        }
        do {
            if smoke != nil {
                guard let screen = NSScreen.screens.dropFirst().first else { throw HostError("Secondary display unavailable.") }
                let area = screen.visibleFrame
                window.setFrame(NSRect(x: area.midX - 530, y: area.midY - 400, width: 1060, height: 800), display: false)
                window.level = .floating
                if let file = environment["EDUBA_NATIVE_TEST_DIALOGS"],
                   let data = try? Data(contentsOf: URL(fileURLWithPath: file)),
                   let values = try? JSONSerialization.jsonObject(with: data) as? Record {
                    testDialogs = values
                }
                print("Native tests on \(screen.localizedName)"); fflush(stdout)
                DispatchQueue.main.asyncAfter(deadline: .now() + 65) {
                    fputs("Native integration test timed out.\n", stderr); exit(1)
                }
            }
            if smoke == nil, presentOnSecondary, let screen = NSScreen.screens.dropFirst().first {
                let area = screen.visibleFrame
                window.setFrame(NSRect(x:area.midX-550,y:area.midY-400,width:1100,height:800),display:false)
            }
            bridgeSource = try String(contentsOf: resources.appendingPathComponent("Bridge.js"), encoding: .utf8)
            let lockDirectory = releaseStorage ? vault.deletingLastPathComponent() : vault
            try FileManager.default.createDirectory(at: lockDirectory, withIntermediateDirectories: true)
            lock = Darwin.open(lockDirectory.appendingPathComponent("native.lock").path, O_CREAT | O_RDWR, 0o600)
            guard lock >= 0, flock(lock, LOCK_EX | LOCK_NB) == 0 else {
                throw HostError("This native Library is already open.")
            }
            connection.event = { [weak self] in self?.handle($0) }
            let sources = releaseStorage ? [support.appendingPathComponent("Folio Reader/Folio"), previewVault] : []
            try connection.start(resources, vault: vault, migrationSources: sources)
        } catch {
            if smoke != nil { fputs("\(error.localizedDescription)\n", stderr); exit(1) }
            NSAlert(error: error).runModal()
            NSApp.terminate(nil)
            return
        }
        window.title = appName
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.minSize = NSSize(width: 900, height: 650)
        window.delegate = self
        window.contentView = web
        web.load(URLRequest(url:URL(string:"eduba-ui://app/index.html")!))
        window.collectionBehavior.insert(.fullScreenPrimary)
        let restoreExpanded = !presentOnSecondary && restoreWindow()
        rememberMenuHeight()
        normalFrame = window.frame
        if restoreExpanded { window.zoom(nil) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        pointerMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseDragged, .leftMouseUp, .rightMouseDown, .keyDown]) { [weak self] event in
            guard let self else { return event }
            return self.handlePointer(event)
        }
    }

    private func handlePointer(_ event: NSEvent) -> NSEvent? {
        if event.type == .keyDown && window.isKeyWindow {
            if event.keyCode == 53 { sendSelectionPointer("escape",point:.zero) }
            let modifiers = event.modifierFlags.intersection([.command, .control, .option, .shift])
            let digits: [UInt16:String] = [18:"1",19:"2",20:"3",21:"4",23:"5",22:"6",26:"7",28:"8",25:"9"]
            let readerKey = modifiers.isEmpty ? readerArrowKeys[event.keyCode]
                : (modifiers == .shift ? digits[event.keyCode] : nil)
            if !epubContextRegions.isEmpty, let key = readerKey {
                web.callAsyncJavaScript("return nativeEPUBArrowKey(key, repeated)",
                    arguments: ["key":key, "repeated":event.isARepeat], in:nil, in:.page) { [weak self] result in
                    guard let self, (try? result.get() as? Bool) != true, self.window.isKeyWindow else { return }
                    self.window.sendEvent(event)
                }
                return nil
            }
            return event
        }
        if event.window === window {
            let point = webPoint(event)
            if event.type == .rightMouseDown || (event.type == .leftMouseDown && event.modifierFlags.contains(.control)) {
                if epubContextRegions.contains(where: { $0.contains(point) }),
                   !epubContextExcluded.contains(where: { $0.contains(point) }) {
                    sendSelectionPointer("context",point:point)
                    return nil
                }
                return event
            }
        }
        if event.type == .leftMouseDragged, event.window === window, let start = selectionStart,
           event.timestamp - lastSelectionMotion >= 1.0 / 60 {
            let point = webPoint(event)
            if hypot(point.x-start.x,point.y-start.y) >= 4 {
                lastSelectionMotion = event.timestamp
                sendSelectionPointer("move",point:point,dragged:true)
            }
        }
        if event.type == .leftMouseUp, let start = selectionStart {
            selectionStart = nil
            let point = event.window === window ? webPoint(event)
                : webPointInWindow(window.convertPoint(fromScreen:NSEvent.mouseLocation))
            let dragged = hypot(point.x-start.x,point.y-start.y) >= 4
            DispatchQueue.main.async { [weak self] in self?.sendSelectionPointer("end",point:point,dragged:dragged) }
        }
        if event.type == .leftMouseDown { selectionStart = nil }
        if event.type == .leftMouseUp || event.type == .leftMouseDown { windowDrag = nil }
        if event.type == .leftMouseDragged, var drag = windowDrag {
            // The window server normally takes over. A delivered drag with
            // an unchanged window origin means AppKit is still tracking it here.
            guard window.frame.origin == drag.expectedOrigin else {
                windowDrag = nil
                return event
            }
            let mouse = NSEvent.mouseLocation
            let origin = NSPoint(x: drag.origin.x + mouse.x - drag.pointer.x,
                                 y: drag.origin.y + mouse.y - drag.pointer.y)
            window.setFrameOrigin(origin)
            drag.expectedOrigin = window.frame.origin
            windowDrag = drag
            return nil
        }
        guard event.window === window else { return event }
        lastDragEvent = event.type == .leftMouseUp ? nil : event
        if event.type == .leftMouseUp { queuedDrags = false }
        guard event.type == .leftMouseDown, event.clickCount == 1 else { return event }
        let point = webPoint(event)
        guard window.isMovable, !window.styleMask.contains(.fullScreen),
              windowDragRegions.contains(where: { $0.contains(point) }),
              !windowDragExcluded.contains(where: { $0.contains(point) }) else {
            selectionStart = point
            lastSelectionMotion = event.timestamp
            sendSelectionPointer("start",point:point)
            return event
        }
        let origin = window.frame.origin
        windowDrag = WindowDrag(pointer: NSEvent.mouseLocation, origin: origin, expectedOrigin: origin)
        lastDragEvent = nil
        window.performDrag(with: event)
        return nil
    }

    private func sendSelectionPointer(_ phase: String, point: NSPoint, dragged: Bool = false) {
        web.callAsyncJavaScript("nativeEPUBSelectionPointer(phase, x, y, dragged)",
            arguments:["phase":phase,"x":point.x,"y":point.y,"dragged":dragged],
            in:nil,in:.page,completionHandler:nil)
    }

    private func webPoint(_ event: NSEvent) -> NSPoint {
        webPointInWindow(event.locationInWindow)
    }

    private func webPointInWindow(_ point: NSPoint) -> NSPoint {
        let location = web.convert(point, from: nil)
        return NSPoint(x: location.x, y: web.isFlipped ? location.y : web.bounds.height - location.y)
    }

    private let actions: [String: String] = [
        "readLayout": "read-layout", "saveLayout": "save-layout",
        "load": "load", "importFiles": "import", "read": "read", "saveBook": "save-book",
        "deleteBook": "delete-book", "deleteBooks": "delete-books", "saveAnnotation": "save-annotation",
        "deleteAnnotation": "delete-annotation", "saveLocale": "save-locale", "saveLibraryView": "save-library-view",
        "setReaderDefault": "set-reader-default", "createFolder": "create-folder", "renameFolder": "rename-folder",
        "deleteFolder": "delete-folder", "moveBooks": "move-books", "getSyncStatus": "get-sync-status",
        "chooseSyncFolder": "choose-sync-folder", "saveSyncPreferences": "save-sync-preferences", "syncNow": "sync-now",
        "disconnectSync": "disconnect-sync", "setAppleBooks": "set-apple-books", "getPdfPreferences": "pdf-preferences",
        "savePdfPreferences": "save-pdf-preferences", "exportPdf": "export-pdf", "getPrintJob": "print-job",
        "openEditor": "editor-open", "updateEditor": "editor-update", "saveEditor": "editor-save",
        "importEdited": "editor-import", "closeEditor": "editor-close", "prepareBookDrag": "prepare-book-drag",
        "shareBook": "share-book", "revealBook": "reveal-book", "exportBook": "export-book"
    ]
    private let notifications: [String: String] = [
        "externalFileReady": "external-file-ready", "startBookDrag": "start-book-drag",
        "startBooksDrag": "start-books-drag", "cancelEditorClose": "editor-cancel-close",
        "requestSyncUpdate": "sync-update-request"
    ]
    private let events: [String: String] = [
        "external-book-open": "ExternalBookOpen", "external-book-error": "ExternalBookError", "reader-find": "Find",
        "reader-close-book": "CloseBook", "reader-tab": "TabAction", "reader-font": "FontStep",
        "fullscreen-menubar": "FullscreenMenuBar", "editor-close-request": "EditorClose", "export-error": "ExportError",
        "locale-changed": "LocaleChange", "sync-update": "SyncUpdate"
    ]

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url, url.scheme == "eduba-ui",
              url.host == "app", let object = message.body as? Record, let method = object["method"] as? String,
              let args = object["args"] as? [Any], let view = message.webView else {
            replyHandler(nil, "Invalid native request."); return
        }
        if let job = printJobs[ObjectIdentifier(view)] {
            guard url.path == "/print.html", method == "getPrintJob" else {
                replyHandler(nil, "Operation unavailable in print view."); return
            }
            invoke("print-job", args: [], id: job.id, replyHandler)
            return
        }
        guard view === web, url.path == "/index.html", method != "getPrintJob" else {
            replyHandler(nil, "Invalid application window."); return
        }
        if method == "serviceReady" {
            if serviceStopped { replyHandler(nil, "Native service stopped.") }
            else if ready { replyHandler(true, nil) }
            else { startupReplies.append(replyHandler) }
            return
        }
        if method == "fullscreenState" {
            replyHandler(fullscreen, nil)
            return
        }
        if method == "checkForUpdate" {
            checkForUpdate(manual: true) { replyHandler(NSNull(), nil) }
            return
        }
        if method == "releasePDFPreviews" {
            if let id = args.first as? String { bookBytes.releasePreviews(id) }
            replyHandler(NSNull(), nil)
            return
        }
        if method == "nativeBookURL" {
            invoke("native-book-path",args:args) { [weak self] value, error in
                if let error { replyHandler(nil,error); return }
                guard let path = value as? String, let ticket = self?.bookBytes.issue(path) else {
                    replyHandler(nil,"Book is outside the managed Library."); return
                }
                replyHandler(ticket,nil)
            }
            return
        }
        if method == "titlebarPointer" {
            let location = web.convert(window.mouseLocationOutsideOfEventStream, from: nil)
            let y = web.isFlipped ? location.y : web.bounds.height - location.y
            replyHandler(window.isKeyWindow && web.bounds.contains(location)
                         ? ["x": location.x, "y": y] : NSNull(), nil)
        } else if method == "closeWindow" {
            replyHandler(NSNull(), nil)
            window.performClose(nil)
        } else if method == "updateWindowDragRegions" {
            func rectangles(_ index: Int) -> [NSRect] {
                guard args.indices.contains(index), let rows = args[index] as? [[Double]] else { return [] }
                return rows.compactMap { row in
                    guard row.count == 4, row.allSatisfy(\.isFinite), row[2] > 0, row[3] > 0 else { return nil }
                    return NSRect(x: row[0], y: row[1], width: row[2], height: row[3])
                }
            }
            windowDragRegions = rectangles(0)
            windowDragExcluded = rectangles(1)
            epubContextRegions = rectangles(2)
            epubContextExcluded = rectangles(3)
            replyHandler(NSNull(), nil)
        } else if method == "testReaderShortcut", smoke != nil,
                  let digit = args.first as? String,
                  let keyCode = ["1":18, "2":19, "3":20, "9":25, "0":29][digit] {
            let shifted = args.count == 2 && args.last as? String == "shift"
            let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: shifted ? [.shift] : [.command],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                context: nil, characters: digit, charactersIgnoringModifiers: digit,
                isARepeat: false, keyCode: UInt16(keyCode))
            if shifted, let event {
                // A mounted installer or a second test launch can take focus.
                // Restore it only in the test harness. Never bypass the normal key-window gate.
                guard window.isKeyWindow else {
                    fputs("Shortcut test waiting for the key window.\n", stderr)
                    window.makeKeyAndOrderFront(nil)
                    NSApp.activate(ignoringOtherApps:true)
                    replyHandler(false, nil)
                    return
                }
                if epubContextRegions.isEmpty { fputs("Shortcut test waiting for EPUB layout.\n", stderr) }
                replyHandler(handlePointer(event) == nil, nil)
            } else {
                replyHandler(event.map { NSApp.mainMenu?.performKeyEquivalent(with: $0) == true } ?? false, nil)
            }
        } else if method == "windowAudit", smoke != nil, environment["EDUBA_NATIVE_TEST_WINDOW_STATE"] == "1" {
            switch args.first as? String {
            case "close":
                window.performClose(nil)
            case "reopen":
                _ = applicationShouldHandleReopen(NSApp,hasVisibleWindows:false)
            case "move":
                window.setFrame(window.frame.insetBy(dx:25,dy:15),display:true)
            case "fullscreen":
                window.level = .normal
                window.toggleFullScreen(nil)
            case "edge", "middle":
                if let screen = window.screen, let primary = NSScreen.screens.first {
                    let atEdge = args.first as? String == "edge"
                    let y = atEdge ? screen.frame.maxY - 1 : screen.frame.midY
                    CGWarpMouseCursorPosition(CGPoint(x:screen.frame.midX,y:primary.frame.maxY-y))
                }
            default: break
            }
            let frame = window.frame
            replyHandler(["frame":[frame.minX,frame.minY,frame.width,frame.height],
                          "screen":window.screen?.localizedName ?? "", "fullscreen":fullscreen,
                          "offset":fullscreenOffset, "visible":window.isVisible,
                          "menus":NSApp.mainMenu?.items.compactMap { $0.submenu?.title } ?? []], nil)
        } else if method == "windowDragTestOrigin", smoke != nil {
            replyHandler(["y": window.frame.origin.y, "pressed": NSEvent.pressedMouseButtons & 1 != 0], nil)
        } else if method == "finderTestPoint", smoke != nil,
                  let path = environment["EDUBA_NATIVE_FINDER_POINT"], let x = args.first as? Double,
                  let y = args.dropFirst().first as? Double, let screen = window.screen,
                  let primary = NSScreen.screens.first {
            let local = NSPoint(x: x, y: web.isFlipped ? y : web.bounds.height - y)
            let point = window.convertPoint(toScreen: web.convert(local, to: nil))
            let area = screen.visibleFrame
            let frame = NSRect(x: area.minX + 30, y: area.minY + 34, width: 460, height: 420)
            let top = primary.frame.maxY
            let report: Record = ["source": [point.x, top - point.y], "target": [frame.midX, top - frame.midY],
                                  "finder": [frame.minX, top - frame.maxY, frame.maxX, top - frame.minY]]
            do {
                try JSONSerialization.data(withJSONObject: report).write(to: URL(fileURLWithPath: path), options: .atomic)
                replyHandler(NSNull(), nil)
            } catch { replyHandler(nil, error.localizedDescription) }
        } else if method == "importFinderDrop", let names = args.first as? [String] {
            let drop = finderDrop
            finderDrop = nil
            guard let drop, ProcessInfo.processInfo.systemUptime - drop.at < 5,
                  drop.urls.map(\.lastPathComponent) == names else {
                replyHandler(NSNull(),nil)
                return
            }
            connection.send(["action":"invoke","channel":"import-dropped",
                             "args":[drop.urls.map(\.path)]],reply:replyHandler)
        } else if method == "importData", let entries = args.first as? [Record] {
            connection.send(["action": "importData", "files": entries], reply: replyHandler)
        } else if let channel = actions[method] {
            invoke(channel, args: args, replyHandler)
        } else if let channel = notifications[method] {
            if method == "startBookDrag" || method == "startBooksDrag" {
                queuedDrags = true
                if environment["EDUBA_NATIVE_FINDER_POINT"] != nil { NSLog("Finder test: renderer requested a drag") }
            }
            connection.send(["action": "emit", "channel": channel, "args": args], reply: replyHandler)
        } else {
            replyHandler(nil, "Unknown native operation.")
        }
    }

    private func invoke(_ channel: String, args: [Any], id: Int? = nil, _ reply: @escaping (Any?, String?) -> Void) {
        var request: Record = ["action": "invoke", "channel": channel, "args": args]
        request["window"] = id
        connection.send(request, reply: reply)
    }

    private func emit(_ event: String, _ value: Any = NSNull()) {
        web.callAsyncJavaScript("nativeReaderEvent(name, data)", arguments: ["name": event, "data": value],
                                in: nil, in: .page, completionHandler: nil)
    }

    private func handle(_ message: Record) {
        if message["ready"] as? Bool == true {
            ready = true
            publishWindowState()
            resolveStartup()
            deliverFiles()
        } else if let menu = message["menu"] as? [Record] {
            appLocale = menu.contains { ($0["label"] as? String) == "편집" } ? "ko" : "en"
            installMenu(menu)
        } else if let event = message["event"] as? String, let target = events[event] {
            emit(target, message["data"] ?? NSNull())
        } else if let id = message["request"] as? Int, let action = message["action"] as? String {
            hostAction(action, message["args"] as? Record ?? [:]) { [weak self] value, error in
                var response: Record = ["response": id]
                response["value"] = value
                response["error"] = error
                self?.connection.send(response)
            }
        } else if let visibility = message["windowVisibility"] as? String {
            if visibility == "show" { showReaderWindow() }
            else if visibility == "hide" {
                saveWindowState()
                window.orderOut(nil)
                publishWindowState()
            }
        } else if let drag = message["drag"] as? Record {
            beginDrag(drag)
        } else if let path = message["reveal"] as? String {
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
        } else if let files = message["share"] as? [String] {
            NSSharingServicePicker(items: files.map { URL(fileURLWithPath: $0) })
                .show(relativeTo: web.bounds, of: web, preferredEdge: .minY)
        } else if let error = message["startupError"] as? Record {
            let text = error["detail"] as? String ?? "Native service could not start."
            if smoke != nil { fputs(text + "\n", stderr); exit(1) }
            serviceStopped = true
            resolveStartup(text)
            NSAlert(error: HostError(text)).runModal()
            NSApp.terminate(nil)
        } else if message["quit"] as? Bool == true {
            quitting = true
            NSApp.terminate(nil)
        } else if message["stopped"] != nil {
            guard !quitting, !serviceStopped else { return }
            resolveStartup("Native service stopped.")
            let reason = appLocale == "ko" ? "서재 서비스가 중단되었습니다. 저장하지 않은 내용을 복사한 뒤 앱을 다시 열어 주세요." : "The Library service stopped. Copy any unsaved text before reopening the app."
            if smoke == nil { NSAlert(error: HostError(reason)).beginSheetModal(for: window) }
            serviceStopped = true
            if smoke != nil { exit(1) }
        }
    }

    private func hostAction(_ action: String, _ args: Record, _ reply: @escaping (Any?, String?) -> Void) {
        if smoke != nil, var preset = testDialogs[action] as? Record {
            if action == "save", let name = args["defaultPath"] as? String, let file = preset["filePath"] as? String,
               name.contains("MOBI") {
                preset["filePath"] = URL(fileURLWithPath: file).deletingLastPathComponent().appendingPathComponent("Native Cover.pdf").path
            }
            reply(preset, nil)
            return
        }
        switch action {
        case "open":
            let panel = NSOpenPanel()
            let properties = args["properties"] as? [String] ?? []
            panel.canChooseDirectories = properties.contains("openDirectory")
            panel.canChooseFiles = !panel.canChooseDirectories
            panel.canCreateDirectories = properties.contains("createDirectory")
            panel.allowsMultipleSelection = properties.contains("multiSelections")
            panel.title = args["title"] as? String ?? appName
            if let prompt = args["buttonLabel"] as? String { panel.prompt = prompt }
            if let filter = (args["filters"] as? [Record])?.first?["extensions"] as? [String] {
                panel.allowedContentTypes = filter.compactMap { UTType(filenameExtension: $0) }
            }
            panel.beginSheetModal(for: window) { result in
                reply(["canceled": result != .OK, "filePaths": result == .OK ? panel.urls.map(\.path) : []], nil)
            }
        case "save":
            let panel = NSSavePanel()
            panel.title = args["title"] as? String ?? appName
            if let path = args["defaultPath"] as? String {
                let url = URL(fileURLWithPath: path)
                panel.nameFieldStringValue = url.lastPathComponent
                panel.directoryURL = url.deletingLastPathComponent()
            }
            if let filter = (args["filters"] as? [Record])?.first?["extensions"] as? [String] {
                panel.allowedContentTypes = filter.compactMap { UTType(filenameExtension: $0) }
            }
            panel.beginSheetModal(for: window) { result in
                guard result == .OK, let url = panel.url else { reply(["canceled": true], nil); return }
                let destination = url.standardizedFileURL.resolvingSymlinksInPath().path
                let root = self.vault.resolvingSymlinksInPath().path
                guard !destination.hasPrefix(root + "/") else { reply(nil, "Choose a location outside the Library."); return }
                reply(["canceled": false, "filePath": url.path], nil)
            }
        case "alert":
            let alert = NSAlert()
            alert.messageText = args["message"] as? String ?? appName
            alert.informativeText = args["detail"] as? String ?? ""
            for title in args["buttons"] as? [String] ?? ["OK"] { alert.addButton(withTitle: title) }
            if let cancel = args["cancelId"] as? Int, alert.buttons.indices.contains(cancel) {
                alert.buttons[cancel].keyEquivalent = "\u{1b}"
            }
            if let selection = args["defaultId"] as? Int, alert.buttons.indices.contains(selection),
               alert.buttons[selection].keyEquivalent != "\u{1b}" {
                for button in alert.buttons where button.keyEquivalent == "\r" { button.keyEquivalent = "" }
                alert.buttons[selection].keyEquivalent = "\r"
            }
            alert.beginSheetModal(for: window) { result in
                reply(["response": result.rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue], nil)
            }
        case "external":
            if let raw = args["url"] as? String, let url = URL(string: raw),
               url.scheme == "x-apple.systempreferences" { NSWorkspace.shared.open(url) }
            reply(NSNull(), nil)
        case "print":
            guard let id = args["id"] as? Int, let path = args["destination"] as? String else {
                reply(nil, "Missing print job."); return
            }
            let destination = URL(fileURLWithPath:path).standardizedFileURL
            let folder = destination.deletingLastPathComponent().resolvingSymlinksInPath()
            guard folder.deletingLastPathComponent().path == vault.resolvingSymlinksInPath().path,
                  folder.lastPathComponent.hasPrefix("native-print-"),
                  ["shared.pdf","isolated.pdf"].contains(destination.lastPathComponent) else {
                reply(nil,"Invalid temporary PDF destination."); return
            }
            invoke("print-job", args: [], id: id) { [weak self] value, error in
                guard let self, let body = value as? Record else { reply(nil, error ?? "Missing print job."); return }
                let paper = (body["options"] as? Record)?["paperSize"] as? String ?? "A4"
                let settings = body["settings"] as? Record
                let mode = settings?["mode"] as? String ?? "scroll"
                let layout = (settings?["layoutByMode"] as? Record)?[mode] as? Record
                let pixels = layout?["pageMargin"] as? Double ?? 52
                let margin = max(12, min(28, pixels * 25.4 / 96)) * 72 / 25.4
                self.startPrint(id: id, paper: paper, margin: margin, isolated: args["isolated"] as? Bool == true, destination:folder.appendingPathComponent(destination.lastPathComponent), reply: reply)
            }
        default: reply(nil, "Unknown macOS operation.")
        }
    }

    private func startPrint(id: Int, paper: String, margin: CGFloat, isolated: Bool, destination: URL, reply: @escaping (Any?, String?) -> Void) {
        let source: String
        do { source = try String(contentsOf: resources.appendingPathComponent("PrintRenderer.js"), encoding: .utf8) }
        catch { reply(nil,error.localizedDescription); return }
        let view = makeView(printSource: source)
        let display = window.screen ?? NSScreen.main
        let area = display?.visibleFrame ?? window.frame
        let panel = NSWindow(contentRect: NSRect(x: area.minX + 18, y: area.minY + 18, width: 640,
                                                height: min(900, area.height - 40)),
                             styleMask: [.titled], backing: .buffered, defer: false, screen: display)
        // NSWindow's screen-relative initializer can offset the supplied coordinates.
        panel.setFrameOrigin(NSPoint(x: area.minX + 18, y: area.minY + 18))
        panel.title = "\(appName) • PDF"
        panel.contentView = view
        panel.isReleasedWhenClosed = false
        panel.level = .floating
        let key = ObjectIdentifier(view)
        printJobs[key] = PrintJob(window: panel, id: id, reply: reply, paper: paper, margin: margin, isolated: isolated, destination: destination)
        panel.orderFrontRegardless()
        view.load(URLRequest(url: URL(string: "eduba-ui://app/print.html")!))
        let token = printJobs[key]?.token
        DispatchQueue.main.asyncAfter(deadline: .now() + 75) { [weak self] in
            // A released web view's address may be reused by another export.
            guard let token, self?.printJobs[key]?.token == token else { return }
            self?.finishPrint(key, bytes: nil, error: "PDF rendering timed out.")
        }
    }

    private func finishPrint(_ key: ObjectIdentifier, bytes: Data?, error: String?) {
        guard let job = printJobs.removeValue(forKey: key) else { return }
        job.window.orderOut(nil)
        job.window.close()
        if let error { NSLog("Native PDF export: %@", error) }
        guard let bytes else { job.reply(nil,error ?? "Missing PDF bytes."); return }
        Self.printQueue.async {
            let result = Result { try bytes.write(to:job.destination,options:.withoutOverwriting) }
            DispatchQueue.main.async {
                switch result {
                case .success: job.reply(true,nil)
                case .failure(let error): job.reply(nil,error.localizedDescription)
                }
            }
        }
    }

    private func renderPDF(_ view: WKWebView, _ key: ObjectIdentifier) {
        view.callAsyncJavaScript("return await window.__edubaPrintReady", arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self, let job = self.printJobs[key] else { return }
            do {
                guard try result.get() as? Bool == true else { throw HostError("Print page did not finish.") }
                let sizes: [String: CGSize] = ["A4": CGSize(width: 595.28, height: 841.89),
                    "A5": CGSize(width: 419.53, height: 595.28), "B5": CGSize(width: 498.9, height: 708.66),
                    "Letter": CGSize(width: 612, height: 792), "Legal": CGSize(width: 612, height: 1008)]
                let paper = sizes[job.paper] ?? sizes["A4"]!
                let vertical = 18.0 * 72 / 25.4
                let width = floor((paper.width - 2 * job.margin) / 0.75)
                let height = floor((paper.height - 2 * vertical) / 0.75)
                let script = try String(contentsOf: self.resources.appendingPathComponent("PrintPagination.js"), encoding: .utf8)
                view.callAsyncJavaScript(script, arguments: ["width": width, "height": height], in: nil, in: .page) { result in
                    do {
                        guard let pages = try result.get() as? [Record], !pages.isEmpty else {
                            throw HostError("Print document has no pages.")
                        }
                        self.printJobs[key]?.pages = pages.compactMap { page in
                            guard let origin = page["y"] as? Double, let height = page["height"] as? Double else { return nil }
                            let tags = page["tags"] as? [Record] ?? []
                            let slices = tags.compactMap { tag -> PDFSlice? in
                                guard let start = tag["start"] as? Double, let end = tag["end"] as? Double, end > start else { return nil }
                                return PDFSlice(start:start, height:end-start, tag:tag)
                            }
                            return PDFPrintPage(origin:origin, height:height, slices:slices.isEmpty ?
                                [PDFSlice(start:0,height:height,tag:[:])] : slices, links:page["links"] as? [Record] ?? [])
                        }
                        let margin = CGPoint(x:job.margin,y:vertical)
                        if job.isolated {
                            self.capture(view,key:key,paper:paper,width:width,margin:margin,pageIndex:0,bandIndex:0)
                        } else {
                            self.capturePages(view,key:key,paper:paper,width:width,margin:margin,from:0)
                        }
                    } catch { self.finishPrint(key, bytes: nil, error: error.localizedDescription) }
                }
            } catch { self.finishPrint(key, bytes: nil, error: error.localizedDescription) }
        }
    }

    private func capturePages(_ view: WKWebView, key: ObjectIdentifier, paper: CGSize,
                              width: CGFloat, margin: CGPoint, from first: Int) {
        guard let job = printJobs[key] else { return }
        guard first < job.pages.count else {
            composePDF(key,job:job,paper:paper,margin:margin)
            return
        }
        let end = min(first+4,job.pages.count)
        var remaining = end-first
        for index in first..<end {
            let page = job.pages[index]
            let configuration = WKPDFConfiguration()
            configuration.rect = CGRect(x:0,y:page.origin,width:width,height:page.height)
            view.createPDF(configuration:configuration) { [weak self] result in
                guard let self, self.printJobs[key] != nil else { return }
                switch result {
                case .success(let data):
                    self.printJobs[key]?.pages[index].data = data
                    remaining -= 1
                    if remaining == 0 {
                        self.capturePages(view,key:key,paper:paper,width:width,margin:margin,from:end)
                    }
                case .failure(let error):
                    self.finishPrint(key,bytes:nil,error:error.localizedDescription)
                }
            }
        }
    }

    private func composePDF(_ key: ObjectIdentifier, job: PrintJob, paper: CGSize, margin: CGPoint) {
        Self.printQueue.async {
            let result = Result { try self.taggedPDF(job.pages,paper:paper,margin:margin) }
            DispatchQueue.main.async {
                guard self.printJobs[key]?.token == job.token else { return }
                switch result {
                case .success(let bytes): self.finishPrint(key,bytes:bytes,error:nil)
                case .failure(let error): self.finishPrint(key,bytes:nil,error:error.localizedDescription)
                }
            }
        }
    }

    private func capture(_ view: WKWebView, key: ObjectIdentifier, paper: CGSize, width: CGFloat,
                         margin: CGPoint, pageIndex: Int, bandIndex: Int) {
        guard let job = printJobs[key] else { return }
        if pageIndex == job.pages.count {
            composePDF(key,job:job,paper:paper,margin:margin)
            return
        }
        let page = job.pages[pageIndex]
        let band = job.isolated ? page.slices[bandIndex] : nil
        let configuration = WKPDFConfiguration()
        configuration.rect = CGRect(x:0, y:page.origin + (band?.start ?? 0),
                                     width:width, height:band?.height ?? page.height)
        view.createPDF(configuration:configuration) { [weak self] result in
            guard let self, self.printJobs[key] != nil else { return }
            do {
                let bytes = try result.get()
                let moreBands = job.isolated && bandIndex + 1 < page.slices.count
                if job.isolated { self.printJobs[key]?.pages[pageIndex].slices[bandIndex].data = bytes }
                else { self.printJobs[key]?.pages[pageIndex].data = bytes }
                self.capture(view,key:key,paper:paper,width:width,margin:margin,
                             pageIndex:moreBands ? pageIndex : pageIndex+1,bandIndex:moreBands ? bandIndex+1 : 0)
            } catch { self.finishPrint(key,bytes:nil,error:error.localizedDescription) }
        }
    }

    private func taggedPDF(_ pages: [PDFPrintPage], paper: CGSize, margin: CGPoint) throws -> Data {
        let data = NSMutableData()
        var box = CGRect(origin: .zero, size: paper)
        guard let consumer = CGDataConsumer(data: data), let pdf = CGContext(consumer: consumer, mediaBox: &box, nil),
              !pages.isEmpty else { throw HostError("Could not create PDF document.") }
        let roles: [String: CGPDFTagType] = [
            "h1": .header1, "h2": .header2, "h3": .header3, "h4": .header4, "h5": .header5, "h6": .header6,
            "figure": .figure, "li": .listItem, "blockquote": .blockQuote, "pre": .code,
            "table": .table, "note": .note
        ]
        let tagging = pdfTagging(pdf)
        for source in pages {
            func document(_ payload: Data?) -> CGPDFDocument? {
                guard let payload, let provider = CGDataProvider(data:payload as CFData) else { return nil }
                return CGPDFDocument(provider)
            }
            let shared = document(source.data)
            let top = paper.height - margin.y
            pdf.beginPDFPage(nil)
            tagging.begin()
            for slice in source.slices {
                guard let document = shared ?? document(slice.data), let page = document.page(at:1) else {
                    throw HostError("Invalid WebKit PDF capture.")
                }
                let fragment = page.getBoxRect(.mediaBox)
                let role = roles[slice.tag["role"] as? String ?? ""] ?? .paragraph
                let text = (slice.tag["text"] as? String).flatMap { $0.isEmpty ? nil : $0 }
                let alt = (slice.tag["alt"] as? String).flatMap { $0.isEmpty ? nil : $0 }
                let lang = (slice.tag["lang"] as? String).flatMap { $0.isEmpty ? nil : $0 }
                func draw() {
                    pdf.saveGState()
                    if shared != nil {
                        // Reuse the same vector page and its font resources in every marked band.
                        pdf.clip(to:CGRect(x:margin.x,y:top-(slice.start+slice.height)*0.75,
                                           width:fragment.width*0.75,height:slice.height*0.75))
                    }
                    let bottom = top - (fragment.height + (shared == nil ? slice.start : 0))*0.75
                    pdf.translateBy(x:margin.x,y:bottom)
                    pdf.scaleBy(x:0.75,y:0.75)
                    pdf.translateBy(x:-fragment.minX,y:-fragment.minY)
                    pdf.drawPDFPage(page)
                    pdf.restoreGState()
                }
                try tagging.content(role,text,alt,lang,draw)
            }
            try tagging.end()
            for link in source.links {
                guard let address = link["url"] as? String, let url = URL(string:address),
                      ["https","http","mailto"].contains(url.scheme?.lowercased() ?? ""),
                      let x = link["x"] as? Double, let y = link["y"] as? Double,
                      let width = link["width"] as? Double, let height = link["height"] as? Double else { continue }
                pdf.setURL(url as CFURL, for:CGRect(x:margin.x+x*0.75, y:top-(y+height)*0.75,
                                                   width:width*0.75,height:height*0.75))
            }
            pdf.endPDFPage()
        }
        try tagging.finish()
        pdf.closePDF()
        return data as Data
    }

    private struct PDFTagging {
        let begin: () -> Void
        let content: (CGPDFTagType,String?,String?,String?,() -> Void) throws -> Void
        let end: () throws -> Void
        let finish: () throws -> Void
    }

    private func pdfTagging(_ pdf: CGContext) -> PDFTagging {
        if #available(macOS 27.0, *) {
            let root = CGPDFStructureElement(tagType:.document)
            var section = CGPDFStructureElement(tagType:.section)
            return PDFTagging(begin:{ section = CGPDFStructureElement(tagType:.section) },
                content:{ role,text,alt,_,draw in
                    guard let content = pdf.beginMarkedContentSequence(role) else { throw HostError("Could not tag PDF content.") }
                    draw()
                    pdf.endMarkedContentSequence()
                    let element = CGPDFStructureElement(tagType:role, attributes:.init(alternativeText:alt, actualText:text))
                    guard element.addMarkedContentItem(content) == 0, section.addChild(element) == 0 else {
                        throw HostError("Could not attach PDF structure.")
                    }
                }, end:{
                    guard root.addChild(section) == 0 else { throw HostError("Could not attach PDF section.") }
                }, finish:{
                    guard pdf.addStructureTreeRootChild(root) == 0 else { throw HostError("Could not write PDF structure.") }
                })
        }
        return PDFTagging(begin:{ CGPDFContextBeginTag(pdf,.section,[:] as CFDictionary) },
            content:{ role,text,alt,lang,draw in
                var properties = [CFString:String]()
                properties[CGPDFTagProperty.actualText.rawValue] = text
                properties[CGPDFTagProperty.alternativeText.rawValue] = alt
                properties[CGPDFTagProperty.languageText.rawValue] = lang
                CGPDFContextBeginTag(pdf,role,properties as CFDictionary)
                draw()
                CGPDFContextEndTag(pdf)
            }, end:{ CGPDFContextEndTag(pdf) }, finish:{})
    }

    private func beginDrag(_ drag: Record) {
        guard let files = drag["files"] as? [String], !files.isEmpty else { return }
        if smoke != nil, let path = environment["EDUBA_NATIVE_TEST_DRAG"] {
            if let data = try? JSONSerialization.data(withJSONObject: files) {
                try? data.write(to: URL(fileURLWithPath: path), options: .atomic)
            }
            emit("NativeTestDrag", files)
            return
        }
        guard queuedDrags, let event = lastDragEvent, NSEvent.pressedMouseButtons & 1 != 0 else {
            if environment["EDUBA_NATIVE_FINDER_POINT"] != nil { NSLog("Finder test: drag gesture no longer active") }
            return
        }
        if environment["EDUBA_NATIVE_FINDER_POINT"] != nil { NSLog("Finder test: starting native session") }
        queuedDrags = false
        let location = web.convert(event.locationInWindow, from: nil)
        let items = files.enumerated().map { index, file in
            let item = NSDraggingItem(pasteboardWriter: finderDragFiles.provider(for:URL(fileURLWithPath:file)))
            let image = index == 0 ? dragIcon(drag["icon"] as? String, file) : NSWorkspace.shared.icon(forFile: file)
            item.setDraggingFrame(NSRect(x: location.x - 28 + CGFloat(index % 3) * 5,
                                        y: location.y - 28 + CGFloat(index % 3) * 5,
                                        width: 56, height: 56), contents: image)
            return item
        }
        web.beginDraggingSession(with: items, event: event, source: self)
    }

    private func dragIcon(_ source: String?, _ file: String) -> NSImage {
        if let source, source.hasPrefix("data:"), let suffix = source.split(separator: ",", maxSplits: 1).last,
           let data = Data(base64Encoded: String(suffix)), let image = NSImage(data: data) { return image }
        if let source, let image = NSImage(contentsOfFile: source) { return image }
        return NSWorkspace.shared.icon(forFile: file)
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        context == .withinApplication ? [.copy, .move] : .copy
    }

    func draggingSession(_ session: NSDraggingSession, endedAt screenPoint: NSPoint, operation: NSDragOperation) {
        if environment["EDUBA_NATIVE_FINDER_POINT"] != nil {
            NSLog("Finder test: drag ended with operation %lu at %@", operation.rawValue, NSStringFromPoint(screenPoint))
        }
    }

    func application(_ sender: NSApplication, openFiles filenames: [String]) {
        pendingFiles.append(contentsOf: filenames)
        deliverFiles()
        sender.reply(toOpenOrPrint: .success)
    }

    private func deliverFiles() {
        guard ready, !pendingFiles.isEmpty else { return }
        connection.send(["action": "openFiles", "files": pendingFiles])
        pendingFiles.removeAll()
    }

    private struct SavedWindow: Codable {
        let frame: CGRect
        let expanded: Bool
    }

    private var fullscreen: Bool { window.styleMask.contains(.fullScreen) }

    private func restoreWindow() -> Bool {
        guard rememberWindow,
              let data = try? Data(contentsOf: windowStateFile),
              let saved = try? JSONDecoder().decode(SavedWindow.self, from: data),
              [saved.frame.minX,saved.frame.minY,saved.frame.width,saved.frame.height].allSatisfy(\.isFinite),
              saved.frame.width >= window.minSize.width, saved.frame.height >= window.minSize.height,
              NSScreen.screens.contains(where: {
                  let visible = $0.visibleFrame.intersection(saved.frame)
                  return visible.width >= 200 && visible.height >= 100
              }) else { return false }
        window.setFrame(saved.frame,display:false)
        return saved.expanded
    }

    private func saveWindowState() {
        guard rememberWindow, let frame = normalFrame else { return }
        do {
            let saved = SavedWindow(frame:frame, expanded: fullscreen || window.isZoomed)
            try JSONEncoder().encode(saved).write(to:windowStateFile,options:.atomic)
        } catch { NSLog("Window state could not be saved: %@", error.localizedDescription) }
    }

    private func windowGeometryChanged() {
        if !fullscreen && !fullscreenTransition && !window.isZoomed { normalFrame = window.frame }
        rememberMenuHeight()
        publishWindowState()
        guard rememberWindow else { return }
        stateSave?.cancel()
        let save = DispatchWorkItem { [weak self] in self?.saveWindowState() }
        stateSave = save
        DispatchQueue.main.asyncAfter(deadline:.now() + 0.4,execute:save)
    }

    private func publishWindowState() {
        guard ready else { return }
        let frame = window.frame
        let top = NSScreen.screens.first?.frame.maxY ?? frame.maxY
        connection.send(["action":"windowState","state":[
            "bounds":["x":frame.minX,"y":top-frame.maxY,"width":frame.width,"height":frame.height],
            "fullscreen":fullscreen, "focused":window.isKeyWindow,
            "visible":window.isVisible, "minimized":window.isMiniaturized
        ]])
    }

    private func rememberMenuHeight() {
        guard !fullscreen, !fullscreenTransition, let screen = window.screen,
              let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return }
        let height = screen.frame.maxY - screen.visibleFrame.maxY
        if height > 0 { menuHeights[id] = height }
    }

    private func setFullscreenOffset(_ offset: CGFloat) {
        guard fullscreenOffset != offset else { return }
        fullscreenOffset = offset
        emit("FullscreenMenuBar",offset)
    }

    private func followFullscreenMenu() {
        guard fullscreen, window.isKeyWindow, let screen = window.screen,
              window.frame.maxY >= screen.frame.maxY - 1 else { setFullscreenOffset(0); return }
        let mouse = NSEvent.mouseLocation
        guard mouse.x >= screen.frame.minX && mouse.x < screen.frame.maxX else { setFullscreenOffset(0); return }
        let displayID = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber
        let menuHeight = displayID.flatMap { menuHeights[$0] } ?? max(24,screen.safeAreaInsets.top)
        let coverHeight = menuHeight + 28
        let distance = screen.frame.maxY - mouse.y
        if distance >= -1 && distance <= 1 { setFullscreenOffset(coverHeight) }
        else if distance < -1 || distance > coverHeight + 30 { setFullscreenOffset(0) }
    }

    func windowDidMove(_ notification: Notification) { windowGeometryChanged() }
    func windowDidResize(_ notification: Notification) { windowGeometryChanged() }
    func windowDidChangeScreen(_ notification: Notification) { windowGeometryChanged() }
    func windowWillEnterFullScreen(_ notification: Notification) { fullscreenTransition = true; emit("FullscreenTransition",true) }
    func windowWillExitFullScreen(_ notification: Notification) { fullscreenTransition = true; emit("FullscreenTransition",true) }
    func windowDidFailToEnterFullScreen(_ window: NSWindow) {
        fullscreenTransition = false
        emit("FullscreenTransition",false)
    }
    func windowDidFailToExitFullScreen(_ window: NSWindow) {
        fullscreenTransition = false
        emit("FullscreenTransition",false)
    }
    func windowDidEnterFullScreen(_ notification: Notification) {
        fullscreenTransition = false
        emit("FullscreenTransition",false)
        emit("FullscreenState", true)
        windowGeometryChanged()
        fullscreenTimer?.invalidate()
        let timer = Timer(timeInterval:1.0 / 60,repeats:true) { [weak self] _ in self?.followFullscreenMenu() }
        RunLoop.main.add(timer,forMode:.common)
        fullscreenTimer = timer
    }
    func windowDidExitFullScreen(_ notification: Notification) {
        fullscreenTransition = false
        emit("FullscreenTransition",false)
        emit("FullscreenState", false)
        fullscreenTimer?.invalidate()
        fullscreenTimer = nil
        setFullscreenOffset(0)
        windowGeometryChanged()
    }

    func windowDidBecomeKey(_ notification: Notification) {
        publishWindowState()
        if ready { connection.send(["action": "focus"]) }
    }

    func windowDidResignKey(_ notification: Notification) {
        selectionStart = nil
        publishWindowState()
        setFullscreenOffset(0)
        sendSelectionPointer("cancel",point:.zero)
    }

    private func showReaderWindow() {
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        publishWindowState()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !window.isVisible || window.isMiniaturized { showReaderWindow() }
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if quitting || serviceStopped { return true }
        connection.send(["action": "closeWindow"])
        return false
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if quitting || serviceStopped || !connection.process.isRunning { return .terminateNow }
        connection.send(["action": "quit"])
        return .terminateCancel
    }
    func applicationWillTerminate(_ notification: Notification) {
        stateSave?.cancel()
        saveWindowState()
        fullscreenTimer?.invalidate()
        if let pointerMonitor { NSEvent.removeMonitor(pointerMonitor) }
        if lock >= 0 { Darwin.close(lock) }
    }

    private func installMenu(_ groups: [Record]) {
        let menu = NSMenu()
        let roles: [String:(String,String,NSEvent.ModifierFlags)] = [
            "about":("orderFrontStandardAboutPanel:","",.command), "hide":("hide:","h",.command),
            "hideOthers":("hideOtherApplications:","h",[.command,.option]), "unhide":("unhideAllApplications:","",.command),
            "quit":("terminate:","q",.command), "undo":("undo:","z",.command), "redo":("redo:","z",[.command,.shift]),
            "cut":("cut:","x",.command), "copy":("copy:","c",.command), "paste":("paste:","v",.command),
            "selectAll":("selectAll:","a",.command), "minimize":("performMiniaturize:","m",.command),
            "zoom":("performZoom:","",.command), "front":("arrangeInFront:","",.command),
            "togglefullscreen":("toggleFullScreen:","f",[.command,.control])
        ]
        for (groupIndex, group) in groups.enumerated() {
            let parent = NSMenuItem()
            menu.addItem(parent)
            let submenu = NSMenu(title: group["label"] as? String ?? "")
            parent.submenu = submenu
            if group["role"] as? String == "windowMenu" { NSApp.windowsMenu = submenu }
            for (index, entry) in (group["submenu"] as? [Record] ?? []).enumerated() {
                if entry["type"] as? String == "separator" { submenu.addItem(.separator()); continue }
                let title = entry["label"] as? String ?? ""
                let role = entry["role"] as? String ?? ""
                if role == "services" {
                    let services = NSMenu(title: title)
                    submenu.addItem(withTitle: title, action:nil, keyEquivalent:"").submenu = services
                    NSApp.servicesMenu = services
                } else if role == "nativeImport" {
                    submenu.addItem(withTitle:title, action:#selector(importFromMenu), keyEquivalent:"o").target = self
                } else if let (selector, key, modifiers) = roles[role] {
                    let item = submenu.addItem(withTitle:title, action:Selector(selector), keyEquivalent:key)
                    item.keyEquivalentModifierMask = modifiers
                } else if entry["click"] as? Bool == true {
                    let accelerator = entry["accelerator"] as? String ?? ""
                    let tail = accelerator.components(separatedBy:"+").last?.lowercased() ?? ""
                    let key = tail == "plus" ? "+" : tail
                    let item = submenu.addItem(withTitle:title, action:#selector(sendMenuAction(_:)), keyEquivalent:key)
                    item.target = self
                    item.keyEquivalentModifierMask = accelerator.hasPrefix("Shift+") ? [.command,.shift] : .command
                    item.representedObject = [groupIndex,index]
                    item.state = entry["checked"] as? Bool == true ? .on : .off
                    item.isHidden = entry["visible"] as? Bool == false
                    item.allowsKeyEquivalentWhenHidden = item.isHidden
                }
            }
        }
        NSApp.mainMenu = menu
    }

    @objc private func sendMenuAction(_ item: NSMenuItem) {
        guard let path = item.representedObject as? [Int] else { return }
        connection.send(["action": "menuAction", "path": path])
    }
    @objc private func importFromMenu() {
        guard ready else { return }
        invoke("import", args: []) { [weak self] _, error in
            if let error { self?.emit("ExternalBookError", error) }
            else { self?.connection.send(["action":"emit", "channel":"sync-update-request", "args":[]]) }
        }
    }

    func webView(_ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard view === web, frame.isMainFrame, frame.request.url?.scheme == "eduba-ui" else {
            completionHandler(false)
            return
        }
        if smoke != nil, let answer = testDialogs["confirm"] as? Bool {
            completionHandler(answer)
            return
        }
        let alert = NSAlert()
        alert.messageText = message
        let korean = appLocale == "ko"
        alert.addButton(withTitle:korean ? "확인" : "OK")
        alert.addButton(withTitle:korean ? "취소" : "Cancel").keyEquivalent = "\u{1b}"
        alert.beginSheetModal(for:window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    private func openReaderLink(_ url: URL) {
        if smoke != nil {
            emit("NativeTestLink",url.absoluteString)
            return
        }
        NSWorkspace.shared.open(url)
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        let scheme = url?.scheme?.lowercased() ?? ""
        if view === web, action.navigationType == .linkActivated,
           let url, ["https","http","mailto"].contains(scheme) {
            openReaderLink(url)
            decisionHandler(.cancel)
            return
        }
        if action.targetFrame?.isMainFrame == false {
            decisionHandler(["blob", "data", "about", "eduba-ui"].contains(scheme) ? .allow : .cancel)
        } else {
            decisionHandler(scheme == "eduba-ui" && action.request.url?.host == "app" && action.request.url?.path.hasPrefix("/__book/") != true ? .allow : .cancel)
        }
    }

    private func navigationFailed(_ view: WKWebView, _ error: Error) {
        guard (error as? URLError)?.code != .cancelled else { return }
        let key = ObjectIdentifier(view)
        if printJobs[key] != nil {
            finishPrint(key, bytes: nil, error: error.localizedDescription)
        } else if view === web, !quitting {
            if smoke != nil { NSLog("Reader navigation failed: %@", error.localizedDescription); exit(1) }
            NSAlert(error: error).beginSheetModal(for: window)
        }
    }

    func webView(_ view: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        navigationFailed(view, error)
    }

    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        navigationFailed(view, error)
    }

    func webViewWebContentProcessDidTerminate(_ view: WKWebView) {
        let key = ObjectIdentifier(view)
        if printJobs[key] != nil {
            finishPrint(key, bytes: nil, error: "PDF rendering process stopped.")
            return
        }
        guard view === web, !quitting, !serviceStopped else { return }
        if smoke != nil { fputs("Web content process terminated.\n", stderr); exit(1) }
        let alert = NSAlert()
        alert.messageText = appLocale == "ko" ? "읽기 화면이 중단되었습니다." : "The reader stopped responding."
        alert.addButton(withTitle: appLocale == "ko" ? "다시 불러오기" : "Reload")
        alert.addButton(withTitle: appLocale == "ko" ? "취소" : "Cancel")
        alert.beginSheetModal(for: window) { response in
            if response == .alertFirstButtonReturn { view.reload() }
        }
    }

    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        let key = ObjectIdentifier(view)
        if printJobs[key] != nil { renderPDF(view, key); return }
        guard let smoke else {
            if view === web, !startupUpdateChecked {
                startupUpdateChecked = true
                checkForUpdate(manual: false)
            }
            return
        }
        do {
            let source = try String(contentsOfFile: smoke, encoding: .utf8)
            view.callAsyncJavaScript(source, arguments: [:], in: nil, in: .page) { [weak self] result in
                switch result {
                case .success(let value):
                    print(value); fflush(stdout)
                    self?.connection.send(["action": "quit"])
                case .failure(let error): fputs("\(error)\n", stderr); exit(1)
                }
            }
        } catch { fputs("\(error)\n", stderr); exit(1) }
    }
}

@main
struct EdubaNativeMain {
    static func main() {
        let app = NSApplication.shared
        let host = ReaderHost()
        app.setActivationPolicy(.regular)
        app.delegate = host
        app.run()
    }
}

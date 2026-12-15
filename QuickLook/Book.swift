import Foundation
import ImageIO

// No extraction to disk. Only referenced entries are expanded, with bounded input,
// entry count, decompressed sizes, text length and cover pixel dimensions.
private final class BookArchive {
    let bytes: Data
    var cache = [String:Data]()
    var budget = 40 * 1024 * 1024
    init(mapped:Data) {bytes=mapped}
    init(_ url: URL) throws {
        let info = try url.resourceValues(forKeys:[.isRegularFileKey,.fileSizeKey])
        guard info.isRegularFile == true, let size=info.fileSize, size>0, size<=1024*1024*1024 else { throw CocoaError(.fileReadTooLarge) }
        bytes = try Data(contentsOf:url, options:.alwaysMapped)
    }
    func read(_ path:String, limit:Int=2*1024*1024) -> Data? {
        if let hit=cache[path] { return hit.count<=limit ? hit : nil }
        guard !path.isEmpty, budget>0 else { return nil }
        return bytes.withUnsafeBytes { raw -> Data? in
            guard let reader=archive_read_new() else {return nil}
            defer {archive_read_free(reader)}
            guard archive_read_support_format_zip_seekable(reader)==0,
                  archive_read_open_memory(reader,raw.baseAddress,raw.count)==0 else {return nil}
            var entry: OpaquePointer?
            for _ in 0..<20000 {
                guard archive_read_next_header(reader,&entry)==0, let entry else {break}
                guard let name=archive_entry_pathname(entry), String(cString:name)==path else {continue}
                let size=archive_entry_size(entry)
                guard size>0,size<=min(limit,budget) else {return nil}
                budget-=Int(size)
                var data=Data(count:Int(size))
                let complete=data.withUnsafeMutableBytes { buffer -> Bool in
                    var pos=0
                    while pos<buffer.count {
                        let n=archive_read_data(reader,buffer.baseAddress!.advanced(by:pos),buffer.count-pos)
                        if n<=0 {return false}
                        pos+=n
                    }
                    return true
                }
                if complete {cache[path]=data;return data}
                break
            }
            return nil
        }
    }
    func xml(_ path:String, limit:Int=2*1024*1024)->XMLElement? {
        guard let data=read(path,limit:limit), let source=String(data:data,encoding:.utf8),
              !source.contains("<!ENTITY") else {return nil}
        return try? XMLDocument(data:data,options:[.nodeLoadExternalEntitiesNever]).rootElement()
    }
}
private extension XMLElement {
    func attr(_ key:String)->String {
        attributes?.first{$0.localName==key}?.stringValue ?? ""
    }
    func has(_ key:String,_ token:String)->Bool {attr(key).split(whereSeparator:{$0.isWhitespace}).contains(Substring(token))}
    func find(_ name:String)->[XMLElement] {
        (try? nodes(forXPath:".//*[local-name()='\(name)']").compactMap{$0 as? XMLElement}) ?? []
    }
    var text:String { (stringValue ?? "").split(whereSeparator:{$0.isWhitespace}).joined(separator:" ") }
}
private func resolve(_ href:String, from base:String)->String {
    let path=String(href.prefix{$0 != "#" && $0 != "?"})
    guard !path.isEmpty,!path.contains(":") else {return ""}
    var parts=base.split(separator:"/").dropLast().map(String.init)
    for segment in (path.removingPercentEncoding ?? path).split(separator:"/") {
        if segment==".." { if parts.isEmpty{return ""};parts.removeLast() }
        else if segment != "." {parts.append(String(segment))}
    }
    return parts.joined(separator:"/")
}
private struct Resource {
    let path:String, type:String, node:XMLElement
}
struct QuickBook {
    var title:String, author:String, details:String
    var cover:CGImage?
    struct Chapter {
        let title:String, index:Int, fragment:String
    }
    struct Section {
        let paragraphs:[String]
        let target:Int?
    }
    private var mapped=Data()
    private var paths=[String]()
    var chapters=[Chapter]()
    var count:Int {paths.count}
    var indices:Range<Int> {paths.indices}
    let first=0
    // Each request has a new decompression budget, never a growing book-wide cache.
    func section(_ index:Int, fragment:String="")->Section? {
        guard paths.indices.contains(index),
              let root=BookArchive(mapped:mapped).xml(paths[index],limit:8*1024*1024),
              let body=root.find("body").first else {return nil}
        var paragraphs=[String](), pending="",target:Int?
        func flush(){
            let value=pending.split(whereSeparator:{$0.isWhitespace}).joined(separator:" ")
            if !value.isEmpty {paragraphs.append(value)}
            pending=""
        }
        let blocks:Set<String>=["p","div","section","article","aside","header","footer","blockquote","li","dt","dd","h1","h2","h3","h4","h5","h6","pre","figcaption","tr","br","hr"]
        func visit(_ element:XMLElement) {
            let tag=element.localName ?? ""
            if ["script","style","noscript","template","nav"].contains(tag){return}
            let block=blocks.contains(tag)
            if block {flush()}
            if !fragment.isEmpty && target==nil && (element.attr("id")==fragment || element.attr("name")==fragment) {
                target=paragraphs.count
            }
            if tag=="td" || tag=="th" {pending+=" "}
            for node in element.children ?? [] {
                if let child=node as? XMLElement {visit(child)}
                else if node.kind == .text {pending+=node.stringValue ?? ""}
            }
            if block {flush()}
        }
        visit(body);flush()
        return Section(paragraphs:paragraphs,target:target)
    }
    init(_ url:URL,thumbnail:Bool) throws {
        let archive=try BookArchive(url)
        guard let opf=archive.xml("META-INF/container.xml")?.find("rootfile").first?.attr("full-path"),
              let package=archive.xml(opf), let manifest=package.find("manifest").first,
              let spine=package.find("spine").first else {throw CocoaError(.fileReadCorruptFile)}
        let metadata=package.find("metadata").first
        title=metadata?.find("title").first?.text ?? ""
        if title.isEmpty {title=url.deletingPathExtension().lastPathComponent}
        author=metadata?.find("creator").prefix(6).map{$0.text}.joined(separator:", ") ?? ""
        details=[metadata?.find("publisher").first?.text,metadata?.find("date").first?.text].compactMap{$0}.filter{!$0.isEmpty}.joined(separator:" · ")
        let items=manifest.find("item").map{ Resource(path:resolve($0.attr("href"),from:opf),type:$0.attr("media-type"),node:$0) }
        let byID=Dictionary(items.map{($0.node.attr("id"),$0)},uniquingKeysWith:{first,_ in first})
        let reading=spine.find("itemref").compactMap{byID[$0.attr("idref")]}
        var candidates=items.filter{$0.node.has("properties","cover-image")}.map{$0.path}
        if let id=metadata?.find("meta").first(where:{$0.attr("name")=="cover"})?.attr("content"), let item=byID[id] {candidates.append(item.path)}
        let guide=package.find("reference").first{$0.has("type","cover")}.map{resolve($0.attr("href"),from:opf)}
        func image(_ path:String)->CGImage? {
            guard let data=archive.read(path,limit:24*1024*1024),
                  let source=CGImageSourceCreateWithData(data as CFData,nil),
                  let type=CGImageSourceGetType(source) as String?,
                  ["public.jpeg","public.png","com.compuserve.gif","org.webmproject.webp","public.heic","public.tiff"].contains(type) else {return nil}
            return CGImageSourceCreateThumbnailAtIndex(source,0,[
                kCGImageSourceCreateThumbnailFromImageAlways:true,
                kCGImageSourceCreateThumbnailWithTransform:true,
                kCGImageSourceThumbnailMaxPixelSize:thumbnail ? 1024 : 900
            ] as CFDictionary)
        }
        for path in candidates.prefix(4) {
            if let cg=image(path){cover=cg;break}
        }
        if cover==nil {
            for path in ([guide].compactMap{$0}+reading.prefix(2).map{$0.path}) {
                if let cg=image(path){cover=cg;break}
                guard let page=archive.xml(path) else {continue}
                let links=page.find("img").map{$0.attr("src")}+page.find("image").map{$0.attr("href")}
                for link in links.prefix(3) {
                    if let cg=image(resolve(link,from:path)),cg.width>=100,cg.height>=100 {cover=cg;break}
                }
                if cover != nil {break}
            }
        }
        if thumbnail {return}
        mapped=archive.bytes
        let documents=reading.filter{!$0.node.has("properties","nav") && !$0.type.hasPrefix("image/") && !$0.path.isEmpty}
        paths=documents.map{$0.path}
        let indexes=Dictionary(paths.enumerated().map{($0.element,$0.offset)},uniquingKeysWith:{a,_ in a})
        func chapter(_ title:String,_ href:String,base:String)->Chapter? {
            let path=href.hasPrefix("#") ? base : resolve(href,from:base)
            guard !title.isEmpty,let index=indexes[path] else {return nil}
            let parts=href.split(separator:"#",maxSplits:1,omittingEmptySubsequences:false)
            let id=parts.count==2 ? String(parts[1]) : ""
            return Chapter(title:title,index:index,fragment:id.removingPercentEncoding ?? id)
        }
        if let nav=items.first(where:{$0.node.has("properties","nav")}),
           let toc=archive.xml(nav.path)?.find("nav").first(where:{$0.has("type","toc")}) {
            chapters=toc.find("a").compactMap{chapter($0.text,$0.attr("href"),base:nav.path)}
        }
        if chapters.isEmpty,let ncx=byID[spine.attr("toc")] ?? items.first(where:{$0.type=="application/x-dtbncx+xml"}),
           let map=archive.xml(ncx.path)?.find("navMap").first {
            chapters=map.find("navPoint").compactMap{point in
                let children=(point.children ?? []).compactMap{$0 as? XMLElement}
                guard let title=children.first(where:{$0.localName=="navLabel"})?.text,
                      let href=children.first(where:{$0.localName=="content"})?.attr("src") else {return nil}
                return chapter(title,href,base:ncx.path)
            }
        }
    }
}

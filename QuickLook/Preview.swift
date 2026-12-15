import AppKit
import QuickLookUI

final class Preview: NSViewController, QLPreviewingController, NSTableViewDataSource, NSTableViewDelegate {
    private let scroll = NSTextView.scrollableTextView()
    private let list = NSTableView()
    private let indexScroll = NSScrollView()
    private var lengths=[Int]()
    private var first=0
    private var busy=false
    private var scheduled=false
    // Match .theme-paper in the shared reader stylesheet (#fffdf8 / #34312c).
    private let paper = NSColor(srgbRed:1,green:253.0/255,blue:248.0/255,alpha:1)
    private let ink = NSColor(srgbRed:52.0/255,green:49.0/255,blue:44.0/255,alpha:1)
    private let muted = NSColor(srgbRed:0.41,green:0.37,blue:0.31,alpha:1)
    private let ko = Locale.preferredLanguages.first?.hasPrefix("ko")==true
    private var book:QuickBook?
    private var current=0, generation=0
    private let worker=DispatchQueue(label:"eduba.preview.section",qos:.userInitiated)
    private var pending:DispatchWorkItem?
    private var rows=[QuickBook.Chapter]()
    private var selected = -1

    private let sidebar=NSView()
    private let divider=NSBox()

    override func loadView() {
        preferredContentSize=NSSize(width:960,height:760)
        let root=NSView(frame:NSRect(origin:.zero,size:preferredContentSize))
        root.autoresizingMask=[.width,.height]
        root.appearance=NSAppearance(named:.aqua)
        root.wantsLayer=true
        root.layer?.backgroundColor=paper.cgColor
        view=root
        sidebar.wantsLayer=true
        sidebar.layer?.backgroundColor=paper.cgColor
        let title=NSTextField(labelWithString:ko ? "목차" : "Contents")
        title.font = .systemFont(ofSize:14,weight:.semibold)
        title.textColor=muted
        scroll.hasHorizontalScroller=false
        scroll.autohidesScrollers=true
        scroll.backgroundColor=paper
        scroll.contentView.backgroundColor=paper
        scroll.borderType = .noBorder
        let text=scroll.documentView as! NSTextView
        text.isEditable=false
        text.isSelectable=true
        text.textContainerInset=NSSize(width:32,height:28)
        text.backgroundColor=paper
        let column=NSTableColumn(identifier:NSUserInterfaceItemIdentifier("chapter"))
        column.resizingMask = .autoresizingMask
        list.addTableColumn(column)
        list.headerView=nil
        list.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
        list.rowHeight=31
        list.style = .plain
        list.backgroundColor=paper
        list.selectionHighlightStyle = .none
        list.target=self
        list.action=#selector(goToRow)
        list.delegate=self
        list.dataSource=self
        indexScroll.hasVerticalScroller=true
        indexScroll.autohidesScrollers=true
        indexScroll.backgroundColor=paper
        indexScroll.documentView=list
        list.autoresizingMask=[.width]
        scroll.contentView.postsBoundsChangedNotifications=true
        NotificationCenter.default.addObserver(self,selector:#selector(schedule),name:NSView.boundsDidChangeNotification,object:scroll.contentView)
        divider.boxType = .separator
        for child in [sidebar,scroll,divider] as [NSView] {
            root.addSubview(child)
        }
        for child in [title,indexScroll] as [NSView] {
            sidebar.addSubview(child);child.translatesAutoresizingMaskIntoConstraints=false
        }
        NSLayoutConstraint.activate([
            title.leadingAnchor.constraint(equalTo:sidebar.leadingAnchor,constant:18),title.topAnchor.constraint(equalTo:sidebar.topAnchor,constant:20),
            indexScroll.leadingAnchor.constraint(equalTo:sidebar.leadingAnchor,constant:6),indexScroll.trailingAnchor.constraint(equalTo:sidebar.trailingAnchor,constant:-6),
            indexScroll.topAnchor.constraint(equalTo:title.bottomAnchor,constant:10),indexScroll.bottomAnchor.constraint(equalTo:sidebar.bottomAnchor,constant:-8)
        ])
    }
    // The Quick Look host owns the entire viewport. A sidebar preference must
    // never feed an intrinsic or maximum width back into its remote view.
    override func viewDidLayout() {
        super.viewDidLayout()
        let size=view.bounds.size
        let rail=min(217,round(size.width*0.182))
        let width=size.width-rail
        sidebar.frame=NSRect(x:width,y:0,width:rail,height:size.height)
        divider.frame=NSRect(x:width,y:0,width:1,height:size.height)
        scroll.frame=NSRect(x:0,y:0,width:width,height:size.height)
        schedule()
    }
    func numberOfRows(in tableView:NSTableView)->Int {rows.count}
    func tableView(_ tableView:NSTableView,viewFor tableColumn:NSTableColumn?,row:Int)->NSView? {
        guard rows.indices.contains(row) else {return nil}
        let field=NSTextField(labelWithString:rows[row].title)
        field.toolTip=field.stringValue
        field.lineBreakMode = .byTruncatingTail
        field.font = .systemFont(ofSize:13,weight:row==selected ? .semibold : .regular)
        field.textColor=ink
        let cell=NSTableCellView()
        cell.addSubview(field);cell.textField=field
        field.translatesAutoresizingMaskIntoConstraints=false
        NSLayoutConstraint.activate([field.leadingAnchor.constraint(equalTo:cell.leadingAnchor,constant:8),
            field.trailingAnchor.constraint(equalTo:cell.trailingAnchor,constant:-6),field.centerYAnchor.constraint(equalTo:cell.centerYAnchor)])
        if row==selected {
            cell.wantsLayer=true
            cell.layer?.cornerRadius=6
            cell.layer?.backgroundColor=muted.withAlphaComponent(0.14).cgColor
        }
        return cell
    }
    func preparePreviewOfFile(at url:URL, completionHandler handler:@escaping (Error?)->Void) {
        busy=true
        generation+=1
        let token=generation
        pending?.cancel()
        worker.async {
            let result=Result {try QuickBook(url,thumbnail:false)}
            let section=result.map { $0.section($0.first) }
            DispatchQueue.main.async {
                guard token==self.generation else {handler(CocoaError(.userCancelled));return}
                do {
                    let book=try result.get()
                    _=self.view
                    self.book=book
                    self.rows=book.chapters
                    if self.rows.isEmpty {
                        self.rows=book.indices.map{QuickBook.Chapter(title:(self.ko ? "본문 " : "Section ")+String($0+1),index:$0,fragment:"")}
                    }
                    self.display(try section.get(),index:book.first,row:-1,front:true)
                    handler(nil)
                }catch{handler(error)}
            }
        }
    }
    @objc private func goToRow(){
        let row=list.clickedRow
        guard rows.indices.contains(row) else {return}
        let entry=rows[row]
        open(entry.index,row:row,fragment:entry.fragment)
    }
    private func open(_ index:Int,row:Int = -1,fragment:String="") {
        guard let book,book.indices.contains(index) else {return}
        busy=true
        generation+=1
        let token=generation
        pending?.cancel()
        let job=DispatchWorkItem { [weak self] in
            let section=book.section(index,fragment:fragment)
            DispatchQueue.main.async { [weak self] in
                guard let self,token==self.generation else {return}
                self.display(section,index:index,row:row,front:false)
            }
        }
        pending=job;worker.async(execute:job)
    }
    private func display(_ section:QuickBook.Section?,index:Int,row:Int,front:Bool){
        guard let book,let text=scroll.documentView as? NSTextView else {return}
        first=index
        current=index
        selected=row>=0 ? row : rows.firstIndex{$0.index==index} ?? -1
        list.reloadData()
        if selected>=0 {list.scrollRowToVisible(selected)}
        let (output,anchor)=format(book,section,front:front)
        lengths=[output.length]
        text.textStorage?.setAttributedString(output)
        text.scrollToBeginningOfDocument(nil)
        if anchor>0,anchor<output.length,let layout=text.layoutManager,let container=text.textContainer {
            layout.ensureLayout(for:container)
            let glyph=layout.glyphIndexForCharacter(at:anchor)
            let y=layout.lineFragmentRect(forGlyphAt:glyph,effectiveRange:nil).minY
            text.scroll(NSPoint(x:0,y:y))
        }
        busy=false
        schedule()
    }
    @objc private func schedule(){
        guard !scheduled,!busy,!lengths.isEmpty else {return}
        scheduled=true
        DispatchQueue.main.async { [weak self] in
            self?.scheduled=false
            self?.extend()
        }
    }
    private func extend(){
        guard !busy,let book,let text=scroll.documentView as? NSTextView,
              let layout=text.layoutManager,let container=text.textContainer,
              let storage=text.textStorage,storage.length>0 else {return}
        let rect=text.visibleRect
        guard rect.height>0 else {return}
        // Track the first visible paragraph independently from prefetching.
        let point=NSPoint(x:0,y:max(0,rect.minY-text.textContainerOrigin.y+12))
        let offset=layout.characterIndex(for:point,in:container,fractionOfDistanceBetweenInsertionPoints:nil)
        var index=first,end=0
        for length in lengths {
            end+=length
            if offset<end {break}
            index+=1
        }
        if index != current && index<first+lengths.count {
            current=index
            let row=rows.firstIndex{$0.index==index} ?? rows.lastIndex{$0.index<index} ?? -1
            if row != selected {
                selected=row;list.reloadData()
                if row>=0 {list.scrollRowToVisible(row)}
            }
        }
        let before=rect.minY<rect.height && first>0
        let after=text.bounds.height-rect.maxY<rect.height && first+lengths.count<book.count
        guard before || after else {return}
        let next=before ? first-1 : first+lengths.count
        let token=generation
        busy=true
        worker.async { [weak self] in
            let section=book.section(next)
            DispatchQueue.main.async { [weak self] in
                guard let self,self.generation==token else {return}
                self.insert(section,book:book,next:next,before:before)
            }
        }
    }
    private func insert(_ section:QuickBook.Section?,book:QuickBook,next:Int,before:Bool){
        guard let text=scroll.documentView as? NSTextView,let storage=text.textStorage,
              let layout=text.layoutManager,let container=text.textContainer else {busy=false;return}
        let (part,_)=format(book,section,front:next==book.first)
        // Preserve the same visible text when inserting or retiring earlier documents.
        let rect=text.visibleRect, y=rect.minY
        var shift=0
        func line(_ pos:Int)->CGFloat {
            layout.lineFragmentRect(forGlyphAt:layout.glyphIndexForCharacter(at:pos),effectiveRange:nil).minY
        }
        storage.beginEditing()
        if before {
            first=next
            lengths.insert(part.length,at:0)
            storage.insert(part,at:0)
            shift=part.length
        }else{
            lengths.append(part.length)
            storage.append(part)
        }
        storage.endEditing()
        layout.ensureLayout(for:container)
        var top=y+(shift>0 ? line(shift) : 0)
        if lengths.count>5 {
            let edge=before ? lengths.last! : lengths[0]
            let pos=before ? storage.length-edge : edge
            let boundary=line(pos)
            if before && boundary>top+rect.height*3 {
                storage.deleteCharacters(in:NSRange(location:pos,length:edge))
                lengths.removeLast()
            }else if !before && boundary<top-rect.height*2 {
                storage.deleteCharacters(in:NSRange(location:0,length:edge))
                lengths.removeFirst()
                first+=1
                top-=boundary
            }
        }
        layout.ensureLayout(for:container)
        text.scroll(NSPoint(x:0,y:max(0,top)))
        busy=false
        schedule()
    }
    private func format(_ book:QuickBook,_ section:QuickBook.Section?,front:Bool)->(NSAttributedString,Int){
        let output=NSMutableAttributedString()
        func append(_ value:String,_ font:NSFont,_ color:NSColor,center:Bool=true,space:CGFloat=9) {
            if value.isEmpty {return}
            let style=NSMutableParagraphStyle()
            style.alignment=center ? .center : .natural
            style.lineSpacing=4
            style.paragraphSpacing=space
            output.append(NSAttributedString(string:value+"\n",attributes:[.font:font,.foregroundColor:color,.paragraphStyle:style]))
        }
        if front {
            if let cover=book.cover {
                let scale=min(255/CGFloat(cover.height),320/CGFloat(cover.width))
                let size=NSSize(width:CGFloat(cover.width)*scale,height:CGFloat(cover.height)*scale)
                let attachment=NSTextAttachment()
                attachment.image=NSImage(cgImage:cover,size:size)
                attachment.bounds=NSRect(origin:.zero,size:size)
                output.append(NSAttributedString(attachment:attachment))
                output.append(NSAttributedString(string:"\n"))
                let style=NSMutableParagraphStyle()
                style.alignment = .center
                style.paragraphSpacing=16
                output.addAttribute(.paragraphStyle,value:style,range:NSRange(location:0,length:output.length))
            }
            append(book.title,.systemFont(ofSize:23,weight:.semibold),ink)
            append(book.author,.systemFont(ofSize:16),ink)
            append(book.details,.systemFont(ofSize:13),muted,space:26)
        }
        var anchor=0
        let font=NSFont.systemFont(ofSize:17,weight:.regular)
        if let section,!section.paragraphs.isEmpty {
            for (i,p) in section.paragraphs.enumerated() {
                if i==section.target {anchor=output.length}
                append(p,font,ink,center:false,space:11)
            }
        } else if !front || book.cover==nil {
            append(ko ? "이 부분은 텍스트로 미리 볼 수 없습니다." : "No text preview is available for this section.",.systemFont(ofSize:14),muted)
        }
        return (output,anchor)
    }
}

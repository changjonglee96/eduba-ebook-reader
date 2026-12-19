from pathlib import Path
import sys

source = Path(sys.argv[1]) / "src/renderer/Reader.tsx"
text = source.read_text()
before = "      const boundary=current.mode==='scroll'?continuousBoundaryLoader"
if text.count(before) != 1:
    raise SystemExit("Review native EPUB selection integration against upstream Reader.tsx.")
native = """      let selectionFrame=0;
      let cachedSelection:Range|null=null;
      let dragging:Window|null=null;
      let selectionStart:ReturnType<typeof textCaretAt>=null;
      let fallbackRange:Range|null=null;
      const finishPainting=()=>{
        if(selectionFrame)cancelAnimationFrame(selectionFrame);
        selectionFrame=0;dragging=null;cachedSelection=null;
      };
      const repaint=()=>{
        if(!dragging)return;
        cachedSelection=paintSelection(dragging,dragging.document.documentElement,cachedSelection,fallbackRange);
        selectionFrame=requestAnimationFrame(repaint);
      };
      let pressedLink:{link:Element;contents:any}|null=null;
      let footnoteRequest=0;
      function openEpubLink(contents:any,link:Element|null){
          const href=link?.getAttribute('href');
          if(!link||!href||/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href))return;
          const explicit=isNoteReference(link,'',null);
          if(!href.includes('#')&&!explicit)return;
          if(pressedLink?.link===link)pressedLink=null;
          const request=++footnoteRequest;
          const frame=(contents.window.frameElement as HTMLElement|null)?.getBoundingClientRect();
          const rect=link.getBoundingClientRect();
          const anchor=new DOMRect((frame?.left||0)+rect.left,(frame?.top||0)+rect.top,rect.width,rect.height);
          void (async()=>{
            const currentSection=epub.spine.get(contents.sectionIndex);
            const address=resolveTocTarget(href,currentSection.href,epub.spine.spineItems.map((section:any)=>section.href));
            const section=href.startsWith('#')?currentSection:address&&epub.spine.get(address.sectionHref);
            const fragment=address?.fragment??href.split('#')[1]??'';
            const doc:Document|null=section===currentSection?contents.document:section?await epub.load(section.url):null;
            if(disposed||request!==footnoteRequest)return;
            const target=fragment?(doc?.getElementById(fragment)??Array.from(doc?.querySelectorAll('a[name]')??[]).find(node=>node.getAttribute('name')===fragment)??null):null;
            if(explicit||isNoteReference(link,fragment,target)){
              const source=target?noteElement(target):!fragment?doc?.querySelector('[role="doc-footnote"],aside'):null;
              openFootnote(source?.innerHTML||source?.textContent||t('error.footnote'),anchor);
            }else await r.display(address?.displayTarget??href);
          })().catch(error=>{if(!disposed&&request===footnoteRequest)onError(String(error))});
          return true;
      }
      const nativeSelection=(event:Event)=>{
        const {frame,x,y,phase,dragged}=(event as CustomEvent<{frame:HTMLIFrameElement;x:number;y:number;phase:string;dragged:boolean}>).detail||{};
        if(disposed||!frame||!stage.current?.contains(frame)||!frame.closest('.tab-reader.active'))return;
        const contents=r.getContents().find((entry:any)=>entry.window===frame.contentWindow);
        if(!contents)return;
        const box=frame.getBoundingClientRect();
        const clientX=x-box.left-frame.clientLeft,clientY=y-box.top-frame.clientTop;
        const target=contents.document.elementFromPoint(clientX,clientY) as Element|null;
        if(phase==='start'){
          const link=target?.closest('a[href]');
          pressedLink=link?{link,contents}:null;
          footnoteRequest++;
          if(!closeFootnote())pageClickRef.current?.(y);
          closeAnnotationMenu();
          finishPainting();
          dragging=contents.window;
          selectionStart=textCaretAt(dragging!,clientX,clientY);
          fallbackRange=null;
          repaint();
          return;
        }
        if(dragged&&(phase==='move'||phase==='end')&&dragging===contents.window&&selectionStart){
          const selection=contents.window.getSelection();
          if(fallbackRange||!selection?.rangeCount||selection.isCollapsed){
            const caret=textCaretAt(contents.window,clientX,clientY);
            if(caret)fallbackRange=dragTextRange(contents.window,selectionStart,caret);
          }
          // Set the real selection only on release. Changing it during
          // mouse tracking can turn WebKit's next move into a text drag.
          if(phase==='end'&&fallbackRange){
            selection?.removeAllRanges();
            selection?.addRange(fallbackRange);
          }
        }
        if(phase==='move')return;
        if(phase==='end'){
          finishPainting();
          const pressed=pressedLink;
          pressedLink=null;
          if(!dragged&&pressed&&pressed.contents===contents&&pressed.link===target?.closest('a[href]')){
            if(openEpubLink(contents,pressed.link))return;
          }
          paintSelection(contents.window,contents.document.documentElement,null);
          if(!dragged||menuRef.current||!contents.window.getSelection()?.toString().trim())return;
        }
        if(target?.closest('input,textarea,select,[contenteditable]'))return;
        if(phase==='context'||phase==='end'){
          const opened=epubContext(new MouseEvent(phase==='context'?'contextmenu':'mouseup',
            {clientX,clientY,button:phase==='context'?2:0,cancelable:true}),contents);
          if(opened)pageClickRef.current?.(y);
        }
      };
      const endNativeSelection=()=>{pressedLink=null;selectionStart=null;fallbackRange=null;finishPainting()};
      window.addEventListener('eduba-native-epub-selection',nativeSelection);
      window.addEventListener('eduba-native-epub-selection-stop',endNativeSelection);
      const removeNativeSelection=()=>{
        finishPainting();
        window.removeEventListener('eduba-native-epub-selection',nativeSelection);
        window.removeEventListener('eduba-native-epub-selection-stop',endNativeSelection);
      };
      detachBoundary=removeNativeSelection;
"""
text = text.replace(before, native + before)
old = "detachBoundary=()=>{document.removeEventListener('wheel',outerWheel);boundary.destroy()};"
if text.count(old) != 1:
    raise SystemExit("Review native selection cleanup against upstream Reader.tsx.")
text = text.replace(old, "detachBoundary=()=>{removeNativeSelection();document.removeEventListener('wheel',outerWheel);boundary.destroy()};")
text = text.replace("        onPageClick?.(y);\n        epubContext(new MouseEvent", "        pageClickRef.current?.(y);\n        epubContext(new MouseEvent")
text = text.replace("import {syncEpubAnnotations", "import {pdfCaret,paintSelection,clearReaderSelection,textCaretAt,dragTextRange} from './native-selection';\nimport {syncEpubAnnotations",1)
text = text.replace("  const [menu,setMenu]=useState<ContextState|null>(null);", """  const [menu,updateMenu]=useState<ContextState|null>(null);
  const menuRef=useRef<ContextState|null>(null);
  function setMenu(next:ContextState|null){
    menuRef.current=next;
    updateMenu(next);
  }
  function closeAnnotationMenu(){
    const target=menuRef.current;
    if(!target)return;
    setMenu(null);
    clearReaderSelection(target.selectionWindow);
  }""")
a=text.index("    const existing=event.type==='contextmenu'?annotationAtPoint")
b=text.index("  function textContext",a)
text=text[:a]+"""    let existing=event.type==='contextmenu'?annotationAtPoint(contents,event.clientX,event.clientY):undefined;
    if(!existing&&range&&quote)existing=sectionAnnotations(annotationsRef.current,contents.sectionIndex).find(annotation=>{
      try{
        const marked=contents.range(annotation.anchor);
        return range.compareBoundaryPoints(Range.START_TO_START,marked)>=0&&range.compareBoundaryPoints(Range.END_TO_END,marked)<=0;
      }catch{return false}
    });
    if(!quote&&!existing)return false;
    event.preventDefault();
    const anchor=existing?.anchor||contents.cfiFromRange(range);
    const frame=contents.window.frameElement as HTMLElement|null;
    const box=frame?.getBoundingClientRect();
    openMenu({anchor,quote:existing?.quote||quote,existing:existing||annotationsRef.current.find(a=>a.anchor===anchor),selectionWindow:contents.window},(box?.left||0)+event.clientX,(box?.top||0)+event.clientY);
    return true;
  }
"""+text[b:]
text=text.replace("    target.selectionWindow?.getSelection()?.removeAllRanges();","    clearReaderSelection(target.selectionWindow);")
text=text.replace("  async function removeHighlight(){if(!menu?.existing)return;await onDeleteAnnotation(menu.existing.id);setMenu(null)}","""  async function removeHighlight(){
    const target=menuRef.current;
    if(!target?.existing)return;
    try{
      await onDeleteAnnotation(target.existing.id);
      if(menuRef.current===target){setMenu(null);clearReaderSelection(target.selectionWindow)}
    }catch(error){onError(String(error))}
  }""")
text=text.replace("if(e.key==='Escape'){setMenu(null);setNote(null);closeFootnote()}","if(e.key==='Escape'){closeAnnotationMenu();setNote(null);closeFootnote()}")
text=text.replace("{setMenu(null);setNote(null)}if(!footnoteEl","{closeAnnotationMenu();setNote(null)}if(!footnoteEl")
text=text.replace("event.preventDefault();setMenu(null);setNote(null)});","event.preventDefault();closeAnnotationMenu();setNote(null)});")
text=text.replace("if(event.key==='Escape'){setMenu(null);setNote(null);closeFootnote()}","if(event.key==='Escape'){closeAnnotationMenu();setNote(null);closeFootnote()}")
text=text.replace("if(!disposed&&loc?.start?.cfi){setMenu(null);","if(!disposed&&loc?.start?.cfi){closeAnnotationMenu();")
text=text.replace("function moveText(dir:number){setMenu(null);","function moveText(dir:number){closeAnnotationMenu();")
text=text.replace("const goText=(v:string)=>{setMenu(null);","const goText=(v:string)=>{closeAnnotationMenu();")
text=text.replace("goToc:href=>{setMenu(null);","goToc:href=>{closeAnnotationMenu();")
text=text.replace("if(contents.window.getSelection()?.isCollapsed)setMenu(null)","if(contents.window.getSelection()?.isCollapsed&&menuRef.current?.selectionWindow===contents.window&&!menuRef.current?.existing)closeAnnotationMenu()")
text=text.replace("  function moveText(dir:number)", """  useEffect(()=>{
    if(editing||!['md','txt','pdf'].includes(book.format))return;
    const prose=book.format==='pdf'?stage.current?.querySelector('.pdf-reader'):html.current?.querySelector('.prose');
    if(!prose)return;
    let previous:Range|null=null;
    let pressed:ReturnType<typeof pdfCaret>=null;
    let originX=0,originY=0;
    const start=(e:MouseEvent)=>{
      pressed=null;
      if(book.format!=='pdf'||e.button!==0||e.shiftKey||e.detail>1||
         !(e.target instanceof Element)||!prose.contains(e.target))return;
      pressed=pdfCaret(prose,e.clientX,e.clientY);
      originX=e.clientX;originY=e.clientY;
      if(pressed){
        e.preventDefault();
        clearReaderSelection(window);
      }
    };
    const move=(e:MouseEvent)=>{
      if(!pressed?.node.isConnected||Math.hypot(e.clientX-originX,e.clientY-originY)<2)return;
      const end=pdfCaret(prose,e.clientX,e.clientY);
      if(end)window.getSelection()?.setBaseAndExtent(pressed.node,pressed.offset,end.node,end.offset);
    };
    const finish=(e:Event)=>{
      if(e instanceof MouseEvent)move(e);
      pressed=null;
    };
    const paint=()=>{
      const selection=window.getSelection();
      if(selection?.isCollapsed&&menuRef.current?.selectionWindow===window&&!menuRef.current.existing)closeAnnotationMenu();
      if(!prose.hasAttribute('data-eduba-text-selection')&&!prose.contains(selection?.anchorNode??null))return;
      previous=paintSelection(window,prose,previous);
    };
    document.addEventListener('selectionchange',paint);
    window.addEventListener('mousemove',move,true);
    window.addEventListener('mousedown',start,true);
    window.addEventListener('mouseup',finish,true);
    window.addEventListener('pointercancel',finish,true);
    window.addEventListener('blur',finish);
    return()=>{
      window.removeEventListener('mousemove',move,true);
      window.removeEventListener('mousedown',start,true);
      window.removeEventListener('mouseup',finish,true);
      window.removeEventListener('pointercancel',finish,true);
      window.removeEventListener('blur',finish);
      document.removeEventListener('selectionchange',paint);if(prose.hasAttribute('data-eduba-text-selection'))clearReaderSelection(window)};
  },[editing,book.format,book.id]);
  function moveText(dir:number)""")
scan = "      if(!pageMarkers.current?.length)void detectPageSource();else{virtualPagination.current=null;scheduleVirtualMeasurement(settingsRef.current)}"
if text.count(scan) != 1:
    raise SystemExit("Review the native pagination scheduling hook.")
text = text.replace(scan, """      // Leave the first frame and opening animation free of off-screen book measurement.
      const measureAfterOpening=()=>{
        if(disposed)return;
        if(document.querySelector('.book-flight')){requestAnimationFrame(measureAfterOpening);return}
        if(!pageMarkers.current?.length)void detectPageSource();
        else{virtualPagination.current=null;scheduleVirtualMeasurement(settingsRef.current)}
      };
      requestAnimationFrame(measureAfterOpening);""")
# Keep the hidden full-book rendition from competing with interactive turns.
turn = "      const scrollViewport=(direction:number)=>{"
if text.count(turn) != 1:
    raise SystemExit("Review native turn scheduling.")
text = text.replace(turn, """      let lastTurn=performance.now();
      const touchTurn=()=>{lastTurn=performance.now()};
      const turnPage=(next:boolean)=>{touchTurn();return (next?r.next:r.prev).call(r)};
      const waitForQuiet=async()=>{
        while(!disposed&&performance.now()-lastTurn<300)
          await new Promise<void>(resolve=>setTimeout(resolve,Math.max(10,300-(performance.now()-lastTurn))));
      };
      const scrollViewport=(direction:number)=>{
        touchTurn();""")
text = text.replace("(direction==='next'?r.next:r.prev).call(r)", "turnPage(direction==='next')")
text = text.replace("next:()=>r.next(),prev:()=>r.prev()", "next:()=>turnPage(true),prev:()=>turnPage(false)")
text = text.replace("measureAfterOpening=()=>{", "measureAfterOpening=async()=>{").replace(
    "        if(!pageMarkers.current?.length)void detectPageSource();",
    "        await waitForQuiet();\n        if(disposed)return;\n        if(!pageMarkers.current?.length)void detectPageSource();")
# Pass the live activity gate to the page-measurement probe.
text = text.replace("(book.fileHash||book.contentHash||'')).then(result", "(book.fileHash||book.contentHash||''),waitForQuiet).then(result")
text = text.replace("(book.fileHash||book.contentHash||''));", "(book.fileHash||book.contentHash||''),waitForQuiet);")
source.write_text(text)

styles = Path(sys.argv[1]) / "src/renderer/epub.ts"
code = styles.read_text()
if code.count("  style.textContent=`") != 1:
    raise SystemExit("Review the native EPUB style optimization.")
code = code.replace("  style.textContent=`","  const css=`")
code = code.replace("  applyAlignment(doc,modeLayout(settings).align);", """
  if(style.textContent===css)return;
  style.textContent=css;
  applyAlignment(doc,modeLayout(settings).align);""")
code = code.replace("  for(const el of doc.body.querySelectorAll<HTMLElement>(ALIGN_BLOCKS)){", """  const changes:HTMLElement[]=[];
  for(const el of doc.body.querySelectorAll<HTMLElement>(ALIGN_BLOCKS)){""")
match = "    el.dataset.edubaAlign=el.style.getPropertyValue('text-align')?"
if code.count(match) != 1 or code.count("const changes:HTMLElement[]=[];") != 1:
    raise SystemExit("Review the native alignment batching hook.")
code = code.replace(match, """    changes.push(el);
  }
  // Resolve all computed styles before writing any inline alignment.
  for(const el of changes){
    el.dataset.edubaAlign=el.style.getPropertyValue('text-align')?""")
styles.write_text(code)

pagination = Path(sys.argv[1]) / "src/renderer/epubPagination.ts"
code = pagination.read_text()
anchor = "    for(const section of probeBook.spine.spineItems){"
if code.count(anchor) != 1:
    raise SystemExit("Review the native pagination budget hook.")
code = code.replace("bookKey?:string):Promise<Measurement>", "bookKey?:string,waitForQuiet?:()=>Promise<void>):Promise<Measurement>")
code = code.replace("measureUncached(data,settings,width,height,isCurrent)", "measureUncached(data,settings,width,height,isCurrent,waitForQuiet)")
code = code.replace("isCurrent:()=>boolean):Promise<Measurement>", "isCurrent:()=>boolean,waitForQuiet?:()=>Promise<void>):Promise<Measurement>")
code = code.replace("    probeBook=ePub(data.slice(0));", "    await waitForQuiet?.();\n    if(!isCurrent())return {pagination:{bySpine,prefix:new Map(),total:0},pagebreaks,complete:false};\n    probeBook=ePub(data);")
code = code.replace(anchor, """    const yieldToReader=async()=>{
      await waitForQuiet?.();
      await new Promise<void>(resolve=>{
      if(typeof requestIdleCallback==='function')requestIdleCallback(()=>resolve(),{timeout:300});
      else setTimeout(resolve,0);
      });
    };
    for(const section of probeBook.spine.spineItems){
      await yieldToReader();""")
code = code.replace("              for(let page=1;page<=rendererTotal;page++){","""              let workStarted=performance.now();
              for(let page=1;page<=rendererTotal&&isCurrent();page++){
                if(performance.now()-workStarted>12){await yieldToReader();workStarted=performance.now()}
                if(!isCurrent())break;""")
pagination.write_text(code)

# Keep fallback cover titles within the available width in both the Library
# and the animated replica. Image covers keep the original image styling.
with (Path(sys.argv[1]) / "src/renderer/style.css").open("a") as stylesheet:
    stylesheet.write("""
.cover:not(.has-cover) > strong,
.flight-cover:not(.has-cover) > strong {
  min-inline-size: 0;
  max-inline-size: 100%;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
}
""")

vite = Path(sys.argv[1]) / "vite.config.ts"
code = vite.read_text()
if code.count("plugins:[{") != 1:
    raise SystemExit("Review the native EPUB Vite integration.")
vite.write_text("import nativeEpubLayout from './native-epub-layout.mjs';\n" +
                code.replace("plugins:[{","plugins:[nativeEpubLayout(),{",1))

# Scroll relocation already carries the current CFI. Reuse it for the TOC.
text = source.read_text()
text = text.replace("function updateCurrentToc(){", "function updateCurrentToc(relocated?:any){")
text = text.replace("let live:any=null;try{live=", "let live:any=relocated;try{if(!live)live=")
text = text.replace("currentEpubLocation.current=location;updateCurrentToc();", "currentEpubLocation.current=location;updateCurrentToc(location);")
# The native EPUB margin uses page labels, not character-percentage locations.
# Avoid opening and walking the same archive a third time just for percentages.
start = text.index("    let epub:any;let r:any;let locationBook:any;")
text = text[:start] + text[start:].replace("let epub:any;let r:any;let locationBook:any;\n    let locationsStarted=false;", "let epub:any;let r:any;",1)
text = text.replace("try{locationBook?.destroy()}catch{}","")
start = text.index("    const locations=rendition.current?.book?.locations;")
end = text.index("    if(book.format!=='epub'",start)
text = text[:start] + text[end:]
start = text.index("      const generateScrollLocations=()=>{")
end = text.index("      const applyPageData=",start)
text = text[:start] + text[end:]
text = text.replace("        generateScrollLocations();\n","")
# A compositor scroll can happen without an arrow or wheel event (thumb
# drag, momentum, TOC). Pause the hidden layout probe on actual movement.
text = text.replace("if(current.mode==='scroll')attachScrollbar(r.manager.container);", """if(current.mode==='scroll'){
        const scrollContainer=r.manager.container as HTMLElement;
        attachScrollbar(scrollContainer);
        const detach=detachBoundary;
        scrollContainer.addEventListener('scroll',touchTurn,{passive:true});
        detachBoundary=()=>{detach();scrollContainer.removeEventListener('scroll',touchTurn)};
      }""")
text = text.replace("  function onActualScroll(){if(scrollSource.current)showScrollbar(scrollSource.current,true);scheduleNoteMarkers()}",
"""  const scrollUiFrame=useRef(0);
  function onActualScroll(){
    if(scrollUiFrame.current)return;
    scrollUiFrame.current=requestAnimationFrame(()=>{
      scrollUiFrame.current=0;
      if(scrollSource.current)showScrollbar(scrollSource.current,true);
      if(annotationsRef.current.some(item=>item.note.trim()))scheduleNoteMarkers();
    });
  }""")
text = text.replace("function detachScrollbar(){const source=", "function detachScrollbar(){cancelAnimationFrame(scrollUiFrame.current);scrollUiFrame.current=0;const source=")
# A publisher's final page-list label still represents its declared total
# when the corresponding fragment is broken. Require a usable map before
# applying this total and keep Roman labels displayed without a denominator.
text = text.replace("const pageMarkers=", "const printedDeclaredTotal=useRef<string|undefined>(undefined);\n  const pageMarkers=",1)
text = text.replace("total:reliablePrintedTotal(markers)", "total:printedDeclaredTotal.current??reliablePrintedTotal(markers)")
text = text.replace("const start=printedPageAt(location.start.cfi,markers,compare);",
"""const start=printedPageAt(location.start.cfi,markers,compare)
        ?? (mode==='scroll'&&location.end?.cfi&&compare(markers[0].cfi,location.end.cfi)<=0 ? markers[0] : undefined);""")
old = "markers=await markersFromPageLinks(epub,epubNavPageList(navDocument),navPath)"
assert text.count(old) == 1 and text.count("const printedDeclaredTotal=") == 1
text = text.replace(old, """const links=epubNavPageList(navDocument);
          markers=await markersFromPageLinks(epub,links,navPath);
          if(!disposed&&markers.length)printedDeclaredTotal.current=reliablePrintedTotal(links)""")
text = text.replace("markers=await markersFromPageLinks(epub,ncxPageList(ncxDocument),ncxPath)", """const links=ncxPageList(ncxDocument);
            markers=await markersFromPageLinks(epub,links,ncxPath);
            if(!disposed&&markers.length)printedDeclaredTotal.current=reliablePrintedTotal(links)""")
# Preserve intrinsic image sizes, but allow WebKit to decode illustrated
# chapters without blocking the first painted spread on every raster.
open_epub = "      connectSupplementarySections(epub.spine.spineItems);"
assert text.count(open_epub) == 1
text = text.replace(open_epub, open_epub + """
      epub.spine.hooks.content.register((document:Document)=>{
        const images=document.querySelectorAll('img');
        if(images.length<4)return;
        for(const image of images)if(!image.hasAttribute('decoding'))image.setAttribute('decoding','async');
      });""")
# Install EPUB link handling before optional document styling. Keep document
# loading for cross-chapter notes separate from the live rendition lifecycle.
footnote_start = text.index("        contents.document.addEventListener('click',(event:MouseEvent)=>{")
footnote_end = text.index("        },true);", footnote_start) + len("        },true);")
text = text[:footnote_start] + text[footnote_end:]
hook = "      r.hooks.content.register((contents:any)=>{\n        if(disposed)return;"
assert text.count(hook) == 1
text = text.replace(hook, hook + """
        contents.window.addEventListener('click',(event:MouseEvent)=>{
          if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.altKey)return;
          const link=(event.target as Element|null)?.closest?.('a[href]');
          if(openEpubLink(contents,link??null)){event.preventDefault();event.stopImmediatePropagation()}
        },true);""")
text = "import {stageNextSpread} from './native-next-spread';\n" + text
spread = "      r.on('relocated',(loc:any)=>"
assert text.count(spread) == 1
text = text.replace(spread, """      if(current.mode==='spread'){
        const release=stageNextSpread(r,host.current!,()=>settingsRef.current);
        const detach=detachBoundary;
        detachBoundary=()=>{release();detach()};
      }
"""+spread)
source.write_text(text)

numbers = Path(sys.argv[1]) / "src/renderer/pageNumbers.ts"
code = numbers.read_text().replace("reliablePrintedTotal(markers:PageMarker[])", "reliablePrintedTotal(markers:ReadonlyArray<Pick<PageMarker,'label'>>)")
code = code.replace("    if(!/^\\d+$/.test(label))return undefined;", "    if(!/^\\d+$/.test(label))continue;")
numbers.write_text(code)

# Results panels own navigation while focused; the book keeps its existing keys.
app = Path(sys.argv[1]) / "src/renderer/main.tsx"
ui = app.read_text()

def patch_app(before, after):
    global ui
    if ui.count(before) != 1:
        raise SystemExit(f"Review native result navigation against App: {before}")
    ui = ui.replace(before, after)

patch_app("""  // The focused highlight list owns its arrows. Book content keeps page navigation.
  function noteKey(e:KeyboardEvent){
    const current=bookAnnotations.findIndex(a=>a.id===noteActiveRef.current);
    if(!notesOpen||current<0||e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey)return false;
    if(!(e.target as Element|null)?.closest?.('.notes-panel .note-quote'))return false;""", """  function noteKey(e:KeyboardEvent){
    if(!notesOpen||!bookAnnotations.length||e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return false;
    if(!(e.target as Element|null)?.closest?.('.notes-panel'))return false;
    const current=bookAnnotations.findIndex(a=>a.id===noteActiveRef.current);""")
patch_app('    goNote(current+step);return true;', '    goNote(current<0?(step>0?0:bookAnnotations.length-1):current+step);return true;')
patch_app('    if(searchActive<0||e.metaKey||e.ctrlKey||e.altKey)return false;', '    if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return false;')
patch_app('    goResult(searchActive+step);return true;', '    goResult(searchActive<0?(step>0?0:results.length-1):searchActive+step);return true;')
patch_app("""  useEffect(()=>{if(!notesOpen)setNoteActive(null)},[notesOpen,active]);""", """  const notePanelFocus=useRef<HTMLElement|null>(null);
  useEffect(()=>{
    if(!notesOpen)setNoteActive(null);
    else notePanelFocus.current?.focus({preventScroll:true});
  },[notesOpen,active]);""")
patch_app('<aside className="side-panel notes-panel">', '<aside ref={notePanelFocus} tabIndex={-1} className="side-panel notes-panel">')

patch_app('const [searchOpen,setSearchOpen]=useState(false);', '''const [searchOpen,setSearchOpen]=useState(false);
  const [pageJumpSlot,setPageJumpSlot]=useState<HTMLSpanElement|null>(null);''')
patch_app("<button className={'icon-button '+(searchOpen?'selected':'')} title={t('reader.search')}", """<span className="reader-page-jump-slot" ref={setPageJumpSlot}/><button className={'icon-button '+(searchOpen?'selected':'')} title={t('reader.search')}""")
patch_app("<Reader onPageClick=", "<Reader pageJumpSlot={shown?pageJumpSlot:null} onPageClick=")
patch_app("  useEffect(()=>window.reader.onFullscreenMenuBar(setMenuBarOffset),[]);", """  useEffect(()=>window.reader.onFullscreenMenuBar(setMenuBarOffset),[]);
  const [nativeFullscreen,setNativeFullscreen]=useState(false);
  useEffect(()=>(window.reader as typeof window.reader & {
    onFullscreenState:(callback:(value:boolean)=>void)=>()=>void
  }).onFullscreenState(setNativeFullscreen),[]);""")
patch_app("+(menuBarOffset?' menubar-shown':'')}", "+(menuBarOffset?' menubar-shown':'')+(nativeFullscreen?' native-fullscreen':'')}")

app.write_text(ui)

reader = source.read_text()
reader = "import {createPortal} from 'react-dom';\nimport {PageJump} from './native-reader-controls';\n" + reader
reader = reader.replace('type ReaderProps={onPageClick?', 'type ReaderProps={pageJumpSlot:HTMLSpanElement|null;onPageClick?', 1)
reader = reader.replace('<EpubPaperReader {...props}/>','<EpubPaperReader {...props} pageControl={(page,jump)=>props.pageJumpSlot?createPortal(<PageJump page={String(page)} jump={jump}/>,props.pageJumpSlot):null}/>',1)
reader = reader.replace('function StandardReader({onPageClick,','function StandardReader({pageJumpSlot,onPageClick,',1)
reader = reader.replace('  const [pageDisplay,setPageDisplay]', '  const jumpEpub=useRef<((target:string)=>boolean)|null>(null);\n  const pdfPageNav=useRef<Navigation|null>(null);\n  const [pageDisplay,setPageDisplay]',1)
reader = reader.replace('const goSearch=(result:SearchResult)=>{','const goSearch=(result:SearchResult,mark=true)=>{',1)
reader = reader.replace('        searchAnchor.current=anchor;', '        if(mark)searchAnchor.current=anchor;',1)
reader = reader.replace("            const inset=Math.min(source.clientHeight*.25,Math.max(76,Math.min(120,modeLayout(settingsRef.current).verticalMargin)));","            const inset=mark?Math.min(source.clientHeight*.25,Math.max(76,Math.min(120,modeLayout(settingsRef.current).verticalMargin))):0;",1)
nav_start = '      onNav({scroll:scrollViewport,next:'
assert reader.count(nav_start) == 1
reader = reader.replace(nav_start,'''      jumpEpub.current=target=>{
        if(disposed||!pageInfoReady.current)return false;
        const printed=pageMarkers.current;
        const cfi=printed?.length
          ? printed.find(marker=>marker.label.toLowerCase()===target.toLowerCase())?.cfi
          : /^\\d+$/.test(target)?virtualPagination.current?.starts?.find(item=>item.page===Number(target))?.cfi:undefined;
        if(!cfi)return false;
        goSearch({label:'',location:cfi},false);
        return true;
      };
'''+nav_start,1)
reader = reader.replace('return()=>{disposed=true;detachBoundary();','return()=>{disposed=true;jumpEpub.current=null;detachBoundary();',1)
reader = reader.replace('onNav={onNav} onPageInfo={setPdfPages}', 'onNav={navigation=>{pdfPageNav.current=navigation;onNav(navigation)}} onPageInfo={setPdfPages}',1)
footnote = '    {footnote&&<div ref={footnoteEl}'
assert reader.count(footnote) == 1
reader = reader.replace(footnote,'''    {pageJumpSlot&&createPortal(<PageJump key={book.id} page={
      book.format==='epub'&&pageDisplay?.mode===settings.mode
        ? (pageDisplay.rtl?[...pageDisplay.labels].reverse():pageDisplay.labels).find(Boolean)??null
        : book.format==='pdf'&&pdfPages?String(pdfPages.page):textPages?.labels[0]??null
    } jump={target=>{
      if(book.format==='epub')return jumpEpub.current?.(target)??false;
      if(!/^\\d+$/.test(target))return false;
      const page=Number(target);
      if(book.format==='pdf'){
        if(!pdfPages||page<1||page>pdfPages.total||!pdfPageNav.current)return false;
        pdfPageNav.current.go(String(page));return true;
      }
      return textPagination.current?.goToPage(page)??false;
    }}/>,pageJumpSlot)}
'''+footnote,1)
source.write_text(reader)

code = pagination.read_text()
assert code.count("if(settings.mode==='scroll'){") == 1
code = code.replace("if(settings.mode==='scroll'){", "if(layout.pageWidth&&layout.name!=='pre-paginated'){", 1)
code = code.replace("if(mapped?.start)localStarts.push({cfi:mapped.start,index:section.index,page});\n              }\n            }","if(mapped?.start)localStarts.push({cfi:mapped.start,index:section.index,page});\n              }\n            }else if(measuredLocation?.start?.cfi)localStarts.push({cfi:measuredLocation.start.cfi,index:section.index,page:1});",1)
pagination.write_text(code)

text_pages = app.with_name("textPagination.ts")
code = text_pages.read_text().replace("currentPages(){if(this.settings.mode==='scroll')return null;", """currentPages(){if(this.settings.mode==='scroll'){
    const view=this.viewport, height=Math.max(1,view.clientHeight);
    const total=Math.max(1,Math.ceil(view.scrollHeight/height));
    const page=view.scrollTop>1&&view.scrollTop+height>=view.scrollHeight-1?total:Math.floor(view.scrollTop/height)+1;
    return {labels:[String(page)],total:String(total)};
  }""",1)
code = code.replace("private reportPages(){if(this.settings.mode==='scroll')return;", "private reportPages(){",1)
code = code.replace("private scrolled=()=>{if(!this.frame)this.capture()};","private scrolled=()=>{if(!this.frame){this.capture();if(this.settings.mode==='scroll')this.reportPages()}};",1)
code = code.replace("  move(direction:number)", """  goToPage(page:number){
    const pages=this.currentPages();
    if(!Number.isSafeInteger(page)||page<1||page>Number(pages.total))return false;
    if(this.settings.mode==='scroll')this.viewport.scrollTop=(page-1)*this.viewport.clientHeight;
    else this.viewport.scrollLeft=Math.floor((page-1)/(this.settings.mode==='spread'?2:1))*this.step;
    this.capture();this.reportPages();return true;
  }
  move(direction:number)""",1)
text_pages.write_text(code)

panels = app.with_name("LibraryPanels.tsx")
code = "import {UpdateCheck} from './native-reader-controls';\n" + panels.read_text()
code = code.replace('<p className="app-version">Eduba Reader {__APP_VERSION__}</p>','<p className="app-version">Eduba Reader {__APP_VERSION__}</p><UpdateCheck/>',1)
panels.write_text(code.replace('Eduba Reader {__APP_VERSION__}', 'Eduba Ebook Reader {__APP_VERSION__}'))
brand = '<span className="brand-mark"><BookOpen size={21}/></span><span>Eduba Reader</span>'
code = app.read_text()
assert code.count(brand) == 1
app.write_text(code.replace(brand, """<span className="brand-mark native-brand"><img alt="" src={new URL('./native-brand.png', import.meta.url).href}/></span><span>Eduba Ebook Reader</span>"""))
index = Path(sys.argv[1]) / "index.html"
index.write_text(index.read_text().replace("Eduba Reader", "Eduba Ebook Reader"))

with app.with_name("style.css").open("a") as css:
    css.write("""
.brand-mark.native-brand { background: transparent; }
.native-brand img { display: block; width: 100%; height: 100%; }
.native-fullscreen :is(.reader-top,.library-top) { padding-inline-start: 24px; }
.reader-page-jump-slot:empty { display: none; }
.reader-page-jump-slot { align-self: center; display: flex; }
.reader-page-jump { display: flex; align-items: center; margin: 0; }
.reader-page-jump input {
  box-sizing: border-box; display: block; width: 4.4em; height: 26px;
  padding: 0 6px; text-align: center; border-radius: 7px;
  background: #6a625a0c; border: 1px solid #6a625a26; color: #51483f;
  font-family: inherit; font-weight: 500; font-size: 12px; font-variant-numeric: tabular-nums;
  transition: background-color .16s ease, border-color .16s ease, box-shadow .16s ease;
}
.reader-page-jump input:hover { background: #6a625a15; }
.reader-page-jump input:focus {
  outline: none; border-color: #a28872; background: #fffdf9;
  box-shadow: 0 0 0 2px #a288722f;
}
.reader-page-jump input:invalid,.reader-page-jump input[aria-invalid=true] { border-color: #a6473d; }
@media (prefers-reduced-motion: reduce) { .reader-page-jump input { transition: none; } }
.app-update-check { display: flex; justify-content: center; padding: 0 0 12px; }
""")

for locale in (app.parent.parent / "shared/locales").glob("*.ts"):
    locale.write_text(locale.read_text().replace("Eduba Reader", "Eduba Ebook Reader"))

# Keep PDF.js out of the startup bundle. It is needed only when a PDF is opened.
pdf = app.with_name("PdfReader.tsx")
code = pdf.read_text()
pdf_import = "import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';"
assert code.count(pdf_import) == 1
code = code.replace(pdf_import, "import type * as PDFJS from 'pdfjs-dist/legacy/build/pdf.mjs';")
code = code.replace("pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;", """let engine:Promise<typeof PDFJS>|undefined;
function pdfEngine(){
  return engine??=import('pdfjs-dist/legacy/build/pdf.mjs').then(module=>{
    module.GlobalWorkerOptions.workerSrc=workerUrl;
    return module;
  }).catch(error=>{engine=undefined;throw error});
}""",1)
code = code.replace("typeof pdfjs.getDocument","typeof PDFJS.getDocument")
code = code.replace("const bytes=await window.reader.read(book.id);",
                    "const [bytes,pdfjs]=await Promise.all([window.reader.read(book.id),pdfEngine()]);",1)
code = code.replace("text:pdfjs.TextLayer","text:PDFJS.TextLayer")
code = code.replace("const page=await doc.getPage(index+1);if(canceled)return;",
                    "const [page,pdfjs]=await Promise.all([doc.getPage(index+1),pdfEngine()]);if(canceled)return;",1)
code = code.replace("const page=await loaded.getPage(at+1);", "const page=at===index?opening:await loaded.getPage(at+1);",1)
pdf.write_text(code)

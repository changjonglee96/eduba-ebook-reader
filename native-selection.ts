const key = 'eduba-live-selection';
const capability = 'data-eduba-text-selection';
const appearance = `
  [${capability}]::selection, [${capability}] *::selection { background-color: transparent; color: inherit; }
  ::highlight(${key}) { background-color: #7da5d99e; }
`;
const sheets = new WeakSet<Document>();

function globals(view: Window) { return view as Window & typeof globalThis; }

export function clearSelectionPaint(view: Window, root: Element = view.document.documentElement) {
  globals(view).CSS?.highlights?.delete(key);
  if(root.classList.contains('pdf-reader'))root.querySelectorAll('.pdf-word-gap').forEach(el=>el.remove());
  root.removeAttribute(capability);
}

/** Keep the browser range for copy and annotations. Paint only its selected text runs. */
export function paintSelection(view: Window, root: Element, previous: Range | null, pending?: Range | null): Range | null {
  const {CSS: css, Highlight: SelectionHighlight} = globals(view);
  const registry = css?.highlights;
  if (!registry || !SelectionHighlight) return null;
  const selection = view.getSelection();
  const requested = pending ?? (selection?.rangeCount ? selection.getRangeAt(0) : null);
  if (!requested || requested.collapsed || !root.contains(requested.startContainer) ||
      !root.contains(requested.endContainer)) {
    clearSelectionPaint(view,root);
    return null;
  }
  const selected: Range = requested;
  if (previous && previous.compareBoundaryPoints(Range.START_TO_START,selected) === 0 &&
      previous.compareBoundaryPoints(Range.END_TO_END,selected) === 0 && root.hasAttribute(capability)) return previous;
  const doc = view.document;
  if (!sheets.has(doc)) {
    const style = doc.createElement('style');
    style.textContent = appearance;
    doc.head.append(style);
    sheets.add(doc);
  }
  const ranges: Range[] = [];
  const pdf = root.classList.contains('pdf-reader');
  // Inline emphasis splits an EPUB sentence into separate text nodes.
  // Keep spaces inside the selection, including standalone space nodes.
  const trimEachNode=!pdf && root!==doc.documentElement;
  function append(node: Text) {
    if (pdf && !node.parentElement?.closest('.pdf-text-layer span')) return;
    if (!selected.intersectsNode(node) || node.parentElement?.closest('input,textarea,select,[contenteditable]')) return;
    let start = selected.startContainer === node ? selected.startOffset : 0;
    let end = selected.endContainer === node ? selected.endOffset : node.length;
    const text = node.data.slice(start,end);
    if(trimEachNode||node===selected.startContainer)start += text.length - text.trimStart().length;
    if(trimEachNode||node===selected.endContainer)end -= text.length - text.trimEnd().length;
    if (start >= end) return;
    const range = doc.createRange();
    range.setStart(node,start);
    range.setEnd(node,end);
    ranges.push(range);
  }
  const ancestor = selected.commonAncestorContainer;
  if (ancestor.nodeType === Node.TEXT_NODE) append(ancestor as Text);
  else {
    const walker = doc.createTreeWalker(ancestor,NodeFilter.SHOW_TEXT);
    for (let node=walker.nextNode();node;node=walker.nextNode()) append(node as Text);
  }
  if(pdf)joinPDFWords(root,ranges);
  if (ranges.length) {
    registry.set(key,new SelectionHighlight(...ranges));
    root.setAttribute(capability,'');
  } else clearSelectionPaint(view,root);
  return selected.cloneRange();
}

export function clearReaderSelection(view?: Window) {
  if (!view) return;
  view.getSelection()?.removeAllRanges();
  clearSelectionPaint(view);
  view.document.querySelectorAll(`[${capability}]`).forEach(root=>root.removeAttribute(capability));
}

type TextCaret = { node: Text; offset: number };

/** Resolve a caret inside the pressed EPUB frame, including justified columns. */
export function textCaretAt(view: Window, x: number, y: number): TextCaret | null {
  const document = view.document;
  const range = document.caretRangeFromPoint?.(
    Math.max(0, Math.min(view.innerWidth - 1, x)),
    Math.max(0, Math.min(view.innerHeight - 1, y))
  );
  const node = range?.startContainer;
  if (!range || node?.nodeType !== Node.TEXT_NODE) return null;
  const text = node as Text;
  const parent = text.parentElement;
  if (!text.data.trim() || !parent || parent.closest('input,textarea,select,[contenteditable]') ||
      view.getComputedStyle(parent).userSelect === 'none') return null;
  return {node:text,offset:range.startOffset};
}

export function dragTextRange(view: Window, start: TextCaret, end: TextCaret): Range | null {
  if (!start.node.isConnected || !end.node.isConnected ||
      (start.node === end.node && start.offset === end.offset)) return null;
  const range = view.document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  if (range.collapsed) {
    range.setStart(end.node, end.offset);
    range.setEnd(start.node, start.offset);
  }
  return range.collapsed ? null : range;
}

// PDF.js splits a visual line into separately positioned words. Only join
// neighboring runs of the same line, never columns or trailing whitespace.
function joinPDFWords(root: Element, ranges: Range[]) {
  root.querySelectorAll('.pdf-word-gap').forEach(el=>el.remove());
  const fragments=new Map<Element,DocumentFragment>();
  let prev:DOMRect|undefined, lastPage:Element|null=null;
  for(const range of ranges){
    const page=range.startContainer.parentElement?.closest('.pdf-page');
    if(!page)continue;
    const rect=range.getBoundingClientRect();
    if(prev&&page===lastPage){
      const height=Math.min(rect.height,prev.height);
      const start=Math.min(prev.right,rect.right);
      const gap=Math.max(prev.left,rect.left)-start;
      const y=Math.max(prev.top,rect.top);
      const overlap=Math.min(prev.bottom,rect.bottom)-y;
      if(gap>0&&gap<=height*1.15&&overlap>=height*.75){
        const box=page.getBoundingClientRect();
        const fill=document.createElement('div');
        fill.className='pdf-word-gap';
        fill.style.cssText=`pointer-events:none;position:absolute;background:#7da5d99e;left:${start-box.left}px;top:${y-box.top}px;width:${gap}px;height:${overlap}px`;
        if(!fragments.has(page))fragments.set(page,document.createDocumentFragment());
        fragments.get(page)!.append(fill);
      }
    }
    prev=rect;lastPage=page;
  }
  fragments.forEach((fragment,page)=>page.append(fragment));
}

// Hit-test both endpoints by visual row, even over whitespace. WebKit's
// nearest caret can belong to the previous paragraph on absolute PDF runs.
export function pdfCaret(root:Element,x:number,y:number):TextCaret|null {
  let layer:Element|undefined, distance=Infinity;
  for(const candidate of root.querySelectorAll('.pdf-text-layer')){
    const box=candidate.getBoundingClientRect();
    const d=Math.hypot(Math.max(0,box.left-x,x-box.right),Math.max(0,box.top-y,y-box.bottom));
    if(d<distance){layer=candidate;distance=d}
  }
  if(!layer)return null;
  const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT);
  const range=document.createRange();
  let best:Text|null=null,dy=Infinity,dx=Infinity;
  for(let n=walker.nextNode();n;n=walker.nextNode()){
    const node=n as Text;
    if(!node.data.trim())continue;
    range.selectNodeContents(node);
    const r=range.getBoundingClientRect();
    if(!r.width||!r.height)continue;
    const vertical=Math.abs(y-(r.top+r.bottom)/2);
    const horizontal=Math.max(0,r.left-x,x-r.right);
    if(vertical>dy+1||(Math.abs(vertical-dy)<=1&&horizontal>=dx))continue;
    dy=vertical;dx=horizontal;best=node;
  }
  if(!best)return null;
  const node=best;
  const rtl=!!node.parentElement?.closest('[dir=rtl]');
  let low=0,high=node.length;
  while(low<high){
    const mid=(low+high)>>>1;
    range.setStart(node,mid);range.setEnd(node,mid+1);
    const r=range.getBoundingClientRect();
    if((x<r.left+r.width/2)!==rtl)high=mid;else low=mid+1;
  }
  if(low>0&&low<node.length&&/[\uDC00-\uDFFF]/.test(node.data[low]))low--;
  return {node,offset:low};
}

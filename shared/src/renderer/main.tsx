import {annotationsInReadingOrder} from './annotationOrder';
import {useBookSearch} from './useBookSearch';
import {useReaderInactivity} from './useReaderInactivity';
import {Editor} from './Editor';
import {Bookshelf} from './Bookshelf';
import type {EditSessionInfo} from '../shared/editor';
import {t,message,resolveMessage,localeTag,setLocale as applyLocale,authorLabel} from '../shared/i18n';
import type {Locale,TranslationKey} from '../shared/i18n';
import {useLocale} from './useLocale';
import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createPortal} from 'react-dom';
import {extractEpubDetails} from './epubMetadata';
import {BookOpen,Library,Plus,Search,Settings2,ChevronLeft,PanelRightClose,StickyNote,Trash2,AlignLeft,Columns2,ScrollText,Check,X,LayoutGrid,List,ListTree,Settings as SettingsIcon,RefreshCw,Pencil,Folder as FolderIcon,FolderPlus,FolderInput,CheckSquare} from 'lucide-react';
import type {LibraryFolder,Store,Book,Annotation,Settings,Mode,Theme,LibraryView,LayoutDimensions,SyncPreferences,SyncStatus} from '../shared/types';
import {pdfModeSettings,paperSettingsOf,MIN_PDF_ZOOM,effectiveBookStyle,mergeBookStyle,defaults,normalizeSettings,modeLayout,effectiveDefault,adjustableKeys} from '../shared/types';
import {koreanFonts,latinFonts} from './fonts';
import {BookFlight,elementRect} from './BookFlight';
import type {BookFlightState,FlightRect} from './BookFlight';
import './style.css';
import {type Navigation,type TocItem,pageDirection} from './readerShared';
import {Reader} from './Reader';
import {TocEntries,usePanelPresence,SyncSettingsPanel,BookSettings,AppSettings} from './LibraryPanels';

const themes:{id:Theme;name:TranslationKey}[]=[{id:'paper',name:'theme.paper'},{id:'white',name:'theme.white'},{id:'eduba',name:'theme.eduba'},{id:'dark',name:'theme.dark'}];
const NO_ANNOTATIONS:Annotation[]=[];
// Drop target id of the "Library" item in the folder path (moves books out to the top level).
const LIBRARY_ROOT='__library__';
function App({initialStore}:{initialStore:Store}){
  const locale=useLocale();
  const localeSaves=useRef(Promise.resolve());
  const requestedLocale=useRef<Locale|null>(null);
  useEffect(()=>{document.documentElement.lang=locale},[locale]);
  const [books,setBooks]=useState<Book[]>([]);
  const booksRef=useRef<Book[]>([]);
  const metadataJobs=useRef(new Set<string>());
  const saveQueue=useRef(Promise.resolve());
  const [annotations,setAnnotations]=useState<Annotation[]>([]);
  const [libraryView,setLibraryView]=useState<LibraryView>('grid');
  const [syncPreferences,setSyncPreferences]=useState<SyncPreferences|null>(null);
  // Library folders and multi-selection.
  const [folders,setFolders]=useState<LibraryFolder[]>([]),[currentFolder,setCurrentFolder]=useState<string|null>(null);
  const [selected,setSelected]=useState<Set<string>>(()=>new Set()),[selectMode,setSelectMode]=useState(false),[moveMenu,setMoveMenu]=useState(false);
  const [renamingFolder,setRenamingFolder]=useState<string|null>(null),[folderDrop,setFolderDrop]=useState<string|null>(null);
  const lastSelected=useRef<string|null>(null),draggingIds=useRef<string[]|null>(null);const [appleBooks,setAppleBooks]=useState(false);const [readerDefaults,setReaderDefaults]=useState<Store['preferences']['readerDefaults']>(initialStore.preferences?.readerDefaults);
  const [syncStatus,setSyncStatus]=useState<SyncStatus>({state:'disabled',message:message('sync.disabled')});
  const [appSettingsOpen,setAppSettingsOpen]=useState(false);
  useEffect(()=>window.reader.onLocaleChange(next=>{if(requestedLocale.current&&next!==requestedLocale.current)return;requestedLocale.current=null;applyLocale(next)}),[]);
  const [active,setActive]=useState<string|null>(null);
  const [query,setQuery]=useState('');
  const [searchOpen,setSearchOpen]=useState(false);
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [notesOpen,setNotesOpen]=useState(false);
  const [tocOpen,setTocOpen]=useState(false);
  const [toc,setToc]=useState<TocItem[]>([]);const [tocCurrent,setTocCurrent]=useState<string|null>(null);
  // Bring the current entry into view by scrolling the panel only: scrollIntoView would also scroll
  // overflow-hidden reader ancestors and disturb the EPUB view.
  useEffect(()=>{if(!tocOpen)return;const frame=requestAnimationFrame(()=>{const panel=document.querySelector<HTMLElement>('.toc-panel'),entry=panel?.querySelector<HTMLElement>('.toc-list button.current')??panel?.querySelector<HTMLElement>('.toc-list button.current-parent');if(!panel||!entry)return;const p=panel.getBoundingClientRect(),e=entry.getBoundingClientRect();if(e.top<p.top+60||e.bottom>p.bottom)panel.scrollTop+=e.top-p.top-p.height/3});return()=>cancelAnimationFrame(frame)},[tocOpen,tocCurrent]);
  const [toolbarVisible,setToolbarVisible]=useState(true);
  const [menuBarOffset,setMenuBarOffset]=useState(0); // full-screen menu bar currently shown over the window
  useEffect(()=>window.reader.onFullscreenMenuBar(setMenuBarOffset),[]);
  const [marginGroupOpen,setMarginGroupOpen]=useState(false);
  const [toolbarActivity,setToolbarActivity]=useState(0);
  const toolbarHovered=useRef(false);
  const suppressTopReveal=useRef(false);
  const backgroundPointer=useRef<{x:number;y:number;selected:boolean}|null>(null);
  const edgePointer=useRef<{x:number;y:number;selected:boolean}|null>(null);
  const dismissFootnote=useRef<(()=>boolean)|null>(null);
  const [error,setError]=useState('');
  const editSourceBook=useRef<Book|null>(null);
  const editAnchor=useRef<{text:string;ratio:number;progress:number}|null>(null);
  const [editSession,setEditSession]=useState<EditSessionInfo|null>(null);
  const [markdownDraft,setMarkdownDraft]=useState<string|null>(null);
  const pendingExternalBook=useRef<string|null>(null);
  const [editingBook,setEditingBook]=useState<string|null>(null);
  const [importPending,setImportPending]=useState(0);
  const [importReport,setImportReport]=useState<import('../shared/types').ImportResult|null>(null);
  const [dropActive,setDropActive]=useState(false);
  const dropDepth=useRef(0);
  const dropPresence=usePanelPresence(dropActive,220);
  const importAction=useRef<(files?:File[])=>Promise<void>>(async()=>{});
  const exportGesture=useRef(false);
  // Search-result keys are scoped to the search panel; book keys keep reading control.
  const searchInput=useRef<HTMLInputElement>(null);
  const [viewport,setViewport]=useState({width:window.innerWidth,height:window.innerHeight});
  const [nav,setNav]=useState<Navigation|null>(null);
  const [flight,setFlight]=useState<BookFlightState|null>(null);
  const flightBusy=useRef(false);
  const flightToken=useRef(0);
  const [readerReady,setReaderReady]=useState(false);
  const [libraryOrder,setLibraryOrder]=useState<string[]|null>(null);
  const libraryElement=useRef<HTMLElement>(null);
  const libraryScroll=useRef(0);
  const tocPresence=usePanelPresence(tocOpen);
  const settingsPresence=usePanelPresence(settingsOpen);
  const activeBook=books.find(b=>b.id===active);
  const book=activeBook&&effectiveBookStyle(activeBook);
  // Tabs: each shows the Library (with its open folder) or one book. `active`/`currentFolder` are the shown tab's
  // values; the others are kept in `tabs`.
  const [tabs,setTabs]=useState<{id:string;bookId:string|null;folder:string|null}[]>([{id:'tab-1',bookId:null,folder:null}]);
  const [activeTab,setActiveTab]=useState('tab-1');const activeTabRef=useRef(activeTab);activeTabRef.current=activeTab;
  const searchScope=activeTab+':'+(active||'');
  const {query:bookSearch,results,active:searchActive,setActive:setSearchActive,run:runSearch,clear:clearBookSearch}=useBookSearch(searchScope,nav,setError);
  const tabCounter=useRef(1),tabStates=useRef(new Map<string,{nav:Navigation|null;toc:TocItem[]}>());
  const tabState=(id:string)=>{let state=tabStates.current.get(id);if(!state){state={nav:null,toc:[]};tabStates.current.set(id,state)}return state};
  const openTabs=tabs.map(tab=>tab.id===activeTab?{...tab,bookId:active}:tab).filter(tab=>tab.bookId);
  // Keep the current reader and two recent readers live. Older tabs retain
  // their book and position but release the document and navigation callbacks.
  const [recentTabs,setRecentTabs]=useState<string[]>([]);
  useEffect(()=>{
    if(!active)return;
    setRecentTabs(previous=>[activeTab,...previous.filter(id=>id!==activeTab&&tabs.some(tab=>tab.id===id&&tab.bookId))].slice(0,3));
  },[activeTab,active]);
  const mountedTabs=openTabs.filter(tab=>tab.id===activeTab||recentTabs.includes(tab.id));
  useEffect(()=>{
    for(const id of tabStates.current.keys()){
      if(!mountedTabs.some(tab=>tab.id===id))tabStates.current.delete(id);
    }
  },[recentTabs]);
  // Navigation callbacks retain document handles. Drop them as soon as a tab returns to the Library.
  useEffect(()=>{
    if(active===null){tabStates.current.delete(activeTab);setNav(null)}
  },[active,activeTab]);
  const parkedBook=books.find(item=>item.id===openTabs[0]?.bookId);
  const [widthRatio,setWidthRatio]=useState(1);
  useLayoutEffect(()=>{
    const listen=(event:Event)=>setWidthRatio((event as CustomEvent<number>).detail);
    window.addEventListener('reader-width-ratio',listen);
    return()=>window.removeEventListener('reader-width-ratio',listen);
  },[]);
  function displayedZoom(settings:Settings){
    return (settings.pdfZoom||1)*((settings.pdfFit??(settings.mode==='scroll'?'width':'page'))==='width'?widthRatio:1);
  }
  const viewBook=book||(parkedBook&&effectiveBookStyle(parkedBook));
  // A stable per-book array keeps Reader annotation painting from rerunning on unrelated App renders.
  const openedPositionAt=useRef({id:'',at:''});
  if(!book)openedPositionAt.current.id='';else if(openedPositionAt.current.id!==book.id)openedPositionAt.current={id:book.id,at:book.positionUpdatedAt||''};
  const [noteActive,setNoteActiveState]=useState<string|null>(null); // id of the highlight last chosen in the Notes panel; arrow keys step from it
  const noteActiveRef=useRef<string|null>(null);const setNoteActive=(id:string|null)=>{noteActiveRef.current=id;setNoteActiveState(id)}; // ref: key repeats faster than renders
  const bookAnnotations=useMemo(()=>{
    const current=books.find(item=>item.id===active);
    if(!current)return [];
    const root=document.querySelector<HTMLElement>('.tab-reader.active .prose-scroll');
    return annotationsInReadingOrder(annotations.filter(item=>item.bookId===active),current.format,root);
  },[annotations,active,book?.format,notesOpen]);
  const annotationsByBook=useMemo(()=>{const map=new Map<string,Annotation[]>();for(const item of annotations){
    const group=map.get(item.bookId);
    if(group)group.push(item);else map.set(item.bookId,[item]);
  }return map},[annotations]);

  function commitBook(id:string,patch:Partial<Book>){
    const current=booksRef.current.find(b=>b.id===id);
    if(!current)return Promise.resolve(false);
    if(Object.keys(patch).every(key=>Object.is(current[key as keyof Book],patch[key as keyof Book])))return Promise.resolve(true);
    const next={...current,...patch};
    if(patch.position!==undefined&&patch.position!==current.position)next.positionUpdatedAt=new Date().toISOString(); // mirrors main
    booksRef.current=booksRef.current.map(b=>b.id===id?next:b);
    setBooks(booksRef.current);
    const save=saveQueue.current.catch(()=>{}).then(()=>window.reader.saveBook(next));
    saveQueue.current=save.catch(e=>setError(String(e)));
    return save.then(()=>true,()=>false);
  }
  async function enrichEpubBook(id:string){
    if(metadataJobs.current.has(id))return;
    const initial=booksRef.current.find(b=>b.id===id);
    if(!initial||initial.format!=='epub'||(initial.cover&&initial.author&&initial.author!=='저자 미상'))return;
    metadataJobs.current.add(id);
    try{
      const data=await window.reader.read(id);
      const details=await extractEpubDetails(data);
      const current=booksRef.current.find(b=>b.id===id);
      if(!current)return;
      const patch:Partial<Book>={};
      if(!current.metadataEdited&&details.title&&(!current.title||current.title===initial.title))patch.title=details.title;
      if(!current.metadataEdited&&details.author&&(!current.author||current.author==='저자 미상'))patch.author=details.author;
      if(details.cover&&!current.cover)patch.cover=details.cover;
      if(Object.keys(patch).length)commitBook(id,patch);
    }catch{/* Keep imported books usable even if optional EPUB metadata is malformed. */}
    finally{metadataJobs.current.delete(id)}
  }
  function updateSettings(patch:Partial<Settings>){
    if(!active)return;
    const current=booksRef.current.find(b=>b.id===active);
    if(current)commitBook(active,{settings:mergeBookStyle(current,patch,readerDefaults)});
  }
  const [savingDefault,setSavingDefault]=useState(false);
  function matchesPdfDefault(settings:Settings){
    const saved=readerDefaults?.pdfModes?.[settings.mode];
    if(!saved)return false;
    const normalized=normalizeSettings({paperSettings:paperSettingsOf(settings)}).paperSettings!;
    const keys=[...adjustableKeys(settings.mode),'verticalMargin'] as const;
    const layout=normalized.layoutByMode[settings.mode];
    const savedLayout=saved.layoutByMode[settings.mode];
    return keys.every(key=>savedLayout[key]===layout[key])
      && saved.koreanFontFamily===normalized.koreanFontFamily
      && saved.latinFontFamily===normalized.latinFontFamily
      && saved.backdrop===normalized.backdrop
      && (saved.pdfFit??(settings.mode==='scroll'?'width':'page'))===(normalized.pdfFit??(settings.mode==='scroll'?'width':'page'))
      && saved.pdfZoom===normalized.pdfZoom;
  }
  function renderDefaultButton(settings:Settings,same:boolean){
    return <div className="default-setting">
      <button className="set-default" disabled={same||savingDefault} aria-busy={savingDefault}
        title={same?t('reader.isDefault'):undefined} onClick={()=>void applyReaderDefault(settings)}>
        {savingDefault?t('editor.saving'):t('reader.setDefault')}
      </button>
    </div>;
  }
  async function applyReaderDefault(settings:Settings){
    if(savingDefault)return;
    setSavingDefault(true);
    const {mode,theme}=settings;
    const backdrop=settings.backdrop??'default';
    const values=settings.layoutByMode[mode];
    try{
      if(viewBook?.format==='pdf'||settings.epubPageStyle==='pdf'){
        setReaderDefaults(await window.reader.setReaderDefault(mode,{theme,backdrop,pdfProfile:paperSettingsOf(settings)}));
        return;
      }
      const chosen=Object.fromEntries(adjustableKeys(mode).map(key=>[key,values[key]])) as Partial<LayoutDimensions>;
      setReaderDefaults(await window.reader.setReaderDefault(mode,{...chosen,theme,backdrop}));
      for(const item of booksRef.current){
        if(item.format==='pdf')continue;
        const layout=item.settings.layoutByMode[mode];
        if(item.settings.theme===theme&&(item.settings.backdrop??'default')===backdrop&&adjustableKeys(mode).every(key=>layout[key]===chosen[key]))continue;
        void commitBook(item.id,{settings:{...item.settings,theme,backdrop,layoutByMode:{...item.settings.layoutByMode,[mode]:{...layout,...chosen}}}});
      }
    }catch(e){setError(String(e))}finally{setSavingDefault(false)}
  }
  function updateLayoutSetting<K extends keyof LayoutDimensions>(key:K,value:LayoutDimensions[K]){
    if(!active)return;
    const current=booksRef.current.find(b=>b.id===active);
    if(!current)return;
    const {mode,layoutByMode}=effectiveBookStyle(current).settings;
    updateSettings({layoutByMode:{...layoutByMode,[mode]:{...layoutByMode[mode],[key]:value}}});
  }
  useEffect(()=>{const s=initialStore;
    applyLocale(s.preferences?.locale==='en'?'en':'ko');
    booksRef.current=s.books.map(b=>({...b,settings:normalizeSettings(b.settings)}));
    setBooks(booksRef.current);setAnnotations(s.annotations);setLibraryView(s.preferences?.libraryView||'grid');setSyncPreferences(s.preferences?.sync||null);setFolders(s.folders||[]);setAppleBooks(!!s.preferences?.appleBooks?.enabled);setReaderDefaults(s.preferences?.readerDefaults);
    for(const item of booksRef.current)if(item.format==='epub'&&(!item.cover||!item.author||item.author==='저자 미상'))void enrichEpubBook(item.id);
  },[initialStore]);
  useEffect(()=>{
    let disposed=false,request=0;
    const unsubscribe=window.reader.onSyncUpdate(({store,status})=>{
      setSyncStatus(status);if(!store)return;
      const current=++request;
      // A pushed snapshot may predate a local optimistic edit. Wait for its IPC
      // saves, then read the authoritative store; retry if another edit raced the read.
      void (async()=>{
        while(!disposed&&current===request){
          const pending=saveQueue.current;await pending;
          const latest=await window.reader.load();
          if(disposed||current!==request)return;
          if(pending!==saveQueue.current)continue;
          booksRef.current=latest.books.map(item=>({...item,settings:normalizeSettings(item.settings)}));setBooks(booksRef.current);
          setAnnotations(latest.annotations);setSyncPreferences(latest.preferences?.sync||null);setFolders(latest.folders||[]);setAppleBooks(!!latest.preferences?.appleBooks?.enabled);setReaderDefaults(latest.preferences?.readerDefaults);
          return;
        }
      })().catch(error=>{if(!disposed)setError(String(error))});
    });
    return()=>{disposed=true;unsubscribe()};
  },[]);
  useEffect(()=>{const resize=()=>setViewport({width:window.innerWidth,height:window.innerHeight});window.addEventListener('resize',resize);return()=>window.removeEventListener('resize',resize)},[]);
  useEffect(()=>{if(!active)return;setToolbarVisible(true)},[active,editSession]);
  useEffect(()=>{
    if(!active)return;
    let disposed=false,pending=false;
    // Native drag regions do not emit DOM mouseenter/leave. Observe hover only;
    // window movement and titlebar double-click remain entirely native.
    const sample=async()=>{
      if(pending||document.hidden)return; // no hover sampling for a hidden/minimized window
      pending=true;
      try{
        const point=await window.reader.titlebarPointer();
        if(disposed)return;
        const hovered=!!point&&point.y>=0&&point.y<64;
        if(toolbarHovered.current!==hovered){toolbarHovered.current=hovered;setToolbarActivity(n=>n+1)}
        if(point&&point.y>=0&&point.y<=32&&!suppressTopReveal.current)setToolbarVisible(true);
        if(!point||point.y>32)suppressTopReveal.current=false;
      }catch{/* The window may close while an IPC sample is pending. */}finally{pending=false}
    };
    void sample();const timer=window.setInterval(()=>void sample(),150);
    return()=>{disposed=true;window.clearInterval(timer);toolbarHovered.current=false};
  },[active,editSession]);
  // Wheel over the margin around the page hits no scroller; Chromium sends it to an implicit root scroller, which
  // with several stacked tab Readers can be a hidden tab or none. The first margin wheel after a tab is shown checks
  // whether the native path moved the shown book; if not, margin wheels scroll it directly from then on.
  useEffect(()=>{
    let native:boolean|undefined,probing=false;
    const wheel=(e:WheelEvent)=>{
      if(native||probing||!(e.target as Element).matches?.('.reading-area,.tab-reader.active'))return;
      const scroller=[...document.querySelectorAll<HTMLElement>('.reader-layer .tab-reader.active :is(.prose-scroll,.pdf-scroll,.epub-container)')].find(el=>el.scrollHeight>el.clientHeight);
      if(!scroller)return;
      if(native===false){scroller.scrollBy({top:e.deltaY,behavior:'instant'});return}
      // A native scroll is applied before this listener runs, so look for the scroll event it fires instead.
      let moved=false;const seen=()=>{moved=true};probing=true;scroller.addEventListener('scroll',seen);
      window.setTimeout(()=>{scroller.removeEventListener('scroll',seen);probing=false;native=moved;if(!native)scroller.scrollBy({top:e.deltaY,behavior:'instant'})},120);
    };
    window.addEventListener('wheel',wheel,{passive:true});return()=>window.removeEventListener('wheel',wheel);
  },[activeTab,active]);
  useReaderInactivity({bookId:active,editing:!!editSession,visible:toolbarVisible||tocOpen||settingsOpen,blocked:searchOpen||notesOpen||appSettingsOpen,hovered:toolbarHovered,activity:toolbarActivity,onIdle:()=>{setToolbarVisible(false);setTocOpen(false);setSettingsOpen(false);setMarginGroupOpen(false)}});
  useEffect(()=>{if(searchOpen||settingsOpen||notesOpen||tocOpen||appSettingsOpen)setToolbarVisible(true)},[searchOpen,settingsOpen,notesOpen,tocOpen,appSettingsOpen]);
  useLayoutEffect(()=>{
    if(!flight||flight.direction!=='open'||flight.to||!book)return;
    const stage=document.querySelector('.reader-layer .tab-reader.active .book-stage');
    if(stage)setFlight(current=>current?.token===flight.token?{...current,to:elementRect(stage)}:current);
  },[flight,book?.id]);
  useEffect(()=>{
    if(flight?.direction==='open'&&flight.motionDone&&readerReady&&!flight.handoff)setFlight(current=>current?.token===flight.token?{...current,handoff:true}:current);
  },[flight?.token,flight?.direction,flight?.motionDone,flight?.handoff,readerReady]);
  useEffect(()=>{
    if(!flight?.handoff)return;
    const timer=window.setTimeout(()=>{setFlight(null);flightBusy.current=false},170);
    return()=>window.clearTimeout(timer);
  },[flight?.handoff]);
  useLayoutEffect(()=>{if(!active&&libraryElement.current)libraryElement.current.scrollTop=libraryScroll.current},[active,editSession]);
  useEffect(()=>{const listener=(e:KeyboardEvent)=>{
    // In-place Markdown editing keeps the Reader controls live; other editors own the keyboard.
    if(!active){if(tabKeyRef.current(e))e.preventDefault();return}
    if(editSession&&editSession.format!=='md')return;
    if(searchKeyRef.current(e)){e.preventDefault();return}
    if(e.metaKey&&!e.ctrlKey&&!e.altKey&&e.code==='KeyF'){ // Cmd+Ctrl+F stays full screen
      e.preventDefault();openSearch();return} // e.code: works with Korean input active
    if(e.key==='Escape'){setAppSettingsOpen(false);setSettingsOpen(false);setNotesOpen(false);closeSearch();setTocOpen(false)}
    const direction=pageDirection(e);
    if(direction){
      if(book?.settings.mode==='scroll'){
        if(nav?.scroll){e.preventDefault();nav.scroll(direction==='next'?1:-1)}
      }else{
        e.preventDefault();
        (direction==='next'?nav?.next:nav?.prev)?.();
      }
      return;
    }
    if((e.target as Element)?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))return;
    if(e.key==='/'){e.preventDefault();openSearch()}
  };window.addEventListener('keydown',listener);return()=>window.removeEventListener('keydown',listener)},[active,book?.settings.mode,nav,settingsOpen,notesOpen,searchOpen,tocOpen,editSession]);
  function changeLocale(next:Locale){requestedLocale.current=next;applyLocale(next);localeSaves.current=localeSaves.current.catch(()=>{}).then(()=>window.reader.saveLocale(next)).catch(e=>{requestedLocale.current=null;setError(String(e))})}
  // Newly imported or edited-copy books go to the top of the Library; EPUBs then get cover/metadata.
  function addImported(items:Book[]){
    const imported=new Map(items.map(item=>[item.id,{...item,settings:normalizeSettings(item.settings)}]));
    booksRef.current=[...imported.values(),...booksRef.current.filter(item=>!imported.has(item.id))];setBooks(booksRef.current);
    for(const item of items)if(item.format==='epub')void enrichEpubBook(item.id);
  }
  async function importBooks(files?:File[]){
    setImportPending(n=>n+1);setImportReport(null);
    // Books imported while a folder is open go into that folder; books already in the Library keep their place.
    const folder=currentFolder,known=new Set(booksRef.current.map(item=>item.id));
    try{
      const result=files?await window.reader.importDroppedFiles(files):await window.reader.importFiles();
      const scrollTop=libraryElement.current?.scrollTop;
      const added=folder?result.books.filter(item=>!known.has(item.id)).map(item=>item.id):[];
      if(added.length)await window.reader.moveBooks(added,folder);
      addImported(result.books.map(item=>added.includes(item.id)?{...item,folderId:folder!}:item));if(result.total)setImportReport(result);
      requestAnimationFrame(()=>{if(libraryElement.current&&scrollTop!==undefined)libraryElement.current.scrollTop=scrollTop});
    }catch(e){setError(String(e))}finally{setImportPending(n=>n-1)}
  }
  importAction.current=importBooks;
  useEffect(()=>{
    const isFiles=(event:DragEvent)=>Array.from(event.dataTransfer?.types||[]).includes('Files');
    const inside=(event:DragEvent)=>!active&&!editSession&&!flightBusy.current&&(event.target as Element)?.closest?.('.library-layer');
    const reset=()=>{dropDepth.current=0;setDropActive(false)};
    const folderAt=(event:DragEvent)=>(event.target as Element)?.closest?.('[data-folder-drop]')?.getAttribute('data-folder-drop')||null;
    const enter=(event:DragEvent)=>{if(!isFiles(event))return;event.preventDefault();if(draggingIds.current)return;if(inside(event)){dropDepth.current++;setDropActive(true)}};
    const over=(event:DragEvent)=>{if(!isFiles(event))return;event.preventDefault();if(draggingIds.current){const folder=inside(event)?folderAt(event):null;setFolderDrop(folder);if(event.dataTransfer)event.dataTransfer.dropEffect=folder?'move':'none';return}if(event.dataTransfer)event.dataTransfer.dropEffect=inside(event)?'copy':'none'};
    const leave=(event:DragEvent)=>{if(!isFiles(event))return;if(inside(event)&&--dropDepth.current<=0)reset()};
    const drop=(event:DragEvent)=>{if(!isFiles(event))return;event.preventDefault();if(draggingIds.current){const ids=draggingIds.current,folder=inside(event)?folderAt(event):null;draggingIds.current=null;setFolderDrop(null);if(folder)void moveSelected(folder===LIBRARY_ROOT?null:folder,ids);return}const accepted=inside(event);reset();if(accepted){const files=Array.from(event.dataTransfer?.files||[]);if(files.length)void importAction.current(files)}};
    // A native drag of our own books ends outside the page without events; the next plain pointer move clears it.
    const settle=(event:PointerEvent)=>{if(draggingIds.current&&!event.buttons){draggingIds.current=null;setFolderDrop(null)}};window.addEventListener('pointermove',settle);
    const ended=()=>{draggingIds.current=null;setFolderDrop(null);reset()}; // our own book drag finished (also when dropped in another app)
    window.addEventListener('dragenter',enter);window.addEventListener('dragover',over);window.addEventListener('dragleave',leave);window.addEventListener('drop',drop);window.addEventListener('dragend',ended);
    return()=>{window.removeEventListener('dragenter',enter);window.removeEventListener('dragover',over);window.removeEventListener('dragleave',leave);window.removeEventListener('drop',drop);window.removeEventListener('dragend',ended);window.removeEventListener('pointermove',settle);dropDepth.current=0};
  },[active,editSession]);
  useEffect(()=>{setDropActive(false)},[active,editSession]);
  useEffect(()=>window.reader.onExportError(setError),[]);
  function prepareExport(id:string){exportGesture.current=false;void window.reader.prepareBookDrag(id).catch(()=>{})}
  // Dragging a selected book takes the whole selection (to Finder, or onto a Library folder).
  function startExport(event:React.DragEvent,id:string){
    event.preventDefault();event.stopPropagation();exportGesture.current=true;setDropActive(false);
    const ids=selected.has(id)&&selected.size>1?[...selected]:[id];draggingIds.current=ids;
    if(ids.length>1)window.reader.startBooksDrag(ids);else window.reader.startBookDrag(id);
  }
  async function saveSyncPreferences(patch:Partial<Pick<SyncPreferences,'enabled'|'syncBookFiles'|'folderPath'>>){try{setSyncPreferences(await window.reader.saveSyncPreferences(patch));setSyncStatus(await window.reader.getSyncStatus())}catch(e){setError(String(e))}}
  async function chooseSyncFolder(){try{const folder=await window.reader.chooseSyncFolder();if(folder)await saveSyncPreferences({folderPath:folder,enabled:true})}catch(e){setError(String(e))}}
  async function toggleSync(enabled:boolean){if(enabled&&!syncPreferences?.folderPath){await chooseSyncFolder();return}await saveSyncPreferences({enabled})}
  async function syncNow(){try{setSyncStatus(await window.reader.syncNow())}catch(e){setError(String(e))}}
  async function disconnectSync(){try{await window.reader.disconnectSync();setSyncPreferences(await window.reader.load().then(store=>store.preferences.sync||null));setSyncStatus(await window.reader.getSyncStatus())}catch(e){setError(String(e))}}
  async function remove(id:string){if(!confirm(t('library.confirmDelete')))return;await window.reader.deleteBook(id);booksRef.current=booksRef.current.filter(b=>b.id!==id);setBooks(booksRef.current);if(active===id)setActive(null)}
  async function saveAnnotation(a:Annotation){await window.reader.saveAnnotation(a);setAnnotations(xs=>[...xs.filter(x=>x.id!==a.id),a])}
  async function deleteAnnotation(id:string){await window.reader.deleteAnnotation(id);setAnnotations(xs=>xs.filter(a=>a.id!==id))}
  function coverRect(id:string):FlightRect|null{
    const cover=document.querySelector(`[data-book-cover="${CSS.escape(id)}"]`);
    if(!cover)return null;
    const image=cover.querySelector('img');const visual=image&&image.naturalWidth?image:cover;
    const style=getComputedStyle(visual);return {...elementRect(visual),borderRadius:style.borderRadius,boxShadow:style.boxShadow};
  }
  const openingEditor=useRef(false);
  async function openEditor(id:string){
    if(openingEditor.current||editSession)return;openingEditor.current=true;
    try{if(active===id){const viewport=document.querySelector('.reader-layer .tab-reader.active .prose-scroll') as HTMLElement|null;const source=viewport?.querySelector('.prose');const box=viewport?.getBoundingClientRect();const block=box?[...source?.querySelectorAll('p,h1,h2,h3,h4,li,blockquote')||[]].find(el=>{const r=el.getBoundingClientRect();return r.bottom>box.top+box.height*.4&&r.top<box.bottom}) as HTMLElement|undefined:undefined;const selected=block?.textContent?.trim().slice(0,45)||'';editAnchor.current={text:selected,ratio:.4,progress:viewport?viewport.scrollTop/Math.max(1,viewport.scrollHeight-viewport.clientHeight):0}}else editAnchor.current=null;await saveQueue.current;editSourceBook.current=booksRef.current.find(item=>item.id===id)!;const session=await window.reader.openEditor(id);setEditingBook(null);setAppSettingsOpen(false);setMarkdownDraft(null);setEditSession(session)}finally{openingEditor.current=false}
  }
  useEffect(()=>{const off=window.reader.onExternalBookOpen(async id=>{pendingExternalBook.current=id;const store=await window.reader.load();booksRef.current=store.books;setBooks(store.books)});const offError=window.reader.onExternalBookError(setError);window.reader.externalFileReady();return()=>{off();offError()}},[active]);
  useEffect(()=>{if(editSession||!pendingExternalBook.current||flightBusy.current)return;if(active){setFlight(null);flightBusy.current=false;setActive(null);return}const id=pendingExternalBook.current;const target=booksRef.current.find(item=>item.id===id);if(!target)return;pendingExternalBook.current=null;openBook(target)},[active,books,editSession,flight]);
  function openBook(b:Book){
    if(!b.fileName){setError(message('error.fileMissing'));return}
    const elsewhere=tabs.find(tab=>tab.id!==activeTab&&tab.bookId===b.id);if(elsewhere){switchTab(elsewhere.id);return}
    if(flightBusy.current||active)return;
    flightBusy.current=true;
    libraryScroll.current=libraryElement.current?.scrollTop||0;
    setLibraryOrder(filtered.map(item=>item.id));
    const source=coverRect(b.id)||{x:window.innerWidth/2-65,y:window.innerHeight/2-90,width:130,height:180};
    setFlight({token:++flightToken.current,bookId:b.id,direction:'open',from:source,to:null,title:b.title,format:b.format,theme:b.settings.theme,mode:b.settings.mode,listView:libraryView==='list',reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,cover:b.cover});
    setReaderReady(false);setToc([]);setTocOpen(false);setSettingsOpen(false);setMarginGroupOpen(false);setToolbarVisible(true);setAppSettingsOpen(false);setActive(b.id);
    commitBook(b.id,{lastOpenedAt:Date.now()});
  }
  function closeBook(){
    if(flightBusy.current||!book)return;
    flightBusy.current=true;
    if(libraryElement.current)libraryElement.current.scrollTop=libraryScroll.current;
    const stage=document.querySelector('.reader-layer .tab-reader.active .book-stage');
    const from=stage?elementRect(stage):{x:window.innerWidth/2-300,y:30,width:600,height:window.innerHeight-60};
    const to=coverRect(book.id)||{x:window.innerWidth/2-65,y:window.innerHeight/2-90,width:130,height:180};
    setFlight({token:++flightToken.current,bookId:book.id,direction:'close',from,to,title:book.title,format:book.format,theme:book.settings.theme,mode:book.settings.mode,listView:libraryView==='list',reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,cover:book.cover});
    closeSearch();setSettingsOpen(false);setTocOpen(false);setNotesOpen(false);setMarginGroupOpen(false);
  }
  function isReadingMargin(e:React.PointerEvent<HTMLDivElement>){
    return e.target===e.currentTarget||(e.target as Element).matches('.pdf-reader,.epub-paper-scroll');
  }
  function onBackgroundDown(e:React.PointerEvent<HTMLDivElement>){if(editSession)return;if((e.target as Element).closest?.('.reader-footnote-popover'))return;if(dismissFootnote.current?.()){backgroundPointer.current=null;return}backgroundPointer.current=e.button===0&&isReadingMargin(e)?{x:e.clientX,y:e.clientY,selected:!!window.getSelection()?.toString()}:null}
  function closeToolbarControls(pointerY:number){
    suppressTopReveal.current=pointerY<=32;toolbarHovered.current=false;
    setToolbarVisible(false);setTocOpen(false);setSettingsOpen(false);setNotesOpen(false);setMarginGroupOpen(false);setAppSettingsOpen(false);closeSearch();
  }
  function toggleMarginControls(){if(toolbarVisible&&(!book||book.format!=='pdf'||tocOpen||settingsOpen)){setToolbarVisible(false);setTocOpen(false);setSettingsOpen(false);setMarginGroupOpen(false)}else{setToolbarVisible(true);setTocOpen(toc.length>0);setSettingsOpen(true);setNotesOpen(false);setMarginGroupOpen(true);closeSearch()}}
  function onBackgroundUp(e:React.PointerEvent<HTMLDivElement>){const down=backgroundPointer.current;backgroundPointer.current=null;if(editSession||!down||!isReadingMargin(e)||down.selected||Math.hypot(e.clientX-down.x,e.clientY-down.y)>5||window.getSelection()?.toString()||document.querySelector('.reader-context,.reader-note-popover,.reader-footnote-popover'))return;e.currentTarget.focus({preventScroll:true});toggleMarginControls()}
  function changeLibraryView(view:LibraryView){setLibraryView(view);setLibraryOrder(null);window.reader.saveLibraryView(view).catch(e=>setError(String(e)))}
  function closeSearch(){clearBookSearch();setSearchOpen(false)}
  function openSearch(){setSearchOpen(true);setSettingsOpen(false);setNotesOpen(false);setTocOpen(false);requestAnimationFrame(()=>{searchInput.current?.focus();searchInput.current?.select()})}
  const [searchLimit,setSearchLimit]=useState(100);
  useEffect(()=>setSearchLimit(100),[bookSearch,searchScope]);
  function goResult(index:number){if(!results.length)return;const next=(index+results.length)%results.length;setSearchLimit(limit=>Math.max(limit,next+1));setSearchActive(next);nav?.goSearch(results[next])}
  function goNote(index:number){if(!bookAnnotations.length)return;const next=bookAnnotations[(index+bookAnnotations.length)%bookAnnotations.length];setNoteActive(next.id);if(nav?.goAnnotation)nav.goAnnotation(next);else nav?.go(next.anchor)}
  // The focused highlight list owns its arrows. Book content keeps page navigation.
  function noteKey(e:KeyboardEvent){
    const current=bookAnnotations.findIndex(a=>a.id===noteActiveRef.current);
    if(!notesOpen||current<0||e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey)return false;
    if(!(e.target as Element|null)?.closest?.('.notes-panel .note-quote'))return false;
    if((e.target as Element|null)?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))return false;
    const step=e.key==='ArrowRight'||e.key==='ArrowDown'?1:e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:0;if(!step)return false;
    goNote(current+step);return true;
  }
  // Shifted number keys produce punctuation, so use the physical key in both documents.
  function tabKey(e:KeyboardEvent){
    if(!e.shiftKey||e.metaKey||e.altKey||e.ctrlKey||e.isComposing||e.defaultPrevented||
       editSession||flightBusy.current||!/^Digit[1-9]$/.test(e.code))return false;
    const target=e.target as HTMLElement|null;
    if(target?.isContentEditable||target?.closest?.('input,textarea,select,[role="textbox"],[role="dialog"]'))return false;
    const tab=tabs[Number(e.code.slice(-1))-1];
    if(!tab)return false;
    if(!e.repeat)switchTab(tab.id);
    return true;
  }
  const tabKeyRef=useRef(tabKey);tabKeyRef.current=tabKey;
  // Handles search keys from the window and from EPUB iframes; returns true when the key was consumed.
  function searchKey(e:KeyboardEvent){
    if(tabKey(e)||noteKey(e))return true;
    if(!searchOpen||!results.length||e.defaultPrevented)return false;
    const target=e.target as Element|null;
    if(!target?.closest?.('.search-panel'))return false;
    const inSearch=!!target.closest('input');
    if(inSearch&&e.key==='Enter'){goResult(searchActive+(e.shiftKey?-1:1));return true}
    if(searchActive<0||e.metaKey||e.ctrlKey||e.altKey)return false;
    const step=e.key==='ArrowRight'||e.key==='ArrowDown'?1:e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:0;if(!step)return false;
    if(inSearch?e.key==='ArrowLeft'||e.key==='ArrowRight':target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))return false;
    goResult(searchActive+step);return true;
  }
  useEffect(()=>{if(!notesOpen)setNoteActive(null)},[notesOpen,active]);
  useEffect(()=>{if(!noteActive)return;const panel=document.querySelector('.notes-panel'),entry=panel?.querySelector('.note-card.active');if(!panel||!entry)return;const p=panel.getBoundingClientRect(),e=entry.getBoundingClientRect();if(e.top<p.top+60||e.bottom>p.bottom)panel.scrollTop+=e.top-p.top-p.height/3},[noteActive]);
  const searchKeyRef=useRef(searchKey);searchKeyRef.current=searchKey;
  const findRef=useRef((_direction:'open'|'next'|'previous')=>{});
  findRef.current=direction=>{if(!active||(editSession&&editSession.format!=='md'))return;if(direction==='open'||!searchOpen||!results.length){openSearch();return}goResult(searchActive+(direction==='next'?1:-1))};
  useEffect(()=>window.reader.onFind(direction=>findRef.current(direction)),[]);
  // Cmd+W returns from the Reader to the Library, from a folder to its parent, then closes the tab or the window.
  const closeBookRef=useRef(()=>{});closeBookRef.current=()=>{if(editSession)return;if(active)closeBook();else if(currentFolder)openFolder(folders.find(item=>item.id===currentFolder)?.parentId||null);else if(tabs.length>1)closeTab(activeTab);else window.close()};
  useEffect(()=>window.reader.onCloseBook(()=>closeBookRef.current()),[]);
  useEffect(()=>{setTabs(list=>list.map(tab=>tab.id===activeTab&&(tab.bookId!==active||tab.folder!==currentFolder)?{...tab,bookId:active,folder:currentFolder}:tab))},[active,currentFolder,activeTab]);
  function leaveTab(){const state=tabState(activeTab);state.nav=active?nav:null;state.toc=active?toc:[];closeSearch();setTocOpen(false);setSettingsOpen(false);setNotesOpen(false);setMarginGroupOpen(false);setAppSettingsOpen(false);clearSelection()}
  function showTab(tab:{id:string;bookId:string|null;folder:string|null}){
    const state=tabState(tab.id);setActiveTab(tab.id);setActive(tab.bookId);setCurrentFolder(tab.folder);setNav(tab.bookId?state.nav:null);setToc(tab.bookId?state.toc:[]);setReaderReady(true);setToolbarVisible(true);
  }
  function switchTab(id:string){if(id===activeTab||editSession||flightBusy.current)return;const target=tabs.find(tab=>tab.id===id);if(!target)return;leaveTab();showTab(target)}
  function newTab(){if(editSession||flightBusy.current)return;const tab={id:`tab-${++tabCounter.current}`,bookId:null,folder:null};leaveTab();setTabs(list=>[...list.map(item=>item.id===activeTab?{...item,bookId:active,folder:currentFolder}:item),tab]);showTab(tab)}
  function closeTab(id:string){
    if(tabs.length<2||flightBusy.current||(editSession&&id===activeTab))return;
    const index=tabs.findIndex(tab=>tab.id===id),rest=tabs.filter(tab=>tab.id!==id);
    if(id===activeTab){leaveTab();showTab(rest[Math.max(0,index-1)])}
    setTabs(rest);tabStates.current.delete(id);
  }
  const tabActionRef=useRef((_action:{type:'new'}|{type:'select';index:number})=>{});
  function selectPdfMode(mode:Mode){
    if(!book||book.settings.mode===mode)return;
    const {settings}=book;
    const {pdfFit,pdfZoom}=pdfModeSettings(settings,mode,readerDefaults);
    const {fontSize,lineHeight,letterSpacing,paragraphSpacing,pageMargin,verticalMargin,align}=modeLayout(settings);
    updateSettings({mode,pdfFit,pdfZoom,layoutByMode:{
      ...settings.layoutByMode,
      [mode]:{...settings.layoutByMode[mode],fontSize,lineHeight,letterSpacing,paragraphSpacing,pageMargin,verticalMargin,align},
    }});
  }
  tabActionRef.current=action=>{
    if(action.type==='new'){newTab();return}
    // The native menu sends Cmd+1…9 as zero-based tab actions.
    if(book&&['pdf','epub','md','txt'].includes(book.format)&&!editSession){
      const mode=(['single','spread','scroll'] as const)[action.index];
      if(mode){
        if(book.format==='pdf'||book.settings.epubPageStyle==='pdf')selectPdfMode(mode);
        else if(book.settings.mode!==mode)updateSettings({mode});
        return
      }
      if(action.index===8&&book.format!=='pdf'&&book.settings.epubPageStyle!=='pdf'){
        if(!modeLayout(book.settings).fitWidth)updateLayoutSetting('fitWidth',true);
        return
      }
      if(action.index===8){updateSettings({pdfFit:'width',pdfZoom:1});return}
    }

  };
  useEffect(()=>window.reader.onTabAction(action=>tabActionRef.current(action)),[]);
  // Cmd +/- step the reading font size by one slider step (PDF: zoom by 10%); Cmd 0 fits the height in EPUB/PDF and resets font size elsewhere.
  const fontStepRef=useRef((_step:number)=>{});fontStepRef.current=step=>{
    const current=booksRef.current.find(item=>item.id===active);if(!current||(editSession&&editSession.format!=='md'))return;
    if(['epub','md','txt'].includes(current.format)&&!step&&current.settings.epubPageStyle!=='pdf'){
      if(current.settings.mode!=='scroll'&&!modeLayout(current.settings).fitHeight)updateLayoutSetting('fitHeight',true);
      return
    }
    if(current.format==='pdf'||current.settings.epubPageStyle==='pdf'){if(!step){updateSettings({pdfFit:'page',pdfZoom:1});return}const zoom=displayedZoom(effectiveBookStyle(current).settings);updateSettings({pdfFit:'page',pdfZoom:Math.round(Math.min(20,Math.max(MIN_PDF_ZOOM,zoom+step*.1))*100)/100});return}
    const mode=current.settings.mode;updateLayoutSetting('fontSize',step?Math.min(32,Math.max(14,current.settings.layoutByMode[mode].fontSize+step)):effectiveDefault(mode,readerDefaults).fontSize);
  };
  useEffect(()=>window.reader.onFontStep(step=>fontStepRef.current(step)),[]);
  useEffect(()=>{if(searchActive<0)return;const panel=document.querySelector<HTMLElement>('.search-panel'),entry=panel?.querySelector<HTMLElement>('.search-results button.active');if(!panel||!entry)return;const p=panel.getBoundingClientRect(),e=entry.getBoundingClientRect();if(e.top<p.top+60||e.bottom>p.bottom)panel.scrollTop+=e.top-p.top-p.height/3},[searchActive]);
  const folderIds=useMemo(()=>new Set(folders.map(folder=>folder.id)),[folders]);
  const folderOf=(item:Book)=>item.folderId&&folderIds.has(item.folderId)?item.folderId:null;
  const folderCounts=useMemo(()=>{const counts=new Map<string,number>();for(const item of books)if(item.folderId&&folderIds.has(item.folderId))counts.set(item.folderId,(counts.get(item.folderId)||0)+1);return counts},[books,folderIds]);
  useEffect(()=>{if(currentFolder&&!folderIds.has(currentFolder))setCurrentFolder(null)},[currentFolder,folderIds]);
  useEffect(()=>{if(active||!selected.size)return;const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!(event.target as Element)?.closest?.('input,textarea'))clearSelection()};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)},[active,selected.size]);
  // Entering a folder zooms in; going back up zooms out.
  // Only folder navigation animates: not the first Library render, not returning from the Reader.
  const folderMotion=useRef<'in'|'out'|null>(null);
  function openFolder(id:string|null){const depth=(value:string|null)=>{let d=0;for(let f=value;f&&d<50;d++)f=folders.find(item=>item.id===f)?.parentId||null;return d};folderMotion.current=depth(id)>=depth(currentFolder)?'in':'out';setCurrentFolder(id);clearSelection();setLibraryOrder(null);if(libraryElement.current)libraryElement.current.scrollTop=0}
  function clearSelection(){setSelected(new Set());setSelectMode(false);setMoveMenu(false);lastSelected.current=null}
  function toggleSelect(id:string,range:boolean,visible:Book[]){
    const anchor=lastSelected.current; // read now: the updater below runs later, after lastSelected changes
    setSelected(previous=>{const next=new Set(previous),ids=visible.map(item=>item.id),from=anchor?ids.indexOf(anchor):-1,to=ids.indexOf(id);
      if(range&&from>=0&&to>=0)for(const item of ids.slice(Math.min(from,to),Math.max(from,to)+1))next.add(item);else if(next.has(id))next.delete(id);else next.add(id);return next});
    lastSelected.current=id;
  }
  function activateBook(event:React.MouseEvent,item:Book,visible:Book[]){
    if(exportGesture.current){exportGesture.current=false;return}
    if(selectMode||event.metaKey||event.shiftKey){event.preventDefault();setSelectMode(true);toggleSelect(item.id,event.shiftKey,visible);return}
    openBook(item);
  }
  async function newFolder(){try{const folder=await window.reader.createFolder(t('library.untitledFolder'),currentFolder);setFolders(list=>list.some(item=>item.id===folder.id)?list:[...list,folder]);setRenamingFolder(folder.id)}catch(e){setError(String(e))}}
  async function renameFolder(folder:LibraryFolder,name:string){setRenamingFolder(null);const value=name.trim();if(!value||value===folder.name)return;try{await window.reader.renameFolder(folder.id,value);setFolders(list=>list.map(item=>item.id===folder.id?{...item,name:value}:item))}catch(e){setError(String(e))}}
  async function removeFolder(folder:LibraryFolder){
    if(!confirm(t('library.confirmDeleteFolder',{name:folder.name})))return;
    try{await window.reader.deleteFolder(folder.id);setFolders(list=>list.filter(item=>item.id!==folder.id).map(item=>item.parentId===folder.id?{...item,parentId:folder.parentId}:item));booksRef.current=booksRef.current.map(item=>item.folderId===folder.id?{...item,folderId:folder.parentId??undefined}:item);setBooks(booksRef.current)}catch(e){setError(String(e))}
  }
  async function moveSelected(folderId:string|null,ids=[...selected]){
    if(!ids.length)return;
    try{await window.reader.moveBooks(ids,folderId);const moved=new Set(ids);booksRef.current=booksRef.current.map(item=>moved.has(item.id)?{...item,folderId:folderId??undefined}:item);setBooks(booksRef.current);clearSelection()}catch(e){setError(String(e))}
  }
  async function deleteSelected(){
    const ids=[...selected];if(!ids.length||!confirm(t('library.confirmDeleteMany',{count:ids.length})))return;
    try{await window.reader.deleteBooks(ids);const gone=new Set(ids);booksRef.current=booksRef.current.filter(item=>!gone.has(item.id));setBooks(booksRef.current);setAnnotations(list=>list.filter(item=>!gone.has(item.bookId)));clearSelection()}catch(e){setError(String(e))}
  }
  const filtered=useMemo(()=>{
    const needle=query.trim().toLocaleLowerCase(),order=libraryOrder?new Map(libraryOrder.map((id,index)=>[id,index])):null;
    const rank=(item:Book)=>order?.get(item.id)??Number.MAX_SAFE_INTEGER;
    return books.filter(item=>!needle||(item.title+' '+item.author+' '+item.format).toLocaleLowerCase().includes(needle)).sort((a,b)=>order?rank(a)-rank(b):b.lastOpenedAt-a.lastOpenedAt||b.addedAt-a.addedAt);
  },[books,query,libraryOrder]);

  function readingStatus(item:Book,initialLabel:string){
    const ongoing=t('library.reading');
    const status=item.finished===undefined?'initial':item.finished?'finished':'reading';
    const action=t(item.finished?'book.markUnread':'book.markFinished');
    return <button type="button" className={'reading-status'+(item.finished?' is-finished':'')} data-status={status} aria-pressed={!!item.finished} aria-label={`${item.title}: ${item.finished?t('library.finished'):status==='initial'?initialLabel:ongoing}. ${action}`} title={action} onClick={event=>{event.stopPropagation();const current=booksRef.current.find(book=>book.id===item.id);if(current)void commitBook(item.id,{finished:!current.finished})}}><span className="status-initial" aria-hidden="true">{initialLabel}</span><span className="status-ongoing" aria-hidden="true">{ongoing}</span><span className="status-finished" aria-hidden="true">{t('library.finished')}</span></button>;
  }
  // Tab bar (shown with two or more tabs): close button at the left end, title, click to switch.
  const tabStrip=<div className="tab-bar"><nav className="tab-strip" aria-label={t('tabs.label')}>{tabs.map(tab=>{
    const bookId=tab.id===activeTab?active:tab.bookId,title=books.find(item=>item.id===bookId)?.title||t('tabs.library');
    return <div key={tab.id} className={'tab'+(tab.id===activeTab?' active':'')}><button className="tab-close" title={t('tabs.close')} aria-label={t('tabs.close')} onClick={()=>closeTab(tab.id)}><X size={11}/></button><button className="tab-title" title={title} aria-current={tab.id===activeTab||undefined} onClick={()=>switchTab(tab.id)}>{title}</button></div>})}</nav></div>;
  return <div className={'app'+(tabs.length>1?' has-tabs':'')+(menuBarOffset?' menubar-shown':'')} style={{'--menubar-offset':menuBarOffset+'px'} as React.CSSProperties}>
    {error&&<div className="error" onClick={()=>setError('')}>{resolveMessage(error)}<X size={15}/></div>}
    <div inert={!!book||!!editSession} aria-hidden={!!book||!!editSession} className={'library-layer'+(book&&flight?.direction!=='close'?' library-background':'')+(flight?.direction==='open'?' library-departing':'')}>
      <header className="library-top" style={editSession?{visibility:'hidden'}:undefined}><div className="brand"><span className="brand-mark"><BookOpen size={21}/></span><span>Eduba Reader</span></div><div className="library-top-actions"><button className={'icon-button sync-library-button'+(appSettingsOpen?' selected':'')} title={t('app.settings')} aria-label={t('app.settings')} data-app-settings-trigger onClick={()=>setAppSettingsOpen(value=>!value)}><SettingsIcon size={18}/></button><button className="primary" onClick={()=>void importBooks()}><Plus size={17}/> {t('library.import')}</button></div></header>
      {tabs.length>1&&tabStrip}

      {dropPresence.mounted&&<div className={'library-drop-overlay'+(dropPresence.visible?' drop-visible':'')} aria-hidden="true"><div><BookOpen size={34} strokeWidth={1.2}/><strong>{t('import.drop')}</strong><span>EPUB · MOBI · PDF · MD · TXT</span></div></div>}
      {(importPending>0||importReport)&&<div className="import-status" role="status" aria-live="polite">{importPending>0?<><RefreshCw size={15} className="import-spinner"/>{t('import.busy')}</>:importReport&&<><div><p>{t('import.summary',{count:importReport.books.length,total:importReport.total})}</p>{importReport.duplicates>0&&<p>{t('import.duplicates',{count:importReport.duplicates})}</p>}{importReport.unsupported>0&&<p>{t('import.unsupported',{count:importReport.unsupported})}</p>}{importReport.failures.map((failure,i)=><p key={i}>{resolveMessage(failure)}</p>)}</div><button className="icon-button" aria-label={t('common.close')} onClick={()=>setImportReport(null)}><X size={16}/></button></>}</div>}
      <main className="library" ref={libraryElement}><div className="eyebrow">{t('library.eyebrow')}</div><h1>{t('library.title')}</h1><p className="intro">{t('library.description')}</p>
        {(()=>{
          // Folder view: search spans the whole Library; otherwise show the current folder's subfolders and books.
          const shown=query?filtered:filtered.filter(item=>folderOf(item)===currentFolder);
          const subfolders=query?[]:folders.filter(folder=>folder.parentId===currentFolder).sort((a,b)=>a.name.localeCompare(b.name,localeTag()));
          const trail:LibraryFolder[]=[];for(let id=currentFolder,guard=0;id&&guard<50;guard++){const folder=folders.find(item=>item.id===id);if(!folder)break;trail.unshift(folder);id=folder.parentId}
          const inFolder=(id:string)=>folderCounts.get(id)||0;
          const depthOf=(folder:LibraryFolder)=>{let depth=0;for(let id=folder.parentId;id&&depth<20;depth++)id=folders.find(item=>item.id===id)?.parentId||null;return depth};
          const ordered:LibraryFolder[]=[];const walk=(parent:string|null)=>{for(const folder of folders.filter(item=>item.parentId===parent).sort((a,b)=>a.name.localeCompare(b.name,localeTag()))){ordered.push(folder);walk(folder.id)}};walk(null);
          const isSelected=(id:string)=>selected.has(id);
          const badge=(id:string)=>(selectMode||isSelected(id))&&<span className={'select-badge'+(isSelected(id)?' on':'')} aria-hidden="true">{isSelected(id)&&<Check size={13}/>}</span>;
          const folderName=(folder:LibraryFolder,plain=false)=>renamingFolder===folder.id?<input className="folder-rename" aria-label={t('library.folderName')} autoFocus defaultValue={folder.name} onFocus={event=>event.currentTarget.select()} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();void renameFolder(folder,event.currentTarget.value)}if(event.key==='Escape')setRenamingFolder(null)}} onBlur={event=>{if(renamingFolder===folder.id)void renameFolder(folder,event.currentTarget.value)}}/>:plain?<strong>{folder.name}</strong>:<button onClick={()=>openFolder(folder.id)}>{folder.name}</button>;
          const folderActions=(folder:LibraryFolder,size:number,className?:string)=><><button className={className} title={t('library.renameFolder')} aria-label={t('library.renameFolder')} onClick={()=>setRenamingFolder(folder.id)}><Pencil size={size}/></button><button className={className} title={t('library.deleteFolder')} aria-label={t('library.deleteFolder')} onClick={()=>void removeFolder(folder)}><Trash2 size={size}/></button></>;
          return <>
        <div className="library-tools"><div className="searchbox"><Search size={18}/><input placeholder={t('library.search')} value={query} onChange={e=>{setQuery(e.target.value);setLibraryOrder(null)}}/></div><div className="library-view-tools">
          {!query&&<button className="library-tool" onClick={()=>void newFolder()}><FolderPlus size={15}/>{t('library.newFolder')}</button>}
          {selectMode?<><button className="library-tool" onClick={()=>{setSelected(new Set(shown.map(item=>item.id)))}}><CheckSquare size={15}/>{t('library.selectAll')}</button><button className="library-tool" onClick={clearSelection}>{t('library.selectDone')}</button></>:<button className="library-tool" disabled={!shown.length} onClick={()=>setSelectMode(true)}><CheckSquare size={15}/>{t('library.select')}</button>}
          <span>{t(shown.length===1?'library.oneBook':'library.count',{count:shown.length})}</span><div className="view-toggle" aria-label={t('library.view')}><button className={libraryView==='grid'?'active':''} title={t('library.grid')} aria-label={t('library.grid')} onClick={()=>changeLibraryView('grid')}><LayoutGrid size={16}/></button><button className={libraryView==='list'?'active':''} title={t('library.list')} aria-label={t('library.list')} onClick={()=>changeLibraryView('list')}><List size={17}/></button></div></div></div>
        {!query&&trail.length>0&&<nav className="library-path" aria-label={t('library.title')}><button data-folder-drop={LIBRARY_ROOT} className={folderDrop===LIBRARY_ROOT?'drop-target':undefined} onClick={()=>openFolder(null)}>{t('library.title')}</button>{trail.map((folder,index)=><React.Fragment key={folder.id}><span aria-hidden="true">›</span>{index===trail.length-1?<strong>{folder.name}</strong>:<button data-folder-drop={folder.id} className={folderDrop===folder.id?'drop-target':undefined} onClick={()=>openFolder(folder.id)}>{folder.name}</button>}</React.Fragment>)}</nav>}
        {shown.length||subfolders.length?(libraryView==='grid'?<div className={'book-grid'+(folderMotion.current?' folder-motion-'+folderMotion.current:'')} onAnimationEnd={event=>{if(event.target===event.currentTarget)folderMotion.current=null}} key={'grid:'+(query?'search':currentFolder||'root')}>
          {subfolders.map(folder=><article className={'book-card folder-card'+(folderDrop===folder.id?' drop-target':'')} key={folder.id} data-folder-drop={folder.id}><button className="cover folder-cover" onClick={()=>openFolder(folder.id)} aria-label={folder.name}><Bookshelf className="bookshelf" count={inFolder(folder.id)} seed={folder.id}/></button><div className="book-meta">{folderName(folder)}<span>{t(inFolder(folder.id)===1?'library.folderCountOne':'library.folderCount',{count:inFolder(folder.id)})}</span><div className="card-foot"><span/><span className="book-card-actions">{folderActions(folder,15)}</span></div></div></article>)}
          {shown.map(b=><article className={'book-card'+(isSelected(b.id)?' selected':'')} key={b.id}>{badge(b.id)}<button data-book-cover={b.id} draggable title={t('export.drag')} onPointerDown={()=>prepareExport(b.id)} onFocus={()=>prepareExport(b.id)} onDragStart={e=>startExport(e,b.id)} style={{visibility:flight?.bookId===b.id&&flight.to?'hidden':undefined}} className={'cover cover-'+b.format+(b.cover?' has-cover':'')+(b.finished?' cover-finished':'')} onClick={event=>activateBook(event,b,shown)}>{b.cover?<img draggable={false} decoding="async" className="library-cover-image" src={b.cover} alt={t('library.cover',{title:b.title})}/>:<><div className="cover-ornament">✦</div><BookOpen size={34} strokeWidth={1.2}/><strong>{b.title}</strong><small>{b.format.toUpperCase()}</small></>}</button><div className="book-meta"><button onClick={event=>activateBook(event,b,shown)}>{b.title}</button><span>{authorLabel(b.author)}</span><div className="card-foot">{readingStatus(b,b.lastOpenedAt?t('library.recent'):t('library.new'))}<span className="book-card-actions"><button title={t('book.settings')} aria-label={t('book.settings')} onClick={()=>setEditingBook(b.id)}><SettingsIcon size={15}/></button><button title={t('common.delete')} onClick={()=>remove(b.id)}><Trash2 size={15}/></button></span></div></div></article>)}
        </div>
:<div className={'book-list'+(folderMotion.current?' folder-motion-'+folderMotion.current:'')} onAnimationEnd={event=>{if(event.target===event.currentTarget)folderMotion.current=null}} key={'list:'+(query?'search':currentFolder||'root')}>
          {subfolders.map(folder=><div className={'book-row folder-row'+(folderDrop===folder.id?' drop-target':'')} key={folder.id} data-folder-drop={folder.id}><button className="row-cover folder-cover" onClick={()=>openFolder(folder.id)} aria-label={folder.name}><Bookshelf className="bookshelf" count={inFolder(folder.id)} seed={folder.id}/></button><div className="row-main folder-main">{folderName(folder)}<span>{t(inFolder(folder.id)===1?'library.folderCountOne':'library.folderCount',{count:inFolder(folder.id)})}</span></div><span className="row-format"/><span className="row-progress"/><span className="row-date"/><span className="book-row-actions">{folderActions(folder,16,'row-delete')}</span></div>)}
          {shown.map(b=><div className={'book-row'+(isSelected(b.id)?' selected':'')+(b.finished?' book-finished':'')} key={b.id}>{badge(b.id)}<button data-book-cover={b.id} draggable title={t('export.drag')} onPointerDown={()=>prepareExport(b.id)} onFocus={()=>prepareExport(b.id)} onDragStart={e=>startExport(e,b.id)} style={{visibility:flight?.bookId===b.id&&flight.to?'hidden':undefined}} className={'row-cover cover-'+b.format+(b.cover?' has-cover':'')} onClick={event=>activateBook(event,b,shown)}>{b.cover?<img draggable={false} decoding="async" className="library-cover-image" src={b.cover} alt=""/>:<BookOpen size={23}/>}</button><button className="row-main" onClick={event=>activateBook(event,b,shown)}><strong title={b.title}>{b.title}</strong><span>{authorLabel(b.author)}</span></button><span className="row-format">{b.format.toUpperCase()}</span><span className="row-progress">{readingStatus(b,b.position?t('library.reading'):t('library.unread'))}</span><span className="row-date">{b.lastOpenedAt?new Date(b.lastOpenedAt).toLocaleDateString(localeTag()):'—'}</span><span className="book-row-actions"><button className="row-delete" title={t('book.settings')} aria-label={t('book.settings')} onClick={()=>setEditingBook(b.id)}><SettingsIcon size={16}/></button><button className="row-delete" title={t('common.delete')} onClick={()=>remove(b.id)}><Trash2 size={16}/></button></span></div>)}
        </div>):<div className="empty">{currentFolder&&!query?<><FolderIcon size={40} strokeWidth={1.2}/><h2>{t('library.folderEmpty')}</h2><p>{t('library.folderEmptyHelp')}</p></>:<><Library size={40} strokeWidth={1.2}/><h2>{query?t('library.noResults'):t('library.empty')}</h2><p>{query?t('library.tryAgain'):t('library.emptyHelp')}</p>{!query&&<button className="primary" onClick={()=>void importBooks()}><Plus size={16}/> {t('library.importFirst')}</button>}</>}</div>}
        {selected.size>0&&<div className="selection-bar" role="toolbar" aria-label={t('library.selectedCount',{count:selected.size})}>
          <strong>{t('library.selectedCount',{count:selected.size})}</strong><small>{t('library.dragHint')}</small>
          <div className="selection-move"><button onClick={()=>setMoveMenu(open=>!open)} aria-expanded={moveMenu}><FolderInput size={15}/>{t('library.moveTo')}</button>
            {moveMenu&&<div className="move-menu" role="menu"><button role="menuitem" disabled={currentFolder===null&&!query} onClick={()=>void moveSelected(null)}><Library size={14}/>{t('library.moveRoot')}</button>{ordered.map(folder=><button role="menuitem" key={folder.id} style={{paddingLeft:12+depthOf(folder)*16}} disabled={folder.id===currentFolder&&!query} onClick={()=>void moveSelected(folder.id)}><FolderIcon size={14}/>{folder.name}</button>)}</div>}</div>
          <button className="selection-delete" onClick={()=>void deleteSelected()}><Trash2 size={15}/>{t('library.deleteSelected')}</button>
          <button className="icon-button" title={t('library.clearSelection')} aria-label={t('library.clearSelection')} onClick={clearSelection}><X size={16}/></button>
        </div>}
          </>;
        })()}
      </main>
    </div>
    {viewBook&&<div data-parked={!book||undefined} inert={!book||!!editSession&&!['md','txt'].includes(viewBook.format)} style={editSession&&!['md','txt'].includes(viewBook.format)?{visibility:'hidden'}:undefined} className={'reader-layer'+(book?'':' reader-parked')+(editSession?' editing':'')+(flight?.direction==='open'&&!flight.handoff?' reader-opening':'')+(flight?.direction==='close'?' reader-closing':'')}>
      <div className="toolbar-reveal-zone" onMouseEnter={()=>{if(!suppressTopReveal.current)setToolbarVisible(true)}} onMouseLeave={()=>{suppressTopReveal.current=false}} aria-hidden="true"/>
      {marginGroupOpen&&<div className="reader-edge-toggle" onPointerDown={e=>{if(dismissFootnote.current?.()){edgePointer.current=null;return}edgePointer.current=e.button===0?{x:e.clientX,y:e.clientY,selected:!!window.getSelection()?.toString()}:null}} onPointerUp={e=>{const down=edgePointer.current;edgePointer.current=null;if(down&&!down.selected&&Math.hypot(e.clientX-down.x,e.clientY-down.y)<=5&&!window.getSelection()?.toString()&&!document.querySelector('.reader-context,.reader-note-popover,.reader-footnote-popover'))toggleMarginControls()}} aria-hidden="true"/>}
      <header className={'reader-top'+(toolbarVisible?'':' toolbar-hidden')} onMouseEnter={()=>{toolbarHovered.current=true;setToolbarVisible(true)}} onMouseLeave={()=>{toolbarHovered.current=false;setToolbarActivity(n=>n+1)}}><div className="reader-left"><button className="icon-button back" disabled={!!editSession} onClick={closeBook} title={t('reader.back')}><ChevronLeft size={20}/><span>{t('reader.library')}</span></button>{toc.length>0&&<button className={'icon-button '+(tocOpen?'selected':'')} title={t('reader.toc')} aria-label={t('reader.toc')} onClick={()=>{setTocOpen(!tocOpen);closeSearch();setNotesOpen(false)}}><ListTree size={19}/></button>}<button className="icon-button new-tab" title={t('tabs.new')} aria-label={t('tabs.new')} onClick={newTab}><Plus size={18}/></button></div><div className="reader-title"><strong>{viewBook.title}</strong><span>{authorLabel(viewBook.author)}</span></div><div className="reader-actions"><span className="reader-edit-slot"/>{['md','txt'].includes(viewBook.format)&&!editSession&&<button className="icon-button" title={t('editor.open')} aria-label={t('editor.open')} onClick={()=>void openEditor(viewBook.id).catch(e=>setError(String(e)))}><Pencil size={18}/></button>}<button className={'icon-button '+(searchOpen?'selected':'')} title={t('reader.search')} onClick={()=>{if(searchOpen)closeSearch();else openSearch()}}><Search size={19}/></button><button className={'icon-button '+(notesOpen?'selected':'')} title={t('reader.notes')} onClick={()=>{setNotesOpen(!notesOpen);closeSearch();setSettingsOpen(false);setTocOpen(false)}}><StickyNote size={19}/></button><button className={'icon-button '+(settingsOpen?'selected':'')} title={t('reader.settings')} onClick={e=>{e.currentTarget.blur();setSettingsOpen(!settingsOpen);setNotesOpen(false);closeSearch()}}><Settings2 size={19}/></button><button className="icon-button" title={t('reader.hideControls')} aria-label={t('reader.hideControls')} onClick={e=>closeToolbarControls(e.clientY)}><X size={18}/></button></div></header>
      {book&&tabs.length>1&&<div className={'reader-tab-strip'+(toolbarVisible?'':' toolbar-hidden')}>{tabStrip}</div>}
      {(()=>{const offer=viewBook.format==='epub'&&nav?viewBook.appleBooksPosition:undefined;
        // Offer the Apple Books position only when it is newer than the last position read here.
        // Compared with the position as it was when the book was opened: opening saves a fresh position at once.
        if(!offer||offer.dismissed||Date.parse(offer.updatedAt)<=(Date.parse(openedPositionAt.current.id===viewBook.id?openedPositionAt.current.at:viewBook.positionUpdatedAt||'')||0))return null;
        const dismiss=()=>commitBook(viewBook.id,{appleBooksPosition:{...offer,dismissed:true}});
        return <div className="apple-books-resume" role="status"><span>{t('appleBooks.resume',{date:new Date(offer.updatedAt).toLocaleString(localeTag(),{dateStyle:'medium',timeStyle:'short'})})}</span><button className="primary" onClick={()=>{nav?.go(offer.cfi);void dismiss()}}>{t('appleBooks.resumeGo')}</button><button onClick={()=>void dismiss()}>{t('appleBooks.resumeDismiss')}</button></div>})()}
      <div className={'reading-area theme-'+(viewBook.settings.epubPageStyle==='pdf'?'white':viewBook.settings.theme)+(viewBook.format!=='pdf'&&viewBook.settings.backdrop==='black'?' backdrop-black':'')} tabIndex={-1} onMouseDownCapture={e=>{if(e.detail>1&&(e.target as Element).matches('.reading-area,.book-stage,.prose-scroll,.prose,.pdf-reader,.pdf-page,.pdf-page-surface,.pdf-text-layer'))e.preventDefault()}} onPointerDown={onBackgroundDown} onPointerUp={onBackgroundUp} onWheel={event=>{if(viewBook.settings.mode!=='scroll'||event.target!==event.currentTarget)return;const source=event.currentTarget.querySelector('.epub-host .epub-container,.prose-scroll,.pdf-scroll,.epub-paper-scroll') as HTMLElement|null;if(!source)return;event.preventDefault();source.scrollBy({left:event.deltaX,top:event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?source.clientHeight:1),behavior:'instant'})}}>{mountedTabs.map(tab=>{const tabBook=books.find(item=>item.id===tab.bookId);if(!tabBook)return null;const shown=tab.id===activeTab;

        return <div key={tab.id} className={'tab-reader'+(shown?' active':'')} aria-hidden={!shown} inert={!shown}><Reader onPageClick={shown&&(toolbarVisible||tocOpen||settingsOpen||searchOpen||notesOpen)?closeToolbarControls:undefined} key={tabBook.id} keyIntercept={shown?searchKeyRef:undefined} tocOpen={shown&&tocOpen} onTocCurrent={shown?setTocCurrent:undefined} book={effectiveBookStyle(tabBook)} toc={shown?toc:tabState(tab.id).toc} settingsOpen={shown&&settingsOpen} editing={shown&&!!editSession} draftText={shown?markdownDraft:null} annotations={annotationsByBook.get(tabBook.id)||NO_ANNOTATIONS} onPosition={position=>commitBook(tabBook.id,{position})} onNav={next=>{tabState(tab.id).nav=next;if(activeTabRef.current===tab.id)setNav(next)}} onToc={items=>{tabState(tab.id).toc=items;if(activeTabRef.current===tab.id)setToc(items)}} onAnnotate={saveAnnotation} onDeleteAnnotation={deleteAnnotation} onFootnoteControl={dismiss=>{if(activeTabRef.current===tab.id)dismissFootnote.current=dismiss}} onReady={()=>{if(activeTabRef.current===tab.id)setReaderReady(true)}} onError={message=>{setError(message);if(activeTabRef.current===tab.id)setReaderReady(true)}}/></div>})}</div>
      {tocPresence.mounted&&toc.length>0&&<aside className={'side-panel toc-panel animated-panel'+(tocPresence.visible?' panel-visible':'')} aria-hidden={!tocOpen}><TocEntries items={toc} current={tocCurrent} expanded={viewBook.settings.tocExpanded}
        foldable={viewBook.format==='epub'||viewBook.format==='pdf'} onClose={()=>setTocOpen(false)}
        onExpansionChange={tocExpanded=>updateSettings({tocExpanded})} onGo={href=>{nav?.goToc?.(href);closeToolbarControls(0);(document.querySelector('.reader-layer .reading-area') as HTMLElement|null)?.focus({preventScroll:true})}}/></aside>}
      {settingsPresence.mounted&&<aside className={'side-panel settings-panel animated-panel'+(settingsPresence.visible?' panel-visible':'')} aria-hidden={!settingsOpen}><div className="panel-head"><h2>{t('reader.settings')}</h2><button className="icon-button" onClick={()=>setSettingsOpen(false)} aria-label={t('common.close')}><PanelRightClose size={19}/></button></div>
        <section><label className="section-label">{t('reader.mode')}</label><div className="segmented">
          {([['single',AlignLeft,t('reader.single')],['spread',Columns2,t('reader.spread')],['scroll',ScrollText,t('reader.scroll')]] as const).map(([id,Icon,label])=>{
            const pdf=viewBook.format==='pdf'||viewBook.settings.epubPageStyle==='pdf',s=viewBook.settings;
            return <button className={s.mode===id?'active':''} onClick={()=>pdf?selectPdfMode(id):updateSettings({mode:id})} key={id} title={label}><Icon size={17}/><span>{label}</span></button>
          })}
        </div></section>
        {(viewBook.format==='epub'||viewBook.format==='md')&&<section className="page-style-section"><label className="section-label">{t('reader.pageStyle')}</label><div className="segmented">{(['epub','pdf'] as const).map(style=><button key={style} aria-pressed={(viewBook.settings.epubPageStyle||'epub')===style} className={(viewBook.settings.epubPageStyle||'epub')===style?'active':''} onClick={()=>{if((viewBook.settings.epubPageStyle||'epub')!==style)updateSettings({epubPageStyle:style})}}>{style==='pdf'?'PDF':viewBook.format==='md'?'Markdown':'EPUB'}</button>)}</div></section>}
        <section><label className="section-label">{t(viewBook.settings.epubPageStyle==='pdf'?'reader.backdrop':'reader.background')}</label>{viewBook.settings.epubPageStyle!=='pdf'&&<div className="theme-list">{themes.map(theme=><button className={'theme-chip '+theme.id+(viewBook.settings.theme===theme.id?' active':'')} key={theme.id} onClick={()=>updateSettings({theme:theme.id})}><span className="swatch"/>{t(theme.name)}{viewBook.settings.theme===theme.id&&<Check size={14}/>}</button>)}</div>}
          {/* The area behind the page: default follows the theme, black uses the dark theme's backdrop. */}
          {viewBook.format!=='pdf'&&<>{viewBook.settings.epubPageStyle!=='pdf'&&<label className="font-sub-label">{t('reader.backdrop')}</label>}<div className="segmented backdrop-choice">{(['default','black'] as const).map(value=><button key={value} className={(viewBook.settings.backdrop||'default')===value?'active':''} onClick={()=>updateSettings({backdrop:value})}>{t(value==='black'?'reader.backdropBlack':'reader.backdropDefault')}</button>)}</div></>}</section>
        {viewBook.format!=='pdf'&&<section><label className="section-label">{t('reader.typography')}</label>{locale==='ko'&&<><label className="font-sub-label" htmlFor="korean-font">{t('reader.koreanFont')}</label><select id="korean-font" value={viewBook.settings.koreanFontFamily} onChange={e=>updateSettings({koreanFontFamily:e.target.value})}>{koreanFonts.map(f=><option key={f} value={f}>{f==='시스템 기본'?t('common.systemFont'):f}</option>)}</select></>}<label className="font-sub-label" htmlFor="latin-font">{t('reader.latinFont')}</label><select id="latin-font" value={viewBook.settings.latinFontFamily} onChange={e=>updateSettings({latinFontFamily:e.target.value})}>{latinFonts.map(f=><option key={f} value={f}>{f==='시스템 기본'?t('common.systemFont'):f}</option>)}</select></section>}
        {(viewBook.format==='pdf'||viewBook.settings.epubPageStyle==='pdf')&&<section className="page-fit-section"><label className="section-label">{t('pdf.fit')}</label><div className="segmented">{(['page','width'] as const).map(fit=><button key={fit} className={(viewBook.settings.pdfFit||(viewBook.settings.mode==='scroll'?'width':'page'))===fit&&(viewBook.settings.pdfZoom??1)===1?'active':''} onClick={()=>updateSettings({pdfFit:fit,pdfZoom:1})}>{t(fit==='page'?'pdf.fitPage':'pdf.fitWidth')}</button>)}</div><div className="slider"><div><span>{t('pdf.zoom')}</span><b>{Math.round(displayedZoom(viewBook.settings)*100)}%</b></div><input aria-label={t('pdf.zoom')} type="range" min={MIN_PDF_ZOOM} max={Math.min(20,Math.max(3,Math.ceil(widthRatio),Math.ceil(displayedZoom(viewBook.settings))))} step="0.01" value={displayedZoom(viewBook.settings)} onChange={e=>updateSettings({pdfFit:'page',pdfZoom:Number(e.target.value)})}/></div></section>}
        {viewBook.format==='pdf'&&renderDefaultButton(viewBook.settings,matchesPdfDefault(viewBook.settings))}
        {viewBook.format!=='pdf'&&<section className="sliders">{([['fontSize',t('reader.fontSize'),14,32,1,'px'],['lineHeight',t('reader.lineHeight'),1.2,2.2,.05,''],['letterSpacing',t('reader.letterSpacing'),-.5,2,.1,'px'],['paragraphSpacing',t('reader.paragraphSpacing'),.4,2.4,.1,'em'],['pageMargin',t('reader.horizontalMargin'),20,100,2,'px'],...(viewBook.settings.mode==='scroll'&&viewBook.settings.epubPageStyle!=='pdf'?[]:[['verticalMargin',t('reader.verticalMargin'),0,120,2,'px']]),['contentWidth',t('reader.contentWidth'),320,Math.max(320,viewport.width-24),1,'px'],...(viewBook.settings.mode==='scroll'?[]:[['contentHeight',t('reader.contentHeight'),360,Math.max(360,viewport.height-16),1,'px']])] as const).filter(([key])=>viewBook.settings.epubPageStyle!=='pdf'||(key!=='contentWidth'&&key!=='contentHeight')).map(([key,label,min,max,step,unit])=>{
          const layout=viewBook.settings.layoutByMode[viewBook.settings.mode];
          const fitKey=key==='contentWidth'?'fitWidth':key==='contentHeight'?'fitHeight':null;
          const fitted=fitKey?layout[fitKey]:false;
          const value=layout[key as keyof LayoutDimensions] as number;
          const shown=fitted?Number(max):Math.min(value,Number(max));
          return <div className="slider" key={key}>
            <div><span className="slider-label">{label}{fitKey&&<button className="fit-viewport" aria-label={t(fitKey==='fitWidth'?'reader.fillWidth':'reader.fillHeight')} aria-pressed={fitted} onClick={()=>updateLayoutSetting(fitKey,!fitted)}>{t('reader.fill')}</button>}</span><b>{shown}{unit}</b></div>
            <input aria-label={String(label)} type="range" min={min} max={max} step={step} value={shown} disabled={fitted} onChange={e=>updateLayoutSetting(key as 'fontSize',Number(e.target.value))}/>
          </div>;
        })}{viewBook.settings.epubPageStyle==='pdf'?renderDefaultButton(viewBook.settings,matchesPdfDefault(viewBook.settings)):(()=>{const mode=viewBook.settings.mode,base=effectiveDefault(mode,readerDefaults),current=viewBook.settings.layoutByMode[mode];const same=adjustableKeys(mode).every(key=>current[key]===base[key])&&viewBook.settings.theme===(readerDefaults?.theme??defaults.theme)&&(viewBook.settings.backdrop??'default')===(readerDefaults?.backdrop??'default');
          return renderDefaultButton(viewBook.settings,same)})()}
        </section>}
        {viewBook.format!=='pdf'&&<section><label className="section-label">{t('reader.align')}</label><div className="segmented"><button className={modeLayout(viewBook.settings).align==='left'?'active':''} onClick={()=>updateLayoutSetting('align','left')}>{t('reader.left')}</button><button className={modeLayout(viewBook.settings).align==='justify'?'active':''} onClick={()=>updateLayoutSetting('align','justify')}>{t('reader.justify')}</button></div></section>}
      </aside>}
      {notesOpen&&<aside className="side-panel notes-panel"><div className="panel-head"><h2>{t('reader.notes')}</h2><button className="icon-button" onClick={()=>setNotesOpen(false)} aria-label={t('common.close')}><PanelRightClose size={19}/></button></div><p className="panel-help">{t('reader.notesHelp')}</p>{bookAnnotations.map((a,i)=><div className={'note-card'+(a.id===noteActive?' active':'')} key={a.id}><button className="note-quote" aria-current={a.id===noteActive||undefined} onClick={()=>goNote(i)} style={{borderColor:a.color}}>{a.quote}</button><textarea placeholder={t('reader.addNote')} value={a.note} onChange={e=>saveAnnotation({...a,note:e.target.value})}/><button className="note-delete" onClick={()=>deleteAnnotation(a.id)}><Trash2 size={14}/> {t('common.delete')}</button></div>)}</aside>}
      {searchOpen&&<aside className="side-panel search-panel" onScroll={event=>{
        const panel=event.currentTarget;
        if(panel.scrollTop+panel.clientHeight>=panel.scrollHeight-300)
          setSearchLimit(limit=>Math.min(results.length,limit+100));
      }}><div className="panel-head"><h2>{t('reader.search')}</h2><button className="icon-button" onClick={closeSearch} aria-label={t('common.close')}><PanelRightClose size={19}/></button></div><div className="searchbox"><Search size={17}/><input ref={searchInput} autoFocus placeholder={t('reader.query')} value={bookSearch} onChange={e=>runSearch(e.target.value)}/></div><div className="search-results">{bookSearch.trim().length>0&&<p className="panel-help" role="status">{results.length?t('reader.results',{count:results.length}):t('reader.noResults')}</p>}{results.slice(0,Math.max(100,searchLimit)).map((r,i)=><button key={i} className={i===searchActive?'active':undefined} aria-current={i===searchActive||undefined} onClick={()=>goResult(i)}>{r.page?t('reader.pdfResult',{page:r.page,text:r.text||''}):r.label}</button>)}</div></aside>}
    </div>}
    {!book&&editingBook&&books.find(item=>item.id===editingBook)&&<BookSettings key={editingBook} book={books.find(item=>item.id===editingBook)!} onClose={()=>setEditingBook(null)} onError={setError} onEdit={()=>openEditor(editingBook)} onSave={(title,author)=>commitBook(editingBook,{title,author,metadataEdited:true})} onFinished={finished=>commitBook(editingBook,{finished})}/>}
    {!book&&<AppSettings open={appSettingsOpen} locale={locale} onClose={()=>setAppSettingsOpen(false)} onLocale={changeLocale}><SyncSettingsPanel preferences={syncPreferences} status={syncStatus} appleBooks={appleBooks} onAppleBooks={enabled=>{setAppleBooks(enabled);void window.reader.setAppleBooks(enabled).then(setAppleBooks,e=>{setAppleBooks(!enabled);setError(String(e))})}} onToggle={toggleSync} onChoose={chooseSyncFolder} onFiles={enabled=>void saveSyncPreferences({syncBookFiles:enabled})} onSync={()=>void syncNow()} onDisconnect={()=>void disconnectSync()}/></AppSettings>}
    {editSession&&(()=>{
      const stage=active&&['md','txt'].includes(editSession.format)?document.querySelector('.reader-layer .tab-reader.active .book-stage'):null;
      const editor=<Editor onPageInteraction={active&&(toolbarVisible||tocOpen||settingsOpen||searchOpen||notesOpen)?closeToolbarControls:undefined} fromReader={!!active} initialAnchor={editAnchor.current} onDraft={stage?setMarkdownDraft:undefined} session={editSession} book={editSourceBook.current!} onSaved={updated=>{booksRef.current=booksRef.current.map(book=>book.id===updated.id?updated:book);setBooks(booksRef.current)}} onClose={()=>{setEditSession(null);setMarkdownDraft(null)}} onImported={result=>addImported(result.books)}/>;
      // MD/TXT opened from the Reader edit in place inside the current book stage.
      return stage?createPortal(editor,stage):editor;
    })()}
    {flight?.to&&<BookFlight flight={flight} onMotionEnd={()=>{
      if(flight.direction==='open')setFlight(current=>current?.token===flight.token?{...current,motionDone:true}:current);
      else{setActive(null);setNav(null);setFlight(null);flightBusy.current=false}
    }}/>}
  </div>;
}

const root=createRoot(document.getElementById('root')!);
window.reader.load().then(initialStore=>{
  applyLocale(initialStore.preferences?.locale==='en'?'en':'ko');
  document.documentElement.lang=initialStore.preferences?.locale==='en'?'en':'ko';
  root.render(<App initialStore={initialStore}/>);
}).catch(error=>root.render(<div className="error" role="alert">{resolveMessage(String(error))}</div>));

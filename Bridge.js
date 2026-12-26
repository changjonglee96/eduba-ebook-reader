(() => {
  const send = (method, args) => webkit.messageHandlers.reader.postMessage({method, args});
  // Parse and mount concurrently with the service, but never race Library migration.
  const startup = location.pathname === '/index.html' ? send('serviceReady', []) : null;
  const call = (method, ...args) => startup ? startup.then(() => send(method, args)) : send(method, args);
  const api = {};
  Object.defineProperty(window, 'edubaCheckForUpdate', {value: () => call('checkForUpdate')});
  const actions = [
    'readLayout', 'saveLayout', 'load', 'importFiles', 'saveBook', 'deleteBook', 'deleteBooks', 'saveAnnotation',
    'deleteAnnotation', 'saveLocale', 'saveLibraryView', 'setReaderDefault', 'createFolder',
    'renameFolder', 'deleteFolder', 'moveBooks', 'getSyncStatus', 'chooseSyncFolder',
    'saveSyncPreferences', 'syncNow', 'disconnectSync', 'setAppleBooks', 'getPdfPreferences',
    'savePdfPreferences', 'exportPdf', 'getPrintJob', 'openEditor', 'updateEditor', 'saveEditor',
    'importEdited', 'closeEditor', 'prepareBookDrag', 'startBookDrag', 'startBooksDrag',
    'shareBook', 'revealBook', 'exportBook', 'titlebarPointer', 'cancelEditorClose',
    'externalFileReady'
  ];
  for (const action of actions) api[action] = (...args) => call(action, ...args);
  const events = {};
  for (const event of ['ExternalBookOpen', 'ExternalBookError', 'Find', 'CloseBook', 'TabAction',
    'FontStep', 'FullscreenMenuBar', 'FullscreenState', 'EditorClose', 'ExportError', 'LocaleChange', 'SyncUpdate', 'NativeTestDrag', 'NativeTestLink']) {
    const listeners = events[event] = new Set();
    api['on' + event] = callback => {
      listeners.add(callback);
      if (event === 'FullscreenState') {
        let initial = true;
        const changed = () => { initial = false; };
        listeners.add(changed);
        void call('fullscreenState').then(value => {
          if (initial && listeners.has(callback)) callback(value);
        }).catch(() => {}).finally(() => listeners.delete(changed));
      }
      if (event === 'SyncUpdate') void call('requestSyncUpdate').catch(() => {});
      return () => listeners.delete(callback);
    };
  }
  for (const name of ['startBookDrag', 'startBooksDrag']) {
    api[name] = (...args) => {
      void call(name, ...args).catch(error => {
        for (const callback of events.ExportError) callback(String(error));
      });
    };
  }
  // Coalesce simultaneous metadata and Reader reads of the same local book.
  const reading = new Map();
  const previewURLs = new WeakMap();
  api.pdfPreviewURL = bytes => previewURLs.get(bytes);
  api.releasePDFPreviews = url => call('releasePDFPreviews',url.split('/').pop());
  api.read = id => {
    const pending = reading.get(id);
    if (pending) return pending;
    const request = (async () => {
      const url = await call('nativeBookURL',id);
      let response;
      try {
        response = await fetch(url,{cache:'no-store'});
        if (!response.ok) throw Error('Book read failed');
        const buffer = await response.arrayBuffer();
        previewURLs.set(buffer,url);
        return buffer;
      } catch {
        // Preserve the shared host's localized missing-file errors.
        const bytes = await call('read',id);
        if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(bytes).buffer;
        const binary = atob(bytes);
        const data = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
        return data.buffer;
      }
    })().finally(() => reading.delete(id));
    reading.set(id,request);
    return request;
  };
  api.importDroppedFiles = async files => {
    const direct = await call('importFinderDrop', files.map(file => file.name));
    if (direct !== null) return direct;
    const payload = [];
    for (const file of files) {
      if (!/\.(epub|mobi|pdf|md|txt)$/i.test(file.name)) {
        payload.push({name: file.name, data: ''});
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (typeof bytes.toBase64 === 'function') {
        payload.push({name:file.name, data:bytes.toBase64()});
      } else {
        let binary = '';
        for (let i = 0; i < bytes.length; i += 16384)
          binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
        payload.push({name:file.name, data:btoa(binary)});
      }
    }
    return call('importData', payload);
  };
  // Publish Electron-style drag rectangles before AppKit handles mouse-down.
  // AppKit must start its native window drag synchronously on the original event.
  const interactive = 'button,a,input,select,textarea,[contenteditable],[tabindex],[draggable="true"],' +
    '[role="button"],[role="slider"],[role="combobox"],[role="listbox"],[role="option"]';
  const bars = '.library-top,.reader-top';
  const overlays = '.book-flight,.book-details-scrim,.error,.app-settings-panel,.side-panel,.reader-tab-strip,.reader-context,.reader-note-popover,.reader-footnote-popover,.overlay-scroll-track';
  let pending = false;
  let previous = '';
  function updateDragRegions() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      const visible = element => {
        const style = getComputedStyle(element);
        return style.visibility === 'visible' && style.pointerEvents !== 'none' && style.display !== 'none';
      };
      const rectangle = element => {
        const {x, y, width, height} = element.getBoundingClientRect();
        return [x, y, width, height];
      };
      const headers = Array.from(document.querySelectorAll(bars)).filter(element =>
        !element.closest('[inert],[aria-hidden="true"]') &&
        !element.classList.contains('toolbar-hidden') && visible(element));
      const regions = headers.map(rectangle);
      const excluded = headers.flatMap(element => Array.from(element.querySelectorAll(interactive)).filter(visible).map(rectangle));
      excluded.push(...Array.from(document.querySelectorAll(overlays)).filter(visible).map(rectangle));
      const epub = document.querySelector('.tab-reader.active .epub-host');
      const epubRegions = epub && visible(epub) && !document.querySelector('.edit-mode,.book-flight') ? [rectangle(epub)] : [];
      const epubExcluded = [...headers.map(rectangle),
        ...Array.from(document.querySelectorAll(overlays)).filter(visible).map(rectangle)];
      const value = JSON.stringify([regions, excluded, epubRegions, epubExcluded]);
      if (value === previous) return;
      previous = value;
      void call('updateWindowDragRegions', regions, excluded, epubRegions, epubExcluded).catch(() => {});
    });
  }
  window.addEventListener('DOMContentLoaded', () => {
    new MutationObserver(records => {
      if (records.some(record => record.attributeName !== 'style' ||
          !record.target.classList?.contains('overlay-scroll-thumb'))) updateDragRegions();
    }).observe(document.body, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['class', 'style', 'inert', 'aria-hidden', 'hidden']
    });
    updateDragRegions();
  });
  window.addEventListener('resize', updateDragRegions);
  window.addEventListener('transitionend', updateDragRegions, true);
  window.addEventListener('animationend', updateDragRegions, true);
  // WKWebView handles some arrows before the focused EPUB frame sees keydown.
  // Route to the reader's keyboard handler and return unhandled keys to WebKit.
  Object.defineProperty(window, 'nativeEPUBArrowKey', {value: (key, repeated) => {
    const frame = document.activeElement;
    if (!(frame instanceof HTMLIFrameElement) || !frame.closest('.tab-reader.active .epub-host') || frame.closest('.reader-layer.editing')) return false;
    const doc = frame.contentDocument;
    const inner = frame.contentWindow;
    if (!doc || !inner) return false;
    const target = doc.activeElement ?? doc.body;
    if (!target || target.closest('a,button,input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="button"],[role="link"]')) return false;
    const tabKey = /^[1-9]$/.test(key);
    const readingArea = frame.closest('.reading-area');
    return readingArea ? !readingArea.dispatchEvent(new KeyboardEvent('keydown', {
      key, code:tabKey ? "Digit"+key : key, shiftKey:tabKey, repeat:repeated, bubbles:true, cancelable:true
    })) : false;
  }});
  // WKWebView can complete selection in an EPUB frame without forwarding mouseup to its document.
  let pressedFrame;
  Object.defineProperty(window, 'nativeEPUBSelectionPointer', {value: (phase, x, y, dragged) => {
    if (phase === 'escape' || phase === 'cancel') {
      if (phase === 'cancel') {
        const frame = pressedFrame;
        pressedFrame = null;
        frame?.contentWindow?.getSelection()?.removeAllRanges();
        frame?.contentWindow?.CSS?.highlights?.delete('eduba-live-selection');
        frame?.contentDocument?.documentElement.removeAttribute('data-eduba-text-selection');
        window.dispatchEvent(new Event('eduba-native-epub-selection-stop'));
      }
      if (document.querySelector('.tab-reader.active :is(.reader-context,.reader-footnote-popover)')) {
        window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
      }
      return;
    }
    const frameAtPoint = () => {
      const hit = document.elementFromPoint(x,y);
      return hit instanceof HTMLIFrameElement && hit.closest('.tab-reader.active .epub-host') ? hit : null;
    };
    const dispatch = frame => window.dispatchEvent(new CustomEvent('eduba-native-epub-selection',{
      detail:{frame,x,y,phase,dragged}
    }));
    if (phase === 'start') {
      pressedFrame = frameAtPoint();
      if (pressedFrame) dispatch(pressedFrame);
      return;
    }
    if (phase === 'move') {
      if (pressedFrame?.isConnected) dispatch(pressedFrame);
      return;
    }
    if (phase === 'context') {
      const frame = frameAtPoint();
      if (frame) dispatch(frame);
      return;
    }
    const frame = pressedFrame ?? (dragged ? frameAtPoint() : null);
    pressedFrame = null;
    // Stay with the document that owns the Selection even when the release
    // lands in the page's blank padding or the outside gutter.
    if (frame?.isConnected) requestAnimationFrame(() => {
      dispatch(frame);
      window.dispatchEvent(new Event('eduba-native-epub-selection-stop'));
    });
    else window.dispatchEvent(new Event('eduba-native-epub-selection-stop'));
  }});
  // The original Cmd+W handler calls window.close() after exhausting book, folder and tab levels.
  window.close = () => { void call('closeWindow').catch(() => {}); };
  Object.defineProperty(window, 'reader', {value: Object.freeze(api)});
  Object.defineProperty(window, 'nativeReaderEvent', {value: (name, data) => {
    if (name === 'FullscreenTransition') window.dispatchEvent(new CustomEvent('eduba-fullscreen-transition',{detail:data}));
    for (const callback of events[name] ?? []) callback(data);
  }});
})();

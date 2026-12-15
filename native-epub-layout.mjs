// Adapt epub.js only in the WKWebView production build. Read-only location
// queries must not re-apply the same iframe column styles and expand its contents.
export default function nativeEpubLayout() {
  return {
    name: 'eduba-native-epub-location',
    enforce: 'pre',
    transform(source, id) {
      if(id.endsWith('/epubjs/src/rendition.js')){
        const images='adjustImages(contents) {';
        if(source.split(images).length!==2)throw Error('Reaudit native precomposed image rules.');
        return source.replace(images,images+'\nif(this.nativePreparedImageStyles?.has(contents))return Promise.resolve();');
      }
      if (id.endsWith('/epubjs/src/managers/views/iframe.js')) {
        const apply = 'this.layout.format(this.contents, this.section, this.axis);';
        const expand = 'return new Promise((resolve, reject) => {';
        const position = source.indexOf(apply);
        const end = source.indexOf(expand,position);
        if (position < 0 || end < 0) throw Error('Reaudit native chapter layout scheduling.');
        // Give the freshly formatted spread a rendering opportunity before
        // its whole-document Range is measured. The view remains hidden until
        // the normal render promise resolves.
        const close = 'resolve();\n\t\t\t\t});';
        const trailing = source.slice(end + "return ".length);
        if (trailing.split(close).length !== 2) throw Error('Reaudit native iframe expansion.');
        const staged = source.slice(0,end) + 'return (this.layout.divisor === 2 && this.settings.flow === "paginated" ? ' +
          'new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve,0))) : Promise.resolve()).then(() => ' +
          trailing.replace(close,'resolve();\n\t\t\t\t}));');
        const observed = 'this.contents.on(EVENTS.CONTENTS.RESIZE, (e) => {\n\t\t\tif(this.displayed && this.iframe) {\n\t\t\t\tthis.expand();';
        const extent = ['width = this.contents.textWidth();','height = this.contents.textHeight();'];
        const created = 'this.contents = new Contents(this.document, this.document.body, this.section.cfiBase, this.section.index);';
        if (![observed,created,...extent].every(anchor=>staged.split(anchor).length===2)) {
          throw Error('Reaudit native view resize measurement.');
        }
        const loaded = 'return this.load(contents);';
        if(staged.split(loaded).length!==2)throw Error('Reaudit native illustrated stage boundary.');
        return staged.replace(loaded,`return this.load(contents).then(value=>{
          // Do not stack iframe construction and formatting of an illustrated
          // chapter in the same main-thread frame.
          if(this.layout.divisor!==2 || this.settings.flow!=="paginated" ||
             (this.document?.querySelectorAll("img").length||0)<4)return value;
          return new Promise(resolve=>requestAnimationFrame(()=>setTimeout(()=>resolve(value),0)));
        });`).replace('// find and report the writingMode axis',
          'if (!this.contents || !this.iframe) return;\n// find and report the writingMode axis')
          .replace(apply,apply+'\nthis.settings.nativeWarmStyle?.(this.contents);')
          .replace('expand(force) {','expand(force, measured) {')
          .replace(created,created+'\nthis.contents.nativeMeasureSpread = this.layout.divisor===2 && this.settings.flow==="paginated";')
          .replace(observed,observed.replace('this.expand();','this.expand(false,this.contents.nativeMeasureSpread?e:undefined);'))
          .replace(extent[0],'width = measured?.width ?? this.contents.textWidth();')
          .replace(extent[1],'height = measured?.height ?? this.contents.textHeight();');
      }
      if (id.endsWith('/epubjs/src/contents.js')) {
        const start = source.indexOf('columns(width, height, columnWidth, gap, dir){');
        const end = source.indexOf('scaler(scale, offsetX, offsetY){',start);
        const columns = source.slice(start,end);
        const widths = 'this.width(width);\n\t\tthis.height(height);';
        if (start < 0 || end < 0 || !columns.includes(widths) || !columns.includes('this.css(COLUMN_WIDTH,')) {
          throw Error('Reaudit native EPUB column formatting.');
        }
        // The column formatter ignores every computed value returned by the
        // setters. Keep identical writes while letting WebKit lay out once.
        const writers = `const style = (this.content || this.document.body).style;
        const setStyle = (property, value, priority) => {
          if (value) style.setProperty(property, value, priority ? "important" : "");
          else style.removeProperty(property);
        };
        if (width) this.content.style.width = isNumber(width) ? width + "px" : width;
        if (height) this.content.style.height = isNumber(height) ? height + "px" : height;`;
        const batched = columns.replace(widths,writers).replaceAll('this.css(', 'setStyle(');
        const paint = 'img.onload = this.expand.bind(this);';
        const entry = 'imageLoadListeners() {';
        if (![paint,entry].every(anchor=>source.split(anchor).length===2)) {
          throw Error('Reaudit native illustrated chapter expansion.');
        }
        const resize = 'let width = this.textWidth();\n\t\tlet height = this.textHeight();';
        if (source.split(resize).length !== 2) throw Error('Reaudit native content resize.');
        return (source.slice(0,start) + batched + source.slice(end))
          .replace(resize,`let width,height;
            if(this.nativeMeasureSpread){
              const content = this.content || this.document.body;
              const border = borders(content);
              const range = this.document.createRange();
              range.selectNodeContents(content);
              const rect = range.getBoundingClientRect();
              width = Math.round(rect.width+(border?.width||0));
              height = Math.round(rect.bottom);
            } else {
              width = this.textWidth();
              height = this.textHeight();
            }`)
          .replace(entry,`imageLoadListeners() {
            let frame=0;
            const afterImage = () => {
              if(frame || !this.document) return;
              frame=requestAnimationFrame(() => {
                frame=0;
                if(this.document) this.expand();
              });
            };`)
          .replace(paint,'img.addEventListener("load", afterImage, {once:true});');
      }
      if (id.endsWith('/epubjs/src/utils/replacements.js')) {
        const check = 'if (url && replacements[i]) {';
        if (source.split(check).length !== 2) throw Error('Reaudit native EPUB resource replacement.');
        // The expression immediately below is an escaped literal. Avoid
        // compiling a RegExp for hundreds of assets absent from this chapter.
        return source.replace(check, 'if (url && replacements[i] && content.includes(url)) {');
      }
      if (id.endsWith('/epubjs/src/resources.js')) {
        const marker = 'relativeTo(absolute, resolver){';
        const original = 'var relative = new Path(absolute).relative(resolved);';
        const parts = source.split(marker);
        if (parts.length !== 2 || parts[1].split(original).length !== 2) {
          throw Error('Reaudit native EPUB chapter-relative resources.');
        }
        // Many adjacent spine entries share one directory; their relative
        // asset paths are identical. Keep only a small per-book cache.
        const loop = 'return this.urls.';
        if (parts[1].split(loop).length !== 2) throw Error('Reaudit native EPUB relative asset caching.');
        const relative = parts[1].replace(original,'var relative = base.relative(resolved);')
          .replace(loop,`const previous = this.nativeRelativeAssets;
            const paths = previous?.resolver === resolver && previous.urls === this.urls
              ? previous.paths : new Map();
            this.nativeRelativeAssets = {resolver, urls:this.urls, paths};
            if(paths.has(base.directory))return paths.get(base.directory);
            const resolvedPaths = this.urls.`)
          .replace('}.bind(this));','}.bind(this));\n' +
            'if(paths.size>=8)paths.delete(paths.keys().next().value);\n' +
            'paths.set(base.directory,resolvedPaths);return resolvedPaths;');
        return parts[0] + marker + '\n\t\tconst base = new Path(absolute);' + relative;
      }
      if (!id.endsWith('/epubjs/src/managers/default/index.js')) return;
      const location = 'currentLocation(){\n\t\tthis.updateLayout();';
      const update = 'updateLayout() {';
      const apply = 'this.setLayout(this.layout);\n\t}\n\n\tsetLayout(layout)';
      if (![location, update, apply].every(anchor => source.split(anchor).length === 2)) {
        throw Error('Reaudit the native EPUB location optimization against epub.js.');
      }
      const next = 'if(next) {\n\t\t\tthis.clear();';
      const append = 'append(section, forceRight){';
      if (![next,append].every(anchor=>source.split(anchor).length===2)) throw Error('Reaudit native staged spread.');
      return source.replace(next,'if(next) {\nif(this.nativeTakePreparedSpread?.(next))return;\nthis.clear();')
        .replace(append,`nativeCommitPreparedSpread(view){
          this.clear();
          view.layout=this.layout;
          this.views.all().push(view);
          this.views.length=1;
          view.element.removeAttribute("aria-hidden");
          Object.assign(view.element.style,{position:"relative",left:"",top:"",pointerEvents:""});
          view.onDisplayed=this.afterDisplayed.bind(this);
          view.onResize=this.afterResized.bind(this);
          view.on(EVENTS.VIEWS.AXIS,axis=>this.updateAxis(axis));
          view.on(EVENTS.VIEWS.WRITING_MODE,mode=>this.updateWritingMode(mode));
          view.displayed=true;
          view.onDisplayed(view);
          view.show();
        }

        append(section, forceRight){`)
        .replace(location, 'currentLocation(){\n\t\tthis.updateLayout(true);')
        .replace(update, 'updateLayout(locationOnly = false) {')
        .replace(apply, `const signature = JSON.stringify([
          this.layout.props, this.writingMode, this.settings.axis, this.settings.direction
        ]);
        if (!locationOnly || this.locationLayout !== this.layout || this.locationGeometry !== signature) {
          this.setLayout(this.layout);
          this.locationLayout = this.layout;
          this.locationGeometry = signature;
        }
      }

      setLayout(layout)`);
    }
  };
}

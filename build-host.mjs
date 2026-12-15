import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
const upstream = path.resolve('./shared');
const {build} = createRequire(path.join(upstream, 'package.json'))('esbuild');
await build({
  entryPoints: [path.join(upstream, 'src/main/main.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  alias: {electron: path.resolve('HostAdapter.cjs')},
  outfile: process.argv[2],
  plugins: [{
    name: 'native-preview-mobi-navigation',
    setup(build) {
      build.onLoad({filter: /[/\\]shared[/\\]locales[/\\](en|ko)\.ts$/}, async ({path: filename}) => ({
        contents: (await fs.readFile(filename, 'utf8')).replaceAll('Eduba Reader', 'Eduba Ebook Reader'),
        loader: 'ts'
      }));
      build.onLoad({filter: /[/\\]src[/\\]main[/\\]main\.ts$/}, async ({path: filename}) => {
        const contents = await fs.readFile(filename,'utf8');
        const marker = "  ipcMain.handle('read',";
        if (contents.split(marker).length !== 2) throw Error('Reaudit the native binary reader integration.');
        const binary = `  ipcMain.handle('native-book-path',(_event,id:string)=>{
    const book=validBook(id);if(!book.fileName)throw new Error(message(book.format==='pdf'?'pdf.missing':'error.fileMissing'));
    return file(book.fileName);
  });
`;
        const menu = "{label:t('menu.edit'),submenu:";
        if (!contents.includes(menu)) throw Error('Reaudit the native File menu integration.');
        const addFile = "{label: db.preferences.locale==='ko'?'파일':'File',submenu:[{label:t('library.import')+'…',role:'nativeImport'}]},";
        return {contents:contents.replace(marker,binary+marker).replace(menu,addFile+menu).replaceAll("Eduba Reader", "Eduba Ebook Reader"),loader:'ts',resolveDir:path.dirname(filename)};
      });
      build.onLoad({filter: /[/\\]src[/\\]main[/\\]mobi\.ts$/}, async ({path: filename}) => {
        const contents = await fs.readFile(filename, 'utf8');
        // nav.xhtml is in OEBPS, unlike chapter files in OEBPS/text.
        const original = contents.split('\n').find(line => line.includes('const entries=files.flatMap'));
        if (!original || (original.match(/file\.name\.slice\(5\)/g) ?? []).length !== 2) {
          throw Error('Reaudit the native MOBI nav compatibility patch against upstream.');
        }
        return {contents: contents.replace(original, original.replaceAll('file.name.slice(5)', 'file.name')),
                loader: 'ts', resolveDir: path.dirname(filename)};
      });
    }
  }]
});

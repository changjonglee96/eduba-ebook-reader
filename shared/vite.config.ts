import {defineConfig} from 'vite';
import {cpSync,readFileSync} from 'node:fs';
import path from 'node:path';
const resources=path.resolve('node_modules/pdfjs-dist');
const folders=['cmaps','standard_fonts','wasm'];
// The app version shown in Settings comes from package.json at build time.
const {version}=JSON.parse(readFileSync('package.json','utf8'));
export default defineConfig({base:'./',define:{__APP_VERSION__:JSON.stringify(version)},plugins:[{
  name:'pdf-offline-resources',
  closeBundle(){for(const folder of folders)cpSync(path.join(resources,folder),path.resolve('dist/pdf-assets',folder),{recursive:true})},
  configureServer(server){server.middlewares.use('/pdf-assets',(req,res,next)=>{const parts=decodeURIComponent((req.url||'').split('?')[0]).split('/').filter(Boolean);if(parts.length!==2||!folders.includes(parts[0])||parts.some(p=>p==='..'))return next();try{res.setHeader('Content-Type',parts[1].endsWith('.wasm')?'application/wasm':'application/octet-stream');res.end(readFileSync(path.join(resources,...parts)))}catch{next()}})},
}],build:{outDir:'dist',emptyOutDir:true,rollupOptions:{input:{main:'index.html',print:'print.html'}}},server:{port:5173,strictPort:true}});

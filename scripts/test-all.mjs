// Serial integration suites: Electron tests must not compete for windows/state.
import {spawn,spawnSync} from 'node:child_process';
import fs from 'node:fs';
const {version}=JSON.parse(fs.readFileSync('package.json','utf8'));
const out=process.env.EDUBA_QA_DIR||`release/qa-${version}`;
fs.mkdirSync(out,{recursive:true});
const python=process.env.EDUBA_TEST_PYTHON||'python3';
if(spawnSync(python,['-c','import pypdf'],{stdio:'ignore'}).status!==0){
  throw Error('PDF fixture generation requires pypdf in a test Python environment. Set EDUBA_TEST_PYTHON (no app Python dependency).');
}
const jobs=[['build','npm',['run','build']],['types',process.execPath,['node_modules/typescript/bin/tsc','--noEmit','--noUnusedLocals','--noUnusedParameters']],
  ...['markdown','pageNumbers','annotationOrder','plainText','mobi','settings','syncService','annotatedExport','bookExport','libraryFiles','libraryFolders','localization','editor','pdfReader','readerRegression','release200','maintenance','epubCache','epubBoundary','appleBooks','covers','persistence','windowState','perf'].map(name=>[name,process.execPath,[`tests/${name}.test.mjs`]]),
  ['reader-navigation-order',process.execPath,['tests/readerRegression.test.mjs'],{EDUBA_REGRESSION_PHASES:'annotation-order,page-turns'}],
  ['reader-extra',process.execPath,['tests/readerRegression.test.mjs'],{EDUBA_REGRESSION_PHASES:'release-023,inactivity,file-open'}],
  ['window','node_modules/.bin/electron',['tests/windowInteraction.electron.cjs']]];
const results=[];
for(const [name,cmd,args,extra] of jobs){
  const log=fs.openSync(`${out}/${name}.log`,'w'),started=Date.now();
  const code=await new Promise(resolve=>{
    const child=spawn(cmd,args,{stdio:['ignore',log,log],env:{...process.env,EDUBA_TEST_PYTHON:python,...extra}});
    const timeout=setTimeout(()=>child.kill('SIGKILL'),600000);
    child.once('error',()=>{clearTimeout(timeout);resolve(-1)});
    child.once('exit',code=>{clearTimeout(timeout);resolve(code??-1)});
  });
  fs.closeSync(log);results.push({name,code,seconds:(Date.now()-started)/1000});
  fs.writeFileSync(`${out}/summary.json`,JSON.stringify(results,null,2));
  console.log(`${name}: ${code===0?'PASS':'FAIL'} (${results.at(-1).seconds}s)`);
}
if(results.some(result=>result.code!==0))process.exitCode=1;

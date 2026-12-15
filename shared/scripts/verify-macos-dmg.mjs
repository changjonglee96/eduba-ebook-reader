import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const pkg=JSON.parse(await fs.readFile(path.join(project,'package.json'),'utf8'));
const developerId=process.argv.includes('--developer-id');
const input=process.argv.slice(2).find(arg=>!arg.startsWith('--'));
const dmg=path.resolve(input||path.join(project,'release',`Eduba-Reader-${pkg.version}-arm64${developerId?'':'-adhoc'}.dmg`));
const run=(name,args)=>execFileSync(name,args,{encoding:'utf8',stdio:['ignore','pipe','pipe']});
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-dmg-verify-'));
const mount=path.join(temp,'mounted');await fs.mkdir(mount);
let mounted=false;
try{
  console.log(run('hdiutil',['verify',dmg]).trim());
  run('hdiutil',['attach','-readonly','-nobrowse','-mountpoint',mount,dmg]);mounted=true;
  const apps=(await fs.readdir(mount)).filter(name=>name.endsWith('.app'));
  if(apps.length!==1)throw Error('Expected exactly one app in the DMG');
  const app=path.join(temp,apps[0]);
  run('ditto',[path.join(mount,apps[0]),app]);
  const code=[],corpus=[];
  async function inspect(dir){
    for(const entry of await fs.readdir(dir,{withFileTypes:true})){
      const target=path.join(dir,entry.name);
      if(entry.isSymbolicLink())continue; // Preserve framework symlinks; inspect their actual files once.
      if(entry.isDirectory()){
        if(/\.(app|framework|xpc)$/.test(entry.name))code.push(target);
        await inspect(target);
      }else if(entry.isFile()){
        if(/\.(sqlite|sqlite3|db)$/.test(entry.name))corpus.push(target);
        const handle=await fs.open(target,'r');let magic;
        try{const b=Buffer.alloc(4);const {bytesRead}=await handle.read(b,0,4,0);magic=bytesRead===4?b.toString('hex'):''}finally{await handle.close()}
        if(['feedface','cefaedfe','feedfacf','cffaedfe','cafebabe','bebafeca','cafebabf','bfbafeca'].includes(magic))code.push(target);
      }
    }
  }
  await inspect(app);code.push(app);
  function displaySignature(target){const result=spawnSync('codesign',['-dvv',target],{encoding:'utf8'});if(result.status!==0)throw Error(result.stderr);return result.stdout+result.stderr}
  for(const target of code){
    run('codesign',['--verify','--deep','--strict','--verbose=2',target]);
    const details=displaySignature(target);
    if(!developerId&&!details.includes('Signature=adhoc'))throw Error('Non-ad-hoc nested code: '+target);
    if(developerId&&!details.includes('Authority=Developer ID Application:'))throw Error('Non-Developer-ID nested code: '+target);
  }
  const signature=displaySignature(app);
  if(!developerId&&!signature.includes('Signature=adhoc'))throw Error('Expected an ad-hoc app signature');
  if(developerId&&!signature.includes('Authority=Developer ID Application:'))throw Error('Expected a Developer ID Application signature');
  if(!signature.includes('Identifier='+pkg.build.appId)||signature.includes('Sealed Resources=none'))throw Error('App identity/resources are not sealed correctly');
  if(corpus.length)throw Error('Unexpected bundled database resources: '+corpus.length);
  if(developerId)run('xcrun',['stapler','validate',app]);
  execFileSync('codesign',['--verify','--deep','--strict','--verbose=2',app],{stdio:'inherit'});
  console.log(signature.trim());
  console.log(`PASS: DMG-extracted app; ${code.length} code objects verify; 0 bundled corpus DB files; ${developerId?'Developer ID + staple':'ad-hoc, NOT notarized'}.`);
  if(process.argv.includes('--smoke'))execFileSync(process.execPath,[path.join(project,'scripts','smoke-signed-app.mjs'),app],{stdio:'inherit',timeout:75000});
  if(process.env.EDUBA_KEEP_VERIFIED_APP==='1'){
    const output=path.join(project,'release','verified-dmg',apps[0]);await fs.mkdir(path.dirname(output),{recursive:true});
    await fs.rm(output,{recursive:true,force:true});run('ditto',[app,output]);console.log('Verified copy: '+output);
  }
}finally{
  if(mounted)run('hdiutil',['detach',mount]);
  await fs.rm(temp,{recursive:true,force:true});
}

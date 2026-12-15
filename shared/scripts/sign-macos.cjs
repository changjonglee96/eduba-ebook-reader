const {signAsync}=require('@electron/osx-sign');
const {execFileSync}=require('node:child_process');

// electron-builder 25 does not natively select an ad-hoc identity. Let osx-sign
// sign nested Mach-O files/bundles inside-out, then seal the final app resources.
exports.default=async function signMac(options){
  const mode=process.env.EDUBA_SIGNING_MODE||'adhoc';
  if(!['adhoc','developer-id'].includes(mode))throw new Error('Unknown EDUBA_SIGNING_MODE: '+mode);
  if(mode==='developer-id'&&!options.identity)throw new Error('Developer ID signing requires a valid Developer ID Application identity.');
  const adhoc=mode==='adhoc';
  console.log('Eduba macOS signing: '+(adhoc?'ad-hoc (not notarized)':'Developer ID'));
  await signAsync({...options,identity:adhoc?'-':options.identity,identityValidation:false,
    // osx-sign 1.3.1 turns true into invalid --strict=true; undefined emits --strict.
    preAutoEntitlements:false,strictVerify:undefined,
    optionsForFile:file=>({...options.optionsForFile(file),...(adhoc?{timestamp:'none'}:{})})});
  execFileSync('codesign',['--verify','--deep','--strict','--verbose=2',options.app],{stdio:'inherit'});
};

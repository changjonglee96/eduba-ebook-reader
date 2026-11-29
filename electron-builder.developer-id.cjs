// Future certified release: requires a Developer ID Application certificate
// and electron-builder's APPLE_* / API-key notarization credentials.
const base=require('./package.json').build;
if(process.env.EDUBA_SIGNING_MODE!=='developer-id')throw new Error('Use npm run dmg:developer-id');
const identity=process.env.EDUBA_DEVELOPER_ID_IDENTITY;
if(!identity?.startsWith('Developer ID Application:'))throw new Error('Set EDUBA_DEVELOPER_ID_IDENTITY to the Developer ID Application certificate name.');
const credentials=process.env.APPLE_KEYCHAIN_PROFILE||(process.env.APPLE_ID&&process.env.APPLE_APP_SPECIFIC_PASSWORD&&process.env.APPLE_TEAM_ID)||(process.env.APPLE_API_KEY&&process.env.APPLE_API_KEY_ID&&process.env.APPLE_API_ISSUER);
if(!credentials)throw new Error('Notarization credentials are required; use APPLE_KEYCHAIN_PROFILE or complete APPLE_* credentials.');
module.exports={...base,forceCodeSigning:true,mac:{...base.mac,identity,notarize:true},dmg:{...base.dmg,artifactName:'Eduba-Reader-${version}-${arch}.${ext}',title:'Eduba Reader ${version}'}};

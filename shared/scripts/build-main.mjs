import { build } from 'esbuild';

await build({
  entryPoints: ['src/main/main.ts', 'src/main/preload.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron', 'electron/*'],
  outdir: 'dist-electron',
  outExtension: { '.js': '.cjs' },
});

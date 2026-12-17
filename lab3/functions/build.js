// Збирання: кожна функція -> один файл dist/<функція>/index.js разом із залежностями.
// Менший пакет = коротший холодний старт. Terraform пакує ці каталоги в zip.
const esbuild = require('esbuild');
const fs = require('node:fs');

const functions = ['processor', 'history', 'upload-url', 'db-admin'];
fs.rmSync('dist', { recursive: true, force: true });
esbuild.buildSync({
  entryPoints: Object.fromEntries(functions.map((f) => [`${f}/index`, `src/${f}/index.js`])),
  outdir: 'dist',
  bundle: true,
  minify: true,
  keepNames: true,
  platform: 'node',
  target: 'node22',
  external: ['pg-native'], // необов'язковий нативний драйвер, не використовується
});
for (const f of functions) {
  console.log(`${f}: ${(fs.statSync(`dist/${f}/index.js`).size / 1024).toFixed(0)} КБ`);
}

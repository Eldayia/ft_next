// Compiles the TypeScript server into dist/server/index.js for packaged releases.
//
// The bundle is ESM for the embedded Node 26 with every npm package external
// (resolved at runtime from the payload's node_modules). Its esbuild target
// (NODE_TARGET below) deliberately stays low, as a conservative choice: the
// bundle only ever runs on the Node 26 runtime shipped with it, or from sources
// on a host Node meeting `engines`. Plain scripts/*.mjs stay
// external too: the server imports scripts/update-core.mjs dynamically and that
// module locates the updater files relative to its own scripts/ directory, and the
// runtime-services/migrate-postgres scripts are never compiled in either. Vite
// empties dist/ before the UI build, so this must run after `vite build`.
import {build} from 'esbuild';
import {lstat, readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const SERVER_ENTRY = 'src/server/index.ts';
export const SERVER_BUNDLE = 'dist/server/index.js';
// The embedded runtime is pinned by the packagers; never inherit the build host's.
const NODE_TARGET = 'node22';
// The legacy loader ships only for the old updater: the compiled server must not use it.
const LEGACY_LOADER = /^(?:tsx|esbuild|@esbuild\/)/;
const defaultRepo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Plain scripts stay runtime modules, addressed relative to the bundle so that
// import.meta.url inside them still names <root>/scripts/.
function plainScripts(repo, outfile) {
  const output = path.dirname(outfile);
  return {name: 'ft-next-plain-scripts', setup(bundler) {
    bundler.onResolve({filter: /^\.\.?\//}, args => {
      if (args.kind === 'entry-point' || !args.resolveDir) return;
      const resolved = path.resolve(args.resolveDir, args.path), relative = path.relative(repo, resolved);
      if (!relative.startsWith(`scripts${path.sep}`) || !relative.endsWith('.mjs')) return;
      const specifier = path.relative(output, resolved).split(path.sep).join('/');
      return {path: specifier.startsWith('.') ? specifier : `./${specifier}`, external: true};
    });
  }};
}

export async function buildServer({repo = defaultRepo, outfile = path.join(repo, SERVER_BUNDLE)} = {}) {
  repo = path.resolve(repo); outfile = path.resolve(outfile);
  // Written anywhere else, the bundle would address the plain scripts through a
  // machine-specific path: refused before esbuild runs, identically on every OS.
  // The post-build scan alone is not enough: it only catches that path when the
  // output directory shares nothing but the root with the repository.
  if (outfile !== path.join(repo, SERVER_BUNDLE))
    throw new Error(`Bundle non relocalisable : la sortie doit être ${SERVER_BUNDLE} dans le dépôt, et non ${outfile}.`);
  const result = await build({
    absWorkingDir: repo, entryPoints: [path.join(repo, SERVER_ENTRY)], outfile,
    bundle: true, platform: 'node', target: NODE_TARGET, format: 'esm', packages: 'external',
    sourcemap: true, metafile: true, logLevel: 'warning', plugins: [plainScripts(repo, outfile)],
  });
  const entry = Object.values(result.metafile.outputs).find(output => output.entryPoint);
  const externals = [...new Set(entry.imports.filter(dependency => dependency.external).map(dependency => dependency.path))];
  const legacy = externals.filter(specifier => LEGACY_LOADER.test(specifier));
  if (legacy.length) throw new Error(`Le serveur compilé ne doit pas dépendre du chargeur legacy : ${legacy.join(', ')}`);
  const text = await readFile(outfile, 'utf8');
  // A bundle embedding the build machine's paths would break once relocated.
  for (const form of [repo, repo.split(path.sep).join('/')])
    if (form && text.includes(form)) throw new Error('Bundle non relocalisable : chemin absolu de la machine de build.');
  const size = (await lstat(outfile)).size;
  if (!size) throw new Error('Bundle serveur vide.');
  return {outfile, bytes: size, sourcemap: `${outfile}.map`, modules: Object.keys(result.metafile.inputs).length, externals};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2) {
    console.error('build-server.mjs n’accepte aucun argument ; la sortie est dist/server/index.js.');
    process.exitCode = 1;
  } else {
    // Logged with forward slashes on every OS, like SERVER_BUNDLE (Windows path.sep is a backslash).
    buildServer()
      .then(result => console.log(`Serveur compilé : ${path.relative(defaultRepo, result.outfile).split(path.sep).join('/')} (${result.modules} modules, ${result.bytes} octets)`))
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}

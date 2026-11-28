import path from 'node:path';
import {pathToFileURL} from 'node:url';

// Compatibility entry point. New distribution wrappers call bootstrap.mjs directly,
// using the rescue Node when recovery.json exists.
const root = path.resolve(import.meta.dirname, '..');
const bootstrap: {runBootstrap: (root: string) => Promise<void>} =
  await import(pathToFileURL(path.join(root, 'bootstrap.mjs')).href);
bootstrap.runBootstrap(root).catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

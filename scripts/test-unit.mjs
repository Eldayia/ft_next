// Suite unitaire portable : tous les tests/*.test.ts sauf les deux qui exigent
// le conteneur Podman réel, lancés par le Node courant avec des chemins
// explicites. Ni glob shell ni dépendance nouvelle : identique sur Linux,
// Windows et macOS, environnement hérité tel quel.
import {spawn} from 'node:child_process';
import {readdirSync} from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
// runner.test.ts et runner-solutions.test.ts compilent réellement en conteneur :
// ils forment la suite « services », lancée à part (npm run test:services).
const servicesOnly = new Set(['runner.test.ts', 'runner-solutions.test.ts']);

const tests = readdirSync(path.join(root, 'tests'))
  .filter(name => name.endsWith('.test.ts') && !servicesOnly.has(name))
  .sort()
  .map(name => path.join('tests', name));
if (!tests.length) throw new Error('Aucun test unitaire trouvé dans tests/.');

const child = spawn(process.execPath, ['--import', 'tsx', '--test', ...tests], {
  cwd: root, stdio: 'inherit', env: process.env,
});
child.on('error', error => { console.error(error); process.exit(1); });
child.on('close', code => process.exit(code ?? 1));

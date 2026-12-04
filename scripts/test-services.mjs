// Suite « services » : les deux tests exclus de la suite unitaire portable
// parce qu'ils compilent réellement dans le conteneur Podman, lancés par le
// Node courant avec des chemins explicites. Ni glob shell ni dépendance
// nouvelle : identique sur Linux, Windows et macOS. L'environnement est
// hérité tel quel à une exception près : NEXT_RUNNER_FULL=1, qui active le
// passage obligatoire de toutes les solutions de référence dans le runner
// (promesse de docs/PUBLIC_COVERAGE.md) au lieu d'un test ignoré.
import {spawn} from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
// Exactement les deux fichiers nommés par l'ancien script npm test:services.
const tests = ['runner.test.ts', 'runner-solutions.test.ts']
  .map(name => path.join('tests', name));

const child = spawn(process.execPath, ['--import', 'tsx', '--test', ...tests], {
  cwd: root, stdio: 'inherit',
  env: {...process.env, NEXT_RUNNER_FULL: '1'},
});
child.on('error', error => { console.error(error); process.exit(1); });
child.on('close', code => process.exit(code ?? 1));

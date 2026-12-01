import path from 'node:path';
// Racine de l'installation : valable depuis src/server comme depuis un dist/server
// groupé (les deux sont à deux niveaux sous la racine). Remplace `root` de db.ts.
export const root = path.resolve(import.meta.dirname, '../..');
export const localDir = path.join(root, '.local');

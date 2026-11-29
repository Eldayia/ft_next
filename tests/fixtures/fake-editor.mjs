// Faux éditeur pour les E2E : note son argv et ajoute une ligne au fichier reçu en dernier argument.
import {appendFileSync} from 'node:fs';

const log=process.env.FAKE_EDITOR_LOG;
const file=process.argv.at(-1);
if(log)appendFileSync(log,JSON.stringify({argv:process.argv.slice(2)})+'\n');
if(file&&process.env.FAKE_EDITOR_APPEND!=='0')appendFileSync(file,'/* édité par le faux éditeur */\n');

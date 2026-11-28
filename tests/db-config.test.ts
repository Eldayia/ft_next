import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';

const expression=`import {pool} from './src/server/db.ts'; console.log(pool.options.database); await pool.end();`;

function loadWith(value?:string){
  const env={...process.env};
  if(value===undefined)delete env.NEXT_TEST_DATABASE;
  else env.NEXT_TEST_DATABASE=value;
  return spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',expression],{
    cwd:process.cwd(),env,encoding:'utf8',timeout:10000,
  });
}

test('configuration DB : NEXT_TEST_DATABASE invalide est toujours refusé sans connexion',()=>{
  for(const value of ['', '   ', 'next', 'ft_next_test_abc', 'ft_next_test_0123456789abcdef01234567;DROP DATABASE next']){
    const result=loadWith(value);
    assert.notEqual(result.status,0,`valeur acceptée à tort: ${JSON.stringify(value)}`);
    assert.match(result.stderr,/NEXT_TEST_DATABASE doit être un nom aléatoire/);
  }
});

test('configuration DB : nom de test strict accepté sans connexion et défaut inchangé',()=>{
  const database='ft_next_test_'+randomBytes(12).toString('hex');
  const isolated=loadWith(database);
  assert.equal(isolated.status,0,isolated.stderr);
  assert.equal(isolated.stdout.trim(),database);
  const standard=loadWith();
  assert.equal(standard.status,0,standard.stderr);
  assert.equal(standard.stdout.trim(),'next');
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {HEADER42_LINES,HEADER42_WIDTH,hasHeader42,header42,insertion42,refreshHeader42} from '../src/ui/code-editor/header42';

const input={file:'ft_putnbr.c',login:'ada',email:'ada@student.42.fr',created:new Date(2024,0,5,9,8,7),updated:new Date(2024,0,5,9,8,7)};

test('l’en-tête 42 fait 11 lignes de 80 colonnes',()=>{
  const lines=header42(input).split('\n');
  assert.equal(lines.length,HEADER42_LINES);
  for(const line of lines){assert.equal(line.length,HEADER42_WIDTH,line);assert.ok(line.startsWith('/*')&&line.endsWith('*/'),line);}
  assert.match(lines[3],/^\/\*   ft_putnbr\.c +:\+:      :\+:    :\+:   \*\/$/);
  assert.match(lines[5],/^\/\*   By: ada <ada@student\.42\.fr> +\+#\+  \+:\+       \+#\+ +\*\/$/);
  assert.match(lines[7],/Created: 2024\/01\/05 09:08:07 by ada/);
  assert.match(lines[8],/Updated: 2024\/01\/05 09:08:07 by ada/);
});

test('valeurs de repli et troncature sans casser la largeur',()=>{
  const lines=header42({...input,file:'x'.repeat(200),login:'',email:'',created:input.created,updated:input.updated}).split('\n');
  assert.ok(lines.every(line=>line.length===HEADER42_WIDTH));
  assert.match(lines[5],/By: marvin <marvin@42\.fr>/);
  const long=header42({...input,login:'l'.repeat(64),email:'e'.repeat(64)}).split('\n');
  assert.ok(long.every(line=>line.length===HEADER42_WIDTH));
});

test('détection et mise à jour de la seule ligne Updated',()=>{
  const code=insertion42(input)+'int main(void)\n{\n}\n';
  assert.equal(hasHeader42(code),true);
  assert.equal(hasHeader42('int main(void){}\n'),false);
  assert.equal(hasHeader42(code.replace('/*   Updated','/*   Modifie')),false);
  assert.equal(refreshHeader42('int x;\n',new Date(),'ada'),null);
  const change=refreshHeader42(code,new Date(2025,5,6,7,8,9),'ada')!;
  const next=code.slice(0,change.from)+change.insert+code.slice(change.to);
  const before=code.split('\n'),after=next.split('\n');
  assert.equal(after.length,before.length);
  after.forEach((line,i)=>{if(i===8)assert.match(line,/Updated: 2025\/06\/06 07:08:09 by ada/);else assert.equal(line,before[i]);});
  assert.equal(hasHeader42(next),true);
});

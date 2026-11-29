import assert from 'node:assert/strict';
import {test} from 'node:test';
import {shellCommand} from '../src/ui/ide';

test('commande copiée : POSIX avec && et apostrophes protégées',()=>{
  assert.equal(shellCommand('nvim','/home/a/ft','/home/a/ft/x.c'),"cd '/home/a/ft' && nvim '/home/a/ft/x.c'");
  assert.equal(shellCommand('vim',"/home/o'brien",'/home/o\'brien/x.c'),`cd '/home/o'\\''brien' && vim '/home/o'\\''brien/x.c'`);
  assert.equal(shellCommand('folder','/d','/d/x.c'),"cd '/d'");
});

test('commande copiée sous Windows : forme PowerShell sans &&',()=>{
  const out=shellCommand('nvim','C:\\Users\\a\\ft_next_rendu\\x','C:\\Users\\a\\ft_next_rendu\\x\\ft.c');
  assert.equal(out,"Set-Location -LiteralPath 'C:\\Users\\a\\ft_next_rendu\\x'; nvim 'C:\\Users\\a\\ft_next_rendu\\x\\ft.c'");
  assert.ok(!out.includes('&&'));
  assert.equal(shellCommand('vim',"C:\\o'b",'C:\\o\'b\\f.c'),"Set-Location -LiteralPath 'C:\\o''b'; vim 'C:\\o''b\\f.c'");
});

import {test} from 'node:test';import assert from 'node:assert/strict';
import {runCode} from '../src/server/runner.js';import {exerciseById} from '../content/exercises.js';
test('runner isolé : réussite, sortie erronée, erreur de compilation, timeout, fonction interdite',async()=>{
 const e=exerciseById('ft_putchar');assert.equal((await runCode(e,e.solution)).correct,true);
 assert.equal((await runCode(e,'void ft_putchar(char c){(void)c;}')).category,'wrong_output');
 assert.equal((await runCode(e,'void ft_putchar(char c){ erreur }')).category,'compile_error');
 assert.equal((await runCode(e,'void ft_putchar(char c){(void)c;while(1){}}')).category,'timeout');
 assert.equal((await runCode(e,'#include <stdlib.h>\nvoid ft_putchar(char c){(void)c;exit(0);}')).category,'forbidden_function');
});

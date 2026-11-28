import assert from 'node:assert/strict';
import {test} from 'node:test';
import {editorFeatures,minimalChange} from '../src/ui/code-editor/policy';
import {DEFAULT_EDITOR_PREFS} from '../src/ui/editor-prefs';

const on={...DEFAULT_EDITOR_PREFS,autoClose:true,autocomplete:true,keymap:'vim' as const};

test('aides de saisie selon le mode',()=>{
  for(const mode of ['free','timed_normal'] as const){
    const f=editorFeatures(mode,on);
    assert.deepEqual([f.closeBrackets,f.autocomplete,f.keymap],[true,true,'vim'],mode);
  }
  for(const mode of ['timed_hard','simulation'] as const){
    const f=editorFeatures(mode,on);
    assert.deepEqual([f.closeBrackets,f.autocomplete,f.keymap],[false,false,'vim'],mode);
  }
  const off=editorFeatures('free',{...on,autoClose:false,autocomplete:false});
  assert.deepEqual([off.closeBrackets,off.autocomplete],[false,false]);
  assert.equal(editorFeatures('free',DEFAULT_EDITOR_PREFS).autocomplete,false);
});

const apply=(a:string,b:string)=>{const c=minimalChange(a,b);return c?a.slice(0,c.from)+c.insert+a.slice(c.to):a;};

test('minimalChange remplace seulement la partie différente',()=>{
  assert.equal(minimalChange('abc','abc'),null);
  assert.deepEqual(minimalChange('hello world','hello brave world'),{from:6,to:6,insert:'brave '});
  assert.deepEqual(minimalChange('abcdef','abef'),{from:2,to:4,insert:''});
  assert.deepEqual(minimalChange('','x'),{from:0,to:0,insert:'x'});
  assert.deepEqual(minimalChange('aaa','aa'),{from:2,to:3,insert:''});
  for(const [a,b] of [['','abc'],['abc',''],['a\nb\nc','a\nB\nc'],['xyx','xyxyx'],['😀a','😁a'],['a😀','a😁'],['😀','😁']])
    assert.equal(apply(a,b),b,JSON.stringify([a,b]));
});

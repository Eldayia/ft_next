import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DEFAULT_EDITOR_PREFS,EDITOR_KEY,FONT_SIZE_MAX,FONT_SIZE_MIN,fontStack,parseEditorPrefs} from '../src/ui/editor-prefs';

test('valeurs par défaut sur données absentes ou illisibles',()=>{
  assert.equal(EDITOR_KEY,'ft-next:editor');
  for(const raw of [null,undefined,'','{','[]','3','"x"'])assert.deepEqual(parseEditorPrefs(raw),DEFAULT_EDITOR_PREFS,String(raw));
  assert.equal(DEFAULT_EDITOR_PREFS.autocomplete,false);
  assert.equal(DEFAULT_EDITOR_PREFS.autoClose,true);
  assert.equal(DEFAULT_EDITOR_PREFS.keymap,'standard');
});

test('chaque champ est validé indépendamment',()=>{
  const prefs=parseEditorPrefs(JSON.stringify({keymap:'emacs',fontSize:99,fontFamily:'comic',wrap:'oui',autoClose:false,autocomplete:true,login:'  ada\n',email:'a@b.fr',externalEditor:'../x',autoOpenIde:true}));
  assert.equal(prefs.keymap,'emacs');
  assert.equal(prefs.fontSize,FONT_SIZE_MAX);
  assert.equal(prefs.fontFamily,'system');
  assert.equal(prefs.wrap,false);
  assert.equal(prefs.autoClose,false);
  assert.equal(prefs.autocomplete,true);
  assert.equal(prefs.login,'ada');
  assert.equal(prefs.email,'a@b.fr');
  assert.equal(prefs.externalEditor,'');
  assert.equal(prefs.autoOpenIde,true);
  assert.equal(parseEditorPrefs('{"fontSize":1}').fontSize,FONT_SIZE_MIN);
  assert.equal(parseEditorPrefs('{"fontSize":"16"}').fontSize,DEFAULT_EDITOR_PREFS.fontSize);
  assert.equal(parseEditorPrefs('{"keymap":"nano"}').keymap,'standard');
  assert.equal(parseEditorPrefs(JSON.stringify({login:'x'.repeat(500)})).login.length,64);
  assert.equal(parseEditorPrefs('{"externalEditor":"vscode"}').externalEditor,'vscode');
});

test('la police est choisie dans une liste fermée',()=>{
  assert.match(fontStack('system'),/monospace$/);
  assert.match(fontStack('liberation'),/Liberation Mono/);
});

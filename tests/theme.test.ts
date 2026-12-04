import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {test} from 'node:test';
import {DEFAULT_THEME,THEMES,THEME_KEY,isThemeId,parseThemeChoice,resolveTheme} from '../src/ui/theme';

const themesCss=readFileSync(new URL('../src/ui/themes.css',import.meta.url),'utf8');
const styleCss=readFileSync(new URL('../src/ui/style.css',import.meta.url),'utf8');
const initJs=readFileSync(new URL('../public/theme-init.js',import.meta.url),'utf8');
const indexHtml=readFileSync(new URL('../index.html',import.meta.url),'utf8');

function blocks(){
  const result=new Map<string,Record<string,string>>();
  for(const match of themesCss.matchAll(/(?::root,)?:root\[data-theme='([a-z-]+)'\]\{([^}]*)\}/g)){
    const tokens:Record<string,string>={};
    for(const declaration of match[2].split(';').filter(Boolean)){
      const [name,...value]=declaration.split(':');
      tokens[name.trim().replace(/^--/,'')]=value.join(':').trim();
    }
    result.set(match[1],tokens);
  }
  return result;
}
const SYNTAX=['keyword','type','string','number','comment','function','preproc','operator'].map(name=>`syntax-${name}`);
const channel=(value:number)=>{const c=value/255;return c<=.03928?c/12.92:((c+.055)/1.055)**2.4;};
const rgb=(hex:string)=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
const luminance=(hex:string)=>{const [r,g,b]=rgb(hex).map(channel);return .2126*r+.7152*g+.0722*b;};
function contrast(a:string,b:string){const [hi,lo]=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (hi+.05)/(lo+.05);}
const mix=(a:string,b:string,share:number)=>'#'+rgb(a).map((v,i)=>Math.round(v*share+rgb(b)[i]*(1-share)).toString(16).padStart(2,'0')).join('');

test('Mocha est le thème par défaut et la valeur stockée est validée',()=>{
  assert.equal(DEFAULT_THEME,'mocha');
  assert.equal(THEME_KEY,'ft-next:theme');
  assert.equal(parseThemeChoice(null),'mocha');
  assert.equal(parseThemeChoice('<script>'),'mocha');
  assert.equal(parseThemeChoice('latte'),'latte');
  assert.equal(parseThemeChoice('system'),'system');
  assert.equal(isThemeId('system'),false);
  assert.equal(resolveTheme('system',true),'latte');
  assert.equal(resolveTheme('system',false),'mocha');
  assert.equal(resolveTheme('frappe',true),'frappe');
});

test('theme.ts, theme-init.js et themes.css déclarent les mêmes thèmes',()=>{
  const ids=THEMES.map(theme=>theme.id).sort();
  assert.deepEqual([...blocks().keys()].sort(),ids);
  const init=[...initJs.matchAll(/'([a-z-]+)':\s*\['(dark|light)',\s*'(#[0-9a-f]{6})'\]/g)];
  assert.deepEqual(init.map(match=>match[1]).sort(),ids);
  for(const theme of THEMES){
    const entry=init.find(match=>match[1]===theme.id)!;
    assert.equal(entry[2],theme.scheme,theme.id);
    assert.equal(entry[3],theme.themeColor,theme.id);
    const tokens=blocks().get(theme.id)!;
    assert.equal(tokens['color-scheme'],theme.scheme,theme.id);
    assert.equal(tokens.bg,theme.themeColor,theme.id);
    assert.deepEqual([...theme.preview],[tokens.bg,tokens.surface,tokens.accent,tokens.text],theme.id);
  }
  assert.match(initJs,/getItem\('ft-next:theme'\)/);
  assert.match(initJs,/'mocha'/);
});

test('le HTML charge le script de thème sans code inline ni module',()=>{
  assert.match(indexHtml,/<script src="\/theme-init\.js"><\/script>/);
  assert.match(indexHtml,/name="theme-color" content="#1e1e2e"/);
  assert.ok(indexHtml.indexOf('theme-init.js')<indexHtml.indexOf('type="module"'));
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/.test(indexHtml),false);
});

test('chaque thème définit tous les jetons sémantiques',()=>{
  const reference=Object.keys(blocks().get('mocha')!).sort();
  assert.ok(reference.length>=25);
  for(const [id,tokens] of blocks())assert.deepEqual(Object.keys(tokens).sort(),reference,id);
});

test('contrastes lisibles dans chaque thème',()=>{
  const failures:string[]=[];
  for(const [id,t] of blocks()){
    const check=(label:string,fg:string,bg:string,min:number)=>{
      assert.match(fg,/^#[0-9a-f]{6}$/,`${id} ${label}`);
      if(contrast(fg,bg)<min)failures.push(`${id} ${label} ${fg}/${bg} = ${contrast(fg,bg).toFixed(2)} < ${min}`);
    };
    check('text/bg',t.text,t.bg,7);
    for(const surface of ['bg-soft','surface'])check(`text/${surface}`,t.text,t[surface],6.5);
    for(const surface of ['bg','bg-soft','surface'])check(`muted/${surface}`,t.muted,t[surface],4.5);
    check('text/raised',t.text,t.raised,4.5);
    check('text-soft/raised',t['text-soft'],t.raised,4.5);
    for(const surface of ['bg','bg-soft','surface'])check(`subtle/${surface}`,t.subtle,t[surface],4.3);
    check('subtle/bg-inset',t.subtle,t['bg-inset'],4.5);
    check('subtle/raised',t.subtle,t.raised,4.5);
    check('faint/bg',t.faint,t.bg,4.5);
    check('faint/bg-inset',t.faint,t['bg-inset'],4.5);
    for(const name of ['accent-text','success-text','danger-text','warning-text'])
      for(const surface of ['bg','surface'])check(`${name}/${surface}`,t[name],t[surface],4.5);
    check('accent-text/accent-soft',t['accent-text'],mix(t.accent,t.bg,.14),4.5);
    check('on-accent/accent',t['on-accent'],t.accent,4.5);
    check('text-soft/bg-inset',t['text-soft'],t['bg-inset'],4.5);
    check('code-accent/bg-inset',t['code-accent'],t['bg-inset'],4.5);
    check('code-error/bg-inset',t['code-error'],t['bg-inset'],4.5);
    for(const name of SYNTAX)check(`${name}/bg-inset`,t[name],t['bg-inset'],4.5);
  }
  assert.deepEqual(failures,[]);
});

test('la rampe de gris text-soft/muted/subtle/faint reste distincte dans chaque thème',()=>{
  for(const [id,t] of blocks()){
    const greys=[t['text-soft'],t.muted,t.subtle,t.faint];
    assert.equal(new Set(greys).size,greys.length,id);
  }
});

test('style.css ne contient aucune couleur en dur',()=>{
  assert.deepEqual(styleCss.match(/#[0-9a-fA-F]{3,8}\b(?![-\w])/g)??[],[]);
  assert.equal(/\brgba?\(/.test(styleCss),false);
  assert.equal(/color-scheme/.test(styleCss),false);
});

test('chaque thème définit les jetons de syntaxe en hexadécimal',()=>{
  for(const [id,tokens] of blocks())for(const name of SYNTAX)assert.match(tokens[name]??'',/^#[0-9a-f]{6}$/,`${id} ${name}`);
});

test('les modules de l’éditeur n’utilisent aucune couleur littérale',()=>{
  const dir=new URL('../src/ui/code-editor/',import.meta.url);
  const files=readdirSync(dir).filter(name=>name.endsWith('.ts'));
  assert.ok(files.includes('theme.ts'));
  for(const name of files){
    const source=readFileSync(new URL(name,dir),'utf8');
    assert.deepEqual(source.match(/#[0-9a-fA-F]{3,8}\b(?![-\w])/g)??[],[],name);
    assert.equal(/\brgba?\(|\bhsla?\(/.test(source),false,name);
  }
  assert.match(readFileSync(new URL('theme.ts',dir),'utf8'),/var\(--syntax-keyword\)/);
});

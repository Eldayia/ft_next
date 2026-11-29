import {Prec} from '@codemirror/state';
import type {EditorView} from '@codemirror/view';
import {Vim,vim} from '@replit/codemirror-vim';

type Actions={onSave:()=>void;onRun:()=>void};
const views=new WeakMap<EditorView,()=>Actions>();

// :w envoie le brouillon, :make lance « Compiler et tester » (comme un Makefile).
Vim.defineEx('write','w',cm=>{views.get(cm.cm6)?.().onSave();});
Vim.defineEx('make','mak',cm=>{views.get(cm.cm6)?.().onRun();});

export function vimExtension(view:EditorView,actions:()=>Actions){
  views.set(view,actions);
  return Prec.high(vim({status:true}));
}

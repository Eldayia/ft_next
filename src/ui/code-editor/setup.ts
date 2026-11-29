import {autocompletion,closeBrackets,closeBracketsKeymap,completeAnyWord,completionKeymap,type CompletionContext} from '@codemirror/autocomplete';
import {defaultKeymap,history,historyKeymap,indentLess,insertTab} from '@codemirror/commands';
import {cpp} from '@codemirror/lang-cpp';
import {bracketMatching,foldGutter,foldKeymap,indentOnInput,indentUnit} from '@codemirror/language';
import {search,searchKeymap} from '@codemirror/search';
import {Annotation,Compartment,EditorState,Prec,Transaction,type Extension} from '@codemirror/state';
import {EditorView,drawSelection,highlightActiveLineGutter,keymap,lineNumbers} from '@codemirror/view';
import type {Keymap} from '../editor-prefs';
import {hasHeader42,insertion42,refreshHeader42} from './header42';
import {minimalChange} from './policy';
import {editorHighlight,editorTheme} from './theme';

export type EditorConfig={
  dark:boolean;
  keymap:Keymap;
  closeBrackets:boolean;
  autocomplete:boolean;
  wrap:boolean;
  // Plus de saisie : compilation en cours ou fichier fait foi ailleurs. Le focus et la sélection restent disponibles.
  readOnly:boolean;
  finished:boolean;
  words:readonly string[];
  label:string;
};
export type EditorHandlers={
  onChange:(code:string)=>void;
  onRun:()=>void;
  onSave:()=>void;
  locked:()=>boolean;
  header:()=>{file:string;login:string;email:string};
};
export type EditorController={
  setRemote:(code:string)=>void;
  configure:(config:EditorConfig)=>void;
  insertHeader:()=>void;
  focus:()=>void;
  remeasure:()=>void;
  destroy:()=>void;
};

const remote=Annotation.define<boolean>();

const KEYWORDS=['auto','break','case','char','const','continue','default','do','double','else','enum','extern','float','for','goto','if','inline','int','long','register','restrict','return','short','signed','sizeof','static','struct','switch','typedef','union','unsigned','void','volatile','while','size_t','NULL','#include','#define'];

function cSource(words:readonly string[]){
  const options=[
    ...KEYWORDS.map(label=>({label,type:'keyword'})),
    ...words.map(label=>({label,type:'function'})),
  ];
  return (context:CompletionContext)=>{
    const match=context.matchBefore(/#?\w+/);
    if(!match||(match.from===match.to&&!context.explicit))return null;
    return {from:match.from,options,validFor:/^#?\w*$/};
  };
}

const access=(config:EditorConfig):Extension=>[
  EditorState.readOnly.of(config.readOnly),
  EditorView.editable.of(!config.finished),
  EditorView.contentAttributes.of({
    'aria-label':config.label,'aria-multiline':'true',spellcheck:'false',autocapitalize:'off',autocorrect:'off',
    ...(config.readOnly||config.finished?{'aria-readonly':'true'}:{}),
  }),
];
const assist=(config:EditorConfig):Extension=>[
  config.closeBrackets?[closeBrackets(),keymap.of(closeBracketsKeymap)]:[],
  config.autocomplete?[autocompletion({override:[cSource(config.words),completeAnyWord],icons:false}),keymap.of(completionKeymap)]:[],
];

export function createEditor(parent:HTMLElement,options:{doc:string;config:EditorConfig;handlers:()=>EditorHandlers}):EditorController{
  const handlers=options.handlers;
  const themeC=new Compartment(),accessC=new Compartment(),wrapC=new Compartment(),assistC=new Compartment(),keymapC=new Compartment();
  let view:EditorView;
  let current=options.config;
  let keymapToken=0,destroyed=false;

  const insertHeader=()=>{
    const {state}=view;
    if(state.readOnly||!state.facet(EditorView.editable))return;
    const {file,login,email}=handlers().header(),doc=state.doc.toString(),now=new Date();
    const change=hasHeader42(doc)?refreshHeader42(doc,now,login):{from:0,to:0,insert:insertion42({file,login,email,created:now,updated:now})};
    if(change)view.dispatch({changes:change,userEvent:'input'});
  };

  const extensions:Extension[]=[
    Prec.highest(keymap.of([
      {key:'Mod-Enter',run:()=>{handlers().onRun();return true;}},
      {key:'Ctrl-Alt-h',run:()=>{insertHeader();return true;}},
    ])),
    lineNumbers(),highlightActiveLineGutter(),foldGutter(),drawSelection(),history(),
    indentUnit.of('\t'),EditorState.tabSize.of(4),EditorState.allowMultipleSelections.of(true),
    indentOnInput(),bracketMatching(),search({top:true}),cpp(),
    keymap.of([
      {key:'Tab',run:view=>!view.state.readOnly&&insertTab(view),shift:indentLess},
      ...defaultKeymap,...historyKeymap,...searchKeymap,...foldKeymap,
    ]),
    EditorState.transactionFilter.of(tr=>tr.docChanged&&!tr.annotation(remote)&&(handlers().locked()||tr.startState.readOnly)?[]:tr),
    EditorView.updateListener.of(update=>{
      if(update.docChanged&&!update.transactions.some(tr=>tr.annotation(remote)))handlers().onChange(update.state.doc.toString());
    }),
    editorHighlight,
    themeC.of(editorTheme(current.dark)),
    accessC.of(access(current)),
    wrapC.of(current.wrap?EditorView.lineWrapping:[]),
    assistC.of(assist(current)),
    keymapC.of([]),
  ];
  view=new EditorView({parent,state:EditorState.create({doc:options.doc,extensions})});

  async function applyKeymap(kind:Keymap){
    const token=++keymapToken;
    let extension:Extension=[];
    try{
      if(kind==='vim')extension=(await import('./vim')).vimExtension(view,()=>({onSave:()=>handlers().onSave(),onRun:()=>handlers().onRun()}));
      else if(kind==='emacs')extension=(await import('./emacs')).emacsExtension();
    }catch{extension=[];}
    if(destroyed||token!==keymapToken)return;
    view.dispatch({effects:keymapC.reconfigure(extension)});
  }
  if(current.keymap!=='standard')void applyKeymap(current.keymap);

  return {
    setRemote(code){
      const change=minimalChange(view.state.doc.toString(),code);
      if(change)view.dispatch({changes:change,annotations:[remote.of(true),Transaction.addToHistory.of(false)]});
    },
    configure(next){
      const previous=current;
      current=next;
      const effects=[];
      if(next.dark!==previous.dark)effects.push(themeC.reconfigure(editorTheme(next.dark)));
      if(next.readOnly!==previous.readOnly||next.finished!==previous.finished||next.label!==previous.label)effects.push(accessC.reconfigure(access(next)));
      if(next.wrap!==previous.wrap)effects.push(wrapC.reconfigure(next.wrap?EditorView.lineWrapping:[]));
      if(next.closeBrackets!==previous.closeBrackets||next.autocomplete!==previous.autocomplete||next.words!==previous.words&&next.words.join()!==previous.words.join())effects.push(assistC.reconfigure(assist(next)));
      if(effects.length)view.dispatch({effects});
      if(next.keymap!==previous.keymap)void applyKeymap(next.keymap);
    },
    insertHeader,
    focus:()=>view.focus(),
    remeasure:()=>view.requestMeasure(),
    destroy(){destroyed=true;view.destroy();},
  };
}

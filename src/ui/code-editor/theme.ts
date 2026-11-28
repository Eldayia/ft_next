import {HighlightStyle,syntaxHighlighting} from '@codemirror/language';
import {EditorView} from '@codemirror/view';
import {tags as t} from '@lezer/highlight';

// Aucune couleur littérale : tout vient des jetons de themes.css, donc le changement de thème n'a rien à reconstruire.
export const editorTheme=(dark:boolean)=>EditorView.theme({
  '&':{color:'var(--text)',backgroundColor:'var(--bg-inset)',fontSize:'var(--editor-size,14px)',height:'100%'},
  '&.cm-focused':{outline:'2px solid var(--accent)',outlineOffset:'-2px'},
  '.cm-scroller':{fontFamily:'var(--editor-font,monospace)',lineHeight:'1.7',overflow:'auto'},
  '.cm-content':{caretColor:'var(--caret)',padding:'16px 0'},
  '.cm-line':{padding:'0 15px'},
  '.cm-cursor, .cm-dropCursor':{borderLeftColor:'var(--caret)'},
  '.cm-fat-cursor':{background:'var(--caret)',color:'var(--bg-inset)'},
  '&:not(.cm-focused) .cm-fat-cursor':{background:'none',outline:'1px solid var(--caret)',color:'inherit'},
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':{background:'var(--selection)'},
  '.cm-activeLine':{backgroundColor:'transparent'},
  '.cm-gutters':{backgroundColor:'var(--bg-inset)',color:'var(--faint)',border:'none'},
  '.cm-lineNumbers .cm-gutterElement':{padding:'0 12px 0 14px',minWidth:'40px'},
  '.cm-activeLineGutter':{backgroundColor:'transparent',color:'var(--text-soft)'},
  '.cm-foldGutter .cm-gutterElement':{cursor:'pointer'},
  '.cm-foldPlaceholder':{backgroundColor:'var(--raised)',border:'1px solid var(--border-strong)',color:'var(--text-soft)'},
  '&.cm-focused .cm-matchingBracket':{backgroundColor:'var(--accent-soft)',outline:'1px solid var(--accent-border)'},
  '&.cm-focused .cm-nonmatchingBracket':{backgroundColor:'var(--danger-soft)',outline:'1px solid var(--danger-border)'},
  '.cm-searchMatch':{backgroundColor:'var(--accent-soft)',outline:'1px solid var(--accent-border)'},
  '.cm-searchMatch.cm-searchMatch-selected':{backgroundColor:'var(--raised-hover)'},
  '.cm-panels':{backgroundColor:'var(--bg-soft)',color:'var(--text)',fontFamily:'inherit'},
  '.cm-panels.cm-panels-bottom':{borderTop:'1px solid var(--border)'},
  '.cm-panels.cm-panels-top':{borderBottom:'1px solid var(--border)'},
  '.cm-panel input, .cm-panel button':{fontSize:'12px'},
  '.cm-panel.cm-search label':{fontSize:'12px'},
  '.cm-tooltip':{backgroundColor:'var(--raised)',border:'1px solid var(--border-strong)',color:'var(--text)'},
  '.cm-tooltip-autocomplete > ul':{fontFamily:'var(--editor-font,monospace)'},
  '.cm-tooltip-autocomplete ul li[aria-selected]':{backgroundColor:'var(--accent-soft)',color:'var(--text)'},
  '.cm-completionDetail':{color:'var(--muted)'},
},{dark});

export const editorHighlight=syntaxHighlighting(HighlightStyle.define([
  {tag:[t.keyword,t.controlKeyword,t.operatorKeyword,t.modifier,t.definitionKeyword,t.bool,t.null],color:'var(--syntax-keyword)'},
  {tag:[t.typeName,t.standard(t.typeName),t.className,t.namespace],color:'var(--syntax-type)'},
  {tag:[t.string,t.special(t.string),t.character],color:'var(--syntax-string)'},
  {tag:[t.number,t.integer,t.float],color:'var(--syntax-number)'},
  {tag:[t.comment,t.lineComment,t.blockComment],color:'var(--syntax-comment)',fontStyle:'italic'},
  {tag:[t.function(t.variableName),t.function(t.propertyName),t.definition(t.function(t.variableName))],color:'var(--syntax-function)'},
  {tag:[t.processingInstruction,t.meta,t.macroName],color:'var(--syntax-preproc)'},
  {tag:[t.operator,t.compareOperator,t.logicOperator,t.arithmeticOperator,t.bitwiseOperator,t.updateOperator,t.derefOperator],color:'var(--syntax-operator)'},
]));

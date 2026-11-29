import {Prec} from '@codemirror/state';
import {emacs} from '@replit/codemirror-emacs';

export const emacsExtension=()=>Prec.high(emacs());

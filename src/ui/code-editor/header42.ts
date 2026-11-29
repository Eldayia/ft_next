export type Header42Input={file:string;login:string;email:string;created:Date;updated:Date};

export const HEADER42_WIDTH=80;
export const HEADER42_LINES=11;

// Motif de droite de chaque ligne et nombre d'espaces avant le « */ » final.
const ART:readonly (readonly [string,number])[]=[
  [':::      ::::::::',3],
  [':+:      :+:    :+:',3],
  ['+:+ +:+         +:+',5],
  ['+#+  +:+       +#+',8],
  ['+#+#+#+#+#+   +#+',11],
  ['#+#    #+#',13],
  ['###   ########.fr',7],
];
const BORDER='/* '+'*'.repeat(HEADER42_WIDTH-6)+' */';
const BLANK='/*'+' '.repeat(HEADER42_WIDTH-4)+'*/';

const two=(value:number)=>String(value).padStart(2,'0');
export const stamp42=(date:Date)=>
  `${date.getFullYear()}/${two(date.getMonth()+1)}/${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;

function row(index:number,text:string){
  const [art,tail]=ART[index];
  const left=HEADER42_WIDTH-4-tail-art.length;
  return '/*'+(text?'   '+text:'').padEnd(left).slice(0,left)+art+' '.repeat(tail)+'*/';
}
const artOnly=(index:number)=>row(index,'');
const updatedRow=(date:Date,login:string)=>row(6,`Updated: ${stamp42(date)} by ${login||'marvin'}`);

// Bloc de 11 lignes de 80 colonnes, sans saut de ligne final.
export function header42({file,login,email,created,updated}:Header42Input):string{
  const by=login||'marvin';
  return [
    BORDER,
    BLANK,
    artOnly(0),
    row(1,file),
    artOnly(2),
    row(3,`By: ${by} <${email||'marvin@42.fr'}>`),
    artOnly(4),
    row(5,`Created: ${stamp42(created)} by ${by}`),
    updatedRow(updated,by),
    BLANK,
    BORDER,
  ].join('\n');
}

export function hasHeader42(code:string):boolean{
  const lines=code.split('\n',HEADER42_LINES);
  return lines.length===HEADER42_LINES
    &&lines.every(line=>line.length===HEADER42_WIDTH&&line.startsWith('/*')&&line.endsWith('*/'))
    &&lines[0]===BORDER&&lines[10]===BORDER&&lines[8].startsWith('/*   Updated: ');
}

// Texte à poser au début du fichier : le bloc suivi d'une ligne vide.
export const insertion42=(input:Header42Input)=>header42(input)+'\n\n';

// En-tête déjà présent : seule la ligne « Updated: » change. Retourne null sans en-tête.
export function refreshHeader42(code:string,updated:Date,login:string):{from:number;to:number;insert:string}|null{
  if(!hasHeader42(code))return null;
  const lines=code.split('\n');
  const from=lines.slice(0,8).reduce((total,line)=>total+line.length+1,0);
  return {from,to:from+HEADER42_WIDTH,insert:updatedRow(updated,login)};
}

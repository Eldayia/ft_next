import {classify} from '../core/engine.js';
import type {ErrorType,Exercise,TestCase} from '../core/types.js';

export const MAX_STDIN_BYTES=65536;
const LINK_FLAG=/^(?:-lm|-Wl,--wrap=(?:malloc|free|read|calloc|realloc))$/;
const DEFINE_NAME=/^[A-Z_][A-Z0-9_]{0,31}$/;
const DEFINE_VALUE=/^[A-Za-z0-9_]{1,32}$/;
const ALWAYS_ALLOWED=['__stack_chk_fail','__stack_chk_guard','_GLOBAL_OFFSET_TABLE_'];

/** Symboles glibc/musl équivalents d'une fonction autorisée (le contrôle nm voit le symbole réel, pas le nom C). */
const ctype=['__ctype_b_loc','__ctype_tolower_loc','__ctype_toupper_loc'];
const scanLike=(n:string)=>[`__isoc99_${n}`,`__isoc23_${n}`];
export const SYMBOL_ALIASES:Readonly<Record<string,readonly string[]>>={
 errno:['__errno_location'],
 fscanf:scanLike('fscanf'),scanf:scanLike('scanf'),sscanf:scanLike('sscanf'),
 isalnum:ctype,isalpha:ctype,isblank:ctype,iscntrl:ctype,isdigit:ctype,isgraph:ctype,islower:ctype,isprint:ctype,ispunct:ctype,isspace:ctype,isupper:ctype,isxdigit:ctype,tolower:ctype,toupper:ctype,
 assert:['__assert_fail'],
};

export function validateRunSpec(e:Pick<Exercise,'id'|'linkFlags'|'defines'|'testCases'>){
 for(const f of e.linkFlags??[])if(!LINK_FLAG.test(f))throw new Error(`${e.id}: linkFlag non autorisé : ${f}`);
 for(const [k,v] of Object.entries(e.defines??{})){if(!DEFINE_NAME.test(k)||!DEFINE_VALUE.test(v))throw new Error(`${e.id}: define invalide : ${k}=${v}`);}
 for(const t of e.testCases){
  if(t.stdin!==undefined&&Buffer.byteLength(t.stdin)>MAX_STDIN_BYTES)throw new Error(`${e.id}/${t.name}: stdin trop volumineux`);
  if(t.exitCode!==undefined&&(!Number.isInteger(t.exitCode)||t.exitCode<0||t.exitCode>255))throw new Error(`${e.id}/${t.name}: exitCode invalide`);
 }
}
const defineArgs=(e:Pick<Exercise,'defines'>)=>Object.entries(e.defines??{}).map(([k,v])=>`-D${k}=${v}`);
/** Arguments de cc pour produire user.o (sans le nom du compilateur). */
export function compileArgs(e:Pick<Exercise,'defines'>,header:string,user:string,out:string){
 return ['-Wall','-Wextra','-Werror','-fno-builtin','-std=c11',...defineArgs(e),'-include',header,'-c',user,'-o',out];
}
/** Arguments de cc pour l'édition de liens (flags de liste blanche placés après les sources). */
export function linkArgs(e:Pick<Exercise,'defines'|'harness'|'linkFlags'>,userObject:string,harness:string,out:string){
 return ['-Wall','-Wextra','-Werror',...defineArgs(e),userObject,...(e.harness?[harness]:[]),...(e.linkFlags??[]),'-o',out];
}
const normalizeSymbol=(s:string)=>s.replace(/@.*$/,'');
export function allowedSymbols(allowed:readonly string[]){
 const set=new Set<string>([...ALWAYS_ALLOWED,...allowed]);
 for(const a of allowed)for(const s of SYMBOL_ALIASES[a]??[])set.add(s);
 return set;
}
/** Symboles indéfinis de `nm -u` qui ne sont pas autorisés. */
export function forbiddenSymbols(nmOutput:string,allowed:readonly string[]){
 const ok=allowedSymbols(allowed);
 return nmOutput.split('\n').map(l=>normalizeSymbol(l.trim().split(/\s+/).at(-1)??'')).filter(s=>s&&!ok.has(s));
}
/** Noms de la libc que user.o ne doit pas définir : le harness (ou la libc) appellerait la version de l'apprenant à la place de la vraie. */
export const LIBC_NAMES:ReadonlySet<string>=new Set(`
 read write open close dup dup2 pipe fork execve execv execvp execl execlp wait waitpid kill signal sigaction alarm sleep usleep exit _exit abort atexit
 malloc calloc realloc free memcpy memmove memset memcmp memchr memmem strlen strcpy strncpy strcat strncat strcmp strncmp strchr strrchr strstr strdup strndup strtok strspn strcspn strpbrk strerror strsignal
 printf fprintf dprintf sprintf snprintf vprintf vfprintf scanf fscanf sscanf puts fputs putchar putc fputc getc getchar fgetc fgets fopen fclose fread fwrite fflush perror getline setbuf setvbuf ungetc feof ferror
 atoi atol strtol strtoul strtoll strtoull strtod strtof abs labs rand srand qsort getenv system chdir getcwd isatty
 sqrt sqrtf pow powf fabs fabsf floor ceil sin cos tan exp log
 isalpha isdigit isalnum isspace isupper islower isprint ispunct isxdigit tolower toupper
 stdin stdout stderr errno __errno_location setjmp longjmp sigemptyset sigfillset sigaddset sigdelset sigismember sigprocmask raise
`.split(/\s+/).filter(Boolean));
/** Symboles globaux définis par user.o (`nm -g --defined-only`) dont le nom est un nom de la libc (hors fonctions propres à l'exercice). */
export function definedLibcSymbols(nmOutput:string,own:readonly string[]=[]){
 const mine=new Set(own);
 return [...new Set(nmOutput.split('\n').map(l=>l.trim().split(/\s+/)).filter(p=>p.length>=3&&/^[A-Za-z]$/.test(p[1])).map(p=>normalizeSymbol(p[2])).filter(s=>LIBC_NAMES.has(s)&&!mine.has(s)))];
}
/** Noms de fonctions déclarés par le prototype d'un exercice. */
export const prototypeNames=(prototype:string)=>[...prototype.matchAll(/([A-Za-z_]\w*)\s*\(/g)].map(m=>m[1]);
export function sortLines(s:string){
 const ends=s.endsWith('\n');return (ends?s.slice(0,-1):s).split('\n').sort().join('\n')+(ends?'\n':'');
}
export type CaseObserved={code:number;out:string;err:string};
export type CaseVerdict={category:ErrorType|null;passed:boolean;error:ErrorType|undefined};
/** Verdict d'un cas : code attendu (0 par défaut), comparaison exact/sorted-lines, politique stderr ('empty' par défaut). */
export function judgeCase(t:TestCase,r:CaseObserved):CaseVerdict{
 const sorted=t.compare==='sorted-lines';
 const category=classify('',r.code,sorted?sortLines(r.out):r.out,sorted?sortLines(t.expected):t.expected,t.hidden,t.exitCode??0);
 const policy=t.stderr??'empty';
 const stderrOk=policy==='any'||(policy==='empty'?r.err==='':r.err===policy);
 const passed=category===null&&stderrOk;
 return {category,passed,error:category??(stderrOk?undefined:'runtime_error')};
}
/** Arguments de `podman exec` pour un cas ; -i seulement si le cas fournit un stdin. */
export function caseExecArgs(name:string,t:TestCase){
 return ['exec',...(t.stdin!==undefined?['-i']:[]),name,'timeout','--signal=KILL','2','/work/program',...t.args];
}

import type {Exercise,TestCase} from '../../src/core/types.js';
import type {PublicExamSpec} from '../public-exam-bank.js';
import type {ContentPack} from './index.js';

const source='Adaptation pédagogique originale Ft_Next ; liste de sujets recoupée avec testeur_des_fous (MIT) et d’autres dépôts publics ; non officiel.';
const spec=(id:string,category:string,prerequisites:string[],importance=.35):PublicExamSpec=>({id,title:id,category,difficulty:5,prerequisites,skillId:'exam.'+id,importance});
const specs:PublicExamSpec[]=[
  spec('filter','Entrées-sorties',['malloc','strings','argv']),
  spec('n_queens','Récursivité',['argv','atoi']),
  spec('powerset','Récursivité',['argv','atoi']),
  spec('rip','Récursivité',['strings','argv']),
  spec('tsp','Récursivité',['pointers','numbers'])
];

type Case={name:string;args?:string[];stdin?:string;expected:string;hidden?:boolean;exitCode?:number;stderr?:TestCase['stderr'];compare?:TestCase['compare']};
const tc=(items:Case[]):TestCase[]=>items.map(({name,args=[],stdin,expected,hidden=false,exitCode,stderr,compare})=>({name,args,expected,hidden,...(stdin!==undefined?{stdin}:{}),...(exitCode!==undefined?{exitCode}:{}),...(stderr!==undefined?{stderr}:{}),...(compare?{compare}:{})}));
type Raw=Pick<Exercise,'id'|'statement'|'starter'|'allowedFunctions'|'testCases'|'hints'|'solution'>&{linkFlags?:string[]};
function build(raw:Raw):Exercise{
  const s=specs.find(item=>item.id===raw.id)!;
  return {...raw,prototype:'',harness:'',kind:'program',slug:raw.id,title:s.title,category:s.category,difficulty:s.difficulty,estimatedMinutes:Math.max(5,s.difficulty*6),skills:[s.skillId],prerequisites:[...s.prerequisites],expectedFiles:[raw.id+'.c'],normalTimeTarget:s.difficulty*360,hardTimeTarget:s.difficulty*210,sourceType:'original',source,license:'CC0-1.0 pour le texte, les tests et la solution Ft_Next.',examRelevance:s.importance,version:1,available:true};
}

const starter=(headers:string[])=>headers.map(h=>`#include <${h}>\n`).join('')+'\nint\tmain(int argc, char **argv)\n{\n\t(void)argc;\n\t(void)argv;\n\treturn (0);\n}\n';

// Générateurs de référence (indépendants des solutions C) pour calculer les sorties attendues.
const filterText=(input:string,pattern:string)=>input.split(pattern).join('*'.repeat(pattern.length));
const queens=(n:number):string=>{
  const out:string[]=[];const cols:number[]=[];
  const walk=(row:number)=>{
    if(row===n){out.push(cols.join(' '));return;}
    for(let c=0;c<n;c++){
      if(cols.every((p,r)=>p!==c&&Math.abs(p-c)!==row-r)){cols.push(c);walk(row+1);cols.pop();}
    }
  };
  walk(0);
  return out.map(l=>l+'\n').join('');
};
const subsets=(target:number,nums:number[]):string=>{
  const out:string[]=[];
  for(let mask=0;mask<1<<nums.length;mask++){
    const picked=nums.filter((_,i)=>mask>>i&1);
    if(picked.reduce((a,b)=>a+b,0)===target)out.push(picked.join(' ')+'\n');
  }
  return out.join('');
};
const balanced=(s:string)=>{let d=0;for(const c of s){if(c==='(')d++;else if(c===')'&&--d<0)return false;}return d===0;};
const ripOut=(input:string):string=>{
  let best=input.length+1;let found:string[]=[];
  for(let mask=0;mask<1<<input.length;mask++){
    let removed=0;let s='';
    for(let i=0;i<input.length;i++){if(mask>>i&1){s+=' ';removed++;}else s+=input[i];}
    if(removed>best||!balanced(s))continue;
    if(removed<best){best=removed;found=[];}
    found.push(s);
  }
  return found.map(l=>l+'\n').join('');
};
const tour=(points:[number,number][]):string=>{
  if(points.length<2)return '0.00\n';
  const d=(a:number,b:number)=>Math.hypot(points[a][0]-points[b][0],points[a][1]-points[b][1]);
  let best=Infinity;
  const walk=(used:number,last:number,len:number,count:number)=>{
    if(count===points.length){best=Math.min(best,len+d(last,0));return;}
    for(let i=1;i<points.length;i++)if(!(used>>i&1))walk(used|1<<i,i,len+d(last,i),count+1);
  };
  walk(1,0,0,1);
  return best.toFixed(2)+'\n';
};
const pts=(points:[number,number][])=>points.map(([x,y])=>x+' '+y+'\n').join('');
const errorMessage='Error: invalid arguments\n';

const bigInput='xyz\n'.repeat(5000);
const queensCase=(n:number,hidden=true):Case=>({name:`${n} reines`,args:[String(n)],expected:queens(n),hidden});
const subsetCase=(name:string,target:number,nums:number[],hidden=true):Case=>({name,args:[String(target),...nums.map(String)],expected:subsets(target,nums),hidden,compare:'sorted-lines'});
const ripCase=(input:string,hidden=true,name='Chaîne « '+input+' »'):Case=>({name,args:[input],expected:ripOut(input),hidden,compare:'sorted-lines'});
const tspCase=(name:string,points:[number,number][],hidden=true):Case=>({name,stdin:pts(points),expected:tour(points),hidden});

const exercises:Exercise[]=[
build({id:'filter',
 statement:`Écris un programme qui reçoit exactement un argument non vide s. Il lit toute l’entrée standard et l’affiche en remplaçant chaque occurrence de s par autant d’étoiles « * » qu’il y a de caractères dans s. Les occurrences sont cherchées de gauche à droite et ne se chevauchent pas : avec s valant « aa », l’entrée « aaa » devient « **a ». Tout le reste de l’entrée (retours à la ligne compris) est reproduit tel quel ; une entrée vide donne une sortie vide.\n\nSi le nombre d’arguments est différent de 1, ou si l’argument est vide, le programme n’affiche rien sur la sortie standard, écrit exactement « ${errorMessage.trim()} » suivi d’un retour à la ligne sur la sortie d’erreur et retourne 1. Il retourne 0 dans les autres cas. L’entrée peut dépasser la taille d’un tampon fixe : lis jusqu’à la fin de fichier.`,
 starter:starter(['stdlib.h','unistd.h']),
 allowedFunctions:['read','write','malloc','realloc','free'],
 testCases:tc([
  {name:'Une occurrence',args:['abc'],stdin:'xabcx\n',expected:'x***x\n'},
  {name:'Plusieurs occurrences sur deux lignes',args:['ab'],stdin:'abab ab\nxab\n',expected:filterText('abab ab\nxab\n','ab')},
  {name:'Sans argument',stdin:'abc\n',expected:'',exitCode:1,stderr:errorMessage},
  {name:'Aucune occurrence',args:['zz'],stdin:'bonjour\nle monde\n',expected:'bonjour\nle monde\n',hidden:true},
  {name:'Occurrences qui ne se chevauchent pas',args:['aa'],stdin:'aaa\naaaa\n',expected:'**a\n****\n',hidden:true},
  {name:'Entrée vide',args:['x'],stdin:'',expected:'',hidden:true},
  {name:'Sans retour à la ligne final',args:['o'],stdin:'foo',expected:'f**',hidden:true},
  {name:'Entrée plus grande qu’un tampon',args:['yz'],stdin:bigInput,expected:filterText(bigInput,'yz'),hidden:true},
  {name:'Argument vide',args:[''],stdin:'abc\n',expected:'',exitCode:1,stderr:errorMessage,hidden:true},
  {name:'Deux arguments',args:['a','b'],stdin:'abc\n',expected:'',exitCode:1,stderr:errorMessage,hidden:true}]),
 hints:['Lis d’abord tout stdin dans un tampon qui grandit (realloc) jusqu’à ce que read retourne 0 ; ne suppose pas que tout arrive en une seule lecture.','Une fois l’entrée en mémoire, parcours-la avec un index i : si s commence à i, écris plusieurs étoiles et avance de strlen(s), sinon laisse le caractère et avance de 1.','Pour la comparaison, vérifie d’abord qu’il reste assez d’octets (len - i ≥ longueur de s), puis compare caractère par caractère.','Les cas d’erreur se règlent au début de main : un write sur le descripteur 2 puis return (1), avant de lire quoi que ce soit.'],
 solution:String.raw`#include <stdlib.h>
#include <unistd.h>

static size_t	str_len(const char *s)
{
	size_t	len;

	len = 0;
	while (s[len])
		len++;
	return (len);
}

static int	fail(void)
{
	const char	msg[] = "Error: invalid arguments\n";
	ssize_t		ret;

	ret = write(2, msg, sizeof(msg) - 1);
	(void)ret;
	return (1);
}

static char	*read_all(size_t *len)
{
	char	*data;
	char	*bigger;
	size_t	cap;
	ssize_t	n;

	cap = 256;
	*len = 0;
	data = malloc(cap);
	if (data == NULL)
		return (NULL);
	n = read(0, data, cap);
	while (n > 0)
	{
		*len += (size_t)n;
		if (*len == cap)
		{
			cap *= 2;
			bigger = realloc(data, cap);
			if (bigger == NULL)
				return (free(data), NULL);
			data = bigger;
		}
		n = read(0, data + *len, cap - *len);
	}
	if (n < 0)
		return (free(data), NULL);
	return (data);
}

static int	starts_with(const char *data, size_t left, const char *pat, size_t plen)
{
	size_t	i;

	if (left < plen)
		return (0);
	i = 0;
	while (i < plen)
	{
		if (data[i] != pat[i])
			return (0);
		i++;
	}
	return (1);
}

static int	write_all(const char *data, size_t len)
{
	ssize_t	n;

	while (len > 0)
	{
		n = write(1, data, len);
		if (n <= 0)
			return (-1);
		data += n;
		len -= (size_t)n;
	}
	return (0);
}

int	main(int argc, char **argv)
{
	char	*data;
	size_t	len;
	size_t	plen;
	size_t	i;
	size_t	k;
	int		status;

	if (argc != 2 || argv[1][0] == '\0')
		return (fail());
	plen = str_len(argv[1]);
	data = read_all(&len);
	if (data == NULL)
		return (fail());
	i = 0;
	while (i < len)
	{
		if (starts_with(data + i, len - i, argv[1], plen))
		{
			k = 0;
			while (k < plen)
				data[i + k++] = '*';
			i += plen;
		}
		else
			i++;
	}
	status = write_all(data, len);
	free(data);
	return (status != 0);
}
`}),
build({id:'n_queens',
 statement:`Écris un programme qui reçoit un entier N en argument (1 ≤ N ≤ 12) et affiche toutes les façons de placer N reines sur un échiquier N × N sans qu’aucune n’en menace une autre (ni même ligne, ni même colonne, ni même diagonale).\n\nUne solution s’affiche sur une ligne : pour chaque rangée, de la première à la dernière, le numéro de colonne (à partir de 0) de la reine de cette rangée, séparés par un espace. Les solutions sont affichées dans l’ordre lexicographique des colonnes : celle dont la première rangée a la plus petite colonne d’abord, et ainsi de suite. Sans argument, avec plus d’un argument, ou si N n’est pas compris entre 1 et 12, le programme n’affiche rien. S’il n’y a aucune solution (N = 2 ou 3), il n’affiche rien non plus. Code de retour : 0.`,
 starter:starter(['stdio.h','stdlib.h']),
 allowedFunctions:['atoi','printf'],
 testCases:tc([
  {name:'Quatre reines',args:['4'],expected:'1 3 0 2\n2 0 3 1\n'},
  {name:'Une reine',args:['1'],expected:'0\n'},
  {name:'Aucune solution pour 3',args:['3'],expected:'',hidden:true},
  {name:'Aucune solution pour 2',args:['2'],expected:'',hidden:true},
  queensCase(5),queensCase(6),queensCase(8),
  {name:'Zéro',args:['0'],expected:'',hidden:true},
  {name:'Argument non numérique',args:['abc'],expected:'',hidden:true},
  {name:'Sans argument',expected:'',hidden:true},
  {name:'Trop grand',args:['13'],expected:'',hidden:true}]),
 hints:['Place une reine par rangée : explore(row) essaie chaque colonne de la rangée row, et ne descend à row + 1 que si la case est libre.','Garde un tableau col[row] avec la colonne de chaque reine déjà posée. Une case (row, c) est sûre si, pour toute rangée r < row, col[r] != c et |col[r] - c| != row - r.','Cas d’arrêt : row == N, tu affiches col[0..N-1]. Essayer les colonnes en ordre croissant donne directement l’ordre demandé.','Valide l’argument avant d’explorer : un seul argument, atoi donne une valeur entre 1 et 12 (atoi retourne 0 pour du texte).'],
 solution:String.raw`#include <stdio.h>
#include <stdlib.h>

static int	g_n;
static int	g_col[16];

static int	is_safe(int row, int col)
{
	int	r;

	r = 0;
	while (r < row)
	{
		if (g_col[r] == col || g_col[r] - col == r - row
			|| g_col[r] - col == row - r)
			return (0);
		r++;
	}
	return (1);
}

static void	print_solution(void)
{
	int	i;

	i = 0;
	while (i < g_n)
	{
		if (i > 0)
			printf(" ");
		printf("%d", g_col[i]);
		i++;
	}
	printf("\n");
}

static void	place(int row)
{
	int	col;

	if (row == g_n)
	{
		print_solution();
		return ;
	}
	col = 0;
	while (col < g_n)
	{
		if (is_safe(row, col))
		{
			g_col[row] = col;
			place(row + 1);
		}
		col++;
	}
}

int	main(int argc, char **argv)
{
	if (argc != 2)
		return (0);
	g_n = atoi(argv[1]);
	if (g_n < 1 || g_n > 12)
		return (0);
	place(0);
	return (0);
}
`}),
build({id:'powerset',
 statement:`Écris un programme qui reçoit en arguments un entier cible suivi de zéro ou plusieurs entiers (au plus 32, éventuellement négatifs). Il affiche chaque sous-ensemble de ces entiers dont la somme vaut la cible : un sous-ensemble par ligne, ses éléments dans l’ordre des arguments, séparés par un espace.\n\nUn sous-ensemble est défini par les positions choisies : si la même valeur apparaît deux fois dans les arguments, deux sous-ensembles distincts peuvent s’afficher la même ligne. L’ensemble vide est un sous-ensemble de somme 0 : si la cible vaut 0, une ligne vide l’accompagne. L’ordre des lignes est libre (la correction trie les lignes avant de comparer). Sans argument, le programme n’affiche rien. Code de retour : 0.`,
 starter:starter(['stdio.h','stdlib.h']),
 allowedFunctions:['atoi','printf'],
 testCases:tc([
  subsetCase('Cible 3',3,[1,2,3],false),
  subsetCase('Cible 5 avec cinq nombres',5,[1,2,3,4,5],false),
  subsetCase('Cible 0 sans nombre',0,[]),
  subsetCase('Cible 0 avec des négatifs',0,[1,-1,2,-2]),
  subsetCase('Valeurs répétées',4,[2,2,2]),
  subsetCase('Aucune solution',100,[1,2]),
  subsetCase('Cible sans nombre',5,[]),
  subsetCase('Quatorze nombres',20,[1,3,4,5,6,7,8,9,10,11,12,13,14,15]),
  {name:'Sans argument',expected:'',hidden:true,compare:'sorted-lines'}]),
 hints:['Pour chaque nombre, il y a deux choix : le prendre ou le laisser. Une fonction explore(index, somme, nombre_pris) fait les deux appels récursifs.','Garde les nombres choisis dans un tableau pick[] rempli dans l’ordre des arguments : ajouter un élément en fin de tableau suffit, il n’y a rien à défaire.','Cas d’arrêt : index == nombre d’arguments. Si somme == cible, affiche pick[0..nombre_pris-1] séparés par des espaces, puis un retour à la ligne.','Convertis les arguments avec atoi dans un tableau global avant d’explorer. Sans argument (argc < 2), sors tout de suite.'],
 solution:String.raw`#include <stdio.h>
#include <stdlib.h>

static int	g_target;
static int	g_count;
static int	g_nums[32];
static int	g_pick[32];

static void	print_pick(int picked)
{
	int	i;

	i = 0;
	while (i < picked)
	{
		if (i > 0)
			printf(" ");
		printf("%d", g_pick[i]);
		i++;
	}
	printf("\n");
}

static void	explore(int index, int sum, int picked)
{
	if (index == g_count)
	{
		if (sum == g_target)
			print_pick(picked);
		return ;
	}
	g_pick[picked] = g_nums[index];
	explore(index + 1, sum + g_nums[index], picked + 1);
	explore(index + 1, sum, picked);
}

int	main(int argc, char **argv)
{
	int	i;

	if (argc < 2 || argc > 34)
		return (0);
	g_target = atoi(argv[1]);
	g_count = argc - 2;
	i = 0;
	while (i < g_count)
	{
		g_nums[i] = atoi(argv[i + 2]);
		i++;
	}
	explore(0, 0, 0);
	return (0);
}
`}),
build({id:'rip',
 statement:`Écris un programme qui reçoit un argument composé uniquement de parenthèses « ( » et « ) » (au plus 20). Pour l’équilibrer, il faut en retirer le moins possible. Le programme affiche toutes les chaînes équilibrées obtenues en retirant ce nombre minimal de parenthèses, un résultat par ligne. Une parenthèse retirée est remplacée par une espace : la chaîne garde sa longueur et chaque position retirée donne un résultat différent.\n\nExemples : « () » est déjà équilibrée et s’affiche telle quelle ; pour « (() » il faut retirer une parenthèse, ce qui donne les deux lignes « ␣() » et « (␣) » (␣ représente l’espace). Une chaîne vide est équilibrée et donne une ligne vide. L’ordre des lignes est libre (la correction trie les lignes avant de comparer). Sans argument ou avec plus d’un argument, le programme n’affiche rien. Code de retour : 0.`,
 starter:starter(['stdio.h']),
 allowedFunctions:['puts'],
 testCases:tc([
  ripCase('()',false),
  ripCase('(()',false),
  ripCase('())(',true),
  ripCase('()())()'),
  ripCase('((()'),
  ripCase(')('),
  ripCase('',true,'Chaîne vide'),
  ripCase('((((('),
  ripCase('(()(()(()))((()'),
  {name:'Sans argument',expected:'',hidden:true,compare:'sorted-lines'}]),
 hints:['Compte d’abord le minimum à retirer : parcours la chaîne avec un compteur de « ( » ouvertes ; un « ) » sans ouverte à fermer compte comme une fermante en trop, et les ouvertes restantes à la fin sont des ouvrantes en trop.','Écris solve(s, i, solde, ouvrantes_à_retirer, fermantes_à_retirer) : pour la position i, essaie de retirer le caractère (s[i] = \' \') si c’est permis, puis essaie de le garder.','En gardant un « ( » le solde augmente ; en gardant un « ) » il diminue, et c’est interdit si le solde est nul. N’oublie pas de restaurer s[i] après l’appel récursif.','Cas d’arrêt : fin de chaîne. Affiche la chaîne avec puts seulement si le solde est 0 et que les deux nombres à retirer sont tombés à 0. Aucun doublon n’est possible : chaque résultat a ses propres espaces.'],
 solution:String.raw`#include <stdio.h>

static void	solve(char *s, int i, int balance, int rem_open, int rem_close)
{
	char	c;

	if (s[i] == '\0')
	{
		if (balance == 0 && rem_open == 0 && rem_close == 0)
			puts(s);
		return ;
	}
	c = s[i];
	if (c == '(' && rem_open > 0)
	{
		s[i] = ' ';
		solve(s, i + 1, balance, rem_open - 1, rem_close);
		s[i] = c;
	}
	if (c == ')' && rem_close > 0)
	{
		s[i] = ' ';
		solve(s, i + 1, balance, rem_open, rem_close - 1);
		s[i] = c;
	}
	if (c == '(')
		solve(s, i + 1, balance + 1, rem_open, rem_close);
	else if (c != ')')
		solve(s, i + 1, balance, rem_open, rem_close);
	else if (balance > 0)
		solve(s, i + 1, balance - 1, rem_open, rem_close);
}

int	main(int argc, char **argv)
{
	int	i;
	int	open;
	int	close;

	if (argc != 2)
		return (0);
	open = 0;
	close = 0;
	i = 0;
	while (argv[1][i])
	{
		if (argv[1][i] == '(')
			open++;
		else if (argv[1][i] == ')' && open > 0)
			open--;
		else if (argv[1][i] == ')')
			close++;
		i++;
	}
	solve(argv[1], 0, 0, open, close);
	return (0);
}
`}),
build({id:'tsp',
 statement:`Écris un programme qui lit sur l’entrée standard des villes, une par ligne, sous la forme « x y » (deux nombres réels séparés par une espace). Il y a au plus 11 villes. Le programme affiche la longueur du plus court circuit fermé qui passe une et une seule fois par chaque ville puis revient à la ville de départ, distances euclidiennes, avec exactement deux décimales (printf avec « %.2f ») et un retour à la ligne.\n\nAvec 0 ou 1 ville, la longueur est 0.00 ; avec 2 villes, c’est l’aller-retour. Le résultat ne dépend pas de la ville choisie comme départ. Le programme n’a pas d’argument et retourne 0. Il utilise sqrt : le sujet de l’examen prévoit l’option d’édition de liens -lm, que le correcteur ajoute pour toi.`,
 starter:starter(['math.h','stdio.h']),
 allowedFunctions:['scanf','printf','sqrt'],
 linkFlags:['-lm'],
 testCases:tc([
  tspCase('Rectangle 3 sur 4',[[0,0],[0,3],[4,3],[4,0]],false),
  tspCase('Triangle 3-4-5',[[0,0],[3,0],[0,4]],false),
  {name:'Aucune ville',stdin:'',expected:'0.00\n',hidden:true},
  tspCase('Une ville',[[5,5]]),
  tspCase('Deux villes',[[0,0],[3,4]]),
  tspCase('Villes listées en désordre',[[0,0],[2,2],[2,0],[0,2]]),
  tspCase('Coordonnées décimales',[[0.5,0.5],[1.5,0.5],[1.5,1.5],[0.5,1.5]]),
  tspCase('Coordonnées négatives',[[-3,-1],[2,4],[-2,5],[4,-2],[0,0]]),
  tspCase('Huit villes',[[0,0],[7,1],[3,3],[9,6],[1,8],[5,5],[8,9],[2,5]]),
  tspCase('Onze villes',[[0,0],[1,5],[2,2],[3,7],[4,1],[5,4],[6,8],[7,3],[8,6],[9,0],[10,5]])]),
 hints:['Fixe la première ville comme départ : le circuit est le même quel que soit le départ, il reste (n - 1)! ordres à essayer.','Écris search(profondeur, villes_utilisées, dernière_ville, longueur) : à chaque niveau, essaie chaque ville non visitée (un masque de bits suffit pour savoir lesquelles) et ajoute la distance depuis la dernière.','Quand toutes les villes sont visitées, ajoute le retour vers la ville 0 et garde le minimum dans une variable globale initialisée à une très grande valeur.','Lis les villes avec scanf("%lf %lf") tant qu’il retourne 2 ; coupe les branches dont la longueur partielle dépasse déjà le meilleur résultat. Traite à part moins de deux villes.'],
 solution:String.raw`#include <math.h>
#include <stdio.h>

#define MAX_CITIES 11

static double	g_x[MAX_CITIES];
static double	g_y[MAX_CITIES];
static int		g_count;
static double	g_best;

static double	dist(int a, int b)
{
	double	dx;
	double	dy;

	dx = g_x[a] - g_x[b];
	dy = g_y[a] - g_y[b];
	return (sqrt(dx * dx + dy * dy));
}

static void	search(int depth, int used, int last, double len)
{
	int	next;

	if (len >= g_best)
		return ;
	if (depth == g_count)
	{
		len += dist(last, 0);
		if (len < g_best)
			g_best = len;
		return ;
	}
	next = 1;
	while (next < g_count)
	{
		if (!(used & (1 << next)))
			search(depth + 1, used | (1 << next), next, len + dist(last, next));
		next++;
	}
}

int	main(void)
{
	g_count = 0;
	while (g_count < MAX_CITIES
		&& scanf("%lf %lf", &g_x[g_count], &g_y[g_count]) == 2)
		g_count++;
	g_best = 1e30;
	if (g_count < 2)
		g_best = 0;
	else
		search(1, 1, 0, 0);
	printf("%.2f\n", g_best);
	return (0);
}
`})
];

export const rank03Io:ContentPack={
  specs,
  exercises,
  placements:{
    filter:[{track:'rank03',level:1,pool:'current'}],
    n_queens:[{track:'rank03',level:2,pool:'current'}],
    powerset:[{track:'rank03',level:2,pool:'current'}],
    rip:[{track:'rank03',level:2,pool:'current'}],
    tsp:[{track:'rank03',level:2,pool:'current'}]
  },
  lessons:[],
  lessonSkillLinks:{
    'stdin-buffers':['exam.filter','exam.tsp'],
    backtracking:['exam.n_queens','exam.powerset','exam.rip','exam.tsp']
  }
};

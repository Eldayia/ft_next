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
type Raw=Pick<Exercise,'id'|'statement'|'prototype'|'starter'|'allowedFunctions'|'testCases'|'hints'|'solution'>&{linkFlags?:string[];harness?:string};
function build(raw:Raw):Exercise{
  const s=specs.find(item=>item.id===raw.id)!;
  return {...raw,harness:raw.harness??'',kind:'program',slug:raw.id,title:s.title,category:s.category,difficulty:s.difficulty,estimatedMinutes:Math.max(5,s.difficulty*6),skills:[s.skillId],prerequisites:[...s.prerequisites],expectedFiles:[raw.id+'.c'],normalTimeTarget:s.difficulty*360,hardTimeTarget:s.difficulty*210,sourceType:'original',source,license:'CC0-1.0 pour le texte, les tests et la solution Ft_Next.',examRelevance:s.importance,version:1,available:true};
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
const pts=(points:[number,number][])=>points.map(([x,y])=>x+', '+y+'\n').join('');
const filterHarness=String.raw`#include <unistd.h>

ssize_t	__real_read(int fd, void *buf, size_t count);

ssize_t	__wrap_read(int fd, void *buf, size_t count)
{
	static const size_t	chunks[] = {1, 3, 2, 5, 1, 7, 4};
	static size_t		turn;
	size_t				want;

	want = chunks[turn++ % 7];
	if (want > count)
		want = count;
	return (__real_read(fd, buf, want));
}
`;

const bigInput='xyz\n'.repeat(5000);
const queensCase=(n:number,hidden=true):Case=>({name:`${n} reines`,args:[String(n)],expected:queens(n),hidden,compare:'sorted-lines'});
const subsetCase=(name:string,target:number,nums:number[],hidden=true):Case=>({name,args:[String(target),...nums.map(String)],expected:subsets(target,nums),hidden,compare:'sorted-lines'});
const ripCase=(input:string,hidden=true,name='Chaîne « '+input+' »'):Case=>({name,args:[input],expected:ripOut(input),hidden,compare:'sorted-lines'});
const tspCase=(name:string,points:[number,number][],hidden=true):Case=>({name,stdin:pts(points),expected:tour(points),hidden});

const exercises:Exercise[]=[
build({id:'filter',
 statement:`Écris un programme qui reçoit un et un seul argument s. Il lit l’entrée standard et la recopie sur la sortie standard en remplaçant chaque occurrence de s par autant d’étoiles « * » que s compte de caractères : l’effet est celui de la commande « sed 's/s/***/g' » (avec s littéral). Les occurrences sont cherchées de gauche à droite et ne se chevauchent pas : avec s valant « aa », l’entrée « aaa » devient « **a ». Le reste de l’entrée (retours à la ligne compris) est reproduit tel quel, y compris quand elle ne se termine pas par un retour à la ligne.\n\nExemple : « echo 'abcdefgaaaabcdefabc' | ./filter abc » affiche « ***defgaaa***def*** ».\n\nSi une erreur survient pendant read ou malloc, le programme écrit « Error: » suivi du message d’erreur sur la sortie d’erreur (perror) et retourne 1. S’il est appelé sans argument, avec un argument vide ou avec plusieurs arguments, il retourne 1 (le sujet n’impose aucun texte). L’entrée n’a pas de taille maximale connue et read peut rendre moins d’octets que demandé : une occurrence de s peut donc être coupée entre deux lectures, ce que le correcteur provoque volontairement en limitant chaque read à quelques octets.`,
 prototype:'int main(int argc, char **argv);',
 starter:starter(['stdlib.h','string.h','stdio.h','unistd.h']),
 allowedFunctions:['read','strlen','malloc','calloc','realloc','free','printf','perror'],
 linkFlags:['-Wl,--wrap=read'],harness:filterHarness,
 testCases:tc([
  {name:'Exemple du sujet',args:['abc'],stdin:'abcdefgaaaabcdefabc\n',expected:'***defgaaa***def***\n'},
  {name:'Plusieurs occurrences sur deux lignes',args:['ab'],stdin:'abab ab\nxab\n',expected:filterText('abab ab\nxab\n','ab')},
  {name:'Sans argument',stdin:'abc\n',expected:'',exitCode:1,stderr:'any'},
  {name:'Occurrence coupée entre deux lectures',args:['abc'],stdin:'xxabcxx\nabcabcabc\n'+'abc'.repeat(40)+'\n',expected:filterText('xxabcxx\nabcabcabc\n'+'abc'.repeat(40)+'\n','abc'),hidden:true},
  {name:'Aucune occurrence',args:['zz'],stdin:'bonjour\nle monde\n',expected:'bonjour\nle monde\n',hidden:true},
  {name:'Occurrences qui ne se chevauchent pas',args:['aa'],stdin:'aaa\naaaa\n',expected:'**a\n****\n',hidden:true},
  {name:'Début de motif répété',args:['aab'],stdin:'aaab aab aaaab\n',expected:filterText('aaab aab aaaab\n','aab'),hidden:true},
  {name:'Entrée vide',args:['x'],stdin:'',expected:'',hidden:true},
  {name:'Sans retour à la ligne final',args:['o'],stdin:'foo',expected:'f**',hidden:true},
  {name:'Entrée plus grande qu’un tampon',args:['yz'],stdin:bigInput,expected:filterText(bigInput,'yz'),hidden:true},
  {name:'Argument vide',args:[''],stdin:'abc\n',expected:'',exitCode:1,stderr:'any',hidden:true},
  {name:'Deux arguments',args:['a','b'],stdin:'abc\n',expected:'',exitCode:1,stderr:'any',hidden:true}]),
 hints:['Lis d’abord tout stdin dans un tampon qui grandit (realloc) jusqu’à ce que read retourne 0 ; ne suppose pas que tout arrive en une seule lecture, et ne filtre jamais chaque lecture séparément : une occurrence peut être coupée entre deux read.','Une fois l’entrée en mémoire, parcours-la avec un index i : si s commence à i, écris autant d’étoiles que strlen(s) et avance de strlen(s), sinon écris le caractère et avance de 1.','Pour la comparaison, vérifie d’abord qu’il reste assez d’octets (len - i ≥ longueur de s), puis compare caractère par caractère.','Les cas d’arguments se règlent au début de main : return (1) sans lire quoi que ce soit. En cas d’échec de read ou malloc, perror("Error") produit « Error: <message> » sur stderr.'],
 solution:String.raw`#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <unistd.h>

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

int	main(int argc, char **argv)
{
	char	*data;
	size_t	len;
	size_t	plen;
	size_t	i;
	size_t	k;

	if (argc != 2 || argv[1][0] == '\0')
		return (1);
	plen = strlen(argv[1]);
	data = read_all(&len);
	if (data == NULL)
	{
		perror("Error");
		return (1);
	}
	i = 0;
	while (i < len)
	{
		if (starts_with(data + i, len - i, argv[1], plen))
		{
			k = 0;
			while (k++ < plen)
				printf("*");
			i += plen;
		}
		else
			printf("%c", data[i++]);
	}
	free(data);
	return (0);
}
`}),
build({id:'n_queens',
 statement:`Écris un programme qui reçoit un entier N en argument et affiche toutes les solutions du problème des N reines : placer N reines sur un échiquier N × N sans qu’aucune n’en menace une autre (ni même ligne, ni même colonne, ni même diagonale). Les valeurs négatives ne sont pas testées.\n\nUne solution s’affiche sur une ligne, au format « p1 p2 p3 … » : pn est l’indice de ligne (à partir de 0) de la reine de la colonne n, les nombres sont séparés par une espace, la ligne se termine par un retour à la ligne. L’ordre des solutions n’a pas d’importance (la correction trie les lignes avant de comparer). Sans solution (N = 2 ou 3), le programme n’affiche rien.\n\nExemple : « ./n_queens 4 » affiche « 1 3 0 2 » et « 2 0 3 1 » (dans n’importe quel ordre). Code de retour : 0.`,
 prototype:'int main(int argc, char **argv);',
 starter:starter(['stdlib.h','unistd.h']),
 allowedFunctions:['atoi','fprintf','write'],
 testCases:tc([
  {name:'Quatre reines',args:['4'],expected:'1 3 0 2\n2 0 3 1\n',compare:'sorted-lines'},
  {name:'Une reine',args:['1'],expected:'0\n',compare:'sorted-lines'},
  {name:'Aucune solution pour 3',args:['3'],expected:'',hidden:true},
  {name:'Aucune solution pour 2',args:['2'],expected:'',hidden:true},
  queensCase(5),queensCase(6),queensCase(7),queensCase(8),queensCase(10)]),
 hints:['Place une reine par colonne : explore(col) essaie chaque ligne de la colonne col, et ne descend à col + 1 que si la case est libre.','Garde un tableau row[col] avec la ligne de chaque reine déjà posée. Une case (col, r) est sûre si, pour toute colonne c < col, row[c] != r et |row[c] - r| != col - c.','Cas d’arrêt : col == N, tu affiches row[0..N-1]. fprintf et write sont autorisés, pas printf : prépare la ligne dans un petit tampon et écris-la d’un seul write.','Convertis l’argument avec atoi une seule fois, dans main, avant d’explorer.'],
 solution:String.raw`#include <stdlib.h>
#include <unistd.h>

static int	g_n;
static int	g_row[16];

static int	is_safe(int col, int row)
{
	int	c;

	c = 0;
	while (c < col)
	{
		if (g_row[c] == row || g_row[c] - row == c - col
			|| g_row[c] - row == col - c)
			return (0);
		c++;
	}
	return (1);
}

static void	print_solution(void)
{
	char	line[64];
	ssize_t	ret;
	int		pos;
	int		i;

	pos = 0;
	i = 0;
	while (i < g_n)
	{
		if (i > 0)
			line[pos++] = ' ';
		if (g_row[i] >= 10)
			line[pos++] = (char)('0' + g_row[i] / 10);
		line[pos++] = (char)('0' + g_row[i] % 10);
		i++;
	}
	line[pos++] = '\n';
	ret = write(1, line, (size_t)pos);
	(void)ret;
}

static void	place(int col)
{
	int	row;

	if (col == g_n)
	{
		print_solution();
		return ;
	}
	row = 0;
	while (row < g_n)
	{
		if (is_safe(col, row))
		{
			g_row[col] = row;
			place(col + 1);
		}
		row++;
	}
}

int	main(int argc, char **argv)
{
	if (argc != 2)
		return (0);
	g_n = atoi(argv[1]);
	if (g_n < 1 || g_n > 16)
		return (0);
	place(0);
	return (0);
}
`}),
build({id:'powerset',
 statement:`Écris un programme qui reçoit en arguments un entier n suivi d’un ensemble d’entiers (au plus 32, éventuellement négatifs ou nuls, sans valeur répétée : les entrées invalides ne sont pas testées). Il affiche tous les sous-ensembles dont la somme des éléments vaut n : un sous-ensemble par ligne, ses éléments séparés par une espace et rangés dans l’ordre des arguments (« 1 2 » est valable si 1 précède 2 dans les arguments, jamais « 2 1 »). Un même sous-ensemble ne doit pas s’afficher deux fois.\n\nL’ordre des lignes est libre (la correction trie les lignes avant de comparer), mais pas l’ordre des éléments d’une ligne. Exemple : « ./powerset 3 1 0 2 4 5 3 » affiche, dans n’importe quel ordre, « 3 », « 0 3 », « 1 2 » et « 1 0 2 ». L’ensemble vide est un sous-ensemble de tout ensemble ; comme les sujets publics divergent sur son affichage, la cible 0 n’est pas testée. En cas d’échec de malloc, le programme se termine avec le code 1. Code de retour : 0 sinon.`,
 prototype:'int main(int argc, char **argv);',
 starter:starter(['stdio.h','stdlib.h']),
 allowedFunctions:['atoi','printf','malloc','calloc','realloc','free'],
 testCases:tc([
  subsetCase('Cible 3 avec un zéro',3,[1,0,2,4,5,3],false),
  subsetCase('Cible 5 avec cinq nombres',5,[1,2,3,4,5],false),
  subsetCase('Cible 12 avec huit nombres',12,[5,2,1,8,4,3,7,11]),
  subsetCase('Aucune solution',7,[3,8,2]),
  subsetCase('Aucune solution loin de la cible',100,[1,2,3]),
  subsetCase('Cible négative',-4,[-1,-2,-3,5]),
  subsetCase('Négatifs et positifs',1,[3,-2,5,-1]),
  subsetCase('Un seul nombre',6,[6]),
  subsetCase('Quatre nombres',10,[1,2,3,4]),
  subsetCase('Quatorze nombres',20,[1,3,4,5,6,7,8,9,10,11,12,13,14,15])]),
 hints:['Pour chaque nombre, il y a deux choix : le prendre ou le laisser. Une fonction explore(index, somme, nombre_pris) fait les deux appels récursifs.','Garde les nombres choisis dans un tableau pick[] rempli dans l’ordre des arguments : ajouter un élément en fin de tableau suffit, il n’y a rien à défaire.','Cas d’arrêt : index == nombre d’arguments. Si somme == cible, affiche pick[0..nombre_pris-1] séparés par des espaces, puis un retour à la ligne.','Convertis les arguments avec atoi dans un tableau avant d’explorer. Si tu alloues ce tableau avec malloc, pense à retourner 1 quand il échoue.'],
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
 statement:`Écris un programme qui reçoit un argument composé uniquement de parenthèses « ( » et « ) » (au plus 20). Pour l’équilibrer, il faut en retirer le moins possible. Le programme affiche toutes les chaînes équilibrées obtenues en retirant ce nombre minimal de parenthèses, un résultat par ligne. Une parenthèse retirée est remplacée par une espace : la chaîne garde sa longueur et chaque position retirée donne un résultat différent.\n\nExemples : « () » est déjà équilibrée et s’affiche telle quelle ; pour « (() » il faut retirer une parenthèse, ce qui donne les deux lignes « ␣() » et « (␣) » (␣ représente l’espace). Les sujets publics écrivent les exemples avec des espaces entre les parenthèses pour la lisibilité ; l’argument réel est une chaîne compacte comme « (() ». L’ordre des lignes est libre (la correction trie les lignes avant de comparer). Une chaîne vide et l’absence d’argument ne sont pas testées. Code de retour : 0.`,
 prototype:'int main(int argc, char **argv);',
 starter:starter(['stdio.h']),
 allowedFunctions:['puts','write'],
 testCases:tc([
  ripCase('()',false),
  ripCase('(()',false),
  ripCase('())(',true),
  ripCase('()())()'),
  ripCase('((()'),
  ripCase(')('),
  ripCase('((((('),
  ripCase('(()(()(()))((()')]),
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
 statement:`Écris un programme qui lit sur l’entrée standard les coordonnées de villes au format « %f, %f\\n » (par exemple « 1, 1 » puis « 0, 1 » sur la ligne suivante) et affiche, avec le format « %.2f » suivi d’un retour à la ligne, la longueur du plus court circuit fermé qui passe une fois par chaque ville avant de revenir à la ville de départ (distances euclidiennes, sqrtf). Il n’y a pas plus de 11 villes. Exemple : les quatre sommets d’un carré de côté 1 donnent « 4.00 ».\n\nDans l’examen, un fichier fourni contient toute la partie fastidieuse (lecture avec getline, fseek et fscanf, main) et il ne reste que la fonction tsp à écrire. Le fichier de départ ci-dessus reprend cette organisation avec la même signature « float tsp(float (*array)[2], ssize_t size) », mais sa lecture ne s’appuie pas sur fseek : ici l’entrée standard est un tube, pas un fichier que l’on peut rembobiner. Le sujet réel indique d’ajouter -lm à la fin de la commande de compilation pour sqrtf ; le correcteur le fait pour toi. Les cas à 0 ville et les erreurs de lecture ne sont pas testés. Code de retour : 0.`,
 prototype:'int main(void);',
 starter:String.raw`#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/types.h>

float	distance(float a[2], float b[2])
{
	return (sqrtf((b[0] - a[0]) * (b[0] - a[0])
			+ (b[1] - a[1]) * (b[1] - a[1])));
}

float	tsp(float (*array)[2], ssize_t size)
{
	float	best_distance;

	(void)array;
	(void)size;
	best_distance = 0;
	return (best_distance);
}

static ssize_t	retrieve(float (**array)[2])
{
	float	(*bigger)[2];
	float	x;
	float	y;
	ssize_t	size;
	int		ret;

	*array = NULL;
	size = 0;
	ret = fscanf(stdin, "%f, %f\n", &x, &y);
	while (ret == 2)
	{
		bigger = realloc(*array, sizeof(float [2]) * (size_t)(size + 1));
		if (bigger == NULL)
			return (-1);
		*array = bigger;
		(*array)[size][0] = x;
		(*array)[size][1] = y;
		size++;
		ret = fscanf(stdin, "%f, %f\n", &x, &y);
	}
	if (ret != EOF)
		return (-1);
	return (size);
}

int	main(void)
{
	float	(*array)[2];
	ssize_t	size;

	size = retrieve(&array);
	if (size < 0)
	{
		fprintf(stderr, "Error reading input\n");
		free(array);
		return (1);
	}
	fprintf(stdout, "%.2f\n", tsp(array, size));
	free(array);
	return (0);
}
`,
 allowedFunctions:['write','sqrtf','getline','fseek','fscanf','ferror','feof','fabsf','memcpy','fprintf','fclose','malloc','calloc','realloc','free','fopen','errno','stderr','stdin','stdout'],
 linkFlags:['-lm'],
 testCases:tc([
  tspCase('Carré de côté 1',[[1,1],[0,1],[1,0],[0,0]],false),
  tspCase('Rectangle 3 sur 4',[[0,0],[0,3],[4,3],[4,0]],false),
  tspCase('Triangle 3-4-5',[[0,0],[3,0],[0,4]]),
  tspCase('Grille de huit villes du sujet',[[0,0],[1,0],[2,0],[0,1],[1,1],[2,1],[1,2],[2,2]]),
  tspCase('Une ville',[[5,5]]),
  tspCase('Deux villes',[[0,0],[3,4]]),
  {name:'Sans retour à la ligne final',stdin:'0, 0\n3, 4',expected:'10.00\n',hidden:true},
  tspCase('Villes listées en désordre',[[0,0],[2,2],[2,0],[0,2]]),
  tspCase('Coordonnées décimales',[[0.5,0.5],[1.5,0.5],[1.5,1.5],[0.5,1.5]]),
  tspCase('Coordonnées négatives',[[-3,-1],[2,4],[-2,5],[4,-2],[0,0]]),
  tspCase('Huit villes',[[0,0],[7,1],[3,3],[9,6],[1,8],[5,5],[8,9],[2,5]]),
  tspCase('Onze villes',[[0,0],[1,5],[2,2],[3,7],[4,1],[5,4],[6,8],[7,3],[8,6],[9,0],[10,5]])]),
 hints:['Fixe la première ville comme départ : le circuit est le même quel que soit le départ, il reste (n - 1)! ordres à essayer, soit 10! = 3 628 800 au maximum.','Écris search(profondeur, villes_utilisées, dernière_ville, longueur) : à chaque niveau, essaie chaque ville non visitée (un tableau ou un masque de bits suffit pour savoir lesquelles) et ajoute la distance depuis la dernière.','Quand toutes les villes sont visitées, ajoute le retour vers la ville 0 et garde le minimum dans une variable globale initialisée à une très grande valeur ; coupe les branches dont la longueur partielle dépasse déjà le meilleur résultat.','Traite à part les cas à moins de deux villes (longueur 0). Dans le fichier de départ, seule la fonction tsp est à compléter : distance est déjà fournie.'],
 solution:String.raw`#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/types.h>

static float	g_best;

float	distance(float a[2], float b[2])
{
	return (sqrtf((b[0] - a[0]) * (b[0] - a[0])
			+ (b[1] - a[1]) * (b[1] - a[1])));
}

static void	search(float (*array)[2], ssize_t size, int *used, ssize_t depth, ssize_t last, float len)
{
	ssize_t	next;

	if (len >= g_best)
		return ;
	if (depth == size)
	{
		len += distance(array[last], array[0]);
		if (len < g_best)
			g_best = len;
		return ;
	}
	next = 1;
	while (next < size)
	{
		if (!used[next])
		{
			used[next] = 1;
			search(array, size, used, depth + 1, next,
				len + distance(array[last], array[next]));
			used[next] = 0;
		}
		next++;
	}
}

float	tsp(float (*array)[2], ssize_t size)
{
	int	used[16];
	int	i;

	if (size < 2)
		return (0);
	i = 0;
	while (i < 16)
		used[i++] = 0;
	used[0] = 1;
	g_best = 1e30f;
	search(array, size, used, 1, 0, 0);
	return (g_best);
}

static ssize_t	retrieve(float (**array)[2])
{
	float	(*bigger)[2];
	float	x;
	float	y;
	ssize_t	size;
	int		ret;

	*array = NULL;
	size = 0;
	ret = fscanf(stdin, "%f, %f\n", &x, &y);
	while (ret == 2)
	{
		bigger = realloc(*array, sizeof(float [2]) * (size_t)(size + 1));
		if (bigger == NULL)
			return (-1);
		*array = bigger;
		(*array)[size][0] = x;
		(*array)[size][1] = y;
		size++;
		ret = fscanf(stdin, "%f, %f\n", &x, &y);
	}
	if (ret != EOF)
		return (-1);
	return (size);
}

int	main(void)
{
	float	(*array)[2];
	ssize_t	size;

	size = retrieve(&array);
	if (size < 0 || size > 16)
	{
		fprintf(stderr, "Error reading input\n");
		free(array);
		return (1);
	}
	fprintf(stdout, "%.2f\n", tsp(array, size));
	free(array);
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

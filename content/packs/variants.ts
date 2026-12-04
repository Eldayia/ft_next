import type {Exercise,TestCase} from '../../src/core/types.js';
import type {ContentPack} from './index.js';

// Variantes d'entraînement : un sujet du catalogue, un contrat voisin qu'on ne peut
// pas recopier tel quel. Compétences, difficulté et temps sont repris de l'exercice
// d'origine (table `bases`), sans nouvelle spec `exam.<id>` ni leçon propre : la
// couverture vient des compétences reprises. Ce ne sont pas des sujets d'examen :
// placement fondamentaux niveau 2 uniquement, jamais rank02 ni piscine.
type Base=Pick<Exercise,'category'|'difficulty'|'skills'|'prerequisites'|'normalTimeTarget'|'hardTimeTarget'>;
const bases:Record<string,Base>={
  rot_13:{category:'Strings',difficulty:2,skills:['exam.rot_13'],prerequisites:['argv','strings','basics.chars'],normalTimeTarget:720,hardTimeTarget:420},
  fizzbuzz:{category:'Nombres',difficulty:3,skills:['fizzbuzz','putnbr','numbers','basics.loops'],prerequisites:['putnbr'],normalTimeTarget:720,hardTimeTarget:480},
  ft_atoi:{category:'Nombres',difficulty:3,skills:['atoi'],prerequisites:['strings','numbers'],normalTimeTarget:1080,hardTimeTarget:630},
  inter:{category:'Strings',difficulty:3,skills:['inter'],prerequisites:['strings','basics.loops'],normalTimeTarget:1080,hardTimeTarget:630},
  first_word:{category:'Strings',difficulty:2,skills:['first_word','strings','basics.loops'],prerequisites:['putstr'],normalTimeTarget:420,hardTimeTarget:240},
  ft_split:{category:'Mémoire',difficulty:5,skills:['split'],prerequisites:['malloc','strcpy','argv'],normalTimeTarget:1800,hardTimeTarget:1050}
};
type Case=[string,string[],string,boolean?];
const tc=(items:Case[]):TestCase[]=>items.map(([name,args,expected,hidden=false])=>({name,args,expected,hidden}));
const starter=(todo:string)=>`#include <unistd.h>\n\nint\tmain(int argc, char **argv)\n{\n\t/* ${todo} */\n\t(void)argc;\n\t(void)argv;\n\treturn (0);\n}\n`;
const program={prototype:'int main(int argc, char **argv);',kind:'program' as const,harness:'',allowedFunctions:['write']};
type Raw={of:string}&Pick<Exercise,'id'|'statement'|'prototype'|'kind'|'starter'|'allowedFunctions'|'harness'|'testCases'|'hints'|'solution'>;
function build({of,...raw}:Raw):Exercise{
  const base=bases[of];
  return {...raw,slug:raw.id,title:raw.id,category:base.category,difficulty:base.difficulty,estimatedMinutes:Math.ceil(base.normalTimeTarget/60),skills:[...base.skills],prerequisites:[...base.prerequisites],expectedFiles:[raw.id+'.c'],normalTimeTarget:base.normalTimeTarget,hardTimeTarget:base.hardTimeTarget,sourceType:'original',source:`Variante pédagogique originale de ${of} (Ft_Next), non sujet d'examen.`,license:'CC0-1.0',examRelevance:.5,version:1,available:true};
}
const fizzbuzzLines=(a:number,b:number)=>Array.from({length:100},(_,i)=>{const n=i+1;return n%a===0&&n%b===0?'FizzBuzz':n%a===0?'Fizz':n%b===0?'Buzz':String(n)}).join('\n')+'\n';

const exercises:Exercise[]=[
  build({id:'rot_n',of:'rot_13',...program,
    statement:`Cette variante de rot_13 remplace le décalage fixe de 13 par un décalage choisi. Reçois exactement deux arguments : une chaîne, puis N, un entier de 0 à 25 écrit en décimal. Applique aux lettres ASCII une rotation de N positions : chaque lettre avance de N rangs dans son propre alphabet, majuscules et minuscules conservées, avec retour au début après z ou Z. Les autres caractères sont recopiés tels quels. Termine par un retour à la ligne.

Avec toute autre arité, ou si N est vide, mal formé ou hors de 0 à 25, affiche seulement un retour à la ligne.`,
    starter:starter('Valide N, puis décale chaque lettre de la chaîne.'),
    testCases:tc([
      ['Décalage de 1',['abc xyz','1'],'bcd yza\n'],
      ['Décalage de 13, comme l’original',['Hello!','13'],'Uryyb!\n'],
      ['Décalage nul',['abc XYZ','0'],'abc XYZ\n',true],
      ['Décalage de 25',['abz','25'],'zay\n',true],
      ['Majuscules et ponctuation',['Zebra!','1'],'Afcsb!\n',true],
      ['Non-lettres inchangées',['a1 b!','25'],'z1 a!\n',true],
      ['Chaîne vide',['','5'],'\n',true],
      ['Un seul argument',['abc'],'\n',true],
      ['Sans argument',[],'\n',true],
      ['Trois arguments',['abc','1','2'],'\n',true],
      ['Décalage hors limites',['abc','26'],'\n',true],
      ['Décalage négatif',['abc','-1'],'\n',true],
      ['Décalage avec une lettre',['abc','1x'],'\n',true],
      ['Décalage vide',['abc',''],'\n',true],
      ['Décalage démesuré',['abc','99999999999'],'\n',true]]),
    hints:['Remplace les tests de plages du ROT13 par un calcul : (c - \'a\' + N) % 26 donne le rang dans l’alphabet d’une minuscule décalée de N, sans jamais sortir de l’alphabet.',
      'Traite chaque alphabet séparément : les minuscules partent de \'a\', les majuscules de \'A\' ; un caractère qui n’appartient à aucun des deux est recopié tel quel.',
      'Valide N avant de parcourir la chaîne : au moins un chiffre, uniquement des chiffres, puis une valeur entre 0 et 25. Sinon, affiche seulement un retour à la ligne.',
      'Un N très long ferait déborder le calcul n * 10 + chiffre : cesse d’accumuler dès que n dépasse 25, le résultat restera hors limites.'],
    solution:String.raw`#include <unistd.h>

/* Décalage reçu en second argument : chiffres uniquement, valeur 0 à 25 ; -1 sinon. */
static int	parse_shift(const char *str)
{
	int	shift;

	if (!*str)
		return (-1);
	shift = 0;
	while (*str)
	{
		if (*str < '0' || *str > '9')
			return (-1);
		if (shift <= 25)
			shift = shift * 10 + (*str - '0');
		str++;
	}
	if (shift > 25)
		return (-1);
	return (shift);
}

static char	rotate(char c, int shift)
{
	if (c >= 'a' && c <= 'z')
		return ((char)('a' + (c - 'a' + shift) % 26));
	if (c >= 'A' && c <= 'Z')
		return ((char)('A' + (c - 'A' + shift) % 26));
	return (c);
}

int	main(int argc, char **argv)
{
	char	c;
	int		shift;
	int		i;

	if (argc != 3)
	{
		write(1, "\n", 1);
		return (0);
	}
	shift = parse_shift(argv[2]);
	if (shift < 0)
	{
		write(1, "\n", 1);
		return (0);
	}
	i = 0;
	while (argv[1][i])
	{
		c = rotate(argv[1][i], shift);
		write(1, &c, 1);
		i++;
	}
	write(1, "\n", 1);
	return (0);
}
`}),
  build({id:'fizzbuzz_mod',of:'fizzbuzz',...program,
    statement:`Cette variante de fizzbuzz remplace les diviseurs fixes 3 et 5 par deux arguments. Reçois exactement deux arguments A et B, chacun écrit comme un seul chiffre de 1 à 9. Affiche les nombres de 1 à 100, un par ligne : un multiple de A donne "Fizz", un multiple de B donne "Buzz" et un multiple des deux donne "FizzBuzz", exactement avec ces majuscules. Termine chaque ligne par \\n.

Avec toute autre arité, ou si A ou B n’est pas un seul chiffre de 1 à 9, affiche seulement un retour à la ligne.`,
    starter:starter('Valide A et B, puis affiche les nombres de 1 à 100.'),
    testCases:tc([
      ['Trois et cinq',['3','5'],fizzbuzzLines(3,5)],
      ['Deux et quatre',['2','4'],fizzbuzzLines(2,4)],
      ['Sept et sept',['7','7'],fizzbuzzLines(7,7),true],
      ['Un et neuf',['1','9'],fizzbuzzLines(1,9),true],
      ['Sans argument',[],'\n',true],
      ['Un seul argument',['3'],'\n',true],
      ['Trois arguments',['3','5','7'],'\n',true],
      ['Diviseur nul',['3','0'],'\n',true],
      ['Deux chiffres',['3','15'],'\n',true],
      ['Signe plus',['+3','5'],'\n',true],
      ['Lettre',['3','x'],'\n',true],
      ['Argument vide',['','5'],'\n',true]]),
    hints:['Lis A et B comme des chiffres : l’argument est valide s’il contient un seul caractère entre \'1\' et \'9\', et sa valeur est alors argv[1][0] - \'0\'.',
      'Teste d’abord le cas combiné n % A == 0 && n % B == 0 : dans cet ordre, un multiple commun n’est jamais affiché comme Fizz ou Buzz seul.',
      'N’écris pas n % (A * B) == 0 : avec A = 2 et B = 4, le nombre 4 est multiple des deux mais pas de 8. Et quand A et B sont égaux, tout multiple de A donne FizzBuzz.',
      'Réutilise l’affichage récursif d’un nombre du fizzbuzz d’origine : affiche n / 10 s’il est non nul, puis le chiffre n % 10 converti avec \'0\'.'],
    solution:String.raw`#include <unistd.h>

static void	put_number(int n)
{
	char	digit;

	if (n >= 10)
		put_number(n / 10);
	digit = (char)('0' + n % 10);
	write(1, &digit, 1);
}

/* Vrai si l'argument est un seul chiffre, de 1 à 9. */
static int	is_divisor(const char *str)
{
	return (str[0] >= '1' && str[0] <= '9' && !str[1]);
}

int	main(int argc, char **argv)
{
	int	a;
	int	b;
	int	n;

	if (argc != 3 || !is_divisor(argv[1]) || !is_divisor(argv[2]))
	{
		write(1, "\n", 1);
		return (0);
	}
	a = argv[1][0] - '0';
	b = argv[2][0] - '0';
	n = 1;
	while (n <= 100)
	{
		if (n % a == 0 && n % b == 0)
			write(1, "FizzBuzz", 8);
		else if (n % a == 0)
			write(1, "Fizz", 4);
		else if (n % b == 0)
			write(1, "Buzz", 4);
		else
			put_number(n);
		write(1, "\n", 1);
		n++;
	}
	return (0);
}
`}),
  build({id:'ft_atoi_clamp',of:'ft_atoi',
    kind:'function',
    statement:`Cette variante de ft_atoi garde la lecture de l’original mais accepte les nombres qui ne tiennent pas dans un int. Convertis le début de nptr en int, comme atoi : saute les blancs initiaux (espace, \\t, \\n, \\v, \\f, \\r), accepte au plus un signe + ou -, puis lis les chiffres consécutifs jusqu’au premier autre caractère. Si aucun chiffre ne suit le signe éventuel, retourne 0.

Si la valeur lue dépasse 2147483647, retourne 2147483647 (INT_MAX) ; si elle passe sous -2147483648, retourne -2147483648 (INT_MIN).`,
    prototype:'int ft_atoi_clamp(const char *nptr);',
    starter:'int ft_atoi_clamp(const char *nptr)\n{\n\t/* Blancs, un seul signe, chiffres, puis saturation. */\n}\n',
    allowedFunctions:[],
    harness:'#include <stdio.h>\nint ft_atoi_clamp(const char*);int main(int c,char**v){(void)c;printf("%d",ft_atoi_clamp(v[1]));}',
    testCases:tc([
      ['Positif',['42'],'42'],
      ['Blancs et signe',[' \t-123x'],'-123'],
      ['Débordement positif',['99999999999'],'2147483647'],
      ['Débordement négatif',['-99999999999'],'-2147483648'],
      ['Maximum int',['2147483647'],'2147483647',true],
      ['Maximum int dépassé d’un',['2147483648'],'2147483647',true],
      ['Minimum int',['-2147483648'],'-2147483648',true],
      ['Minimum int dépassé d’un',['-2147483649'],'-2147483648',true],
      ['Longue série de chiffres',['9'.repeat(40)],'2147483647',true],
      ['Longue série négative',['-'+'9'.repeat(40)],'-2147483648',true],
      ['Zéros puis débordement',['0000002147483648'],'2147483647',true],
      ['Débordement puis lettres',['99999999999x'],'2147483647',true],
      ['Blancs puis débordement',[' \t-99999999999'],'-2147483648',true],
      ['Deux signes',['--5'],'0',true],
      ['Plus puis moins',['+-5'],'0',true],
      ['Aucun chiffre',['abc'],'0',true],
      ['Signe seul',['-'],'0',true],
      ['Autres blancs initiaux',['\n\v\f\r 7'],'7',true],
      ['Zéros',['+000'],'0',true]]),
    hints:['Reprends les trois phases de ft_atoi : sauter les blancs (codes 9 à 13 et 32), lire au plus un signe, puis les chiffres consécutifs.',
      'Accumule la valeur sans son signe dans un long : la magnitude de INT_MIN dépasse celle de INT_MAX d’une unité, et l’opposé de INT_MIN ne tient pas dans un int.',
      'Avant chaque valeur = valeur * 10 + chiffre, vérifie valeur <= (limite - chiffre) / 10, avec limite = 2147483647 sans signe moins et 2147483648 avec. Si le test échoue, retourne tout de suite INT_MAX ou INT_MIN.',
      'Retourne dès que la limite est dépassée : continuer à accumuler une longue série de chiffres ferait déborder le long lui-même.'],
    solution:String.raw`int	ft_atoi_clamp(const char *nptr)
{
	int		i;
	int		negative;
	int		digit;
	long	value;
	long	limit;

	i = 0;
	negative = 0;
	value = 0;
	while ((nptr[i] >= 9 && nptr[i] <= 13) || nptr[i] == 32)
		i++;
	if (nptr[i] == '+' || nptr[i] == '-')
	{
		negative = (nptr[i] == '-');
		i++;
	}
	limit = negative ? 2147483648L : 2147483647L;
	while (nptr[i] >= '0' && nptr[i] <= '9')
	{
		digit = nptr[i] - '0';
		if (value > (limit - digit) / 10)
		{
			if (negative)
				return (-2147483647 - 1);
			return (2147483647);
		}
		value = value * 10 + digit;
		i++;
	}
	if (negative)
		return ((int)-value);
	return ((int)value);
}
`}),
  build({id:'inter_all',of:'inter',...program,
    statement:`Cette variante de inter accepte deux arguments ou plus. Affiche, dans l’ordre de la première chaîne, chaque caractère présent dans toutes les chaînes, une seule fois, puis un retour à la ligne.

Avec moins de deux arguments, affiche seulement un retour à la ligne.`,
    starter:starter('Cherche chaque caractère de argv[1] dans tous les autres arguments.'),
    testCases:tc([
      ['Intersection',['padinton','paqefwtdjetyiytjneytjoeyjnejeyj'],'padinto\n'],
      ['Trois chaînes',['abc','bca','cab'],'abc\n'],
      ['Commun aux trois seulement',['abcdef','bdfx','bcfx'],'bf\n'],
      ['Doublons',['aabcc','bcaa'],'abc\n',true],
      ['Quatre arguments',['hello','ole','elo','loe'],'elo\n',true],
      ['Espaces et ponctuation',['a 1!b',' 1a!','!1 a'],'a 1!\n',true],
      ['Casse respectée',['aAbB','abAB','AaBb'],'aAbB\n',true],
      ['Aucun commun',['abc','XYZ'],'\n',true],
      ['Deuxième chaîne vide',['abc',''],'\n',true],
      ['Argument vide parmi d’autres',['ab','ab',''],'\n',true],
      ['Première chaîne vide',['','abc','abc'],'\n',true],
      ['Un seul argument',['abc'],'\n',true],
      ['Sans argument',[],'\n',true]]),
    hints:['Garde le tableau vu[256] de inter pour ne rien afficher deux fois, indexé par la valeur du caractère convertie en unsigned char.',
      'Pour chaque caractère de argv[1], cherche-le dans chacun des arguments suivants : un seul argument où il manque suffit à l’éliminer.',
      'Une boucle arg de 2 à argc - 1 pilotée par un booléen trouvé, remis à faux dès qu’un argument ne contient pas le caractère, remplace un break au milieu du parcours.',
      'Un argument vide ne contient aucun caractère : dès qu’il y en a un, la sortie se réduit à un retour à la ligne, comme sans argument ou avec un seul.'],
    solution:String.raw`#include <unistd.h>

/* Vrai si le caractère c apparaît dans str. */
static int	contains(const char *str, char c)
{
	int	i;

	i = 0;
	while (str[i] && str[i] != c)
		i++;
	return (str[i] == c);
}

int	main(int argc, char **argv)
{
	unsigned char	seen[256];
	unsigned char	c;
	int				i;
	int				arg;
	int				found;

	i = 0;
	while (i < 256)
	{
		seen[i] = 0;
		i++;
	}
	/* Moins de deux chaînes : aucun caractère ne peut être commun à toutes. */
	if (argc > 2)
	{
		i = 0;
		while (argv[1][i])
		{
			c = (unsigned char)argv[1][i];
			found = 1;
			arg = 2;
			while (arg < argc && found)
			{
				if (!contains(argv[arg], (char)c))
					found = 0;
				arg++;
			}
			if (found && !seen[c])
			{
				seen[c] = 1;
				write(1, &c, 1);
			}
			i++;
		}
	}
	write(1, "\n", 1);
	return (0);
}
`}),
  build({id:'first_word_n',of:'first_word',...program,
    statement:`Cette variante de first_word choisit le mot à afficher. Reçois exactement deux arguments : une chaîne, puis N, un entier de 1 à 99 écrit en décimal. Affiche le N-ième mot de la chaîne, le premier portant le numéro 1, suivi d’un retour à la ligne. Les mots sont séparés par une ou plusieurs espaces ou tabulations.

Si le nombre d’arguments est incorrect, si N est vide, mal formé, nul ou supérieur à 99, ou si la chaîne contient moins de N mots, affiche seulement un retour à la ligne.`,
    starter:starter('Valide N, puis affiche le N-ième mot.'),
    testCases:tc([
      ['Premier mot',['hello world','1'],'hello\n'],
      ['Deuxième mot',[' \t salut toi','2'],'toi\n'],
      ['Blancs répétés',[' \t  un   deux\ttrois ','2'],'deux\n',true],
      ['Dernier mot',['un deux trois','3'],'trois\n',true],
      ['Moins de mots que N',['un deux','3'],'\n',true],
      ['Chaîne sans mot',[' \t ','1'],'\n',true],
      ['Chaîne vide',['','1'],'\n',true],
      ['N nul',['un deux','0'],'\n',true],
      ['N supérieur à 99',['un deux','100'],'\n',true],
      ['N mal formé',['un deux','2x'],'\n',true],
      ['N négatif',['un deux','-1'],'\n',true],
      ['N vide',['un deux',''],'\n',true],
      ['N démesuré',['un deux','99999999999'],'\n',true],
      ['Un seul argument',['un deux'],'\n',true],
      ['Trois arguments',['un deux','1','2'],'\n',true],
      ['Sans argument',[],'\n',true],
      ['Mots non alphabétiques',['42 c\'est-à-dire !','2'],'c\'est-à-dire\n',true]]),
    hints:['Valide N avant tout parcours : au moins un chiffre, uniquement des chiffres, puis une valeur entre 1 et 99. Sinon, affiche seulement un retour à la ligne.',
      'Un tour de boucle consomme un mot : saute les espaces et tabulations ; si la fin de la chaîne est atteinte, elle contient moins de N mots.',
      'Décrémente un compteur à chaque mot commencé : quand il atteint zéro, tu es sur le début du N-ième mot, à afficher jusqu’au prochain blanc ou à la fin de la chaîne.',
      'Reprends la boucle d’affichage de first_word : while (str[i] && str[i] != \' \' && str[i] != \'\\t\') write(1, &str[i++], 1);'],
    solution:String.raw`#include <unistd.h>

static int	is_blank(char c)
{
	return (c == ' ' || c == '\t');
}

/* Rang reçu en second argument : chiffres uniquement, valeur 1 à 99 ; -1 sinon. */
static int	parse_rank(const char *str)
{
	int	rank;

	if (!*str)
		return (-1);
	rank = 0;
	while (*str)
	{
		if (*str < '0' || *str > '9')
			return (-1);
		if (rank <= 999)
			rank = rank * 10 + (*str - '0');
		str++;
	}
	if (rank < 1 || rank > 99)
		return (-1);
	return (rank);
}

int	main(int argc, char **argv)
{
	const char	*str;
	int			rank;
	int			i;

	if (argc != 3)
	{
		write(1, "\n", 1);
		return (0);
	}
	rank = parse_rank(argv[2]);
	if (rank < 0)
	{
		write(1, "\n", 1);
		return (0);
	}
	str = argv[1];
	i = 0;
	while (rank > 0)
	{
		while (is_blank(str[i]))
			i++;
		if (!str[i])
			rank = 0;
		else if (--rank > 0)
			while (str[i] && !is_blank(str[i]))
				i++;
		else
			while (str[i] && !is_blank(str[i]))
			{
				write(1, &str[i], 1);
				i++;
			}
	}
	write(1, "\n", 1);
	return (0);
}
`}),
  build({id:'ft_split_charset',of:'ft_split',
    kind:'function',
    statement:`Cette variante de ft_split ne fixe plus les séparateurs. Découpe s en mots et retourne un tableau de chaînes terminé par NULL : chaque caractère de charset est un séparateur. Plusieurs séparateurs consécutifs, ou au début et à la fin, ne produisent aucun mot vide. Chaque mot et le tableau sont alloués avec malloc.

Si charset est NULL ou vide, aucun caractère ne sépare et la chaîne entière forme un seul mot. Une chaîne vide ou sans mot donne un tableau qui ne contient que NULL.`,
    prototype:'char **ft_split_charset(char const *s, char const *charset);',
    starter:'#include <stdlib.h>\n\nchar **ft_split_charset(char const *s, char const *charset)\n{\n\t/* Compte les mots, alloue le tableau, puis chaque mot. */\n}\n',
    allowedFunctions:['malloc','free'],
    // Un seul argument passé au harness : charset vaut NULL.
    harness:'#include <stdio.h>\n#include <stdlib.h>\nchar**ft_split_charset(char const*,char const*);int main(int c,char**v){char**r=ft_split_charset(v[1],c>2?v[2]:0);int i=0;if(!r)return 2;while(r[i]){printf("[%s]",r[i]);free(r[i++]);}free(r);return 0;}',
    testCases:tc([
      ['Espaces',['  un deux  trois ',' '],'[un][deux][trois]'],
      ['Espace, tabulation et retour à la ligne',['a\tb\nc',' \t\n'],'[a][b][c]'],
      ['Charset de deux caractères',['a,b;c',',;'],'[a][b][c]'],
      ['Charset vide',['un deux',''],'[un deux]'],
      ['Charset NULL',['a-b'],'[a-b]',true],
      ['Séparateurs répétés',['..a..b..','.'],'[a][b]',true],
      ['Séparateurs en début et fin',[';;hello;;',';'],'[hello]',true],
      ['La virgule ne sépare pas',['a,b c',' '],'[a,b][c]',true],
      ['Que des séparateurs',[',;;,',',;'],'',true],
      ['Chaîne vide',['',','],'',true],
      ['Un seul mot',['mot','xyz'],'[mot]',true],
      ['Chiffres et point-virgule',['42;100;7',';'],'[42][100][7]',true],
      ['Des lettres comme séparateurs',['xaxxbxcx','x'],'[a][b][c]',true],
      ['Casse des séparateurs',['aAbBac','Aa'],'[bB][c]',true]]),
    hints:['Écris un prédicat séparateur(c, charset) qui parcourt charset et répond vrai si c s’y trouve ; un charset NULL ou vide ne sépare rien, donc la chaîne entière devient un seul mot.',
      'Reprends le parcours « sauter les séparateurs, puis le mot » de ft_split pour compter les mots avant d’allouer le tableau, sans oublier la case NULL.',
      'Pour chaque mot, note l’indice de départ, avance jusqu’au prochain séparateur ou à la fin, puis alloue longueur + 1 et recopie-le caractère par caractère.',
      'Si un malloc échoue en cours de route, libère avec free les mots déjà créés puis le tableau avant de retourner NULL.'],
    solution:String.raw`#include <stdlib.h>

/* Vrai si c est l'un des caractères de charset. */
static int	is_separator(char c, char const *charset)
{
	int	i;

	if (!charset)
		return (0);
	i = 0;
	while (charset[i])
	{
		if (charset[i] == c)
			return (1);
		i++;
	}
	return (0);
}

static int	count_words(char const *s, char const *charset)
{
	int	count;
	int	i;

	count = 0;
	i = 0;
	while (s[i])
	{
		while (s[i] && is_separator(s[i], charset))
			i++;
		if (s[i])
		{
			count++;
			while (s[i] && !is_separator(s[i], charset))
				i++;
		}
	}
	return (count);
}

static char	*copy_word(char const *s, int len)
{
	char	*word;
	int		i;

	word = malloc((unsigned long)(len + 1));
	if (!word)
		return (NULL);
	i = 0;
	while (i < len)
	{
		word[i] = s[i];
		i++;
	}
	word[len] = '\0';
	return (word);
}

/* Échec d'une allocation : libère les mots déjà créés, puis le tableau. */
static char	**release(char **words, int count)
{
	int	i;

	i = 0;
	while (i < count)
	{
		free(words[i]);
		i++;
	}
	free(words);
	return (NULL);
}

char	**ft_split_charset(char const *s, char const *charset)
{
	char	**words;
	int		count;
	int		i;
	int		k;
	int		start;

	count = count_words(s, charset);
	words = malloc(sizeof(char *) * (unsigned long)(count + 1));
	if (!words)
		return (NULL);
	i = 0;
	k = 0;
	while (s[i])
	{
		while (s[i] && is_separator(s[i], charset))
			i++;
		start = i;
		while (s[i] && !is_separator(s[i], charset))
			i++;
		if (i > start)
		{
			words[k] = copy_word(s + start, i - start);
			if (!words[k])
				return (release(words, k));
			k++;
		}
	}
	words[k] = NULL;
	return (words);
}
`})
];

const training=[{track:'fundamentals' as const,level:2,pool:'current' as const}];
export const variants:ContentPack={
  specs:[],
  exercises,
  placements:Object.fromEntries(exercises.map(e=>[e.id,training])),
  lessons:[],
  lessonSkillLinks:{}
};

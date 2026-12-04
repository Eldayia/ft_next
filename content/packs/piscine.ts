import type {Exercise,TestCase} from '../../src/core/types.js';
import type {PublicExamSpec} from '../public-exam-bank.js';
import type {ContentPack} from './index.js';

// Sujets de l'ancien examen final de la Piscine (« Intermediate Exam »), absents de la
// banque publique et des autres packs : ils ne reçoivent qu'un placement Piscine.
const source='Adaptation pédagogique originale Ft_Next ; sujets de l’ancien examen final de la Piscine (« Intermediate Exam »), liste recoupée avec des dépôts publics d’entraînement (evandjohnston/ft_alone_in_the_dark, motaylormo/42-Intermediate-Exam) ; non officiel.';
const spec=(id:string,category:string,difficulty:number,prerequisites:string[],importance=.55):PublicExamSpec=>({id,title:id,category,difficulty,prerequisites,skillId:'exam.'+id,importance});
const specs:PublicExamSpec[]=[
  spec('count_alpha','Strings',3,['strings','basics.chars']),
  spec('ord_alphlong','Parsing',4,['strings','argv','malloc']),
  spec('str_maxlenoc','Strings',4,['strings','argv'])
];

const tc=(items:[string,string[],string,boolean?][]):TestCase[]=>items.map(([name,args,expected,hidden=false])=>({name,args,expected,hidden}));
const starter=(headers:string[],todo:string)=>headers.map(h=>`#include <${h}>\n`).join('')+`\nint\tmain(int argc, char **argv)\n{\n\t/* ${todo} */\n\t(void)argc;\n\t(void)argv;\n\treturn (0);\n}\n`;
type Raw=Pick<Exercise,'id'|'statement'|'starter'|'allowedFunctions'|'testCases'|'hints'|'solution'>;
function build(raw:Raw):Exercise{
  const s=specs.find(item=>item.id===raw.id)!;
  return {...raw,prototype:'int main(int argc, char **argv);',harness:'',kind:'program',slug:raw.id,title:s.title,category:s.category,difficulty:s.difficulty,estimatedMinutes:Math.max(5,s.difficulty*6),skills:[s.skillId],prerequisites:[...s.prerequisites],expectedFiles:[raw.id+'.c'],normalTimeTarget:Math.max(300,s.difficulty*360),hardTimeTarget:Math.max(180,s.difficulty*210),sourceType:'original',source,license:'CC0-1.0 pour le texte, les tests et la solution Ft_Next.',examRelevance:s.importance,version:1,available:true};
}

const exercises:Exercise[]=[
  build({id:'count_alpha',
    statement:`Écris un programme qui reçoit exactement un argument : une chaîne. Il compte combien de fois chaque lettre y apparaît, sans distinguer majuscules et minuscules, puis affiche ces comptes dans l’ordre de première apparition de chaque lettre dans la chaîne. Seules les 26 lettres de l’alphabet ASCII sont comptées : chiffres, espaces, ponctuation et autres octets sont ignorés.

Chaque élément s’écrit « 2b » (le nombre, puis la lettre en minuscule) et les éléments sont séparés par une virgule suivie d’une espace ; l’affichage se termine par un retour à la ligne. Exemples : « abbcc » donne « 1a, 2b, 2c » et « My Hyze 47y 7. » donne « 1m, 3y, 1h, 1z, 1e ».

Si la chaîne est vide ou ne contient aucune lettre, ou si le nombre d’arguments n’est pas 1, le programme affiche seulement un retour à la ligne.`,
    starter:starter(['unistd.h'],'Compte les lettres, puis affiche-les dans leur ordre d’apparition.'),
    allowedFunctions:['write','printf'],
    testCases:tc([
      ['Exemple du sujet',['abbcc'],'1a, 2b, 2c\n'],
      ['Exemple du sujet : chiffres et ponctuation',['My Hyze 47y 7.'],'1m, 3y, 1h, 1z, 1e\n'],
      ['Chaîne vide',[''],'\n'],
      ['Plusieurs mots',['Hello, world!'],'1h, 1e, 3l, 2o, 1w, 1r, 1d\n',true],
      ['Sans argument',[],'\n',true],
      ['Deux arguments',['a','b'],'\n',true],
      ['Aucune lettre',['123 456!'],'\n',true],
      ['Majuscules et minuscules fusionnées',['AaA'],'3a\n',true],
      ['Compte à deux chiffres',['aaaaaaaaaaaa'],'12a\n',true],
      ['Octets non ASCII ignorés',['aéa'],'2a\n',true],
      ['Une seule majuscule',['Z'],'1z\n',true],
      ['Alphabet complet',['abcdefghijklmnopqrstuvwxyz'],'1a, 1b, 1c, 1d, 1e, 1f, 1g, 1h, 1i, 1j, 1k, 1l, 1m, 1n, 1o, 1p, 1q, 1r, 1s, 1t, 1u, 1v, 1w, 1x, 1y, 1z\n',true],
      ['Longue phrase',['Il etait une fois, dans un petit village au bord de la mer, un pecheur nomme Yvan.'],'5i, 4l, 9e, 4t, 6a, 5u, 6n, 1f, 3o, 2s, 3d, 2p, 2v, 1g, 1b, 3r, 3m, 1c, 1h, 1y\n',true]]),
    hints:['Un tableau de 26 compteurs, indicé par la lettre (c - \'a\' après conversion en minuscule), se remplit en une seule lecture de la chaîne ; tout caractère qui n’est pas une lettre est simplement sauté.','L’ordre d’affichage n’est pas l’ordre alphabétique : reparcours la chaîne et, à chaque lettre dont le compteur est encore positif, affiche le compte puis remets le compteur à zéro pour ne la montrer qu’une fois.','Le séparateur « , » ne précède pas le premier élément : garde un booléen « premier élément » (ou repère la première lettre affichée).','Pour afficher un nombre sans printf : une fonction récursive écrit d’abord n / 10 (s’il est non nul), puis le chiffre n % 10 converti en caractère avec \'0\' + n % 10. printf est aussi autorisé.'],
    solution:String.raw`#include <unistd.h>

static int	letter_rank(char c)
{
	if (c >= 'a' && c <= 'z')
		return (c - 'a');
	if (c >= 'A' && c <= 'Z')
		return (c - 'A');
	return (-1);
}

static void	fill_counts(const char *str, unsigned int count[26])
{
	int	i;
	int	rank;

	i = 0;
	while (str[i])
	{
		rank = letter_rank(str[i]);
		if (rank >= 0)
			count[rank]++;
		i++;
	}
}

static void	put_count(unsigned int n)
{
	char	digit;

	if (n >= 10)
		put_count(n / 10);
	digit = (char)('0' + n % 10);
	write(1, &digit, 1);
}

static void	show_counts(const char *str, unsigned int count[26])
{
	char	letter;
	int		i;
	int		rank;
	int		first;

	first = 1;
	i = 0;
	while (str[i])
	{
		rank = letter_rank(str[i]);
		if (rank >= 0 && count[rank] > 0)
		{
			if (!first)
				write(1, ", ", 2);
			put_count(count[rank]);
			letter = (char)('a' + rank);
			write(1, &letter, 1);
			count[rank] = 0;
			first = 0;
		}
		i++;
	}
}

int	main(int argc, char **argv)
{
	unsigned int	count[26];
	int				i;

	i = 0;
	while (i < 26)
	{
		count[i] = 0;
		i++;
	}
	if (argc != 2)
	{
		write(1, "\n", 1);
		return (0);
	}
	fill_counts(argv[1], count);
	show_counts(argv[1], count);
	write(1, "\n", 1);
	return (0);
}
`}),
  build({id:'ord_alphlong',
    statement:`Écris un programme qui reçoit exactement un argument : une chaîne de mots séparés par une ou plusieurs espaces ou tabulations (la chaîne ne contient que des lettres, des chiffres, des espaces et des tabulations). Il découpe la chaîne en mots et les affiche rangés par longueur croissante : les mots d’une même longueur se suivent sur une seule ligne, séparés par une espace unique, et chaque ligne se termine par un retour à la ligne. Rien n’est écrit avant le premier mot ni après le dernier mot d’une ligne, à part ce retour à la ligne.

Sur une ligne, les mots sont rangés par ordre alphabétique sans tenir compte de la casse. Deux mots qui ne diffèrent que par leur casse (comme « aA » et « Aa ») sont égaux : ils gardent leur ordre d’apparition, et les doublons sont conservés.

Exemple : « il etait une fois trois petits cochons » s’affiche sur six lignes : « il », « une », « fois », « etait trois », « petits », « cochons ».

Si le nombre d’arguments n’est pas 1, le programme affiche seulement un retour à la ligne. Si l’argument ne contient aucun mot (chaîne vide ou faite uniquement de blancs), il n’affiche rien du tout.`,
    starter:starter(['stdlib.h','unistd.h'],'Découpe les mots, trie-les par longueur puis sans la casse, et affiche-les.'),
    allowedFunctions:['write','malloc','free'],
    testCases:tc([
      ['Exemple du sujet',['il etait une fois trois petits cochons'],'il\nune\nfois\netait trois\npetits\ncochons\n'],
      ['Sans argument',[],'\n'],
      ['Chaîne sans mot',[''],''],
      ['Ordre sans la casse, ordre d’origine conservé',['b A a B a'],'A a a b B\n',true],
      ['Mots égaux sans la casse',['Un UN un deux'],'Un UN un\ndeux\n',true],
      ['Tabulations et espaces répétés',['aa\tbb   aa cc'],'aa aa bb cc\n',true],
      ['Deux arguments',['a','b'],'\n',true],
      ['Un seul mot',['mot'],'mot\n',true],
      ['Quatre écritures du même mot',['ab Ab aB AB'],'ab Ab aB AB\n',true],
      ['Chiffres dans les mots',['a1 A1 z9'],'a1 A1 z9\n',true],
      ['Uniquement des blancs',['  \t '],'',true],
      ['Doublons conservés',['le chat mange le rat et le chien dort'],'et le le le\nrat\nchat dort\nchien mange\n',true],
      ['Exemple du sujet : baton',['De son baton il frappa la pierre et l eau jaillit'],'l\nDe et il la\neau son\nbaton\nfrappa pierre\njaillit\n',true],
      ['Exemple du sujet : casse',['A a b B cc ca cd'],'A a b B\nca cc cd\n',true],
      ['Exemple du sujet : Always',['After all this time Always said Snape'],'all\nsaid this time\nAfter Snape\nAlways\n',true],
      ['Longue phrase',['the quick brown fox jumps over the lazy dog and runs away very fast today'],'and dog fox the the\naway fast lazy over runs very\nbrown jumps quick today\n',true]]),
    hints:['Un mot commence après un blanc (espace ou tabulation) et s’arrête au blanc suivant ou à la fin de la chaîne ; sa longueur se calcule sans rien allouer.','Inutile de copier les mots : compte-les, alloue avec malloc un tableau de pointeurs (char **) et fais-y pointer le début de chaque mot dans argv[1] ; un mot s’écrit avec write(1, mot, longueur).','Un tri par insertion convient : il est stable, donc deux mots égaux sans la casse gardent leur ordre ; la fonction de comparaison répond « plus court d’abord, sinon ordre alphabétique sans la casse, sinon faux ».','Pour l’affichage, compare la longueur du mot courant à celle du précédent : une espace si elles sont égales, un retour à la ligne sinon ; écris un retour à la ligne final seulement s’il y a au moins un mot.'],
    solution:String.raw`#include <stdlib.h>
#include <unistd.h>

static int	is_blank(char c)
{
	return (c == ' ' || c == '\t');
}

static int	word_len(const char *word)
{
	int	len;

	len = 0;
	while (word[len] && !is_blank(word[len]))
		len++;
	return (len);
}

static char	lower(char c)
{
	if (c >= 'A' && c <= 'Z')
		return ((char)(c - 'A' + 'a'));
	return (c);
}

/* Vrai si a doit précéder b : plus court d'abord ; à longueur égale, ordre
   alphabétique sans la casse ; à égalité, faux (l'ordre d'origine reste). */
static int	comes_before(const char *a, const char *b)
{
	int	len_a;
	int	len_b;
	int	i;

	len_a = word_len(a);
	len_b = word_len(b);
	if (len_a != len_b)
		return (len_a < len_b);
	i = 0;
	while (i < len_a)
	{
		if (lower(a[i]) != lower(b[i]))
			return ((unsigned char)lower(a[i]) < (unsigned char)lower(b[i]));
		i++;
	}
	return (0);
}

static int	count_words(const char *str)
{
	int	count;
	int	i;

	count = 0;
	i = 0;
	while (str[i])
	{
		while (is_blank(str[i]))
			i++;
		if (!str[i])
			break ;
		count++;
		i += word_len(str + i);
	}
	return (count);
}

static void	fill_words(const char *str, char **words)
{
	int	count;
	int	i;

	count = 0;
	i = 0;
	while (str[i])
	{
		while (is_blank(str[i]))
			i++;
		if (!str[i])
			break ;
		words[count] = (char *)str + i;
		count++;
		i += word_len(str + i);
	}
}

static void	sort_words(char **words, int count)
{
	char	*current;
	int		i;
	int		j;

	i = 1;
	while (i < count)
	{
		current = words[i];
		j = i - 1;
		while (j >= 0 && comes_before(current, words[j]))
		{
			words[j + 1] = words[j];
			j--;
		}
		words[j + 1] = current;
		i++;
	}
}

static void	print_words(char **words, int count)
{
	int	i;

	i = 0;
	while (i < count)
	{
		if (i > 0)
		{
			if (word_len(words[i]) != word_len(words[i - 1]))
				write(1, "\n", 1);
			else
				write(1, " ", 1);
		}
		write(1, words[i], (size_t)word_len(words[i]));
		i++;
	}
	write(1, "\n", 1);
}

int	main(int argc, char **argv)
{
	char	**words;
	int		count;

	if (argc != 2)
	{
		write(1, "\n", 1);
		return (0);
	}
	words = malloc(sizeof(char *) * (size_t)(count_words(argv[1]) + 1));
	if (words == NULL)
		return (1);
	count = count_words(argv[1]);
	fill_words(argv[1], words);
	if (count > 0)
	{
		sort_words(words, count);
		print_words(words, count);
	}
	free(words);
	return (0);
}
`}),
  build({id:'str_maxlenoc',
    statement:`Écris un programme qui reçoit un nombre quelconque de chaînes en arguments et affiche, suivi d’un retour à la ligne, la plus longue chaîne non vide qui apparaît dans chacun des arguments. On cherche une sous-chaîne : des caractères consécutifs, la casse étant respectée. Si plusieurs chaînes conviennent avec la même longueur maximale, le programme affiche celle qui commence le plus tôt dans le premier argument ; avec un seul argument, le résultat est donc cet argument en entier.

Exemples : « ab bac abacabccabcb » affiche « a » (« a » et « b » sont communs, et « a » précède « b » dans « ab ») ; « bonjour salut bonjour bonjour » affiche « u » ; « programme grammaire kilogramme » affiche « gramm ».

S’il y a un argument vide (il ne contient aucune chaîne non vide), si aucun caractère n’est commun, ou s’il n’y a aucun argument, le programme affiche seulement un retour à la ligne.`,
    starter:starter(['stdlib.h','unistd.h'],'Cherche la plus longue sous-chaîne commune à tous les arguments.'),
    allowedFunctions:['write','malloc','free'],
    testCases:tc([
      ['Exemple du sujet',['ab','bac','abacabccabcb'],'a\n'],
      ['Exemple du sujet : une lettre',['bonjour','salut','bonjour','bonjour'],'u\n'],
      ['Sans argument',[],'\n'],
      ['Un seul argument',['seule'],'seule\n',true],
      ['Suffixe commun',['programme','grammaire','kilogramme'],'gramm\n',true],
      ['Préfixe commun',['salade','saluer','salle'],'sal\n',true],
      ['Mot commun au milieu',['maison','raison','season'],'son\n',true],
      ['Arguments identiques',['abc','abc'],'abc\n',true],
      ['Argument vide',['abc','','abc'],'\n',true],
      ['Plusieurs occurrences du résultat',['xaxa','xa'],'xa\n',true],
      ['Égalité : le plus à gauche du premier argument',['xy','yx'],'x\n',true],
      ['Casse respectée',['aXbXc','Xb'],'Xb\n',true],
      ['Le plus long, pas le premier trouvé',['commun','communication','commune'],'commun\n',true],
      ['Exemple du sujet : six arguments',['bosdsdfnjodur','atehhellosd','afkuonjosurafg','headfgllosf','fghellosag','afdfbosnjourafg'],'os\n',true],
      ['Argument contenant une espace',['ab bac abacabccabcb'],'ab bac abacabccabcb\n',true],
      ['Exemple du sujet : sans résultat',['xoxAoxo','xoxAox','','oxAox','oxo','','A','ooxAoxx','oxooxo','Axo'],'\n',true],
      ['Long mot commun',['anticonstitutionnellement','constitution','institution'],'nstitution\n',true]]),
    hints:['Seul le premier argument sert de source de candidats : énumère ses sous-chaînes (une position de départ, une longueur) et garde celles qui apparaissent dans chacun des autres arguments.','Écris une fonction qui dit si les len caractères commençant à start apparaissent dans hay : essaie chaque position de hay et compare caractère par caractère, en t’arrêtant à la terminaison de hay.','Pour chaque position de départ, essaie les longueurs de la plus grande à la plus petite : arrête-toi dès qu’un candidat passe, et ne garde un candidat que s’il est strictement plus long que le meilleur trouvé.','En parcourant les positions de départ de gauche à droite et en n’acceptant qu’un strictement plus long, le candidat « le plus à gauche du premier argument » gagne tout seul. Sans argument, affiche seulement un retour à la ligne.'],
    solution:String.raw`#include <unistd.h>

static int	str_length(const char *str)
{
	int	len;

	len = 0;
	while (str[len])
		len++;
	return (len);
}

/* Vrai si les len caractères commençant à start apparaissent dans hay. */
static int	contains(const char *hay, const char *start, int len)
{
	int	i;
	int	j;

	i = 0;
	while (hay[i])
	{
		j = 0;
		while (j < len && hay[i + j] == start[j])
			j++;
		if (j == len)
			return (1);
		i++;
	}
	return (0);
}

/* Vrai si le candidat apparaît dans chacun des autres arguments. */
static int	appears_everywhere(int argc, char **argv, int start, int len)
{
	int	arg;
	int	found;

	found = 1;
	arg = 2;
	while (arg < argc && found)
	{
		if (!contains(argv[arg], argv[1] + start, len))
			found = 0;
		arg++;
	}
	return (found);
}

/* Cherche, parmi les sous-chaînes du premier argument, la plus longue commune.
   À longueur égale, la plus à gauche dans le premier argument gagne. */
static const char	*longest_common(int argc, char **argv, int *best_len)
{
	const char	*best;
	int			first_len;
	int			i;
	int			len;

	best = argv[1];
	*best_len = 0;
	first_len = str_length(argv[1]);
	i = 0;
	while (i < first_len)
	{
		len = first_len - i;
		while (len > *best_len && !appears_everywhere(argc, argv, i, len))
			len--;
		if (len > *best_len)
		{
			best = argv[1] + i;
			*best_len = len;
		}
		i++;
	}
	return (best);
}

int	main(int argc, char **argv)
{
	const char	*best;
	int			best_len;

	if (argc < 2)
	{
		write(1, "\n", 1);
		return (0);
	}
	best = longest_common(argc, argv, &best_len);
	write(1, best, (size_t)best_len);
	write(1, "\n", 1);
	return (0);
}
`})
];

const level3=[{track:'piscine' as const,level:3,pool:'current' as const}];
export const piscine:ContentPack={
  specs,
  exercises,
  placements:Object.fromEntries(specs.map(s=>[s.id,level3])),
  lessons:[],
  lessonSkillLinks:{
    'char-sets':['exam.count_alpha','exam.str_maxlenoc'],
    'words':['exam.ord_alphlong']
  }
};

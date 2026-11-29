import type {Exercise,Lesson,TestCase} from '../../src/core/types.js';
import type {PublicExamSpec} from '../public-exam-bank.js';
import {section,lesson} from '../lesson-builders.js';
import type {ContentPack} from './index.js';

const source='Adaptation pédagogique originale Ft_Next ; liste de sujets recoupée avec testeur_des_fous (MIT) et d’autres dépôts publics ; non officiel.';
const spec=(id:string,category:string,prerequisites:string[],importance=.35):PublicExamSpec=>({id,title:id,category,difficulty:5,prerequisites,skillId:'exam.'+id,importance});
const specs:PublicExamSpec[]=[
  spec('broken_gnl','Entrées-sorties',['malloc','strings']),
  spec('ft_scanf','Entrées-sorties',['atoi','pointers']),
  spec('permutations','Récursivité',['strings','argv'])
];
const tc=(items:[string,string[],string,boolean?][]):TestCase[]=>items.map(([name,args,expected,hidden=false])=>({name,args,expected,hidden}));
type Raw=Pick<Exercise,'id'|'statement'|'prototype'|'starter'|'allowedFunctions'|'testCases'|'harness'|'hints'|'solution'>&{expectedFiles?:string[];linkFlags?:string[];defines?:Record<string,string>};
function build(raw:Raw):Exercise{
  const s=specs.find(item=>item.id===raw.id)!;
  return {...raw,slug:raw.id,title:s.title,category:s.category,difficulty:s.difficulty,estimatedMinutes:Math.max(5,s.difficulty*6),skills:[s.skillId],prerequisites:[...s.prerequisites],expectedFiles:raw.expectedFiles??[raw.id+'.c'],normalTimeTarget:s.difficulty*360,hardTimeTarget:s.difficulty*210,sourceType:'original',source,license:'CC0-1.0 pour le texte, les tests et la solution Ft_Next.',examRelevance:s.importance,version:1,available:true};
}

const gnlPrototype='#ifndef BUFFER_SIZE\n# define BUFFER_SIZE 42\n#endif\nchar *get_next_line(int fd);';
const gnlHarness=String.raw`#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define GUARD 16
#define SLOTS 4096
#define PAD 0xA5
#define FRESH 0x5A

typedef struct s_slot
{
	unsigned char	*ptr;
	size_t			size;
}	t_slot;

static t_slot	g_slots[SLOTS];

void	*__real_malloc(size_t size);
void	__real_free(void *ptr);
ssize_t	__real_read(int fd, void *buf, size_t count);
char	*get_next_line(int fd);

static void	die(const char *msg)
{
	fputs(msg, stdout);
	fflush(stdout);
	_exit(3);
}

static t_slot	*find_slot(const void *ptr)
{
	int	i;

	i = 0;
	while (i < SLOTS)
	{
		if (g_slots[i].ptr == ptr)
			return (&g_slots[i]);
		i++;
	}
	return (NULL);
}

static t_slot	*find_owner(const void *ptr)
{
	int	i;

	i = 0;
	while (i < SLOTS)
	{
		if (g_slots[i].ptr && (const unsigned char *)ptr >= g_slots[i].ptr
			&& (const unsigned char *)ptr <= g_slots[i].ptr + g_slots[i].size)
			return (&g_slots[i]);
		i++;
	}
	return (NULL);
}

static void	check_slot(const t_slot *slot)
{
	int	i;

	i = 0;
	while (i < GUARD)
	{
		if (slot->ptr[i - GUARD] != PAD || slot->ptr[slot->size + i] != PAD)
			die("ECRITURE HORS DE LA ZONE ALLOUEE\n");
		i++;
	}
}

static void	check_all(void)
{
	int	i;

	i = 0;
	while (i < SLOTS)
	{
		if (g_slots[i].ptr)
			check_slot(&g_slots[i]);
		i++;
	}
}

void	*__wrap_malloc(size_t size)
{
	unsigned char	*base;
	t_slot			*slot;

	slot = find_slot(NULL);
	if (slot == NULL)
		return (__real_malloc(size));
	base = __real_malloc(size + 2 * GUARD);
	if (base == NULL)
		return (NULL);
	memset(base, PAD, GUARD);
	memset(base + GUARD, FRESH, size);
	memset(base + GUARD + size, PAD, GUARD);
	slot->ptr = base + GUARD;
	slot->size = size;
	return (base + GUARD);
}

void	__wrap_free(void *ptr)
{
	t_slot	*slot;

	if (ptr == NULL)
		return ;
	slot = find_slot(ptr);
	if (slot == NULL)
	{
		__real_free(ptr);
		return ;
	}
	check_slot(slot);
	slot->ptr = NULL;
	__real_free((unsigned char *)ptr - GUARD);
}

ssize_t	__wrap_read(int fd, void *buf, size_t count)
{
	static const size_t	chunks[] = {1, 3, 2};
	static size_t		turn;
	t_slot				*owner;
	size_t				want;
	ssize_t				got;

	owner = find_owner(buf);
	if (owner && (unsigned char *)buf + count > owner->ptr + owner->size)
		die("LECTURE HORS DE LA ZONE ALLOUEE\n");
	want = chunks[turn++ % 3];
	if (want > count)
		want = count;
	got = __real_read(fd, buf, want);
	if (got >= 0 && (size_t)got < count)
		memset((unsigned char *)buf + got, 'Z', count - (size_t)got);
	return (got);
}

int main(int argc, char **argv)
{
	int		fds[2];
	char	*line;
	int		count;
	size_t	done;
	size_t	len;
	ssize_t	written;

	if (argc < 2)
		return (2);
	if (argc == 3 && argv[2][0] == 'b')
	{
		line = get_next_line(-1);
		puts(line ? "ligne inattendue" : "NULL");
		return (0);
	}
	if (pipe(fds) != 0)
		return (2);
	len = strlen(argv[1]);
	done = 0;
	while (done < len)
	{
		written = write(fds[1], argv[1] + done, len - done);
		if (written <= 0)
			return (2);
		done += (size_t)written;
	}
	close(fds[1]);
	count = 0;
	while (count < 1000 && (line = get_next_line(fds[0])) != NULL)
	{
		size_t i;

		check_all();
		putchar('[');
		for (i = 0; line[i]; i++)
		{
			if (line[i] == '\n')
				fputs("\\n", stdout);
			else
				putchar(line[i]);
		}
		puts("]");
		free(line);
		count++;
	}
	check_all();
	line = get_next_line(fds[0]);
	check_all();
	puts(line ? "reprise inattendue" : "fin");
	free(line);
	return (0);
}
`;
const gnlLine=(text:string)=>'['+text.replace(/\n/g,'\\n')+']\n';
const gnlRun=(content:string)=>content.split(/(?<=\n)/).filter(Boolean).map(gnlLine).join('')+'fin\n';
const longLine='0123456789'.repeat(15);

const scanfHarness=String.raw`#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int ft_scanf(const char *, ...);

static int feed_stdin(const char *text)
{
	int		fds[2];
	size_t	len;
	size_t	done;
	ssize_t	written;

	if (pipe(fds) != 0)
		return (-1);
	len = strlen(text);
	done = 0;
	while (done < len)
	{
		written = write(fds[1], text + done, len - done);
		if (written <= 0)
			return (-1);
		done += (size_t)written;
	}
	close(fds[1]);
	if (dup2(fds[0], 0) < 0)
		return (-1);
	close(fds[0]);
	return (0);
}

int main(int argc, char **argv)
{
	int		ret;
	int		n = -99;
	int		m = -99;
	char	word[64] = "-";
	char	a = '?';
	char	b = '?';

	if (argc != 3 || feed_stdin(argv[1]) != 0)
		return (2);
	if (!strcmp(argv[2], "int"))
	{
		ret = ft_scanf("%d", &n);
		printf("r=%d n=%d", ret, n);
	}
	else if (!strcmp(argv[2], "two"))
	{
		ret = ft_scanf("%d %d", &n, &m);
		printf("r=%d n=%d m=%d", ret, n, m);
	}
	else if (!strcmp(argv[2], "word"))
	{
		ret = ft_scanf("%s", word);
		printf("r=%d w=%s", ret, word);
	}
	else if (!strcmp(argv[2], "mix"))
	{
		ret = ft_scanf("%d %s %c", &n, word, &a);
		printf("r=%d n=%d w=%s c=%c", ret, n, word, a);
	}
	else if (!strcmp(argv[2], "chars"))
	{
		ret = ft_scanf("%c%c", &a, &b);
		printf("r=%d a=%c b=%c", ret, a, b);
	}
	else if (!strcmp(argv[2], "lit"))
	{
		ret = ft_scanf("x=%d;y=%d", &n, &m);
		printf("r=%d n=%d m=%d", ret, n, m);
	}
	else
		return (2);
	printf(" next=%d", getchar());
	return (0);
}
`;

const permutations=(letters:string):string=>{
  const sorted=[...letters].sort();
  const out:string[]=[];
  const walk=(rest:string[],prefix:string)=>{if(!rest.length){out.push(prefix);return;}rest.forEach((c,i)=>walk([...rest.slice(0,i),...rest.slice(i+1)],prefix+c));};
  walk(sorted,'');
  return out.map(line=>line+'\n').join('');
};

const exercises:Exercise[]=[
build({id:'broken_gnl',
 statement:`Le sujet fournit un get_next_line qui compile mais se comporte mal : corrige-le sans le réécrire entièrement. Contrat : get_next_line(fd) retourne la prochaine ligne lue sur fd, retour à la ligne inclus s’il existe, dans une zone allouée que l’appelant libère. Elle retourne NULL quand il n’y a plus rien à lire ou si read échoue. La dernière ligne est retournée même sans retour à la ligne final. BUFFER_SIZE est choisi à la compilation et la fonction doit marcher pour toute valeur supérieure ou égale à 1 (la garde #ifndef du prototype fournit 42 pour tes essais ; Ft_Next compile ta solution avec BUFFER_SIZE=3, volontairement petit, et read ne rend alors que 1 à 3 octets à la fois). Symptômes constatés : des lignes perdent leur premier caractère, la dernière ligne disparaît quand elle n’a pas de retour à la ligne, et un contrôleur mémoire signale une écriture hors de la zone allouée. Le correcteur surveille les zones allouées avec malloc : écrire un seul octet au-delà de la taille demandée (par exemple l’octet nul final d’une ligne) fait échouer le test, même si le programme semble fonctionner. Dans Ft_Next on rend un seul fichier, get_next_line.c ; les tests alimentent un tube à partir de l’argument du programme de test.`,
 prototype:gnlPrototype,
 starter:String.raw`/* get_next_line fourni avec le sujet : il compile, mais il est bogué. */
#include <stdlib.h>
#include <unistd.h>

static int	str_len(const char *s)
{
	int	len;

	len = 0;
	while (s && s[len])
		len++;
	return (len);
}

static int	find_newline(const char *s)
{
	int	i;

	i = 0;
	while (s && s[i])
	{
		if (s[i] == '\n')
			return (i);
		i++;
	}
	return (-1);
}

static char	*append(char *stash, const char *buf, int n)
{
	char	*joined;
	int		len;
	int		i;

	len = str_len(stash);
	joined = malloc(len + n + 1);
	if (joined == NULL)
		return (NULL);
	i = 0;
	while (i < len)
	{
		joined[i] = stash[i];
		i++;
	}
	i = 0;
	while (i < n)
	{
		joined[len + i] = buf[i];
		i++;
	}
	joined[len + n] = '\0';
	free(stash);
	return (joined);
}

static char	*extract(char **stash)
{
	char	*line;
	char	*rest;
	int		len;
	int		i;

	len = find_newline(*stash) + 1;
	if (len == 0)
		len = str_len(*stash);
	line = malloc(len);
	if (line == NULL)
		return (NULL);
	i = -1;
	while (++i < len)
		line[i] = (*stash)[i];
	line[len] = '\0';
	rest = NULL;
	if ((*stash)[len] != '\0')
		rest = append(NULL, *stash + len + 1, str_len(*stash + len + 1));
	free(*stash);
	*stash = rest;
	return (line);
}

char	*get_next_line(int fd)
{
	static char	*stash;
	char		*buf;
	ssize_t		n;

	if (fd < 0 || BUFFER_SIZE <= 0)
		return (NULL);
	buf = malloc(BUFFER_SIZE);
	if (buf == NULL)
		return (NULL);
	n = 1;
	while (find_newline(stash) < 0 && n > 0)
	{
		n = read(fd, buf, BUFFER_SIZE);
		if (n > 0)
			stash = append(stash, buf, (int)n);
	}
	free(buf);
	if (n <= 0)
	{
		free(stash);
		stash = NULL;
		return (NULL);
	}
	return (extract(&stash));
}
`,
 allowedFunctions:['read','malloc','free'],harness:gnlHarness,
 linkFlags:['-Wl,--wrap=malloc','-Wl,--wrap=free','-Wl,--wrap=read'],defines:{BUFFER_SIZE:'3'},
 testCases:tc([
  ['Trois lignes',['a\nbb\nccc\n'],gnlRun('a\nbb\nccc\n')],
  ['Sans retour à la ligne final',['a\nbb\nccc'],gnlRun('a\nbb\nccc')],
  ['Entrée vide',[''],'fin\n',true],
  ['Lignes vides',['\n\n'],gnlRun('\n\n'),true],
  ['Ligne plus longue que le tampon',[longLine+'\nz\n'],gnlRun(longLine+'\nz\n'),true],
  ['Un seul caractère',['x'],gnlRun('x'),true],
  ['Descripteur invalide',['x','b'],'NULL\n',true]]),
 hints:['Teste les trois symptômes séparément avec de petites entrées : « a\\nbb\\n », puis « a\\nbb », puis une seule ligne.','Le premier caractère manquant vient de l’endroit où commence le reste mis de côté après avoir extrait une ligne.','Compte les octets d’une ligne : les caractères, plus un octet pour la terminaison. Compare avec la taille réservée.','read retournant 0 signifie fin de fichier, pas absence de données à rendre : ce qui reste en mémoire doit encore être retourné.'],
 expectedFiles:['get_next_line.c'],
 solution:String.raw`#include <stdlib.h>
#include <unistd.h>

static int	str_len(const char *s)
{
	int	len;

	len = 0;
	while (s && s[len])
		len++;
	return (len);
}

static int	find_newline(const char *s)
{
	int	i;

	i = 0;
	while (s && s[i])
	{
		if (s[i] == '\n')
			return (i);
		i++;
	}
	return (-1);
}

static char	*append(char *stash, const char *buf, int n)
{
	char	*joined;
	int		len;
	int		i;

	len = str_len(stash);
	joined = malloc(len + n + 1);
	if (joined == NULL)
		return (NULL);
	i = 0;
	while (i < len)
	{
		joined[i] = stash[i];
		i++;
	}
	i = 0;
	while (i < n)
	{
		joined[len + i] = buf[i];
		i++;
	}
	joined[len + n] = '\0';
	free(stash);
	return (joined);
}

static char	*extract(char **stash)
{
	char	*line;
	char	*rest;
	int		len;
	int		i;

	len = find_newline(*stash) + 1;
	if (len == 0)
		len = str_len(*stash);
	line = malloc(len + 1);
	if (line == NULL)
		return (NULL);
	i = -1;
	while (++i < len)
		line[i] = (*stash)[i];
	line[len] = '\0';
	rest = NULL;
	if ((*stash)[len] != '\0')
		rest = append(NULL, *stash + len, str_len(*stash + len));
	free(*stash);
	*stash = rest;
	return (line);
}

char	*get_next_line(int fd)
{
	static char	*stash;
	char		*buf;
	ssize_t		n;

	if (fd < 0 || BUFFER_SIZE <= 0)
		return (NULL);
	buf = malloc(BUFFER_SIZE);
	if (buf == NULL)
		return (NULL);
	n = 1;
	while (find_newline(stash) < 0 && n > 0)
	{
		n = read(fd, buf, BUFFER_SIZE);
		if (n > 0)
			stash = append(stash, buf, (int)n);
	}
	free(buf);
	if (n < 0 || str_len(stash) == 0)
	{
		free(stash);
		stash = NULL;
		return (NULL);
	}
	return (extract(&stash));
}
`}),
build({id:'ft_scanf',
 statement:`Écris une version réduite de scanf qui lit sur l’entrée standard avec fgetc (et ungetc pour rendre un caractère). Conversions à gérer : %s (un mot sans blanc, terminé par un octet nul ; l’appelant fournit un tampon assez grand), %d (entier décimal avec signe facultatif) et %c (un caractère exact, sans sauter les blancs). Dans le format, un blanc consomme zéro ou plusieurs blancs de l’entrée ; %s et %d sautent d’abord les blancs ; tout autre caractère du format doit se retrouver à l’identique dans l’entrée. Au premier échec, arrête-toi en laissant dans stdin le caractère qui a posé problème. Retourne le nombre de conversions réussies, ou -1 (EOF) si la fin de l’entrée est atteinte avant la moindre conversion réussie. Le programme de test branche un tube sur le descripteur 0 puis lit le caractère suivant avec getchar pour vérifier ce que tu as laissé.`,
 prototype:'int ft_scanf(const char *format, ...);',
 starter:String.raw`#include <stdarg.h>
#include <stdio.h>

int	ft_scanf(const char *format, ...)
{
	/* Lis stdin avec fgetc, gère %s, %d, %c et les blancs, retourne le nombre de conversions. */
}
`,
 allowedFunctions:['fgetc','ungetc','ferror','feof','isspace','isdigit','stdin'],harness:scanfHarness,
 testCases:tc([
  ['Un entier',['42','int'],'r=1 n=42 next=-1'],
  ['Un mot après des blancs',['  salut le monde','word'],'r=1 w=salut next=32'],
  ['Entier, mot et caractère',['12 abc Z\n','mix'],'r=3 n=12 w=abc c=Z next=10'],
  ['Entier négatif suivi de lettres',['  -17abc','int'],'r=1 n=-17 next=97',true],
  ['Aucun chiffre',['abc','int'],'r=0 n=-99 next=97',true],
  ['Entrée vide',['','int'],'r=-1 n=-99 next=-1',true],
  ['Deux entiers',['3 4','two'],'r=2 n=3 m=4 next=-1',true],
  ['Arrêt sur un mot',['7 foo','two'],'r=1 n=7 m=-99 next=102',true],
  ['%c ne saute pas les blancs',['a b','chars'],'r=2 a=a b=  next=98',true],
  ['Littéraux du format',['x=5;y=-3','lit'],'r=2 n=5 m=-3 next=-1',true],
  ['Littéral absent',['x=5,y=3','lit'],'r=1 n=5 m=-99 next=44',true]]),
 hints:['Écris une petite fonction par conversion, puis une boucle sur le format qui les appelle.','Un blanc du format se traite comme « sauter tous les blancs de l’entrée » ; ce n’est pas une comparaison de caractères.','Quand tu lis un caractère de trop (fin d’un nombre, littéral différent), rends-le avec ungetc ; EOF ne se rend pas.','Stocke le résultat avec *va_arg(ap, int *) = valeur ; passe va_list par adresse (va_list *) aux fonctions auxiliaires.'],
 expectedFiles:['ft_scanf.c'],
 solution:String.raw`#include <stdarg.h>
#include <stdio.h>

static int	is_space(int c)
{
	return (c == ' ' || (c >= '\t' && c <= '\r'));
}

static int	is_digit(int c)
{
	return (c >= '0' && c <= '9');
}

static int	next_char(int *eof)
{
	int	c;

	c = fgetc(stdin);
	if (c == EOF)
		*eof = 1;
	return (c);
}

static int	skip_spaces(int *eof)
{
	int	c;

	c = next_char(eof);
	while (c != EOF && is_space(c))
		c = next_char(eof);
	return (c);
}

static int	scan_char(va_list *ap, int *eof)
{
	int	c;

	c = next_char(eof);
	if (c == EOF)
		return (0);
	*va_arg(*ap, char *) = (char)c;
	return (1);
}

static int	scan_string(va_list *ap, int *eof)
{
	char	*out;
	int		c;
	int		len;

	c = skip_spaces(eof);
	if (c == EOF)
		return (0);
	out = va_arg(*ap, char *);
	len = 0;
	while (c != EOF && !is_space(c))
	{
		out[len++] = (char)c;
		c = next_char(eof);
	}
	out[len] = '\0';
	if (c != EOF)
		ungetc(c, stdin);
	return (1);
}

static int	scan_int(va_list *ap, int *eof)
{
	long	value;
	int		sign;
	int		c;
	int		digits;

	c = skip_spaces(eof);
	sign = 1;
	if (c == '-' || c == '+')
	{
		if (c == '-')
			sign = -1;
		c = next_char(eof);
	}
	value = 0;
	digits = 0;
	while (is_digit(c))
	{
		value = value * 10 + (c - '0');
		digits++;
		c = next_char(eof);
	}
	if (c != EOF)
		ungetc(c, stdin);
	if (digits == 0)
		return (0);
	*va_arg(*ap, int *) = (int)(sign * value);
	return (1);
}

static int	scan_conversion(char kind, va_list *ap, int *eof)
{
	if (kind == 'c')
		return (scan_char(ap, eof));
	if (kind == 's')
		return (scan_string(ap, eof));
	if (kind == 'd')
		return (scan_int(ap, eof));
	return (0);
}

static int	match_literal(char expected, int *eof)
{
	int	c;

	c = next_char(eof);
	if (c == expected)
		return (1);
	if (c != EOF)
		ungetc(c, stdin);
	return (0);
}

int	ft_scanf(const char *format, ...)
{
	va_list	ap;
	int		count;
	int		eof;
	int		c;

	va_start(ap, format);
	count = 0;
	eof = 0;
	while (*format)
	{
		if (is_space(*format))
		{
			c = skip_spaces(&eof);
			if (c != EOF)
				ungetc(c, stdin);
		}
		else if (*format == '%' && format[1])
		{
			if (!scan_conversion(*++format, &ap, &eof))
				break ;
			count++;
		}
		else if (!match_literal(*format, &eof))
			break ;
		format++;
	}
	va_end(ap);
	if (count == 0 && eof)
		return (EOF);
	return (count);
}
`}),
build({id:'permutations',
 statement:`Écris un programme qui reçoit exactement un argument : une chaîne de caractères tous différents. Il affiche toutes les permutations de ces caractères, une par ligne, dans l’ordre alphabétique croissant (code ASCII), même si l’argument n’est pas trié. Pour une chaîne vide, une seule ligne vide ; sans argument ou avec plusieurs arguments, le programme n’affiche rien. Le code de retour est 0.`,
 prototype:'int main(int argc, char **argv);',
 starter:String.raw`#include <stdlib.h>
#include <unistd.h>

int	main(int argc, char **argv)
{
	(void)argc;
	(void)argv;
	return (0);
}
`,
 allowedFunctions:['puts','malloc','calloc','realloc','free','write'],harness:'',
 testCases:tc([
  ['Trois lettres',['abc'],permutations('abc')],
  ['Argument non trié',['cab'],permutations('cab')],
  ['Une lettre',['z'],'z\n'],
  ['Quatre lettres',['dcba'],permutations('dcba'),true],
  ['Six caractères',['f5e1d3'],permutations('f5e1d3'),true],
  ['Chaîne vide',[''],'\n',true],
  ['Sans argument',[],'',true],
  ['Deux arguments',['a','b'],'',true]]),
 hints:['Une permutation se construit une position à la fois : à chaque position, essaie chaque caractère encore inutilisé.','Trie d’abord une copie de la chaîne : parcourir les caractères dans l’ordre garantit l’ordre alphabétique de la sortie.','Garde un tableau « utilisé » : marque avant l’appel récursif, démarque après.','La profondeur égale à la longueur est le cas d’arrêt : affiche alors le tampon et un retour à la ligne.'],
 expectedFiles:['permutations.c'],
 solution:String.raw`#include <stdlib.h>
#include <unistd.h>

static void	sort_letters(char *s, int len)
{
	int		i;
	int		j;
	char	key;

	i = 1;
	while (i < len)
	{
		key = s[i];
		j = i - 1;
		while (j >= 0 && s[j] > key)
		{
			s[j + 1] = s[j];
			j--;
		}
		s[j + 1] = key;
		i++;
	}
}

static void	explore(const char *letters, char *used, char *out, int len, int depth)
{
	int	i;

	if (depth == len)
	{
		out[len] = '\n';
		write(1, out, len + 1);
		return ;
	}
	i = 0;
	while (i < len)
	{
		if (!used[i])
		{
			used[i] = 1;
			out[depth] = letters[i];
			explore(letters, used, out, len, depth + 1);
			used[i] = 0;
		}
		i++;
	}
}

int	main(int argc, char **argv)
{
	char	*letters;
	char	*used;
	char	*out;
	int		len;

	if (argc != 2)
		return (0);
	len = 0;
	while (argv[1][len])
		len++;
	letters = malloc(len + 1);
	out = malloc(len + 1);
	used = calloc(len + 1, 1);
	if (letters == NULL || out == NULL || used == NULL)
		return (1);
	letters[len] = '\0';
	while (--len >= 0)
		letters[len] = argv[1][len];
	len = 0;
	while (letters[len])
		len++;
	sort_letters(letters, len);
	explore(letters, used, out, len, 0);
	free(letters);
	free(out);
	free(used);
	return (0);
}
`})
];

const lessons:Lesson[]=[
lesson('variadics','Fonctions variadiques et lecture de stdin',['exam.ft_scanf'],'ft_scanf','Une fonction variadique reçoit un nombre variable d’arguments : va_start ouvre la liste, va_arg en extrait un en précisant son type, va_end la ferme. ft_scanf les combine avec fgetc et ungetc : on lit un caractère, on décide, et on rend celui qui ne convient pas.',[
 section('Parcourir les arguments variables',[
  [`#include <stdarg.h>`,`Cet en-tête fournit va_list, va_start, va_arg et va_end.`],
  [`int sum_ints(int count, ...)`,`Les points de suspension suivent au moins un paramètre nommé ; ici count dit combien de valeurs suivent.`],
  [`{`,`Début du corps.`],
  [`    va_list ap;`,`ap mémorise la position courante dans la liste des arguments variables.`],
  [`    int total = 0;`,`Accumulateur du résultat.`],
  [`    va_start(ap, count);`,`On ouvre la liste juste après le dernier paramètre nommé. Sans cet appel, ap est inutilisable.`],
  [`    while (count-- > 0)`,`On extrait exactement autant de valeurs que promis par l’appelant ; en lire une de plus est un comportement indéfini.`],
  [`        total += va_arg(ap, int);`,`va_arg retourne l’argument suivant en l’interprétant comme un int. Le type demandé doit être celui que l’appelant a réellement passé.`],
  [`    va_end(ap);`,`On referme la liste avant de quitter la fonction.`],
  [`    return (total);`,`sum_ints(3, 4, 5, 6) retourne 15.`],
  [`}`,`Fin de la fonction.`]
 ],[{state:'count = 3 · ap → 4',explanation:'Le premier va_arg lira 4.'},{state:'total = 4 · ap → 5',explanation:'La liste avance toute seule à chaque va_arg.'},{state:'total = 15 · ap fermé',explanation:'Après va_end, on ne lit plus rien.'}]),
 section('Un format pilote la lecture',[
  [`int count = 0;`,`Nombre de conversions réussies : ce sera la valeur de retour.`],
  [`while (*format)`,`On avance dans le format jusqu’à son octet nul.`],
  [`{`,`Début du tour de boucle.`],
  [`    if (*format == '%' && format[1] == 'd')`,`Un pourcent suivi d’une lettre annonce une conversion ; on regarde la lettre sans l’avoir consommée.`],
  [`    {`,`Bloc de la conversion entière.`],
  [`        int *target = va_arg(ap, int *);`,`Pour une fonction de type scanf, l’argument est une adresse : on extrait un int *, pas un int.`],
  [`        *target = 42;`,`On écrit à l’adresse fournie par l’appelant ; c’est ainsi que l’appelant récupère la valeur.`],
  [`        count++;`,`Une conversion de plus a réussi.`],
  [`        format++;`,`On saute la lettre d (le pourcent est sauté par l’incrément commun).`],
  [`    }`,`Fin du bloc.`],
  [`    format++;`,`Dans le vrai code, les autres cas (%s, %c, blancs, littéraux) se traitent avant cet incrément.`],
  [`}`,`Fin de la boucle.`]
 ]),
 section('Lire, regarder, rendre un caractère',[
  [`int c = fgetc(stdin);`,`fgetc lit un octet sur l’entrée standard. Il retourne un int : une valeur de 0 à 255, ou EOF (négatif) à la fin.`],
  [`if (c == EOF)`,`Il faut comparer avec EOF avant de convertir c en char, sinon l’octet 255 ressemble à EOF.`],
  [`    return (count);`,`Plus rien à lire : on s’arrête avec ce qui a déjà réussi.`],
  [`if (c < '0' || c > '9')`,`Le caractère lu n’est pas un chiffre : il ne fait pas partie du nombre.`],
  [`    ungetc(c, stdin);`,`On le rend au flux : le prochain fgetc, ou le getchar de l’appelant, le relira. ungetc garantit un seul caractère rendu.`],
  [`value = value * 10 + (c - '0');`,`Pour un chiffre, on décale la valeur d’un rang décimal et on ajoute le nouveau chiffre.`]
 ],[{state:'entrée "42abc"',explanation:'Le curseur est avant le 4.'},{state:'lus 4 puis 2 · value = 42',explanation:'Chaque chiffre est consommé et accumulé.'},{state:'lu a · rendu par ungetc',explanation:'Le flux est de nouveau positionné sur a ; la lecture suivante le retrouve.'}]),
 section('Blancs, échecs et valeur de retour',[
  [`if (is_space(*format))`,`Un blanc du format signifie « zéro ou plusieurs blancs dans l’entrée ».`],
  [`    c = skip_spaces();`,`Cette fonction consomme les blancs et retourne le premier caractère qui n’en est pas un.`],
  [`if (c != EOF)`,`On ne rend pas EOF : ce n’est pas un caractère.`],
  [`    ungetc(c, stdin);`,`Le caractère qui a arrêté le saut doit rester disponible pour la conversion suivante.`],
  [`if (!scan_int(&ap))`,`Un échec de conversion termine toute la lecture : on sort de la boucle, on ne continue pas avec le format restant.`],
  [`    break ;`,`Le caractère fautif a déjà été rendu par la fonction de conversion.`],
  [`return (count == 0 && eof ? EOF : count);`,`Aucune conversion et fin d’entrée : -1. Sinon, le nombre de conversions réussies, éventuellement 0.`]
 ])],['pointers']),
lesson('stdin-buffers','Tampons, lectures partielles et lignes',['exam.broken_gnl'],'broken_gnl','read remplit un tampon avec au plus BUFFER_SIZE octets et retourne le nombre lu : 0 en fin de fichier, -1 en cas d’erreur. Une ligne peut commencer dans une lecture et se terminer dans une autre ; il faut donc garder le reste d’un appel à l’autre.',[
 section('Ce que retourne read',[
  [`char buf[BUFFER_SIZE];`,`Tampon local ; avec une grande valeur de BUFFER_SIZE il vaut mieux allouer. Il n’est pas initialisé et n’est pas une chaîne.`],
  [`ssize_t n = read(fd, buf, BUFFER_SIZE);`,`read demande au plus BUFFER_SIZE octets ; sur un tube ou un terminal, il peut en rendre moins.`],
  [`if (n < 0)`,`Erreur (descripteur invalide, par exemple) : il faut le signaler par NULL, pas boucler.`],
  [`if (n == 0)`,`Fin de fichier : il n’y aura plus d’octets, mais il peut rester un dernier morceau déjà mis de côté.`],
  [String.raw`/* buf[n] ne vaut pas '\0' */`,`read n’écrit jamais de terminaison ; on travaille avec n, ou on la place soi-même en buf[n].`]
 ]),
 section('Garder le reste entre deux appels',[
  [`static char *stash;`,`Une variable statique garde sa valeur d’un appel à l’autre : c’est la mémoire de la fonction.`],
  [`while (find_newline(stash) < 0 && n > 0)`,`Tant que le stock ne contient pas de retour à la ligne et que read rend des octets, on lit encore.`],
  [`    stash = append(stash, buf, n);`,`On colle les octets lus à la fin du stock dans une nouvelle zone, puis l’ancienne est libérée.`],
  [`line = malloc(len + 1);`,`Une ligne de len caractères occupe len + 1 octets avec sa terminaison.`],
  [String.raw`line[len] = '\0';`,`Cette écriture n’est valide que si le + 1 de la ligne précédente est présent.`],
  [`rest = copy_of(*stash + len);`,`Le reste commence juste après la ligne extraite, ni avant ni un caractère plus loin.`],
  [`free(*stash); *stash = rest;`,`L’ancien stock disparaît, le reste devient le nouveau stock (ou NULL s’il est vide).`]
 ],[{state:'stock "a\\nbb\\n" · BUFFER_SIZE 4',explanation:'Un seul read a rapporté tout le contenu : deux lignes sont prêtes.'},{state:'ligne "a\\n" · reste "bb\\n"',explanation:'Le reste commence à l’octet qui suit le retour à la ligne.'},{state:'ligne "bb\\n" · reste NULL',explanation:'Un stock vide est représenté par NULL.'}]),
 section('Déboguer un get_next_line qui ment',[
  [`/* symptôme : le premier caractère manque */`,`Cherche un décalage de un octet quand on découpe le stock : début du reste, ou index de départ de la copie.`],
  [`/* symptôme : la dernière ligne disparaît */`,`Regarde le traitement de read == 0 : si le stock n’est pas vide, il contient une ligne à retourner.`],
  [`/* symptôme : crash ou corruption mémoire */`,`Recompte chaque malloc : taille utile plus un octet de terminaison, et chaque écriture qui suit.`],
  [`/* symptôme : boucle infinie */`,`Vérifie que chaque tour consomme quelque chose : soit des octets lus, soit une ligne retirée du stock.`],
  [`/* test minimal */`,`Une entrée de deux lignes, la même sans retour à la ligne final, une entrée vide, un descripteur invalide : quatre cas suffisent à localiser la plupart des bogues.`]
 ])],['malloc','strings']),
lesson('backtracking','Retour arrière : choisir, explorer, défaire',['exam.permutations'],'permutations','Le retour arrière construit une solution morceau par morceau. À chaque étape on choisit parmi les options encore possibles, on explore la suite par un appel récursif, puis on annule le choix pour essayer l’option suivante. Parcourir les options dans l’ordre donne une sortie ordonnée.',[
 section('Le schéma choisir, explorer, défaire',[
  [`static void explore(int depth)`,`depth est le nombre de choix déjà faits ; c’est aussi la prochaine position à remplir.`],
  [`{`,`Début du corps.`],
  [`    if (depth == len)`,`Cas d’arrêt : toutes les positions sont remplies, on a une solution complète.`],
  [`    {`,`Bloc du cas d’arrêt.`],
  [`        report();`,`On affiche ou on compte la solution ; ensuite, on revient à l’appelant.`],
  [`        return ;`,`Sans ce retour, on continuerait à chercher des options inexistantes.`],
  [`    }`,`Fin du bloc.`],
  [`    for (int i = 0; i < len; i++)`,`On essaie chaque option dans un ordre fixe : cet ordre fixe l’ordre des solutions.`],
  [`        if (!used[i])`,`Une option déjà prise dans la solution en cours est interdite.`],
  [`            { used[i] = 1; out[depth] = letters[i]; explore(depth + 1); used[i] = 0; }`,`Choisir (marquer et écrire), explorer (appel récursif), défaire (démarquer). Si on oublie de défaire, les branches suivantes seront appauvries.`],
  [`}`,`Fin de la fonction.`]
 ]),
 section('Dérouler les appels pour abc',[
  [`explore(0)`,`Position 0 : trois options, a, b, c, essayées dans cet ordre.`],
  [`    choisir a → explore(1)`,`Position 1 : b puis c restent possibles.`],
  [`        choisir b → explore(2) → choisir c → explore(3)`,`Profondeur 3 : on affiche abc, puis on remonte en démarquant c.`],
  [`        choisir c → explore(2) → choisir b → explore(3)`,`On affiche acb ; la position 1 n’a plus d’option, on remonte.`],
  [`    choisir b → explore(1)`,`On défait a, et on essaie b en première position : les sorties continuent par bac puis bca.`],
  [`    choisir c → explore(1)`,`Dernière option de la position 0 : cab puis cba.`]
 ],[{state:'abc · acb',explanation:'Les deux sorties de la branche a.'},{state:'bac · bca',explanation:'Les deux sorties de la branche b.'},{state:'cab · cba',explanation:'Les deux sorties de la branche c : six permutations au total, soit 3 × 2 × 1.'}]),
 section('Ordre, mémoire et coût',[
  [`sort_letters(letters, len);`,`Trier une copie avant d’explorer : l’argument peut être dans le désordre, la sortie doit rester alphabétique.`],
  [`letters = malloc(len + 1);`,`On travaille sur une copie : on ne modifie pas argv. Un octet de plus pour la terminaison.`],
  [`used = calloc(len + 1, 1);`,`calloc met tous les marqueurs à zéro : aucune lettre n’est encore prise.`],
  [String.raw`out[len] = '\n';`,`Le retour à la ligne est ajouté dans le tampon : une seule écriture par permutation.`],
  [`write(1, out, len + 1);`,`n caractères distincts donnent n! lignes ; 8 lettres en font déjà 40320, d’où l’intérêt de ne pas multiplier les appels système.`],
  [`free(letters); free(out); free(used);`,`Chaque allocation du programme est libérée avant de rendre la main.`]
 ])],['strings','argv'])
];

export const rank03Core:ContentPack={
  specs,
  exercises,
  placements:{
    broken_gnl:[{track:'rank03',level:1,pool:'current'}],
    ft_scanf:[{track:'rank03',level:1,pool:'current'}],
    permutations:[{track:'rank03',level:2,pool:'current'}]
  },
  lessons,
  lessonSkillLinks:{}
};

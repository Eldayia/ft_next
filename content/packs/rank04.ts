import type {Exercise,Lesson,TestCase} from '../../src/core/types.js';
import type {PublicExamSpec} from '../public-exam-bank.js';
import {section,lesson} from '../lesson-builders.js';
import type {ContentPack} from './index.js';

const source='Adaptation pédagogique originale Ft_Next ; liste de sujets recoupée avec testeur_des_fous (MIT) et d’autres dépôts publics ; non officiel.';
const spec=(id:string,category:string,prerequisites:string[],importance=.3):PublicExamSpec=>({id,title:id,category,difficulty:5,prerequisites,skillId:'exam.'+id,importance});
const specs:PublicExamSpec[]=[
  spec('ft_popen','Processus',['pointers','argv']),
  spec('picoshell','Processus',['pointers','argv']),
  spec('sandbox','Processus',['pointers']),
  spec('argo','Parseurs',['malloc','strings']),
  spec('vbc','Parseurs',['strings','atoi']),
  spec('microshell','Processus',['argv','strings'],.15)
];
type Opt={hidden?:boolean;stdin?:string;exitCode?:number;stderr?:string};
const tc=(items:[string,string[],string,Opt?][]):TestCase[]=>items.map(([name,args,expected,o={}])=>({name,args,expected,hidden:o.hidden??false,...(o.stdin!==undefined?{stdin:o.stdin}:{}),...(o.exitCode!==undefined?{exitCode:o.exitCode}:{}),...(o.stderr!==undefined?{stderr:o.stderr}:{})}));
type Raw=Pick<Exercise,'id'|'statement'|'prototype'|'starter'|'allowedFunctions'|'testCases'|'harness'|'hints'|'solution'>&{expectedFiles?:string[]};
function build(raw:Raw):Exercise{
  const s=specs.find(item=>item.id===raw.id)!;
  return {...raw,slug:raw.id,title:s.title,category:s.category,difficulty:s.difficulty,estimatedMinutes:Math.max(5,s.difficulty*6),skills:[s.skillId],prerequisites:[...s.prerequisites],expectedFiles:raw.expectedFiles??[raw.id+'.c'],normalTimeTarget:s.difficulty*360,hardTimeTarget:s.difficulty*210,sourceType:'original',source,license:'CC0-1.0 pour le texte, les tests et la solution Ft_Next.',examRelevance:s.importance,version:1,available:true};
}
const seq=(from:number,to:number)=>Array.from({length:to-from+1},(_,i)=>String(from+i)+'\n').join('');

/* ---------- ft_popen ---------- */
const popenHarness=String.raw`#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <sys/types.h>
#include <sys/wait.h>

int ft_popen(const char *file, char *const argv[], char type);

static void reap(void)
{
	int	status;
	int	count = 0;
	int	normal = 1;

	while (wait(&status) > 0)
	{
		count++;
		if (!WIFEXITED(status))
			normal = 0;
	}
	printf("fils=%d %s\n", count, normal ? "normal" : "anormal");
}

static void drain(int fd, int show)
{
	char	buf[512];
	ssize_t	n;
	size_t	total = 0;
	size_t	i;
	int		lines = 0;

	while ((n = read(fd, buf, sizeof buf)) > 0)
	{
		if (show)
			fwrite(buf, 1, (size_t)n, stdout);
		total += (size_t)n;
		for (i = 0; i < (size_t)n; i++)
			if (buf[i] == '\n')
				lines++;
	}
	if (!show)
		printf("octets=%lu lignes=%d\n", (unsigned long)total, lines);
}

int main(int argc, char **argv)
{
	char *const	echo[] = {"echo", "bonjour", "le", "monde", NULL};
	char *const	seq[] = {"seq", "1", "20000", NULL};
	char *const	tr[] = {"tr", "a-z", "A-Z", NULL};
	char *const	cat[] = {"cat", NULL};
	char *const	absent[] = {"commande_introuvable_ft", NULL};
	int			fd;
	int			before;
	int			after;

	setvbuf(stdout, NULL, _IONBF, 0);
	if (argc != 2)
		return (2);
	if (!strcmp(argv[1], "lire"))
	{
		fd = ft_popen("echo", echo, 'r');
		if (fd < 0)
			return (printf("ret=%d\n", fd), 0);
		printf("recu: ");
		drain(fd, 1);
		close(fd);
		reap();
	}
	else if (!strcmp(argv[1], "gros"))
	{
		fd = ft_popen("seq", seq, 'r');
		if (fd < 0)
			return (printf("ret=%d\n", fd), 0);
		drain(fd, 0);
		close(fd);
		reap();
	}
	else if (!strcmp(argv[1], "ecrire"))
	{
		fd = ft_popen("tr", tr, 'w');
		if (fd < 0)
			return (printf("ret=%d\n", fd), 0);
		if (write(fd, "bonjour\n", 8) != 8)
			return (2);
		close(fd);
		reap();
	}
	else if (!strcmp(argv[1], "ecrire-cat"))
	{
		fd = ft_popen("cat", cat, 'w');
		if (fd < 0)
			return (printf("ret=%d\n", fd), 0);
		if (write(fd, "un\ndeux\ntrois\n", 14) != 14)
			return (2);
		close(fd);
		reap();
	}
	else if (!strcmp(argv[1], "absent"))
	{
		fd = ft_popen("commande_introuvable_ft", absent, 'r');
		if (fd < 0)
			return (printf("ret=%d\n", fd), 0);
		drain(fd, 0);
		close(fd);
		reap();
	}
	else if (!strcmp(argv[1], "type"))
		printf("ret=%d\n", ft_popen("echo", echo, 'x'));
	else if (!strcmp(argv[1], "null"))
		printf("ret=%d\n", ft_popen(NULL, echo, 'r'));
	else if (!strcmp(argv[1], "fd"))
	{
		before = dup(1);
		close(before);
		fd = ft_popen("echo", echo, 'r');
		if (fd < 0)
			return (printf("ret=%d\n", fd), 0);
		printf("recu: ");
		drain(fd, 1);
		close(fd);
		fd = ft_popen("cat", cat, 'w');
		if (fd < 0)
			return (printf("ret=%d\n", fd), 0);
		if (write(fd, "ok\n", 3) != 3)
			return (2);
		close(fd);
		reap();
		after = dup(1);
		close(after);
		printf("fd=%s\n", before == after ? "ok" : "fuite");
	}
	else
		return (2);
	return (0);
}
`;

/* ---------- picoshell ---------- */
const picoHarness=String.raw`#include <stdio.h>
#include <string.h>
#include <unistd.h>

int picoshell(char **cmds[]);

int main(int argc, char **argv)
{
	char	*echo1[] = {"echo", "bonjour monde", NULL};
	char	*tr1[] = {"tr", "a-z", "A-Z", NULL};
	char	*seq1[] = {"seq", "1", "20", NULL};
	char	*grep1[] = {"grep", "1", NULL};
	char	*sort1[] = {"sort", "-r", NULL};
	char	*tail3[] = {"tail", "-n", "3", NULL};
	char	*seq100[] = {"seq", "1", "100", NULL};
	char	*cat1[] = {"cat", NULL};
	char	*tail2[] = {"tail", "-n", "2", NULL};
	char	*echo2[] = {"echo", "abc", NULL};
	char	*grep2[] = {"grep", "zzz", NULL};
	char	*absent[] = {"commande_introuvable_ft", NULL};
	char	**simple[] = {echo1, NULL};
	char	**deux[] = {echo1, tr1, NULL};
	char	**quatre[] = {seq1, grep1, sort1, tail3, NULL};
	char	**dix[] = {seq100, cat1, cat1, cat1, cat1, cat1, cat1, cat1, cat1, tail2, NULL};
	char	**echec[] = {echo2, grep2, NULL};
	char	**manquant[] = {echo1, absent, NULL};
	char	**manquant_debut[] = {absent, cat1, NULL};
	char	**entree[] = {cat1, tr1, NULL};
	char	**aucun[] = {NULL};
	char	***chosen;
	int		before;
	int		after;
	int		ret;

	setvbuf(stdout, NULL, _IONBF, 0);
	if (argc != 2)
		return (2);
	if (!strcmp(argv[1], "simple"))
		chosen = simple;
	else if (!strcmp(argv[1], "deux"))
		chosen = deux;
	else if (!strcmp(argv[1], "quatre"))
		chosen = quatre;
	else if (!strcmp(argv[1], "dix"))
		chosen = dix;
	else if (!strcmp(argv[1], "echec"))
		chosen = echec;
	else if (!strcmp(argv[1], "manquant"))
		chosen = manquant;
	else if (!strcmp(argv[1], "manquant-debut"))
		chosen = manquant_debut;
	else if (!strcmp(argv[1], "entree"))
		chosen = entree;
	else if (!strcmp(argv[1], "aucun"))
		chosen = aucun;
	else
		return (2);
	before = dup(1);
	close(before);
	ret = picoshell(chosen);
	after = dup(1);
	close(after);
	printf("retour=%d fd=%s\n", ret, before == after ? "ok" : "fuite");
	return (0);
}
`;

/* ---------- sandbox ---------- */
const sandboxHarness=String.raw`#include <signal.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/resource.h>
#include <sys/types.h>
#include <sys/wait.h>

int sandbox(void (*f)(void), unsigned int timeout, bool verbose);

static void f_nice(void)
{
}

static void f_exit0(void)
{
	exit(0);
}

static void f_exit3(void)
{
	exit(3);
}

static void f_segv(void)
{
	raise(SIGSEGV);
}

static void f_term(void)
{
	kill(getpid(), SIGTERM);
}

static void f_loop(void)
{
	while (1)
		;
}

static void f_slow(void)
{
	struct timespec	delay;

	delay.tv_sec = 0;
	delay.tv_nsec = 300000000;
	nanosleep(&delay, NULL);
}

int main(int argc, char **argv)
{
	struct rlimit	no_core;
	void			(*f)(void);
	bool			verbose;
	int				ret;
	unsigned int	left;
	int				leftover;

	setvbuf(stdout, NULL, _IONBF, 0);
	no_core.rlim_cur = 0;
	no_core.rlim_max = 0;
	setrlimit(RLIMIT_CORE, &no_core);
	if (argc != 3)
		return (2);
	if (!strcmp(argv[1], "nice"))
		f = f_nice;
	else if (!strcmp(argv[1], "exit0"))
		f = f_exit0;
	else if (!strcmp(argv[1], "exit3"))
		f = f_exit3;
	else if (!strcmp(argv[1], "segv"))
		f = f_segv;
	else if (!strcmp(argv[1], "term"))
		f = f_term;
	else if (!strcmp(argv[1], "loop"))
		f = f_loop;
	else if (!strcmp(argv[1], "slow"))
		f = f_slow;
	else
		return (2);
	verbose = argv[2][0] == 'v';
	ret = sandbox(f, 1, verbose);
	left = alarm(0);
	leftover = waitpid(-1, NULL, WNOHANG);
	printf("retour=%d alarme=%s fils=%s\n", ret, left == 0 ? "ok" : "restante",
		leftover < 0 ? "ok" : "restant");
	return (0);
}
`;
const sbxNice='Fonction saine\n';
const sbxBad=(why:string)=>'Fonction defectueuse : '+why+'\n';
const sbxEnd=(ret:number)=>`retour=${ret} alarme=ok fils=ok\n`;

/* ---------- argo ---------- */
const argoPrototype=String.raw`#include <stddef.h>
#include <stdio.h>

#define J_INT 0
#define J_STR 1
#define J_OBJ 2

typedef struct s_jnode
{
	int				kind;
	long			number;
	char			*text;
	size_t			count;
	char			**keys;
	struct s_jnode	*items;
}	t_jnode;

int	argo(t_jnode *out, FILE *in);`;
const argoHarness=String.raw`#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define J_INT 0
#define J_STR 1
#define J_OBJ 2

typedef struct s_jnode
{
	int				kind;
	long			number;
	char			*text;
	size_t			count;
	char			**keys;
	struct s_jnode	*items;
}	t_jnode;

int	argo(t_jnode *out, FILE *in);

static void	print_text(const char *s)
{
	putchar('"');
	while (*s)
	{
		if (*s == '"' || *s == '\\')
			putchar('\\');
		putchar(*s);
		s++;
	}
	putchar('"');
}

static void	print_node(const t_jnode *n)
{
	size_t	i;

	if (n->kind == J_INT)
		printf("%ld", n->number);
	else if (n->kind == J_STR)
		print_text(n->text);
	else
	{
		putchar('{');
		for (i = 0; i < n->count; i++)
		{
			if (i > 0)
				putchar(',');
			print_text(n->keys[i]);
			putchar(':');
			print_node(&n->items[i]);
		}
		putchar('}');
	}
}

static void	free_node(t_jnode *n)
{
	size_t	i;

	if (n->kind == J_STR)
		free(n->text);
	if (n->kind != J_OBJ)
		return ;
	for (i = 0; i < n->count; i++)
	{
		free(n->keys[i]);
		free_node(&n->items[i]);
	}
	free(n->keys);
	free(n->items);
}

int main(int argc, char **argv)
{
	int		fds[2];
	FILE	*in;
	t_jnode	root;
	size_t	len;
	int		ret;

	if (argc != 2 || pipe(fds) != 0)
		return (2);
	len = strlen(argv[1]);
	if (len > 0 && write(fds[1], argv[1], len) != (ssize_t)len)
		return (2);
	close(fds[1]);
	in = fdopen(fds[0], "r");
	if (in == NULL)
		return (2);
	memset(&root, 0, sizeof root);
	ret = argo(&root, in);
	if (ret == 1)
	{
		print_node(&root);
		putchar('\n');
		free_node(&root);
	}
	else
		printf("erreur ret=%d\n", ret);
	fclose(in);
	return (0);
}
`;

const exercises:Exercise[]=[
build({id:'ft_popen',
 statement:`Écris int ft_popen(const char *file, char *const argv[], char type) : elle lance la commande file (cherchée dans le PATH, argv est sa liste d’arguments terminée par NULL, argv[0] compris) dans un processus fils et retourne un descripteur de fichier relié à ce fils. Si type vaut 'r', le descripteur sert à lire ce que le fils écrit sur sa sortie standard. Si type vaut 'w', ce que le parent écrit dans le descripteur arrive sur l’entrée standard du fils. Retourne -1 si file ou argv vaut NULL, si type n’est ni 'r' ni 'w', ou si pipe ou fork échoue. Le parent ne garde que le descripteur retourné : l’autre extrémité du tube doit être fermée dans les deux processus qui n’en ont pas besoin, sinon le lecteur n’atteint jamais la fin de fichier. Si execvp échoue, le fils termine avec _exit(127) sans rien afficher ; la fonction a malgré tout retourné un descripteur valide (qui donnera immédiatement une fin de fichier en lecture). Tu n’attends pas le fils : l’appelant le fait. Dans Ft_Next on rend un seul fichier, ft_popen.c.`,
 prototype:'int ft_popen(const char *file, char *const argv[], char type);',
 starter:String.raw`#include <unistd.h>
#include <sys/types.h>

int	ft_popen(const char *file, char *const argv[], char type)
{
	/* pipe, fork, dup2 dans le fils, execvp, fermer les extrémités inutiles */
	(void)file;
	(void)argv;
	(void)type;
	return (-1);
}
`,
 allowedFunctions:['pipe','fork','dup2','close','execvp','_exit'],harness:popenHarness,
 testCases:tc([
  ['Lecture de la sortie d’echo',['lire'],'recu: bonjour le monde\nfils=1 normal\n'],
  ['Écriture vers tr',['ecrire'],'BONJOUR\nfils=1 normal\n'],
  ['Lecture plus grosse que le tube',['gros'],`octets=${seq(1,20000).length} lignes=20000\nfils=1 normal\n`,{hidden:true}],
  ['Écriture vers cat',['ecrire-cat'],'un\ndeux\ntrois\nfils=1 normal\n',{hidden:true}],
  ['Commande introuvable',['absent'],'octets=0 lignes=0\nfils=1 normal\n',{hidden:true}],
  ['Type invalide',['type'],'ret=-1\n',{hidden:true}],
  ['Fichier NULL',['null'],'ret=-1\n',{hidden:true}],
  ['Aucun descripteur ne fuit',['fd'],'recu: bonjour le monde\nok\nfils=2 normal\nfd=ok\n',{hidden:true}]]),
 hints:['Le tube a deux extrémités : fds[0] se lit, fds[1] s’écrit. Pour type \'r\', le fils écrit (il garde fds[1]) et le parent lit (il garde fds[0]) ; pour \'w\', c’est l’inverse.','Dans le fils : dup2 place l’extrémité utile sur le descripteur 1 (mode \'r\') ou 0 (mode \'w\'), puis il faut fermer les deux extrémités d’origine avant execvp.','Dans le parent : ferme l’extrémité qui appartient au fils juste après fork. Un lecteur ne voit la fin de fichier que lorsque tous les écrivains sont fermés.','execvp ne retourne que s’il échoue : écris _exit(127) juste après, sinon le fils continuerait d’exécuter le code de l’appelant.'],
 expectedFiles:['ft_popen.c'],
 solution:String.raw`#include <unistd.h>
#include <sys/types.h>

int	ft_popen(const char *file, char *const argv[], char type)
{
	int		fds[2];
	int		mine;
	int		theirs;
	pid_t	pid;

	if (file == NULL || argv == NULL || (type != 'r' && type != 'w'))
		return (-1);
	if (pipe(fds) < 0)
		return (-1);
	mine = fds[1];
	theirs = fds[0];
	if (type == 'r')
	{
		mine = fds[0];
		theirs = fds[1];
	}
	pid = fork();
	if (pid < 0)
	{
		close(fds[0]);
		close(fds[1]);
		return (-1);
	}
	if (pid == 0)
	{
		close(mine);
		if (dup2(theirs, type == 'r') < 0)
			_exit(127);
		close(theirs);
		execvp(file, argv);
		_exit(127);
	}
	close(theirs);
	return (mine);
}
`}),
build({id:'picoshell',
 statement:`Écris int picoshell(char **cmds[]) : cmds est un tableau terminé par NULL de commandes, chaque commande étant elle-même un tableau d’arguments terminé par NULL (cmds[i][0] est le programme, cherché dans le PATH). La fonction exécute toutes les commandes en même temps, la sortie standard de chacune étant reliée à l’entrée standard de la suivante par un tube, comme « a | b | c ». La première lit l’entrée standard du processus appelant et la dernière écrit sur sa sortie standard. Elle attend tous les fils, ferme tous les descripteurs qu’elle a ouverts, et retourne 0 si toutes les commandes ont terminé normalement avec le code 0. Elle retourne 1 dans tous les autres cas : une commande qui termine avec un code non nul ou à cause d’un signal, une commande introuvable (le fils fait alors _exit(127) sans rien afficher), ou un échec de pipe ou de fork (elle attend alors quand même les fils déjà lancés). Une liste vide retourne 0. Les tests utilisent au plus 10 commandes. Dans Ft_Next on rend un seul fichier, picoshell.c.`,
 prototype:'int picoshell(char **cmds[]);',
 starter:String.raw`#include <unistd.h>
#include <sys/wait.h>

int	picoshell(char **cmds[])
{
	/* une boucle : pipe, fork, brancher l’entrée et la sortie, exec ; puis attendre tous les fils */
	(void)cmds;
	return (1);
}
`,
 allowedFunctions:['pipe','fork','dup2','close','execvp','waitpid','_exit'],harness:picoHarness,
 testCases:tc([
  ['Une seule commande',['simple'],'bonjour monde\nretour=0 fd=ok\n'],
  ['Deux commandes',['deux'],'BONJOUR MONDE\nretour=0 fd=ok\n'],
  ['Quatre commandes',['quatre'],'11\n10\n1\nretour=0 fd=ok\n',{hidden:true}],
  ['Dix commandes',['dix'],'99\n100\nretour=0 fd=ok\n',{hidden:true}],
  ['Entrée standard du parent',['entree'],'SALUT\nretour=0 fd=ok\n',{hidden:true,stdin:'salut\n'}],
  ['Dernière commande en échec',['echec'],'retour=1 fd=ok\n',{hidden:true}],
  ['Commande introuvable à la fin',['manquant'],'retour=1 fd=ok\n',{hidden:true}],
  ['Commande introuvable au début',['manquant-debut'],'retour=1 fd=ok\n',{hidden:true}],
  ['Aucune commande',['aucun'],'retour=0 fd=ok\n',{hidden:true}]]),
 hints:['Garde une variable « entrée » : le descripteur de lecture du tube précédent, ou -1 pour la première commande. À chaque tour, crée un tube seulement s’il y a une commande suivante.','Dans le fils : dup2 de l’entrée sur 0 et de l’écriture du nouveau tube sur 1, puis ferme toutes les extrémités avant execvp. Le fils ne doit hériter d’aucun descripteur qu’il n’utilise pas.','Dans le parent, après chaque fork : ferme l’ancienne entrée et l’extrémité d’écriture du nouveau tube ; la lecture du nouveau tube devient l’entrée du tour suivant.','Attends autant de fois que tu as lancé de fils, même si un fork a échoué en route, et accumule un indicateur d’échec à chaque statut qui n’est pas « sortie normale avec le code 0 ».'],
 expectedFiles:['picoshell.c'],
 solution:String.raw`#include <unistd.h>
#include <sys/wait.h>

static int	spawn(char **cmd, int in, int fds[2])
{
	pid_t	pid;

	pid = fork();
	if (pid < 0)
		return (-1);
	if (pid == 0)
	{
		if (in >= 0)
		{
			dup2(in, 0);
			close(in);
		}
		if (fds[1] >= 0)
		{
			dup2(fds[1], 1);
			close(fds[0]);
			close(fds[1]);
		}
		execvp(cmd[0], cmd);
		_exit(127);
	}
	return (0);
}

int	picoshell(char **cmds[])
{
	int	in;
	int	fds[2];
	int	started;
	int	failed;
	int	status;
	int	i;

	in = -1;
	started = 0;
	i = 0;
	while (cmds[i] != NULL)
	{
		fds[0] = -1;
		fds[1] = -1;
		if (cmds[i + 1] != NULL && pipe(fds) < 0)
			break ;
		if (spawn(cmds[i], in, fds) < 0)
		{
			if (fds[1] >= 0)
			{
				close(fds[0]);
				close(fds[1]);
			}
			break ;
		}
		started++;
		if (in >= 0)
			close(in);
		if (fds[1] >= 0)
			close(fds[1]);
		in = fds[0];
		i++;
	}
	failed = (cmds[i] != NULL);
	if (in >= 0)
		close(in);
	while (started-- > 0)
	{
		if (waitpid(-1, &status, 0) < 0 || !WIFEXITED(status) || WEXITSTATUS(status) != 0)
			failed = 1;
	}
	return (failed);
}
`}),
build({id:'sandbox',
 statement:`Écris int sandbox(void (*f)(void), unsigned int timeout, bool verbose) : elle exécute f dans un processus fils pour juger si cette fonction est « saine ». La fonction f est saine si le fils termine avec le code 0 (retour de f ou exit(0)) avant timeout secondes (timeout vaut au moins 1). Elle est défectueuse si le fils termine avec un autre code, est tué par un signal, ou dépasse le délai : dans ce dernier cas le fils doit être tué (SIGKILL) puis attendu. La fonction retourne 1 si f est saine, 0 si elle est défectueuse, -1 si fork échoue. Le délai se mesure avec alarm et un gestionnaire SIGALRM installé par sigaction sans SA_RESTART, de sorte que waitpid soit interrompu ; avant de retourner, annule toute alarme encore programmée (alarm(0)), restaure l’ancienne action de SIGALRM et n’abandonne aucun fils (ni zombie ni processus vivant). Si verbose est vrai, écris sur la sortie standard exactement un de ces messages, suivi d’un retour à la ligne : « Fonction saine » ; « Fonction defectueuse : code de sortie N » ; « Fonction defectueuse : signal N » (N est le numéro du signal) ; « Fonction defectueuse : delai de T s depasse » (T est timeout). Sinon n’écris rien. La compilation se fait avec -std=c11 : place #define _POSIX_C_SOURCE 200809L tout en haut du fichier pour disposer de sigaction et de kill. Dans Ft_Next on rend un seul fichier, sandbox.c.`,
 prototype:'#include <stdbool.h>\nint sandbox(void (*f)(void), unsigned int timeout, bool verbose);',
 starter:String.raw`#define _POSIX_C_SOURCE 200809L
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/wait.h>

int	sandbox(void (*f)(void), unsigned int timeout, bool verbose)
{
	/* fork ; le fils lance f ; le parent arme alarm, attend avec waitpid, tue le fils si le délai est dépassé */
	(void)f;
	(void)timeout;
	(void)verbose;
	return (-1);
}
`,
 allowedFunctions:['fork','waitpid','alarm','sigaction','sigemptyset','kill','printf','exit','_exit'],harness:sandboxHarness,
 testCases:tc([
  ['Fonction saine',['nice','v'],sbxNice+sbxEnd(1)],
  ['Code de sortie 3',['exit3','v'],sbxBad('code de sortie 3')+sbxEnd(0)],
  ['Violation mémoire',['segv','v'],sbxBad('signal 11')+sbxEnd(0)],
  ['Boucle infinie',['loop','v'],sbxBad('delai de 1 s depasse')+sbxEnd(0),{hidden:true}],
  ['Signal 15',['term','v'],sbxBad('signal 15')+sbxEnd(0),{hidden:true}],
  ['exit(0) explicite',['exit0','v'],sbxNice+sbxEnd(1),{hidden:true}],
  ['Fonction lente mais dans les temps',['slow','v'],sbxNice+sbxEnd(1),{hidden:true}],
  ['Silencieux : saine',['nice','q'],sbxEnd(1),{hidden:true}],
  ['Silencieux : défectueuse',['exit3','q'],sbxEnd(0),{hidden:true}],
  ['Silencieux : délai',['loop','q'],sbxEnd(0),{hidden:true}]]),
 hints:['Le fils exécute f puis termine : exit(0) si f retourne. Le parent ne fait que mesurer et juger ; analyse le statut avec WIFEXITED / WEXITSTATUS et WIFSIGNALED / WTERMSIG.','Sans SA_RESTART (sa_flags = 0), le signal d’alarme interrompt waitpid, qui retourne -1 : c’est ton détecteur de délai. Le gestionnaire peut être vide.','Initialise tous les champs de la struct sigaction que tu utilises (sa_handler, sa_mask avec sigemptyset, sa_flags) avant de l’envoyer au système.','Sur un délai dépassé : kill(pid, SIGKILL), puis waitpid(pid, &status, 0) pour ne laisser ni zombie ni boucle infinie. Dans tous les cas, alarm(0) avant de retourner.'],
 expectedFiles:['sandbox.c'],
 solution:String.raw`#define _POSIX_C_SOURCE 200809L
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/wait.h>

static void	on_alarm(int sig)
{
	(void)sig;
}

static void	report(bool verbose, int status, int timed_out, unsigned int timeout)
{
	if (!verbose)
		return ;
	if (timed_out)
		printf("Fonction defectueuse : delai de %u s depasse\n", timeout);
	else if (WIFSIGNALED(status))
		printf("Fonction defectueuse : signal %d\n", WTERMSIG(status));
	else if (WEXITSTATUS(status) != 0)
		printf("Fonction defectueuse : code de sortie %d\n", WEXITSTATUS(status));
	else
		printf("Fonction saine\n");
}

int	sandbox(void (*f)(void), unsigned int timeout, bool verbose)
{
	struct sigaction	act;
	struct sigaction	old;
	pid_t				pid;
	int					status;
	int					timed_out;

	act.sa_handler = on_alarm;
	sigemptyset(&act.sa_mask);
	act.sa_flags = 0;
	if (sigaction(SIGALRM, &act, &old) < 0)
		return (-1);
	pid = fork();
	if (pid < 0)
	{
		sigaction(SIGALRM, &old, NULL);
		return (-1);
	}
	if (pid == 0)
	{
		f();
		exit(0);
	}
	alarm(timeout);
	timed_out = (waitpid(pid, &status, 0) < 0);
	alarm(0);
	if (timed_out)
	{
		kill(pid, SIGKILL);
		waitpid(pid, &status, 0);
	}
	sigaction(SIGALRM, &old, NULL);
	report(verbose, status, timed_out, timeout);
	return (!timed_out && WIFEXITED(status) && WEXITSTATUS(status) == 0);
}
`}),
build({id:'argo',
 statement:`Écris int argo(t_jnode *out, FILE *in) : un analyseur d’un sous-ensemble de JSON lu dans le flux in. Les types sont fournis par le prototype (macros J_INT, J_STR, J_OBJ et structure t_jnode). Valeurs acceptées : un entier (un « - » facultatif suivi d’au moins un chiffre ; il tient dans un long), une chaîne entre guillemets où seuls les échappements \\" et \\\\ existent (tout autre antislash est une erreur ; le texte est enregistré sans les antislashs d’échappement), ou un objet {"clé":valeur,"clé":valeur} dont les clés sont des chaînes, les valeurs n’importe quelle valeur (objets imbriqués compris) et qui peut être vide {}. Les clés dupliquées sont conservées dans l’ordre. Aucun blanc n’est toléré, nulle part. La valeur doit occuper tout le flux : un caractère après elle est une erreur. En cas de succès, remplis out et retourne 1 : pour J_INT le champ number ; pour J_STR le champ text (alloué avec malloc, terminé par un octet nul) ; pour J_OBJ les champs count, keys (count chaînes allouées) et items (count éléments t_jnode), les deux tableaux étant alloués avec malloc ou realloc (NULL si count vaut 0). L’appelant libère tout. En cas d’erreur de syntaxe (ou de fin de flux prématurée), retourne -1 après avoir libéré tout ce que tu avais alloué, sans lire plus loin. Dans Ft_Next on rend un seul fichier, argo.c ; les tests alimentent le flux à partir de l’argument du programme de test.`,
 prototype:argoPrototype,
 starter:String.raw`#include <stdio.h>
#include <stdlib.h>

int	argo(t_jnode *out, FILE *in)
{
	/* une fonction par règle : valeur, entier, chaîne, objet ; lis avec fgetc, rends avec ungetc */
	(void)out;
	(void)in;
	return (-1);
}
`,
 allowedFunctions:['fgetc','ungetc','malloc','realloc','free'],harness:argoHarness,
 testCases:tc([
  ['Entier',['42'],'42\n'],
  ['Entier négatif',['-17'],'-17\n'],
  ['Chaîne',['"salut"'],'"salut"\n'],
  ['Objet simple',['{"a":1}'],'{"a":1}\n'],
  ['Objets imbriqués',['{"nom":"Ada","age":36,"vide":{}}'],'{"nom":"Ada","age":36,"vide":{}}\n',{hidden:true}],
  ['Échappements',['"a\\"b\\\\c"'],'"a\\"b\\\\c"\n',{hidden:true}],
  ['Profondeur',['{"x":{"y":{"z":-5}}}'],'{"x":{"y":{"z":-5}}}\n',{hidden:true}],
  ['Clés dupliquées',['{"k":1,"k":"deux"}'],'{"k":1,"k":"deux"}\n',{hidden:true}],
  ['Valeur manquante',['{"a":}'],'erreur ret=-1\n',{hidden:true}],
  ['Objet non fermé',['{"a":1'],'erreur ret=-1\n',{hidden:true}],
  ['Chaîne non fermée',['"abc'],'erreur ret=-1\n',{hidden:true}],
  ['Caractère en trop',['12x'],'erreur ret=-1\n',{hidden:true}],
  ['Deux-points absent',['{"a" 1}'],'erreur ret=-1\n',{hidden:true}],
  ['Virgule finale',['{"a":1,}'],'erreur ret=-1\n',{hidden:true}],
  ['Échappement inconnu',['"a\\nb"'],'erreur ret=-1\n',{hidden:true}],
  ['Blanc interdit',['{"a": 1}'],'erreur ret=-1\n',{hidden:true}],
  ['Signe seul',['-'],'erreur ret=-1\n',{hidden:true}],
  ['Flux vide',[''],'erreur ret=-1\n',{hidden:true}]]),
 hints:['Écris une fonction par règle : parse_value regarde le premier caractère (guillemet, accolade, tiret ou chiffre) et délègue ; parse_object appelle parse_value pour chaque valeur, donc la récursion vient toute seule.','Pour l’entier, lis avec fgetc tant que ce sont des chiffres, puis rends le premier caractère qui n’en est pas un avec ungetc : le suivant (virgule, accolade) doit rester lisible.','Pour agrandir keys et items, realloc avec count + 1 éléments ; n’incrémente count qu’une fois la clé et la valeur toutes deux en place, ainsi une fonction free_node peut nettoyer à tout moment.','À chaque erreur, libère ce qui est déjà construit dans ce niveau (clé, valeur partielle) avant de retourner -1 ; à la fin, vérifie qu’il ne reste aucun caractère dans le flux.'],
 expectedFiles:['argo.c'],
 solution:String.raw`#include <stdio.h>
#include <stdlib.h>

static int	parse_value(t_jnode *out, FILE *in);

static void	free_node(t_jnode *node)
{
	size_t	i;

	if (node->kind == J_STR)
		free(node->text);
	if (node->kind != J_OBJ)
		return ;
	i = 0;
	while (i < node->count)
	{
		free(node->keys[i]);
		free_node(&node->items[i]);
		i++;
	}
	free(node->keys);
	free(node->items);
}

static int	push_char(char **buf, size_t *len, size_t *cap, int c)
{
	char	*grown;

	if (*len + 1 >= *cap)
	{
		grown = realloc(*buf, *cap * 2);
		if (grown == NULL)
			return (-1);
		*buf = grown;
		*cap *= 2;
	}
	(*buf)[*len] = (char)c;
	(*len)++;
	return (0);
}

static int	read_string(FILE *in, char **dst)
{
	char	*buf;
	size_t	len;
	size_t	cap;
	int		c;
	int		escaped;

	cap = 16;
	len = 0;
	buf = malloc(cap);
	if (buf == NULL)
		return (-1);
	while (1)
	{
		c = fgetc(in);
		if (c == '"')
			break ;
		escaped = (c == '\\');
		if (escaped)
			c = fgetc(in);
		if (c == EOF || (escaped && c != '"' && c != '\\')
			|| push_char(&buf, &len, &cap, c) < 0)
		{
			free(buf);
			return (-1);
		}
	}
	buf[len] = '\0';
	*dst = buf;
	return (0);
}

static int	parse_int(FILE *in, long *dst)
{
	long	value;
	long	sign;
	int		digits;
	int		c;

	sign = 1;
	value = 0;
	digits = 0;
	c = fgetc(in);
	if (c == '-')
	{
		sign = -1;
		c = fgetc(in);
	}
	while (c >= '0' && c <= '9')
	{
		value = value * 10 + (c - '0');
		digits++;
		c = fgetc(in);
	}
	if (c != EOF)
		ungetc(c, in);
	if (digits == 0)
		return (-1);
	*dst = value * sign;
	return (0);
}

static int	add_pair(t_jnode *out, FILE *in)
{
	char	*key;
	char	**keys;
	t_jnode	*items;
	t_jnode	item;

	if (fgetc(in) != '"' || read_string(in, &key) < 0)
		return (-1);
	if (fgetc(in) != ':' || parse_value(&item, in) < 0)
	{
		free(key);
		return (-1);
	}
	keys = realloc(out->keys, (out->count + 1) * sizeof(char *));
	if (keys != NULL)
		out->keys = keys;
	items = NULL;
	if (keys != NULL)
		items = realloc(out->items, (out->count + 1) * sizeof(t_jnode));
	if (items == NULL)
	{
		free(key);
		free_node(&item);
		return (-1);
	}
	out->items = items;
	out->keys[out->count] = key;
	out->items[out->count] = item;
	out->count++;
	return (0);
}

static int	parse_object(t_jnode *out, FILE *in)
{
	int	c;

	out->kind = J_OBJ;
	out->count = 0;
	out->keys = NULL;
	out->items = NULL;
	c = fgetc(in);
	if (c == '}')
		return (0);
	if (c != EOF)
		ungetc(c, in);
	while (1)
	{
		if (add_pair(out, in) < 0)
			break ;
		c = fgetc(in);
		if (c == '}')
			return (0);
		if (c != ',')
			break ;
	}
	free_node(out);
	return (-1);
}

static int	parse_value(t_jnode *out, FILE *in)
{
	int	c;

	c = fgetc(in);
	if (c == '"')
	{
		out->kind = J_STR;
		return (read_string(in, &out->text));
	}
	if (c == '{')
		return (parse_object(out, in));
	if (c == '-' || (c >= '0' && c <= '9'))
	{
		ungetc(c, in);
		out->kind = J_INT;
		return (parse_int(in, &out->number));
	}
	return (-1);
}

int	argo(t_jnode *out, FILE *in)
{
	if (parse_value(out, in) < 0)
		return (-1);
	if (fgetc(in) != EOF)
	{
		free_node(out);
		return (-1);
	}
	return (1);
}
`}),
build({id:'vbc',
 statement:`Écris un programme qui reçoit exactement un argument : une expression arithmétique, et affiche son résultat suivi d’un retour à la ligne. Grammaire : une expression est une somme ou différence de termes (opérateurs + et -, associativité à gauche) ; un terme est un produit de facteurs (opérateur *) ; un facteur est un entier décimal non signé ou une expression entre parenthèses. La multiplication est prioritaire, aucun blanc n’est toléré, et les valeurs tiennent dans un long. Erreurs : l’analyse va de gauche à droite et s’arrête à la première anomalie. Si un caractère ne peut pas apparaître à cet endroit (y compris une parenthèse fermante en trop ou un blanc), le programme écrit « erreur: caractere inattendu 'c' » sur la sortie d’erreur (c est ce caractère) ; si l’expression se termine trop tôt (y compris l’expression vide), il écrit « erreur: fin de l'expression inattendue ». Dans les deux cas il n’écrit rien sur la sortie standard et retourne 1. Avec un nombre d’arguments différent de un, il retourne 1 sans rien écrire. Dans Ft_Next on rend un seul fichier, vbc.c.`,
 prototype:'int main(int argc, char **argv);',
 starter:String.raw`#include <stdio.h>
#include <unistd.h>

int	main(int argc, char **argv)
{
	/* trois fonctions : expression (+ -), terme (*), facteur (nombre ou parenthèses) */
	(void)argc;
	(void)argv;
	return (1);
}
`,
 allowedFunctions:['printf','write','puts','putchar','exit'],harness:'',
 testCases:tc([
  ['Un nombre',['3'],'3\n'],
  ['Priorité de la multiplication',['2+3*4'],'14\n'],
  ['Parenthèses',['(2+3)*4'],'20\n'],
  ['Soustraction à gauche',['10-4-3'],'3\n',{hidden:true}],
  ['Produit de plusieurs facteurs',['2*(3+4)*5'],'70\n',{hidden:true}],
  ['Parenthèses redondantes',['((7))'],'7\n',{hidden:true}],
  ['Nombres à plusieurs chiffres',['120*30-7'],'3593\n',{hidden:true}],
  ['Opérateur sans opérande',['2+'],'',{exitCode:1,stderr:"erreur: fin de l'expression inattendue\n"}],
  ['Deux opérateurs',['2+*3'],'',{hidden:true,exitCode:1,stderr:"erreur: caractere inattendu '*'\n"}],
  ['Parenthèse non fermée',['(2+3'],'',{hidden:true,exitCode:1,stderr:"erreur: fin de l'expression inattendue\n"}],
  ['Parenthèse en trop',['2+3)'],'',{hidden:true,exitCode:1,stderr:"erreur: caractere inattendu ')'\n"}],
  ['Lettre',['a+1'],'',{hidden:true,exitCode:1,stderr:"erreur: caractere inattendu 'a'\n"}],
  ['Blanc interdit',['1 +2'],'',{hidden:true,exitCode:1,stderr:"erreur: caractere inattendu ' '\n"}],
  ['Expression vide',[''],'',{hidden:true,exitCode:1,stderr:"erreur: fin de l'expression inattendue\n"}],
  ['Parenthèses vides',['()'],'',{hidden:true,exitCode:1,stderr:"erreur: caractere inattendu ')'\n"}],
  ['Sans argument',[],'',{hidden:true,exitCode:1}],
  ['Deux arguments',['1','2'],'',{hidden:true,exitCode:1}]]),
 hints:['Trois fonctions qui s’appellent : parse_expr gère + et - en appelant parse_term, parse_term gère * en appelant parse_factor, parse_factor lit un nombre ou une parenthèse puis rappelle parse_expr.','Garde la position courante dans un pointeur global : chaque fonction consomme ce qu’elle reconnaît et laisse le reste à l’appelant. L’associativité à gauche vient d’une boucle, pas de la récursion.','Après parse_expr au niveau supérieur, la chaîne doit être épuisée : un caractère restant (par exemple « ) ») est une erreur, et un octet nul rencontré trop tôt est une fin inattendue.','Centralise les erreurs dans une fonction qui reçoit le caractère fautif : si c’est l’octet nul, message de fin d’expression ; sinon message avec le caractère ; puis exit(1).'],
 expectedFiles:['vbc.c'],
 solution:String.raw`#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

static const char	*g_pos;

static void	fail(char c)
{
	if (c == '\0')
		write(2, "erreur: fin de l'expression inattendue\n", 39);
	else
	{
		write(2, "erreur: caractere inattendu '", 29);
		write(2, &c, 1);
		write(2, "'\n", 2);
	}
	exit(1);
}

static long	parse_expr(void);

static long	parse_factor(void)
{
	long	value;

	if (*g_pos == '(')
	{
		g_pos++;
		value = parse_expr();
		if (*g_pos != ')')
			fail(*g_pos);
		g_pos++;
		return (value);
	}
	if (*g_pos < '0' || *g_pos > '9')
		fail(*g_pos);
	value = 0;
	while (*g_pos >= '0' && *g_pos <= '9')
	{
		value = value * 10 + (*g_pos - '0');
		g_pos++;
	}
	return (value);
}

static long	parse_term(void)
{
	long	value;

	value = parse_factor();
	while (*g_pos == '*')
	{
		g_pos++;
		value *= parse_factor();
	}
	return (value);
}

static long	parse_expr(void)
{
	long	value;
	char	op;

	value = parse_term();
	while (*g_pos == '+' || *g_pos == '-')
	{
		op = *g_pos;
		g_pos++;
		if (op == '+')
			value += parse_term();
		else
			value -= parse_term();
	}
	return (value);
}

int	main(int argc, char **argv)
{
	long	value;

	if (argc != 2)
		return (1);
	g_pos = argv[1];
	value = parse_expr();
	if (*g_pos != '\0')
		fail(*g_pos);
	printf("%ld\n", value);
	return (0);
}
`}),
build({id:'microshell',
 statement:`Écris un mini-interpréteur : le programme exécute la ligne de commande donnée par ses propres arguments (argv[1] et suivants). Les arguments « ; » séparent des suites de commandes exécutées l’une après l’autre ; à l’intérieur d’une suite, les arguments « | » relient la sortie standard de chaque commande à l’entrée standard de la suivante, toutes tournant en même temps ; on attend la fin de toute la suite avant de passer à la suivante. Les commandes sont cherchées dans le PATH (execvp). Les segments vides entre deux « ; » (ou en début et fin de ligne) sont ignorés. Commande interne : « cd » seule (hors tube) avec exactement un argument change le répertoire courant du programme ; sinon elle écrit « microshell: cd: argument invalide » sur la sortie d’erreur et vaut 1, et si chdir échoue elle écrit « microshell: cd: impossible d'aller dans X » (X est l’argument) et vaut 1. Si execvp échoue dans un fils, celui-ci écrit « microshell: execution impossible: X » (X est le programme) sur la sortie d’erreur et termine avec le code 127. Le code de retour du programme est l’état de la dernière suite exécutée : pour une suite, l’état de sa dernière commande (le code de sortie, ou 128 plus le numéro du signal qui l’a tuée) ; 0 sans aucune suite. Une erreur de pipe ou de fork écrit « microshell: erreur fatale » sur la sortie d’erreur et termine avec le code 1. Les tests utilisent au plus 10 commandes par suite. Dans Ft_Next on rend un seul fichier, microshell.c.`,
 prototype:'int main(int argc, char **argv);',
 starter:String.raw`#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/wait.h>

int	main(int argc, char **argv)
{
	/* découpe argv sur ";" puis sur "|" (remplace-les par NULL), cd en interne, sinon fork + execvp */
	(void)argc;
	(void)argv;
	return (0);
}
`,
 allowedFunctions:['write','fork','pipe','dup2','close','execvp','waitpid','chdir','strcmp','_exit','exit'],harness:'',
 testCases:tc([
  ['Une commande',['echo','bonjour'],'bonjour\n'],
  ['Un tube',['echo','abc','|','tr','a-z','A-Z'],'ABC\n'],
  ['Deux suites',['echo','un',';','echo','deux'],'un\ndeux\n'],
  ['Tube et suite mêlés',['echo','abc','|','tr','a-z','A-Z','|','tr','B','Z',';','echo','fin'],'AZC\nfin\n',{hidden:true}],
  ['Tube de quatre commandes',['seq','1','30','|','grep','3','|','sort','-r','|','head','-n','2'],'30\n3\n',{hidden:true}],
  ['Tube de dix commandes',['seq','1','50','|','cat','|','cat','|','cat','|','cat','|','cat','|','cat','|','cat','|','cat','|','tail','-n','1'],'50\n',{hidden:true}],
  ['cd puis pwd',['cd','/',';','pwd'],'/\n',{hidden:true}],
  ['cd relatif',['cd','/',';','cd','usr',';','pwd'],'/usr\n',{hidden:true}],
  ['cd vers un dossier absent',['cd','/dossier_introuvable_ft'],'',{hidden:true,exitCode:1,stderr:"microshell: cd: impossible d'aller dans /dossier_introuvable_ft\n"}],
  ['cd sans argument',['cd'],'',{hidden:true,exitCode:1,stderr:'microshell: cd: argument invalide\n'}],
  ['cd avec deux arguments',['cd','/','/usr'],'',{hidden:true,exitCode:1,stderr:'microshell: cd: argument invalide\n'}],
  ['Commande introuvable puis suite',['commande_introuvable_ft',';','echo','apres'],'apres\n',{hidden:true,stderr:'microshell: execution impossible: commande_introuvable_ft\n'}],
  ['Commande introuvable en dernier',['echo','x',';','commande_introuvable_ft'],'x\n',{hidden:true,exitCode:127,stderr:'microshell: execution impossible: commande_introuvable_ft\n'}],
  ['État de la dernière commande du tube',['echo','abc','|','grep','zzz'],'',{hidden:true,exitCode:1}],
  ['Segments vides ignorés',['echo','a',';',';','echo','b',';'],'a\nb\n',{hidden:true}],
  ['Sans argument',[],'',{hidden:true}]]),
 hints:['Parcours argv : le premier « ; » (ou la fin) délimite une suite ; remplace-le par NULL pour que argv + début devienne directement un tableau d’arguments valide pour execvp.','Dans une suite, traite les commandes comme un picoshell : un tube entre deux commandes consécutives, dup2 dans le fils, fermeture de tout ce qui n’est pas utilisé, puis attends autant de fils que lancés.','cd doit s’exécuter dans le processus principal (un fils changerait son propre répertoire, pas le tien) : traite-le avant de forker, seulement s’il n’y a pas de « | » dans la suite.','Pour l’état d’une suite, compare le pid rendu par waitpid avec celui de la dernière commande lancée ; décode avec WIFEXITED / WEXITSTATUS, sinon 128 + WTERMSIG.'],
 expectedFiles:['microshell.c'],
 solution:String.raw`#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/wait.h>

static void	say(const char *a, const char *b, const char *c)
{
	size_t	len;

	len = 0;
	while (a[len])
		len++;
	write(2, a, len);
	len = 0;
	while (b[len])
		len++;
	write(2, b, len);
	len = 0;
	while (c[len])
		len++;
	write(2, c, len);
}

static void	fatal(void)
{
	say("microshell: erreur fatale\n", "", "");
	exit(1);
}

static int	builtin_cd(char **cmd)
{
	if (cmd[1] == NULL || cmd[2] != NULL)
	{
		say("microshell: cd: argument invalide\n", "", "");
		return (1);
	}
	if (chdir(cmd[1]) < 0)
	{
		say("microshell: cd: impossible d'aller dans ", cmd[1], "\n");
		return (1);
	}
	return (0);
}

static void	child(char **cmd, int in, int fds[2])
{
	if (in >= 0)
	{
		dup2(in, 0);
		close(in);
	}
	if (fds[1] >= 0)
	{
		dup2(fds[1], 1);
		close(fds[0]);
		close(fds[1]);
	}
	execvp(cmd[0], cmd);
	say("microshell: execution impossible: ", cmd[0], "\n");
	_exit(127);
}

static int	has_pipe(char **cmd)
{
	while (*cmd)
	{
		if (strcmp(*cmd, "|") == 0)
			return (1);
		cmd++;
	}
	return (0);
}

static int	wait_all(int count, pid_t last)
{
	int		status;
	int		result;
	pid_t	pid;

	result = 0;
	while (count-- > 0)
	{
		pid = waitpid(-1, &status, 0);
		if (pid != last)
			continue ;
		if (WIFEXITED(status))
			result = WEXITSTATUS(status);
		else
			result = 128 + WTERMSIG(status);
	}
	return (result);
}

static int	run_suite(char **cmd)
{
	int		in;
	int		fds[2];
	int		count;
	pid_t	pid;
	char	**next;

	if (strcmp(cmd[0], "cd") == 0 && !has_pipe(cmd))
		return (builtin_cd(cmd));
	in = -1;
	count = 0;
	pid = 0;
	while (cmd != NULL)
	{
		next = cmd;
		while (*next && strcmp(*next, "|") != 0)
			next++;
		fds[0] = -1;
		fds[1] = -1;
		if (*next != NULL)
		{
			*next = NULL;
			next++;
			if (pipe(fds) < 0)
				fatal();
		}
		else
			next = NULL;
		pid = fork();
		if (pid < 0)
			fatal();
		if (pid == 0)
			child(cmd, in, fds);
		if (in >= 0)
			close(in);
		if (fds[1] >= 0)
			close(fds[1]);
		in = fds[0];
		count++;
		cmd = next;
	}
	return (wait_all(count, pid));
}

int	main(int argc, char **argv)
{
	int	i;
	int	end;
	int	status;

	status = 0;
	i = 1;
	while (i < argc)
	{
		end = i;
		while (end < argc && strcmp(argv[end], ";") != 0)
			end++;
		argv[end] = NULL;
		if (end > i)
			status = run_suite(argv + i);
		i = end + 1;
	}
	return (status);
}
`})
];

const lessons:Lesson[]=[
lesson('processes','Processus : fork, tubes, exec et attente',['exam.ft_popen','exam.picoshell','exam.sandbox','exam.microshell'],'picoshell','Un programme Unix crée un autre processus avec fork, relie des processus avec pipe et dup2, remplace son image avec execvp, et attend ses fils avec waitpid. Presque tous les bogues de ces exercices viennent d’un descripteur oublié ouvert ou d’un fils qu’on n’attend pas.',[
 section('fork : un processus devient deux',[
  [`pid_t pid = fork();`,`fork copie le processus. Il retourne deux fois : 0 dans le fils, le pid du fils dans le parent, -1 si la copie a échoué.`],
  [`if (pid < 0)`,`Échec (trop de processus, par exemple) : il n’existe qu’un seul processus, on le signale à l’appelant.`],
  [`    return (-1);`,`Rien à nettoyer ici s’il n’y a encore ni tube ni fils ; sinon on ferme d’abord ce qui est ouvert.`],
  [`if (pid == 0)`,`Ce bloc n’est exécuté que par le fils.`],
  [`{`,`Début du code du fils.`],
  [`    do_child_work();`,`Le fils a une copie de toute la mémoire et de tous les descripteurs du parent : il faut fermer ce qui ne lui sert pas.`],
  [`    _exit(0);`,`Le fils doit toujours se terminer lui-même. S’il retournait, il exécuterait la suite du parent et tout serait fait deux fois. _exit évite de vider les tampons stdio hérités.`],
  [`}`,`Fin du code du fils.`],
  [`wait_for(pid);`,`Le parent poursuit ici ; il devra attendre le fils (voir la dernière section).`]
 ],[{state:'avant fork : 1 processus',explanation:'Le parent exécute seul.'},{state:'après fork : parent (pid > 0) et fils (pid = 0)',explanation:'Les deux continuent à la ligne suivante avec des valeurs de pid différentes.'},{state:'le fils appelle _exit',explanation:'Il disparaît ; il reste à l’état zombie jusqu’à ce que le parent l’attende.'}]),
 section('pipe et dup2 : brancher deux processus',[
  [`int fds[2];`,`pipe remplira ce tableau : fds[0] est l’extrémité de lecture, fds[1] celle d’écriture.`],
  [`pipe(fds);`,`Un tube est un tampon du noyau : ce qui entre par fds[1] ressort par fds[0], dans l’ordre.`],
  [`pid = fork();`,`Après fork, les DEUX processus possèdent les DEUX extrémités : quatre descripteurs au total.`],
  [`if (pid == 0)`,`Côté fils : il va écrire, par exemple, sa sortie standard dans le tube.`],
  [`    dup2(fds[1], 1);`,`dup2(a, b) fait pointer le descripteur b vers la même chose que a. Ici, tout ce que le fils écrit sur 1 (stdout) part dans le tube.`],
  [`    close(fds[0]);`,`Le fils ne lit pas le tube : il ferme son extrémité de lecture.`],
  [`    close(fds[1]);`,`La copie d’origine devient inutile après dup2 : le descripteur 1 suffit.`],
  [`close(fds[1]);`,`Côté parent : il ne fait que lire, donc il ferme l’écriture. Sinon la fin de fichier n’arrive jamais : un lecteur ne voit EOF que lorsque TOUTES les extrémités d’écriture sont fermées.`],
  [`read(fds[0], buf, sizeof buf);`,`Le parent lit ce que le fils a écrit ; read retourne 0 quand le dernier écrivain est fermé.`]
 ],[{state:'après pipe : 2 descripteurs',explanation:'fds[0] lit, fds[1] écrit.'},{state:'après fork : 4 descripteurs',explanation:'Chaque processus a les deux extrémités.'},{state:'après les close : 1 écrivain (fils), 1 lecteur (parent)',explanation:'Chaque extrémité n’existe plus qu’à l’endroit où on s’en sert.'}]),
 section('execvp : remplacer le fils par une commande',[
  [`char *args[] = {"tr", "a-z", "A-Z", NULL};`,`Une liste d’arguments se termine par NULL ; args[0] est le nom du programme tel qu’il se verra lui-même.`],
  [`execvp(args[0], args);`,`execvp cherche args[0] dans le PATH et remplace entièrement le processus par ce programme, en gardant les descripteurs ouverts (donc nos dup2).`],
  [`_exit(127);`,`Cette ligne n’est atteinte que si exec a échoué (programme introuvable). 127 est la convention des interpréteurs pour « commande introuvable ».`],
  [`/* le fils exécute tr, plus ce code */`,`En cas de succès, rien après execvp n’est jamais exécuté : le code de l’appelant a disparu de ce processus.`],
  [`/* tr lit son entrée jusqu’à EOF */`,`Si le fils garde ouverte l’extrémité d’écriture de son propre tube d’entrée, tr n’aura jamais EOF et le programme se bloque.`]
 ]),
 section('Attendre, compter, juger le statut',[
  [`int status;`,`waitpid y écrit le statut codé du fils terminé.`],
  [`while (started-- > 0)`,`On attend autant de fils qu’on en a lancés, même après une erreur en cours de route : sinon des zombies restent.`],
  [`    waitpid(-1, &status, 0);`,`-1 signifie « n’importe quel fils » ; 0 : attente bloquante.`],
  [`    if (!WIFEXITED(status))`,`WIFEXITED est vrai pour une sortie normale ; sinon le fils a été tué par un signal (WIFSIGNALED, numéro avec WTERMSIG).`],
  [`        failed = 1;`,`Un signal est un échec.`],
  [`    else if (WEXITSTATUS(status) != 0)`,`WEXITSTATUS extrait le code passé à exit ; non nul veut dire échec.`],
  [`        failed = 1;`,`On accumule l’échec mais on continue d’attendre les autres fils.`],
  [`alarm(1);`,`Pour un délai : alarm envoie SIGALRM dans 1 seconde. Avec un gestionnaire sans SA_RESTART, waitpid est interrompu et retourne -1.`],
  [`kill(pid, SIGKILL); waitpid(pid, &status, 0);`,`Après un délai dépassé : on tue le fils, puis on l’attend pour ne laisser ni processus vivant ni zombie. Enfin alarm(0) annule toute alarme restante.`]
 ])],['pointers','argv']),
lesson('parsers','Parseurs par descente récursive',['exam.argo','exam.vbc'],'vbc','Pour lire un langage simple, on écrit une fonction par règle de sa grammaire : chacune consomme les caractères qu’elle reconnaît et appelle les fonctions des règles qu’elle contient. La priorité des opérateurs vient de l’imbrication des fonctions, et les erreurs se détectent là où aucune règle ne s’applique.',[
 section('Une règle, une fonction',[
  [`/* expr   := term (('+' | '-') term)* */`,`La grammaire s’écrit d’abord en clair : une expression est un terme suivi de zéro ou plusieurs « opérateur terme ».`],
  [`/* term   := factor ('*' factor)* */`,`Un terme est un facteur suivi de zéro ou plusieurs « * facteur » : la multiplication est donc plus profonde que l’addition, donc prioritaire.`],
  [`/* factor := nombre | '(' expr ')' */`,`Un facteur est soit un nombre, soit une expression entre parenthèses : c’est ici que la récursion commence.`],
  [`static long parse_term(void)`,`Chaque règle devient une fonction qui retourne la valeur calculée.`],
  [`{`,`Début du corps.`],
  [`    long value = parse_factor();`,`Le premier facteur est obligatoire.`],
  [`    while (*g_pos == '*')`,`Tant que le caractère courant est l’opérateur de cette règle, on continue. Une boucle donne l’associativité à gauche.`],
  [`    {`,`Début du tour de boucle.`],
  [`        g_pos++;`,`On consomme l’opérateur.`],
  [`        value *= parse_factor();`,`On lit le facteur suivant et on l’intègre au résultat courant.`],
  [`    }`,`Fin de la boucle.`],
  [`    return (value);`,`Quand le caractère courant n’est plus « * », on rend la main à parse_expr, qui regardera + et -.`],
  [`}`,`Fin de la fonction.`]
 ],[{state:'2+3*4 · parse_expr → parse_term → 2',explanation:'Le terme s’arrête sur le plus : pas de * ici.'},{state:'parse_expr lit + · parse_term → 3*4 = 12',explanation:'La multiplication est résolue au niveau inférieur avant l’addition.'},{state:'2 + 12 = 14',explanation:'La priorité vient de la structure, sans table de priorités.'}]),
 section('Regarder devant : fgetc et ungetc',[
  [`int c = fgetc(in);`,`On lit un caractère du flux ; c est un int pour pouvoir représenter EOF.`],
  [`if (c == '"')`,`Le premier caractère d’une valeur dit de quelle règle il s’agit : guillemet pour une chaîne.`],
  [`    return (parse_string(in, &out->text));`,`On délègue à la fonction de la règle.`],
  [`if (c == '-' || (c >= '0' && c <= '9'))`,`Un nombre commence par un tiret ou un chiffre.`],
  [`    ungetc(c, in);`,`La fonction du nombre veut relire ce premier caractère : on le rend au flux. ungetc garantit un seul caractère rendu.`],
  [`    return (parse_int(in, &out->number));`,`parse_int lit le signe et les chiffres.`],
  [`while (c >= '0' && c <= '9')`,`À la fin d’un nombre, on a lu un caractère de trop (virgule, accolade, EOF).`],
  [`if (c != EOF)`,`EOF n’est pas un caractère : on ne le rend pas.`],
  [`    ungetc(c, in);`,`Le caractère de trop retourne dans le flux pour l’appelant, qui attend peut-être une virgule.`],
  [`return (-1);`,`Aucune règle ne convient au premier caractère : erreur de syntaxe.`]
 ]),
 section('Erreurs et libération de la mémoire',[
  [`static void fail(char c)`,`Une fonction unique pour les erreurs de vbc : elle reçoit le caractère fautif.`],
  [`if (c == '\\0')`,`L’octet nul veut dire « fin de la chaîne atteinte » : message de fin inattendue.`],
  [`write(2, &c, 1);`,`Sinon on cite le caractère dans le message, sur la sortie d’erreur (descripteur 2).`],
  [`exit(1);`,`Le programme s’arrête à la première anomalie, avec le code 1 que les tests vérifient.`],
  [`/* argo : une erreur au milieu d’un objet */`,`Dans argo on ne peut pas quitter le programme : on remonte -1, niveau par niveau.`],
  [`free(key);`,`Chaque niveau libère ce qu’il avait construit avant de remonter l’erreur : la clé déjà lue.`],
  [`free_node(&item);`,`Une valeur terminée mais pas encore rangée dans l’objet est libérée avec la même fonction récursive.`],
  [`out->count++;`,`On n’incrémente le compteur qu’une fois la clé et la valeur en place : à tout moment, free_node sait exactement ce qu’il doit libérer.`],
  [`if (fgetc(in) != EOF)`,`En fin d’analyse, un caractère restant est une erreur ; on libère alors tout l’arbre avant de retourner -1.`]
 ])],['strings','pointers'])
];

export const rank04:ContentPack={
  specs,
  exercises,
  placements:{
    ft_popen:[{track:'rank04',level:1,pool:'current'}],
    picoshell:[{track:'rank04',level:1,pool:'current'}],
    sandbox:[{track:'rank04',level:1,pool:'current'}],
    argo:[{track:'rank04',level:2,pool:'current'}],
    vbc:[{track:'rank04',level:2,pool:'current'}],
    microshell:[{track:'rank04',level:1,pool:'legacy'}]
  },
  lessons,
  lessonSkillLinks:{}
};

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
const ag=(name:string,input:string,expected:string,o:Opt={}):[string,string[],string,Opt]=>[name,['/dev/stdin'],expected,{...o,stdin:input}];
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
	char *const	seq20[] = {"seq", "1", "20", NULL};
	char *const	grep1[] = {"grep", "1", NULL};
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
	else if (!strcmp(argv[1], "chaine"))
	{
		fd = ft_popen("seq", seq20, 'r');
		if (fd < 0)
			return (printf("ret=%d\n", fd), 0);
		dup2(fd, 0);
		close(fd);
		fd = ft_popen("grep", grep1, 'r');
		if (fd < 0)
			return (printf("ret=%d\n", fd), 0);
		drain(fd, 1);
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
#include <sys/resource.h>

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
	char	**cent[20];
	char	***chosen;
	struct rlimit	limit;
	int		before;
	int		after;
	int		ret;
	int		i;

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
	else if (!strcmp(argv[1], "cent"))
	{
		cent[0] = echo2;
		for (i = 1; i <= 15; i++)
			cent[i] = cat1;
		cent[16] = NULL;
		limit.rlim_cur = 12;
		limit.rlim_max = 12;
		if (setrlimit(RLIMIT_NOFILE, &limit) != 0)
			return (2);
		chosen = cent;
	}
	else
		return (2);
	before = dup(1);
	close(before);
	ret = picoshell(chosen);
	after = dup(1);
	close(after);
	if (!strcmp(argv[1], "echec") || !strcmp(argv[1], "manquant") || !strcmp(argv[1], "manquant-debut"))
		printf("retour=? fd=%s\n", before == after ? "ok" : "fuite");
	else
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

static void f_stubborn(void)
{
	signal(SIGTERM, SIG_IGN);
	while (1)
		;
}

static void f_abort(void)
{
	abort();
}

static void f_sleep(void)
{
	sleep(5);
}

static void f_slow12(void)
{
	struct timespec	delay;

	delay.tv_sec = 1;
	delay.tv_nsec = 200000000;
	nanosleep(&delay, NULL);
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
	unsigned int	timeout;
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
	else if (!strcmp(argv[1], "slow12"))
		f = f_slow12;
	else if (!strcmp(argv[1], "stubborn"))
		f = f_stubborn;
	else if (!strcmp(argv[1], "abort"))
		f = f_abort;
	else if (!strcmp(argv[1], "sleep"))
		f = f_sleep;
	else
		return (2);
	verbose = argv[2][0] == 'v';
	timeout = !strcmp(argv[1], "slow12") ? 2 : 1;
	ret = sandbox(f, timeout, verbose);
	alarm(0);
	leftover = waitpid(-1, NULL, WNOHANG);
	printf("retour=%d fils=%s\n", ret, leftover < 0 ? "ok" : "restant");
	return (0);
}
`;
const sbxNice='Nice function!\n';
const sbxBad=(why:string)=>'Bad function: '+why+'\n';
const sbxEnd=(ret:number)=>`retour=${ret} fils=ok\n`;

/* ---------- argo ---------- */
const argoPrototype=String.raw`#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <ctype.h>

typedef struct json {
	enum {
		MAP,
		INTEGER,
		STRING
	} type;
	union {
		struct {
			struct pair	*data;
			size_t		size;
		} map;
		int		integer;
		char	*string;
	};
}	json;

typedef struct pair {
	char	*key;
	json	value;
}	pair;

int	argo(json *dst, FILE *stream);`;
const argoHarness=String.raw`#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct json {
	enum {
		MAP,
		INTEGER,
		STRING
	} type;
	union {
		struct {
			struct pair	*data;
			size_t		size;
		} map;
		int		integer;
		char	*string;
	};
}	json;

typedef struct pair {
	char	*key;
	json	value;
}	pair;

int	argo(json *dst, FILE *stream);

static void	serialize(json j)
{
	size_t	i;

	if (j.type == INTEGER)
		printf("%d", j.integer);
	else if (j.type == STRING)
	{
		putchar('"');
		for (i = 0; j.string[i]; i++)
		{
			if (j.string[i] == '\\' || j.string[i] == '"')
				putchar('\\');
			putchar(j.string[i]);
		}
		putchar('"');
	}
	else
	{
		putchar('{');
		for (i = 0; i < j.map.size; i++)
		{
			if (i != 0)
				putchar(',');
			serialize((json){.type = STRING, .string = j.map.data[i].key});
			putchar(':');
			serialize(j.map.data[i].value);
		}
		putchar('}');
	}
}

int	main(int argc, char **argv)
{
	FILE	*stream;
	json	file;

	if (argc != 2)
		return (2);
	stream = strcmp(argv[1], "/dev/stdin") == 0 ? stdin : fopen(argv[1], "r");
	if (stream == NULL)
		return (2);
	memset(&file, 0, sizeof file);
	if (argo(&file, stream) != 1)
		return (1);
	serialize(file);
	printf("\n");
	return (0);
}
`;
const exercises:Exercise[]=[
build({id:'ft_popen',
 statement:`Écris int ft_popen(const char *file, char *const argv[], char type) : elle lance la commande file (cherchée dans le PATH, argv est sa liste d’arguments terminée par NULL, argv[0] compris) dans un processus fils et retourne un descripteur de fichier relié à ce fils. Si type vaut 'r', le descripteur sert à lire ce que le fils écrit sur sa sortie standard. Si type vaut 'w', ce que le parent écrit dans le descripteur arrive sur l’entrée standard du fils. Retourne -1 en cas d’erreur ou de paramètre invalide : file ou argv vaut NULL, type n’est ni 'r' ni 'w', pipe ou fork échoue. Le parent ne garde que le descripteur retourné : l’autre extrémité du tube doit être fermée dans les deux processus qui n’en ont pas besoin, sinon le lecteur n’atteint jamais la fin de fichier. Si execvp échoue, le fils doit se terminer par exit (code non nul) sans rien afficher ; la fonction a malgré tout retourné un descripteur valide (qui donnera immédiatement une fin de fichier en lecture). Tu n’attends pas le fils : l’appelant le fait, et il peut enchaîner plusieurs ft_popen (par exemple brancher le descripteur lu sur l’entrée standard avec dup2, puis lancer une seconde commande qui en hérite). Ne laisse fuir aucun descripteur. Fonctions autorisées du sujet : pipe, fork, dup2, execvp, close, exit. Dans Ft_Next on rend un seul fichier, ft_popen.c.`,
 prototype:'int ft_popen(const char *file, char *const argv[], char type);',
 starter:String.raw`#include <stdlib.h>
#include <unistd.h>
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
 allowedFunctions:['pipe','fork','dup2','execvp','close','exit'],harness:popenHarness,
 testCases:tc([
  ['Lecture de la sortie d’echo',['lire'],'recu: bonjour le monde\nfils=1 normal\n'],
  ['Écriture vers tr',['ecrire'],'BONJOUR\nfils=1 normal\n'],
  ['Lecture plus grosse que le tube',['gros'],`octets=${seq(1,20000).length} lignes=20000\nfils=1 normal\n`,{hidden:true}],
  ['Écriture vers cat',['ecrire-cat'],'un\ndeux\ntrois\nfils=1 normal\n',{hidden:true}],
  ['Commande introuvable',['absent'],'octets=0 lignes=0\nfils=1 normal\n',{hidden:true}],
  ['Type invalide',['type'],'ret=-1\n',{hidden:true}],
  ['Fichier NULL',['null'],'ret=-1\n',{hidden:true}],
  ['Aucun descripteur ne fuit',['fd'],'recu: bonjour le monde\nok\nfils=2 normal\nfd=ok\n',{hidden:true}],
  ['Enchaînement avec dup2',['chaine'],'1\n10\n11\n12\n13\n14\n15\n16\n17\n18\n19\nfils=2 normal\n',{hidden:true}]]),
 hints:['Le tube a deux extrémités : fds[0] se lit, fds[1] s’écrit. Pour type \'r\', le fils écrit (il garde fds[1]) et le parent lit (il garde fds[0]) ; pour \'w\', c’est l’inverse.','Dans le fils : dup2 place l’extrémité utile sur le descripteur 1 (mode \'r\') ou 0 (mode \'w\'), puis il faut fermer les deux extrémités d’origine avant execvp.','Dans le parent : ferme l’extrémité qui appartient au fils juste après fork. Un lecteur ne voit la fin de fichier que lorsque tous les écrivains sont fermés.','execvp ne retourne que s’il échoue : écris exit(127) juste après (exit est la seule sortie autorisée), sinon le fils continuerait d’exécuter le code de l’appelant.'],
 expectedFiles:['ft_popen.c'],
 solution:String.raw`#include <stdlib.h>
#include <unistd.h>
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
			exit(127);
		close(theirs);
		execvp(file, argv);
		exit(127);
	}
	close(theirs);
	return (mine);
}
`}),
build({id:'picoshell',
 statement:`Écris int picoshell(char **cmds[]) : cmds est un tableau terminé par NULL de commandes ; chaque commande est un tableau d’arguments terminé par NULL, directement utilisable avec execvp (cmds[i][0] est le nom du programme ou son chemin). La fonction exécute tout le pipeline, comme « a | b | c » dans un shell : la sortie standard de chaque commande est reliée à l’entrée standard de la suivante par un tube, la première lit l’entrée standard du processus appelant et la dernière écrit sur sa sortie standard. Si une erreur survient (pipe, fork, dup2…), la fonction retourne 1 après avoir fermé tous les descripteurs qu’elle a ouverts (et attendu les fils déjà lancés). Sinon elle attend tous les fils et retourne 0. Le statut de sortie des commandes elles-mêmes n’est pas évalué par les tests : une commande introuvable ou en échec doit simplement terminer son fils (exit) sans bloquer le pipeline. Une liste vide retourne 0. Ta fonction doit gérer des centaines de « | » même si le nombre de descripteurs ouverts par processus est limité à moins de 30 : ne crée donc pas tous les tubes d’avance, et ferme chaque extrémité dès qu’elle est inutile. Fonctions autorisées du sujet : close, fork, wait, exit, execvp, dup2, pipe. Dans Ft_Next on rend un seul fichier, picoshell.c.`,
 prototype:'int picoshell(char **cmds[]);',
 starter:String.raw`#include <stdlib.h>
#include <unistd.h>
#include <sys/wait.h>

int	picoshell(char **cmds[])
{
	/* une boucle : pipe, fork, brancher l’entrée et la sortie, exec ; puis attendre tous les fils */
	(void)cmds;
	return (1);
}
`,
 allowedFunctions:['close','fork','wait','exit','execvp','dup2','pipe'],harness:picoHarness,
 testCases:tc([
  ['Une seule commande',['simple'],'bonjour monde\nretour=0 fd=ok\n'],
  ['Deux commandes',['deux'],'BONJOUR MONDE\nretour=0 fd=ok\n'],
  ['Quatre commandes',['quatre'],'11\n10\n1\nretour=0 fd=ok\n',{hidden:true}],
  ['Dix commandes',['dix'],'99\n100\nretour=0 fd=ok\n',{hidden:true}],
  ['Entrée standard du parent',['entree'],'SALUT\nretour=0 fd=ok\n',{hidden:true,stdin:'salut\n'}],
  ['Seize commandes, 12 descripteurs',['cent'],'abc\nretour=0 fd=ok\n',{hidden:true}],
  ['Dernière commande en échec',['echec'],'retour=? fd=ok\n',{hidden:true}],
  ['Commande introuvable à la fin',['manquant'],'retour=? fd=ok\n',{hidden:true}],
  ['Commande introuvable au début',['manquant-debut'],'retour=? fd=ok\n',{hidden:true}],
  ['Aucune commande',['aucun'],'retour=0 fd=ok\n',{hidden:true}]]),
 hints:['Garde une variable « entrée » : le descripteur de lecture du tube précédent, ou -1 pour la première commande. À chaque tour, crée un tube seulement s’il y a une commande suivante.','Dans le fils : dup2 de l’entrée sur 0 et de l’écriture du nouveau tube sur 1, puis ferme toutes les extrémités avant execvp. Le fils ne doit hériter d’aucun descripteur qu’il n’utilise pas.','Dans le parent, après chaque fork : ferme l’ancienne entrée et l’extrémité d’écriture du nouveau tube ; la lecture du nouveau tube devient l’entrée du tour suivant.','Attends autant de fois que tu as lancé de fils (wait(&status) en boucle), même si un fork a échoué en route. Ne garde jamais plus de deux ou trois tubes ouverts à la fois : c’est ce qui permet des centaines de commandes avec une limite de 30 descripteurs.'],
 expectedFiles:['picoshell.c'],
 solution:String.raw`#include <stdlib.h>
#include <unistd.h>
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
		exit(127);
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
		if (wait(&status) < 0 || !WIFEXITED(status) || WEXITSTATUS(status) != 0)
			failed = 1;
	}
	return (failed);
}
`}),
build({id:'sandbox',
 statement:`Écris int sandbox(void (*f)(void), unsigned int timeout, bool verbose) : elle teste si la fonction f est « gentille » (nice) ou « mauvaise » (bad), en l’exécutant dans un processus fils. Elle retourne 1 si f est gentille, 0 si elle est mauvaise, -1 en cas d’erreur de ta propre fonction (fork par exemple). Une fonction est mauvaise si le fils est terminé par un signal (segfault, abort…), s’il se termine avec un code de sortie autre que 0, ou s’il dépasse le délai de timeout secondes (timeout vaut au moins 1) ; dans ce dernier cas le fils doit être tué (SIGKILL, certaines fonctions ignorent SIGTERM) puis attendu. Si verbose est vrai, écris sur la sortie standard exactement un de ces messages (anglais), terminé par un retour à la ligne : « Nice function! » ; « Bad function: exited with code N » (N est le code de sortie) ; « Bad function: D » (D est la description du signal donnée par strsignal) ; « Bad function: timed out after T seconds » (T est timeout). Sinon n’écris rien. Tu ne dois laisser fuir aucun processus, pas même zombie (l’appelant le vérifie avec wait). Les tests utilisent des fonctions très mauvaises. Le délai se mesure classiquement avec alarm et un gestionnaire SIGALRM installé par sigaction sans SA_RESTART pour que waitpid soit interrompu ; pense à annuler l’alarme (alarm(0)) avant de retourner. Fonctions autorisées du sujet : fork, waitpid, exit, alarm, sigaction, kill, printf, strsignal, errno, sigaddset, sigemptyset, sigfillset, sigdelset, sigismember. La compilation se fait avec -std=c11 : place #define _POSIX_C_SOURCE 200809L tout en haut du fichier pour disposer de sigaction et de kill. Dans Ft_Next on rend un seul fichier, sandbox.c.`,
 prototype:'#include <stdbool.h>\nint sandbox(void (*f)(void), unsigned int timeout, bool verbose);',
 starter:String.raw`#define _POSIX_C_SOURCE 200809L
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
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
 allowedFunctions:['fork','waitpid','exit','alarm','sigaction','kill','printf','strsignal','errno','sigaddset','sigemptyset','sigfillset','sigdelset','sigismember'],harness:sandboxHarness,
 testCases:tc([
  ['Fonction saine',['nice','v'],sbxNice+sbxEnd(1)],
  ['Code de sortie 3',['exit3','v'],sbxBad('exited with code 3')+sbxEnd(0)],
  ['Violation mémoire',['segv','v'],sbxBad('Segmentation fault')+sbxEnd(0)],
  ['Boucle infinie',['loop','v'],sbxBad('timed out after 1 seconds')+sbxEnd(0),{hidden:true}],
  ['Signal 15',['term','v'],sbxBad('Terminated')+sbxEnd(0),{hidden:true}],
  ['abort',['abort','v'],sbxBad('Aborted')+sbxEnd(0),{hidden:true}],
  ['Ignore SIGTERM',['stubborn','v'],sbxBad('timed out after 1 seconds')+sbxEnd(0),{hidden:true}],
  ['Fonction endormie',['sleep','v'],sbxBad('timed out after 1 seconds')+sbxEnd(0),{hidden:true}],
  ['Délai de 2 secondes respecté',['slow12','v'],sbxNice+sbxEnd(1),{hidden:true}],
  ['exit(0) explicite',['exit0','v'],sbxNice+sbxEnd(1),{hidden:true}],
  ['Fonction lente mais dans les temps',['slow','v'],sbxNice+sbxEnd(1),{hidden:true}],
  ['Silencieux : saine',['nice','q'],sbxEnd(1),{hidden:true}],
  ['Silencieux : défectueuse',['exit3','q'],sbxEnd(0),{hidden:true}],
  ['Silencieux : délai',['loop','q'],sbxEnd(0),{hidden:true}]]),
 hints:['Le fils exécute f puis termine : exit(0) si f retourne. Le parent ne fait que mesurer et juger ; analyse le statut avec WIFEXITED / WEXITSTATUS et WIFSIGNALED / WTERMSIG.','Sans SA_RESTART (sa_flags = 0), le signal d’alarme interrompt waitpid, qui retourne -1 : c’est ton détecteur de délai (vérifie errno == EINTR si tu veux distinguer une vraie erreur). Le gestionnaire peut être vide.','Initialise tous les champs de la struct sigaction que tu utilises (sa_handler, sa_mask avec sigemptyset, sa_flags) avant de l’envoyer au système.','Sur un délai dépassé : kill(pid, SIGKILL), puis waitpid(pid, &status, 0) pour ne laisser ni zombie ni boucle infinie. Dans tous les cas, alarm(0) avant de retourner.'],
 expectedFiles:['sandbox.c'],
 solution:String.raw`#define _POSIX_C_SOURCE 200809L
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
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
		printf("Bad function: timed out after %u seconds\n", timeout);
	else if (WIFSIGNALED(status))
		printf("Bad function: %s\n", strsignal(WTERMSIG(status)));
	else if (WEXITSTATUS(status) != 0)
		printf("Bad function: exited with code %d\n", WEXITSTATUS(status));
	else
		printf("Nice function!\n");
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
 statement:`Écris int argo(json *dst, FILE *stream) : un analyseur d’un sous-ensemble de JSON lu dans le flux stream, qui construit l’arbre dans *dst. Les types json et pair sont fournis (voir le prototype) : json porte un champ type (MAP, INTEGER ou STRING) et, selon lui, map.data / map.size (tableau de pair, chacune avec key et value), integer ou string. La fonction retourne 1 en cas de succès et -1 en cas d’échec. Valeurs gérées : des entiers (comme scanf("%d"), donc un « - » facultatif puis des chiffres), des chaînes entre guillemets (les seuls échappements gérés sont \\" et \\\\ ; le texte est enregistré sans l’antislash d’échappement) et des objets {"clé":valeur,"clé":valeur} dont les clés sont des chaînes et les valeurs n’importe quelle valeur, objets imbriqués compris ; un objet peut être vide {}, les clés dupliquées sont conservées dans l’ordre. Les blancs ne sont pas gérés : un espace est un caractère invalide. Sur un caractère inattendu, la fonction écrit sur la sortie standard « Unexpected token 'c' » (c est le caractère) suivi d’un retour à la ligne ; si le caractère est la fin du flux, elle écrit « Unexpected end of input » suivi d’un retour à la ligne ; puis elle retourne -1. Les chaînes, tableaux et sous-arbres sont alloués avec malloc/realloc et libérés par l’appelant avec sa propre fonction free_json en cas de succès ; en cas d’échec, libère toi-même ce que tu as alloué. Fonctions autorisées du sujet : getc, ungetc, printf, malloc, calloc, realloc, free, isdigit, fscanf, write. Dans Ft_Next on rend un seul fichier, argo.c ; ne redéfinis pas les types, ils sont déjà injectés. Les tests lancent le programme avec l’argument /dev/stdin et fournissent le JSON sur l’entrée standard ; la sortie attendue est le JSON re-sérialisé à l’identique.`,
 prototype:argoPrototype,
 starter:String.raw`#include <stdio.h>
#include <stdlib.h>

int	argo(json *dst, FILE *stream)
{
	/* une fonction par règle : valeur, entier, chaîne, objet ; lis avec getc, rends avec ungetc */
	(void)dst;
	(void)stream;
	return (-1);
}
`,
 allowedFunctions:['getc','ungetc','printf','malloc','calloc','realloc','free','isdigit','fscanf','write'],harness:argoHarness,
 testCases:tc([
  ag('Entier','42','42\n'),
  ag('Entier négatif','-17','-17\n'),
  ag('Chaîne','"salut"','"salut"\n'),
  ag('Objet simple','{"a":1}','{"a":1}\n'),
  ag('Objets imbriqués','{"nom":"Ada","age":36,"vide":{}}','{"nom":"Ada","age":36,"vide":{}}\n',{hidden:true}),
  ag('Échappements','"a\\"b\\\\c"','"a\\"b\\\\c"\n',{hidden:true}),
  ag('Profondeur','{"x":{"y":{"z":-5}}}','{"x":{"y":{"z":-5}}}\n',{hidden:true}),
  ag('Clés dupliquées','{"k":1,"k":"deux"}','{"k":1,"k":"deux"}\n',{hidden:true}),
  ag('Valeur manquante','{"a":}',"Unexpected token '}'\n",{hidden:true,exitCode:1}),
  ag('Objet non fermé','{"a":1','Unexpected end of input\n',{hidden:true,exitCode:1}),
  ag('Chaîne non fermée','"abc','Unexpected end of input\n',{hidden:true,exitCode:1}),
  ag('Guillemet échappé en fin de flux','"abc\\"','Unexpected end of input\n',{hidden:true,exitCode:1}),
  ag('Deux-points absent','{"a" 1}',"Unexpected token ' '\n",{hidden:true,exitCode:1}),
  ag('Virgule finale','{"a":1,}',"Unexpected token '}'\n",{hidden:true,exitCode:1}),
  ag('Blanc interdit','{"a": 1}',"Unexpected token ' '\n",{hidden:true,exitCode:1}),
  ag('Clé qui n’est pas une chaîne','{1:2}',"Unexpected token '1'\n",{hidden:true,exitCode:1}),
  ag('Valeur inconnue','a',"Unexpected token 'a'\n",{hidden:true,exitCode:1}),
  ag('Flux vide','','Unexpected end of input\n',{hidden:true,exitCode:1})]),
 hints:['Écris une fonction par règle : parse_value regarde le premier caractère (guillemet, accolade, tiret ou chiffre) et délègue ; parse_map appelle parse_value pour chaque valeur, donc la récursion vient toute seule.','Pour l’entier, lis avec getc tant que ce sont des chiffres, puis rends le premier caractère qui n’en est pas un avec ungetc : le suivant (virgule, accolade) doit rester lisible.','Pour agrandir map.data, realloc avec size + 1 éléments ; n’incrémente size qu’une fois la clé et la valeur toutes deux en place, ainsi une fonction free_json peut nettoyer à tout moment.','Une seule fonction affiche l’erreur : elle reçoit le caractère déjà lu ; EOF donne « Unexpected end of input », tout autre caractère « Unexpected token ». Libère ce qui est déjà construit à ce niveau avant de retourner -1.'],
 expectedFiles:['argo.c'],
 solution:String.raw`#include <stdio.h>
#include <stdlib.h>

static int	parse_value(json *dst, FILE *in);

static int	fail(int c)
{
	if (c == EOF)
		printf("Unexpected end of input\n");
	else
		printf("Unexpected token '%c'\n", c);
	return (-1);
}

static void	free_json(json *node)
{
	size_t	i;

	if (node->type == STRING)
		free(node->string);
	if (node->type != MAP)
		return ;
	i = 0;
	while (i < node->map.size)
	{
		free(node->map.data[i].key);
		free_json(&node->map.data[i].value);
		i++;
	}
	free(node->map.data);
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

	cap = 16;
	len = 0;
	buf = malloc(cap);
	if (buf == NULL)
		return (-1);
	c = getc(in);
	while (c != '"' && c != EOF)
	{
		if (c == '\\')
		{
			c = getc(in);
			if (c != '"' && c != '\\')
				break ;
		}
		if (push_char(&buf, &len, &cap, c) < 0)
		{
			free(buf);
			return (-1);
		}
		c = getc(in);
	}
	if (c != '"')
	{
		free(buf);
		return (fail(c));
	}
	buf[len] = '\0';
	*dst = buf;
	return (0);
}

static int	parse_int(FILE *in, int *dst)
{
	int	value;
	int	sign;
	int	digits;
	int	c;

	sign = 1;
	value = 0;
	digits = 0;
	c = getc(in);
	if (c == '-')
	{
		sign = -1;
		c = getc(in);
	}
	while (c >= '0' && c <= '9')
	{
		value = value * 10 + (c - '0');
		digits++;
		c = getc(in);
	}
	if (digits == 0)
		return (fail(c));
	if (c != EOF)
		ungetc(c, in);
	*dst = value * sign;
	return (0);
}

static int	add_pair(json *dst, FILE *in)
{
	pair	item;
	pair	*grown;
	int		c;

	c = getc(in);
	if (c != '"')
		return (fail(c));
	if (read_string(in, &item.key) < 0)
		return (-1);
	c = getc(in);
	if (c != ':' || parse_value(&item.value, in) < 0)
	{
		free(item.key);
		return (c != ':' ? fail(c) : -1);
	}
	grown = realloc(dst->map.data, (dst->map.size + 1) * sizeof(pair));
	if (grown == NULL)
	{
		free(item.key);
		free_json(&item.value);
		return (-1);
	}
	dst->map.data = grown;
	dst->map.data[dst->map.size] = item;
	dst->map.size++;
	return (0);
}

static int	parse_map(json *dst, FILE *in)
{
	int	c;

	dst->type = MAP;
	dst->map.data = NULL;
	dst->map.size = 0;
	c = getc(in);
	if (c == '}')
		return (0);
	ungetc(c, in);
	while (1)
	{
		if (add_pair(dst, in) < 0)
			break ;
		c = getc(in);
		if (c == '}')
			return (0);
		if (c != ',')
		{
			fail(c);
			break ;
		}
	}
	free_json(dst);
	return (-1);
}

static int	parse_value(json *dst, FILE *in)
{
	int	c;

	c = getc(in);
	if (c == '"')
	{
		dst->type = STRING;
		return (read_string(in, &dst->string));
	}
	if (c == '{')
		return (parse_map(dst, in));
	if (c == '-' || (c >= '0' && c <= '9'))
	{
		ungetc(c, in);
		dst->type = INTEGER;
		return (parse_int(in, &dst->integer));
	}
	return (fail(c));
}

int	argo(json *dst, FILE *stream)
{
	if (parse_value(dst, stream) < 0)
		return (-1);
	return (1);
}
`}),
build({id:'vbc',
 statement:`Écris un programme qui reçoit exactement un argument : une expression arithmétique, et affiche son résultat suivi d’un retour à la ligne. Tu gères les opérateurs + et *, les parenthèses, et des valeurs qui sont toujours un seul chiffre entre 0 et 9 (un nombre à deux chiffres comme « 12 » est donc une erreur sur son deuxième chiffre). La multiplication est prioritaire sur l’addition ; les blancs ne sont pas gérés (un blanc est un caractère inattendu) et il n’y a pas de soustraction. Erreurs : l’analyse va de gauche à droite et s’arrête à la première anomalie. Si un symbole est inattendu ou si une parenthèse est mal placée, écris « Unexpected token 'c' » (c est ce caractère) suivi d’un retour à la ligne ; si l’anomalie est la fin de l’expression (y compris une expression vide), écris « Unexpected end of input » suivi d’un retour à la ligne. Ces messages vont sur la sortie standard, et le programme se termine avec le code 1. Avec un nombre d’arguments différent de un, il retourne 1 sans rien écrire ; en cas d’échec d’un appel système il se termine avec le code 1. Fonctions autorisées du sujet : malloc, calloc, realloc, free, printf, isdigit, write. Dans Ft_Next on rend un seul fichier, vbc.c.`,
 prototype:'int main(int argc, char **argv);',
 starter:String.raw`#include <stdio.h>

int	main(int argc, char **argv)
{
	/* trois fonctions : somme (+), produit (*), facteur (un chiffre ou parenthèses) */
	(void)argc;
	(void)argv;
	return (1);
}
`,
 allowedFunctions:['malloc','calloc','realloc','free','printf','isdigit','write'],harness:'',
 testCases:tc([
  ['Un nombre',['3'],'3\n'],
  ['Priorité de la multiplication',['2+3*4'],'14\n'],
  ['Parenthèses',['(2+3)*4'],'20\n'],
  ['Multiplication avant addition, côté droit',['3+4*5'],'23\n',{hidden:true}],
  ['Parenthèses imbriquées',['(((((2+2)*2+2)*2+2)*2+2)*2+2)*2'],'188\n',{hidden:true}],
  ['Produit de plusieurs facteurs',['2*(3+4)*5'],'70\n',{hidden:true}],
  ['Parenthèses redondantes',['((7))'],'7\n',{hidden:true}],
  ['Somme et produits mêlés',['1+2+3*4*2+9*9'],'108\n',{hidden:true}],
  ['Opérateur sans opérande',['2+'],'Unexpected end of input\n',{hidden:true,exitCode:1}],
  ['Deux opérateurs',['2+*3'],"Unexpected token '*'\n",{hidden:true,exitCode:1}],
  ['Parenthèse non fermée',['(2+3'],'Unexpected end of input\n',{hidden:true,exitCode:1}],
  ['Parenthèse non fermée au milieu',['((1+3)*12+(3*(2+6))'],"Unexpected token '2'\n",{hidden:true,exitCode:1}],
  ['Parenthèse en trop',['2+3)'],"Unexpected token ')'\n",{hidden:true,exitCode:1}],
  ['Lettre',['a+1'],"Unexpected token 'a'\n",{hidden:true,exitCode:1}],
  ['Blanc interdit',['1 +2'],"Unexpected token ' '\n",{hidden:true,exitCode:1}],
  ['Nombre à deux chiffres',['12'],"Unexpected token '2'\n",{hidden:true,exitCode:1}],
  ['Soustraction non gérée',['5-2'],"Unexpected token '-'\n",{hidden:true,exitCode:1}],
  ['Expression vide',[''],'Unexpected end of input\n',{hidden:true,exitCode:1}],
  ['Parenthèses vides',['()'],"Unexpected token ')'\n",{hidden:true,exitCode:1}],
  ['Facteur après parenthèse',['(1)2'],"Unexpected token '2'\n",{hidden:true,exitCode:1}],
  ['Sans argument',[],'',{hidden:true,exitCode:1}],
  ['Deux arguments',['1','2'],'',{hidden:true,exitCode:1}]]),
 hints:['Trois fonctions qui s’appellent : parse_expr gère + en appelant parse_term, parse_term gère * en appelant parse_factor, parse_factor lit un chiffre ou une parenthèse puis rappelle parse_expr.','Garde la position courante dans un pointeur global : chaque fonction consomme ce qu’elle reconnaît et laisse le reste à l’appelant. L’associativité vient d’une boucle, pas de la récursion.','Après parse_expr au niveau supérieur, la chaîne doit être épuisée : un caractère restant (par exemple « ) » ou un deuxième chiffre) est une erreur, et un octet nul rencontré là où un opérande ou « ) » était attendu est une fin inattendue.','Centralise les erreurs dans une fonction qui lit le caractère courant : si c’est l’octet nul, « Unexpected end of input » ; sinon « Unexpected token » avec ce caractère ; puis fais remonter l’échec jusqu’à main, qui retourne 1 (exit n’est pas autorisé : chaque fonction retourne -1 en cas d’erreur et l’appelant s’arrête).'],
 expectedFiles:['vbc.c'],
 solution:String.raw`#include <stdio.h>

static const char	*g_pos;

static int	fail(void)
{
	if (*g_pos == '\0')
		printf("Unexpected end of input\n");
	else
		printf("Unexpected token '%c'\n", *g_pos);
	return (-1);
}

static int	parse_expr(int *out);

static int	parse_factor(int *out)
{
	if (*g_pos == '(')
	{
		g_pos++;
		if (parse_expr(out) < 0)
			return (-1);
		if (*g_pos != ')')
			return (fail());
		g_pos++;
		return (0);
	}
	if (*g_pos < '0' || *g_pos > '9')
		return (fail());
	*out = *g_pos - '0';
	g_pos++;
	return (0);
}

static int	parse_term(int *out)
{
	int	rhs;

	if (parse_factor(out) < 0)
		return (-1);
	while (*g_pos == '*')
	{
		g_pos++;
		if (parse_factor(&rhs) < 0)
			return (-1);
		*out *= rhs;
	}
	return (0);
}

static int	parse_expr(int *out)
{
	int	rhs;

	if (parse_term(out) < 0)
		return (-1);
	while (*g_pos == '+')
	{
		g_pos++;
		if (parse_term(&rhs) < 0)
			return (-1);
		*out += rhs;
	}
	return (0);
}

int	main(int argc, char **argv)
{
	int	value;

	if (argc != 2)
		return (1);
	g_pos = argv[1];
	if (parse_expr(&value) < 0)
		return (1);
	if (*g_pos != '\0')
	{
		fail();
		return (1);
	}
	printf("%d\n", value);
	return (0);
}
`}),
build({id:'microshell',
 statement:`Écris un mini-interpréteur qui se comporte comme l’exécution d’une ligne de commande de shell : la ligne à exécuter est donnée par les arguments du programme (argv[1] et suivants). Le chemin de l’exécutable est absolu ou relatif, et ton programme ne doit pas le reconstruire (aucune recherche dans la variable PATH : on utilise execve, pas execvp, et on lui transmet l’environnement reçu en troisième paramètre de main). Les arguments « ; » séparent des suites de commandes exécutées l’une après l’autre ; à l’intérieur d’une suite, les arguments « | » relient la sortie standard de chaque commande à l’entrée standard de la suivante, comme dans bash, toutes tournant en même temps ; on attend la fin de toute la suite avant de passer à la suivante. On ne te donnera jamais de « | » en début ou en fin de suite, ni suivi ou précédé de « | » ou de « ; ». Commande interne : « cd » (jamais reliée à un tube) n’accepte qu’un chemin comme argument ; avec un autre nombre d’arguments, écris « error: cd: bad arguments » suivi d’un retour à la ligne sur la sortie d’erreur ; si chdir échoue, écris « error: cd: cannot change directory to X » suivi d’un retour à la ligne sur la sortie d’erreur (X est l’argument). Si execve échoue dans un fils, écris « error: cannot execute X » suivi d’un retour à la ligne sur la sortie d’erreur (X est le premier argument de la commande) et termine ce fils. Si un appel système autre que execve et chdir échoue, écris « error: fatal » suivi d’un retour à la ligne sur la sortie d’erreur et termine le programme. Ni jokers ni variables d’environnement à gérer. Ton programme doit pouvoir gérer des centaines de « | » même si le nombre de descripteurs ouverts est limité à moins de 30 : ne laisse aucun descripteur ouvert inutilement. Dans les tests, la dernière commande réussit toujours et le programme doit alors se terminer avec le code 0. Fonctions autorisées du sujet : malloc, free, write, close, fork, waitpid, signal, kill, exit, chdir, execve, dup, dup2, pipe, strcmp, strncmp. Dans Ft_Next on rend un seul fichier, microshell.c.`,
 prototype:'int main(int argc, char **argv, char **envp);',
 starter:String.raw`#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/wait.h>

int	main(int argc, char **argv, char **envp)
{
	/* découpe argv sur ";" puis sur "|" (remplace-les par NULL), cd en interne, sinon fork + execve */
	(void)argc;
	(void)argv;
	(void)envp;
	return (0);
}
`,
 allowedFunctions:['malloc','free','write','close','fork','waitpid','signal','kill','exit','chdir','execve','dup','dup2','pipe','strcmp','strncmp'],harness:'',
 testCases:tc([
  ['Une commande',['/bin/echo','bonjour'],'bonjour\n'],
  ['Un tube',['/bin/echo','abc','|','/usr/bin/tr','a-z','A-Z'],'ABC\n'],
  ['Deux suites',['/bin/echo','un',';','/bin/echo','deux'],'un\ndeux\n'],
  ['Tube et suite mêlés',['/bin/echo','abc','|','/usr/bin/tr','a-z','A-Z','|','/usr/bin/tr','B','Z',';','/bin/echo','fin'],'AZC\nfin\n',{hidden:true}],
  ['Tube de quatre commandes',['/usr/bin/seq','1','30','|','/bin/grep','3','|','/usr/bin/sort','-r','|','/usr/bin/head','-n','2'],'30\n3\n',{hidden:true}],
  ['Tube de dix commandes',['/usr/bin/seq','1','50','|','/bin/cat','|','/bin/cat','|','/bin/cat','|','/bin/cat','|','/bin/cat','|','/bin/cat','|','/bin/cat','|','/bin/cat','|','/usr/bin/tail','-n','1'],'50\n',{hidden:true}],
  ['cd puis pwd',['cd','/',';','/bin/pwd'],'/\n',{hidden:true}],
  ['cd relatif',['cd','/',';','cd','usr',';','/bin/pwd'],'/usr\n',{hidden:true}],
  ['Chemin relatif après cd',['cd','/bin',';','./echo','relatif'],'relatif\n',{hidden:true}],
  ['cd vers un dossier absent',['cd','/dossier_introuvable_ft',';','/bin/echo','ok'],'ok\n',{hidden:true,stderr:'error: cd: cannot change directory to /dossier_introuvable_ft\n'}],
  ['cd sans argument',['cd',';','/bin/echo','ok'],'ok\n',{hidden:true,stderr:'error: cd: bad arguments\n'}],
  ['cd avec deux arguments',['cd','/','/usr',';','/bin/echo','ok'],'ok\n',{hidden:true,stderr:'error: cd: bad arguments\n'}],
  ['Exécutable introuvable puis suite',['/bin/commande_introuvable_ft',';','/bin/echo','apres'],'apres\n',{hidden:true,stderr:'error: cannot execute /bin/commande_introuvable_ft\n'}],
  ['Pas de recherche dans le PATH',['echo','x',';','/bin/echo','apres'],'apres\n',{hidden:true,stderr:'error: cannot execute echo\n'}],
  ['Environnement transmis',['/usr/bin/env','|','/bin/grep','-c','^PATH='],'1\n',{hidden:true}],
  ['Sans argument',[],'',{hidden:true}]]),
 hints:['Parcours argv : le premier « ; » (ou la fin) délimite une suite ; remplace-le par NULL pour que argv + début devienne directement un tableau d’arguments valide pour execve.','Dans une suite, traite les commandes comme un picoshell : un tube entre deux commandes consécutives, dup2 dans le fils, fermeture de tout ce qui n’est pas utilisé, puis attends autant de fils que lancés. Ne crée le tube suivant qu’au moment où tu en as besoin.','cd doit s’exécuter dans le processus principal (un fils changerait son propre répertoire, pas le tien) : traite-le avant de forker.','execve(cmd[0], cmd, envp) ne cherche pas dans le PATH et ne retourne qu’en cas d’échec : écris alors le message « error: cannot execute » avec cmd[0] sur la sortie d’erreur et termine le fils avec exit.'],
 expectedFiles:['microshell.c'],
 solution:String.raw`#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/wait.h>

static void	put(const char *s)
{
	size_t	len;

	len = 0;
	while (s[len])
		len++;
	write(2, s, len);
}

static void	say(const char *a, const char *b, const char *c)
{
	put(a);
	put(b);
	put(c);
}

static void	fatal(void)
{
	say("error: fatal\n", "", "");
	exit(1);
}

static void	builtin_cd(char **cmd)
{
	if (cmd[1] == NULL || cmd[2] != NULL)
		say("error: cd: bad arguments\n", "", "");
	else if (chdir(cmd[1]) < 0)
		say("error: cd: cannot change directory to ", cmd[1], "\n");
}

static void	child(char **cmd, char **envp, int in, int fds[2])
{
	if (in >= 0 && (dup2(in, 0) < 0 || close(in) < 0))
		fatal();
	if (fds[1] >= 0 && (dup2(fds[1], 1) < 0 || close(fds[0]) < 0
			|| close(fds[1]) < 0))
		fatal();
	execve(cmd[0], cmd, envp);
	say("error: cannot execute ", cmd[0], "\n");
	exit(1);
}

static void	run_suite(char **cmd, char **envp)
{
	int		in;
	int		fds[2];
	int		count;
	pid_t	pid;
	char	**next;

	if (strcmp(cmd[0], "cd") == 0)
	{
		builtin_cd(cmd);
		return ;
	}
	in = -1;
	count = 0;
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
			child(cmd, envp, in, fds);
		if (in >= 0)
			close(in);
		if (fds[1] >= 0)
			close(fds[1]);
		in = fds[0];
		count++;
		cmd = next;
	}
	while (count-- > 0)
		waitpid(-1, NULL, 0);
}

int	main(int argc, char **argv, char **envp)
{
	int	i;
	int	end;

	i = 1;
	while (i < argc)
	{
		end = i;
		while (end < argc && strcmp(argv[end], ";") != 0)
			end++;
		argv[end] = NULL;
		if (end > i)
			run_suite(argv + i, envp);
		i = end + 1;
	}
	return (0);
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
  [`    exit(0);`,`Le fils doit toujours se terminer lui-même. S’il retournait, il exécuterait la suite du parent et tout serait fait deux fois. Les sujets autorisent exit (pas _exit) : il vide les tampons stdio, donc évite d’écrire avec printf avant fork.`],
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
  [`exit(127);`,`Cette ligne n’est atteinte que si exec a échoué (programme introuvable). 127 est la convention des interpréteurs pour « commande introuvable ». Pour microshell on utilise execve (chemin donné tel quel, environnement transmis) et on écrit « error: cannot execute » avant de quitter.`],
  [`/* le fils exécute tr, plus ce code */`,`En cas de succès, rien après execvp n’est jamais exécuté : le code de l’appelant a disparu de ce processus.`],
  [`/* tr lit son entrée jusqu’à EOF */`,`Si le fils garde ouverte l’extrémité d’écriture de son propre tube d’entrée, tr n’aura jamais EOF et le programme se bloque.`]
 ]),
 section('Attendre, compter, juger le statut',[
  [`int status;`,`waitpid y écrit le statut codé du fils terminé.`],
  [`while (started-- > 0)`,`On attend autant de fils qu’on en a lancés, même après une erreur en cours de route : sinon des zombies restent.`],
  [`    wait(&status);`,`wait attend n’importe quel fils (waitpid(-1, &status, 0) en est l’équivalent) ; elle retourne -1 s’il n’en reste aucun.`],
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
 section('Regarder devant : getc et ungetc',[
  [`int c = getc(in);`,`On lit un caractère du flux ; c est un int pour pouvoir représenter EOF.`],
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
  [`static int fail(void)`,`Une fonction unique pour les erreurs de vbc : elle lit le caractère courant, le fautif.`],
  [`if (*g_pos == '\\0')`,`L’octet nul veut dire « fin de la chaîne atteinte » : « Unexpected end of input ».`],
  [`printf("Unexpected token '%c'\\n", *g_pos);`,`Sinon on cite le caractère dans le message, sur la sortie standard comme l’exige le sujet.`],
  [`return (-1);`,`exit n’est pas autorisé : chaque fonction remonte -1, main s’arrête à la première anomalie et retourne 1, code que les tests vérifient.`],
  [`/* argo : une erreur au milieu d’un objet */`,`Même principe dans argo : on affiche le message une seule fois, puis on remonte -1 niveau par niveau.`],
  [`free(key);`,`Chaque niveau libère ce qu’il avait construit avant de remonter l’erreur : la clé déjà lue.`],
  [`free_json(&item.value);`,`Une valeur terminée mais pas encore rangée dans l’objet est libérée avec la même fonction récursive.`],
  [`dst->map.size++;`,`On n’incrémente la taille qu’une fois la clé et la valeur en place : à tout moment, free_json sait exactement ce qu’il doit libérer.`],
  [`free_json(dst);`,`Quand une erreur survient au milieu d’un objet, on libère tout l’arbre déjà construit avant de retourner -1.`]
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

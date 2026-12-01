import {randomUUID} from 'node:crypto';
import type {RequestHandler} from 'express';
import type {Server} from 'node:http';
import {AsyncLocalStorage} from 'node:async_hooks';

const handlerContext = new AsyncLocalStorage<object>();
const operations = new WeakMap<object, {enter(): (() => void) | null; mutation(): boolean}>();
// Express observes rejected promises, but a response/socket closing is not
// proof that those promises (including transaction finally blocks) settled.
export function trackHandler(handler: RequestHandler): RequestHandler {
  return (req, res, next) => {
    const state = operations.get(req);
    const leave = state?.enter();
    if (state && !leave) {
      if (!res.destroyed && !res.headersSent) res.status(503).json({error: 'UPDATE_DRAINING'});
      return;
    }
    try {
      const result = handlerContext.run(req, () => handler(req, res, next));
      if (result && typeof (result as PromiseLike<unknown>).then === 'function')
        return Promise.resolve(result).finally(() => leave?.());
      leave?.();
      return result;
    } catch (error) { leave?.(); throw error; }
  };
}
export const managedLaunch = () => process.env.FT_NEXT_MANAGED_LAUNCH === '1' && typeof process.send === 'function' && process.connected;
export const instanceId = process.env.FT_NEXT_INSTANCE_ID && /^[a-zA-Z0-9_-]{1,128}$/.test(process.env.FT_NEXT_INSTANCE_ID)
  ? process.env.FT_NEXT_INSTANCE_ID : randomUUID();
export function createLifecycle(options: {
  runnerBusy: () => boolean;
  timedActivity: () => Promise<boolean>;
  send: (message: {type: 'update-apply' | 'quiescent'; jobId: string} | {type: 'quit-request'} |
    {type: 'update-restart-old'; jobId: string; errorCode: 'UPDATE_CLOSE_FAILED' | 'UPDATE_CLOSE_TIMEOUT'}) => Promise<void>;
  closePool: () => Promise<void>;
  closeServer?: (server: Server) => Promise<void>;
  exit: () => void;
  deadlineMs?: number;
  closeDeadlineMs?: number;
  startJobId?: string;
}) {
  if (options.startJobId !== undefined && !/^[a-f0-9]{32}$/.test(options.startJobId)) throw new Error('INVALID_UPDATE_JOB_ID');
  let awaitingCommit = options.startJobId;
  let gate = false, draining = false, closing = false, restartOldRequired = false, requests = 0, mutations = 0, applying: string | null = null, epoch = 0;
  const middleware: RequestHandler = (req, res, next) => {
    const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const checkingRead = ['GET', 'HEAD'].includes(req.method) &&
      (['/api/health', '/api/updates', '/api/updates/', '/api/updates/control'].includes(req.path) ||
        /^\/api\/updates\/jobs\/[a-f0-9]{32}$/.test(req.path));
    // Some GETs (state reconciliation/auth-session renewal) also write SQL.
    // Only explicitly side-effect-free API reads are allowed before commit.
    if (awaitingCommit && (mutation || (req.path.startsWith('/api') && !checkingRead))) {
      res.status(503).json({error: 'UPDATE_CHECKING'}); return;
    }
    if (draining || (gate && mutation)) {
      res.status(503).json({error: 'UPDATE_DRAINING'}); return;
    }
    requests++; if (mutation) mutations++;
    let released = false, socketDone = false, handlers = 0;
    const finish = () => {
      if (!socketDone || handlers || released) return;
      released = true; requests--; if (mutation) mutations--;
    };
    operations.set(req, {mutation: () => mutation && !released, enter() {
      if (released) {
        // A body parser may call the next handler after its client disappeared.
        // Do not start a fresh operation after the drain barrier in that case.
        if (draining || closing || (gate && mutation)) return null;
        released = false; requests++; if (mutation) mutations++;
      }
      handlers++;
      let done = false;
      return () => { if (done) return; done = true; handlers--; finish(); };
    }});
    res.once('finish', () => { socketDone = true; finish(); });
    res.once('close', () => { socketDone = true; finish(); });
    next();
  };
  const error = (code: string) => Object.assign(new Error(code), {code, status: 409});
  async function beforeDeadline<T>(operation: Promise<T>, deadline: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw error('DRAIN_TIMEOUT');
      return await Promise.race([operation, new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(error('DRAIN_TIMEOUT')), remaining);
      })]);
    } finally { clearTimeout(timer); }
  }
  async function apply(jobId: string) {
    // Acquire before the first await: no new session/run can race the DB check.
    const caller = handlerContext.getStore(), ownMutation = caller && operations.get(caller)?.mutation() ? 1 : 0;
    if (awaitingCommit || gate || mutations > ownMutation || options.runnerBusy()) throw error('UPDATE_BUSY');
    gate = true;
    try {
      if (await beforeDeadline(options.timedActivity(), Date.now() + (options.deadlineMs ?? 20_000))) throw error('UPDATE_BUSY');
      applying = jobId;
      await options.send({type: 'update-apply', jobId});
    } catch (e) { applying = null; gate = false; throw e; }
  }
  async function drain(jobId: string, server: Server) {
    if (applying !== jobId || draining) return false;
    draining = true;
    const ownEpoch = epoch;
    const stillApplying = () => { if (applying !== jobId || epoch !== ownEpoch) throw error('UPDATE_ABORTED'); };
    // Leave headroom for the 5s irreversible close and restart notification
    // inside the supervisor's 30s drain deadline.
    const deadline = Date.now() + (options.deadlineMs ?? 20_000);
    try {
      while (requests || options.runnerBusy()) {
        stillApplying();
        if (Date.now() >= deadline) throw error('DRAIN_TIMEOUT');
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      stillApplying();
      if (await beforeDeadline(options.timedActivity(), deadline)) throw error('UPDATE_BUSY');
      stillApplying();
      if (Date.now() >= deadline) throw error('DRAIN_TIMEOUT');
      // close() stops accepting sockets; never kill runner containers or abort
      // an accepted request to make a switch appear quiescent.
      closing = true;
      const closeDeadline = Date.now() + (options.closeDeadlineMs ?? 5000);
      try {
        await beforeDeadline(options.closeServer ? options.closeServer(server) :
          new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())), closeDeadline);
        await beforeDeadline(options.closePool(), closeDeadline);
        if (restartOldRequired) throw error('UPDATE_CLOSE_ABORTED');
      } catch (error: any) {
        // No accepted handler/runner/transaction remains at this barrier.
        // An idle SQLite connection or HTTP close failure must not strand the app,
        // and MUST NOT be turned into permission to switch managed files.
        const errorCode = error?.code === 'DRAIN_TIMEOUT' ? 'UPDATE_CLOSE_TIMEOUT' : 'UPDATE_CLOSE_FAILED';
        await beforeDeadline(options.send({type: 'update-restart-old', jobId, errorCode}), Date.now() + 1000).catch(() => {});
        options.exit();
        return false;
      }
      await options.send({type: 'quiescent', jobId});
      options.exit();
      return true;
    } catch {
      // No quiescent acknowledgement means the supervisor MUST NOT switch.
      if (server.listening && epoch === ownEpoch) { gate = false; draining = false; applying = null; }
      return false;
    }
  }
  function abort(jobId: string) {
    if (applying !== jobId) return;
    if (closing) { restartOldRequired = true; return; }
    epoch++; applying = null; gate = false; draining = false;
  }
  function commit(jobId: string) {
    if (awaitingCommit !== undefined && jobId === awaitingCommit) awaitingCommit = undefined;
  }
  return {middleware, apply, drain, abort, commit, get busy() { return gate || awaitingCommit !== undefined; }};
}

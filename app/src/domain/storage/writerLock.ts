import { z } from "zod";

/**
 * One writer per figure across the tabs of this browser. The page that holds the figure's Web Lock
 * may save it; any other page showing it is read-only until it is granted the lock. Ownership comes
 * only from holding the lock, never from a message: messages only ask a holder to drain and let go.
 *
 * - "pending": waiting for the lock; nothing may be saved.
 * - "owner": this page holds the lock and may save.
 * - "refused": another page holds it; read-only.
 * - "fallback": the browser has no Web Locks; saving works as it always has.
 */
export type WriterState = "pending" | "owner" | "refused" | "fallback";

interface LockManager {
  request(name: string, options: { ifAvailable?: boolean; signal?: AbortSignal }, callback: (lock: unknown) => Promise<unknown>): Promise<unknown>;
}
interface Channel {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}
export interface LockEnvironment {
  locks?: LockManager | null;
  channel?: ((name: string) => Channel) | null;
}

export interface WriterLockOptions {
  /** Saves every pending edit of the held figure; rejects when that fails. */
  drain: () => Promise<void>;
  onChange: (state: WriterState, documentId: string | null) => void;
  /**
   * Called synchronously with true before a handover drain starts, so the page stops taking new
   * edits and finishes open drafts, and with false once the handover ends: after a failed drain (the
   * page is editable again with its draft) or after the next state has been set.
   */
  onDraining?: (draining: boolean) => void;
  /** Identifies this page in takeover messages. */
  pageId?: string;
}

const LOCK_PREFIX = "openrender-writer:";
const CHANNEL = "openrender-writer";
const documentId = z.string().min(1).max(128);
const messageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("takeover"), documentId, requestId: z.string().min(1).max(128), from: z.string().min(1).max(128) }).strict(),
  z.object({ type: z.literal("refused"), documentId, requestId: z.string().min(1).max(128), to: z.string().min(1).max(128) }).strict(),
]);
type Message = z.infer<typeof messageSchema>;

const randomId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;

export class WriterLock {
  #locks: LockManager | null;
  #channel: Channel | null;
  #options: WriterLockOptions;
  #page: string;
  #state: WriterState;
  #document: string | null = null;
  // Resolving this ends the callback that holds the lock, which releases it.
  #release: (() => void) | null = null;
  #waiting: { requestId: string; abort: AbortController } | null = null;
  #draining = false;
  #generation = 0;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(environment: LockEnvironment, options: WriterLockOptions) {
    this.#locks = environment.locks ?? null;
    this.#options = options;
    this.#page = options.pageId ?? randomId();
    this.#state = this.#locks ? "pending" : "fallback";
    this.#channel = this.#locks && environment.channel ? environment.channel(CHANNEL) : null;
    if (this.#channel) this.#channel.onmessage = event => { void this.#receive(event.data); };
  }

  get state(): WriterState { return this.#state; }
  get documentId(): string | null { return this.#document; }

  /** Whether `id` may be saved by this page now; a holder draining before it lets go still writes. */
  canWrite(id: string): boolean {
    return this.#state === "fallback" || (this.#state === "owner" && this.#document === id && this.#release !== null);
  }

  /** Whether this page is saving its pending edits before another page may write. */
  get draining(): boolean { return this.#draining; }

  #set(state: WriterState) {
    this.#state = state;
    this.#options.onChange(state, this.#document);
  }

  /**
   * Makes this page the writer of `id` if no other page is: the previous figure is drained first
   * and its lock released only once that succeeded. Resolves with the resulting state.
   */
  open(id: string): Promise<WriterState> {
    return this.#serial(() => this.#open(id));
  }

  // Ownership changes run one at a time, so two requests can never refuse each other.
  #serial<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(operation);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #open(id: string): Promise<WriterState> {
    if (!this.#locks) { this.#document = id; this.#set("fallback"); return this.#state; }
    if (this.#document === id && this.#state === "owner") return this.#state;
    await this.#letGo(true);
    this.#document = id;
    this.#set("pending");
    this.#endDrain();
    const granted = await this.#acquire(id, true);
    if (this.#document === id) this.#set(granted ? "owner" : "refused");
    return this.#state;
  }

  // Requests the lock; with `ifAvailable` a held lock is refused at once, otherwise the request waits.
  #acquire(id: string, ifAvailable: boolean, signal?: AbortSignal): Promise<boolean> {
    const generation = ++this.#generation;
    return new Promise<boolean>(resolve => {
      const held = this.#locks!.request(LOCK_PREFIX + id, { ...(ifAvailable ? { ifAvailable: true } : {}), ...(signal ? { signal } : {}) }, lock => {
        // A grant for a figure this page no longer shows is let go at once.
        if (!lock || generation !== this.#generation || this.#document !== id) { resolve(false); return Promise.resolve(); }
        return new Promise<void>(release => {
          this.#release = release;
          resolve(true);
        });
      });
      held.catch(() => resolve(false));
    });
  }

  // Drains (when asked) and then releases the held lock. A failed drain keeps the lock, ends the
  // handover so the page is editable again, and rethrows. After a successful one the handover ends
  // only once the caller has set the next state, so the page never becomes editable in between.
  async #letGo(drain: boolean): Promise<boolean> {
    if (this.#waiting) { this.#waiting.abort.abort(); this.#waiting = null; }
    if (!this.#release) return false;
    if (drain) await this.#guardedDrain();
    const release = this.#release;
    this.#release = null;
    release?.();
    return drain;
  }

  // New edits stop synchronously before the drain starts; the holder keeps writing while it drains.
  async #guardedDrain() {
    this.#draining = true;
    this.#options.onDraining?.(true);
    try { await this.#options.drain(); }
    catch (error) { this.#endDrain(); throw error; }
  }

  #endDrain() {
    if (!this.#draining) return;
    this.#draining = false;
    this.#options.onDraining?.(false);
  }

  /**
   * From a read-only page: asks the holder to save its pending edits and let go, then waits for the
   * lock itself. Resolves true once this page holds it; the caller reloads the figure from storage
   * before editing. A holder that cannot save keeps the figure, and this page stays read-only.
   */
  takeOver(): Promise<boolean> {
    return this.#serial(() => this.#takeOver());
  }

  async #takeOver(): Promise<boolean> {
    const id = this.#document;
    if (!this.#locks || !id || this.#state === "owner") return this.#state === "owner" || this.#state === "fallback";
    const requestId = randomId(), abort = new AbortController();
    this.#waiting = { requestId, abort };
    this.#set("pending");
    const granted = this.#acquire(id, false, abort.signal);
    this.#post({ type: "takeover", documentId: id, requestId, from: this.#page });
    const owner = await granted;
    if (this.#waiting?.requestId === requestId) this.#waiting = null;
    if (this.#document === id) this.#set(owner ? "owner" : "refused");
    return owner;
  }

  /** The page is really going away (pagehide or unload, never beforeunload): release without draining. */
  releaseOnExit() {
    this.#generation++;
    if (this.#waiting) { this.#waiting.abort.abort(); this.#waiting = null; }
    const release = this.#release;
    this.#release = null;
    release?.();
  }

  dispose() {
    this.releaseOnExit();
    this.#channel?.close();
    this.#channel = null;
  }

  #post(message: Message) { this.#channel?.postMessage(message); }

  async #receive(data: unknown) {
    const parsed = messageSchema.safeParse(data);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.documentId !== this.#document) return;
    if (message.type === "refused") {
      // Only the answer to this page's own outstanding request counts.
      if (message.to === this.#page && this.#waiting?.requestId === message.requestId) {
        this.#waiting.abort.abort();
        this.#waiting = null;
      }
      return;
    }
    if (message.from === this.#page) return;
    await this.#serial(() => this.#handOver(message));
  }

  // The successor is granted the lock only after this page has stopped taking edits, saved every
  // pending one and stopped writing. A failed save keeps the figure here and answers the request.
  async #handOver(message: Extract<Message, { type: "takeover" }>) {
    if (this.#state !== "owner" || !this.#release || message.documentId !== this.#document) return;
    try { await this.#guardedDrain(); }
    catch {
      this.#post({ type: "refused", documentId: message.documentId, requestId: message.requestId, to: message.from });
      return;
    }
    if (message.documentId !== this.#document || !this.#release) { this.#endDrain(); return; }
    this.#set("refused");
    const release = this.#release;
    this.#release = null;
    release();
    this.#endDrain();
  }
}

/** The browser's Web Locks and BroadcastChannel, when present. */
export function browserLockEnvironment(): LockEnvironment {
  const locks = (globalThis.navigator as { locks?: LockManager } | undefined)?.locks ?? null;
  const Broadcast = (globalThis as { BroadcastChannel?: new (name: string) => Channel }).BroadcastChannel;
  return { locks, channel: Broadcast ? name => new Broadcast(name) : null };
}

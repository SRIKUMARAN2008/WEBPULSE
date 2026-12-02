import { isSimulatedDrop, type AdaptationPolicy, type Sample } from '@webpulse/core';

export type Priority = 'critical' | 'normal' | 'background';

/** The request was not sent because the current adaptation policy defers it. */
export class DeferredError extends Error {
  constructor(
    readonly priority: Priority,
    reason: string,
  ) {
    super(reason);
    this.name = 'DeferredError';
  }
}

/** The request was sent and failed: network error, timeout or an error status. */
export class RequestError extends Error {
  constructor(
    readonly kind: 'network' | 'timeout' | 'http',
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = 'RequestError';
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  priority?: Priority;
  /** Allowed even when only essential requests may go out. */
  essential?: boolean;
  timeoutMs?: number;
  /** Gzip the JSON body with CompressionStream. */
  compress?: boolean;
  /** Attach the workspace token (default true). */
  auth?: boolean;
  /** Attach the simulation session header (default true; false for Sim Lab control calls). */
  simulate?: boolean;
  /** Record a monitoring sample for this request (default true). */
  record?: boolean;
  kind?: Sample['kind'];
  /**
   * What to do when the policy holds this request back: 'reject' throws DeferredError at once
   * (for callers with their own fallback or retry loop); 'queue' parks it in the transport's
   * deferred queue and sends it as soon as the policy allows, resolving the returned promise then.
   */
  whenDeferred?: 'reject' | 'queue';
  /** Cancels a queued request before it is sent (it then rejects with DeferredError). */
  signal?: AbortSignal;
}

/** A request held in the deferred queue, as shown in the UI. */
export interface QueuedRequestInfo {
  path: string;
  method: string;
  priority: Priority;
  queuedAt: number;
  reason: string;
}

export interface CompressionRecord {
  t: number;
  path: string;
  rawBytes: number;
  sentBytes: number;
}

export interface TransportDeps {
  getToken(): string | null;
  getSimSession(): string | null;
  getPolicy(): AdaptationPolicy | null;
  onSample(sample: Sample): void;
  onCompression?(record: CompressionRecord): void;
  onDeferred?(path: string, priority: Priority, queued: boolean): void;
  /** The deferred queue changed (a request was added, released or cancelled). */
  onQueueChange?(queue: QueuedRequestInfo[]): void;
  /** Queued requests were sent because the policy now allows them. */
  onReleased?(released: QueuedRequestInfo[]): void;
}

const DEFAULT_TIMEOUT_MS = 8000;
/** Queued requests are reads that can wait; past this many, new ones are refused instead. */
export const MAX_QUEUED_REQUESTS = 50;

interface Waiter {
  resolve(res: Response): void;
  reject(err: unknown): void;
}

interface QueuedRequest {
  info: QueuedRequestInfo;
  options: RequestOptions;
  waiters: Waiter[];
}

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const compressionSupported = (): boolean => typeof CompressionStream !== 'undefined';

/**
 * The single path for every API call. It measures each request (latency, outcome, timeout) for
 * the monitor, applies request priorities from the adaptation policy, queues the non-critical
 * requests the policy holds back, deduplicates identical in-flight GETs, and optionally gzips
 * bodies.
 */
export class Transport {
  private readonly inflight = new Map<string, Promise<Response>>();
  private readonly queue: QueuedRequest[] = [];

  constructor(private readonly deps: TransportDeps) {}

  /** Why the current policy holds this request back, or null when it may go out now. */
  private deferReason(priority: Priority, essential: boolean): string | null {
    const policy = this.deps.getPolicy();
    if (!policy) return null;
    if (priority === 'background' && !policy.allowBackgroundRequests) {
      return `background request deferred in ${policy.mode}`;
    }
    if (policy.essentialRequestsOnly && priority !== 'critical' && !essential) {
      return `only essential requests are sent in ${policy.mode}`;
    }
    return null;
  }

  /** Requests waiting in the deferred queue, oldest first. */
  get queued(): QueuedRequestInfo[] {
    return this.queue.map((q) => q.info);
  }

  /**
   * Returns the Response (any status). Throws RequestError on network/timeout, and DeferredError
   * when the policy holds the request back and it was not sent with `whenDeferred: 'queue'`.
   */
  async fetch(path: string, options: RequestOptions = {}): Promise<Response> {
    const priority = options.priority ?? 'normal';
    const reason = this.deferReason(priority, options.essential ?? false);
    if (reason) {
      const queue = options.whenDeferred === 'queue';
      this.deps.onDeferred?.(path, priority, queue);
      if (!queue) throw new DeferredError(priority, reason);
      return this.enqueue(path, options, priority, reason);
    }
    return this.dispatch(path, options);
  }

  private enqueue(
    path: string,
    options: RequestOptions,
    priority: Priority,
    reason: string,
  ): Promise<Response> {
    return new Promise<Response>((resolve, reject) => {
      if (options.signal?.aborted) {
        reject(new DeferredError(priority, 'cancelled before it was sent'));
        return;
      }
      const method = options.method ?? 'GET';
      const waiter: Waiter = { resolve, reject };
      // The same GET queued twice is sent once; every caller gets its own copy of the response.
      let entry =
        method === 'GET'
          ? this.queue.find((q) => q.info.method === 'GET' && q.info.path === path)
          : undefined;
      if (entry) {
        entry.waiters.push(waiter);
      } else {
        if (this.queue.length >= MAX_QUEUED_REQUESTS) {
          reject(new DeferredError(priority, `${reason}; the deferred-request queue is full`));
          return;
        }
        entry = {
          info: { path, method, priority, queuedAt: Date.now(), reason },
          options,
          waiters: [waiter],
        };
        this.queue.push(entry);
        this.notifyQueue();
      }
      const queued = entry;
      options.signal?.addEventListener(
        'abort',
        () => {
          const i = queued.waiters.indexOf(waiter);
          if (i < 0) return; // already sent
          queued.waiters.splice(i, 1);
          if (queued.waiters.length === 0) {
            const at = this.queue.indexOf(queued);
            if (at >= 0) this.queue.splice(at, 1);
            this.notifyQueue();
          }
          reject(new DeferredError(priority, 'cancelled before it was sent'));
        },
        { once: true },
      );
    });
  }

  /**
   * Sends every queued request the current policy now allows, oldest first. Call it whenever the
   * policy may have changed; it is cheap when the queue is empty. Returns how many were sent.
   */
  release(): number {
    if (this.queue.length === 0) return 0;
    const released: QueuedRequest[] = [];
    for (const entry of [...this.queue]) {
      if (this.deferReason(entry.info.priority, entry.options.essential ?? false)) continue;
      this.queue.splice(this.queue.indexOf(entry), 1);
      released.push(entry);
    }
    if (released.length === 0) return 0;
    this.notifyQueue();
    this.deps.onReleased?.(released.map((r) => r.info));
    for (const entry of released) {
      const waiters = entry.waiters.splice(0);
      const run = this.dispatch(entry.info.path, entry.options);
      for (const w of waiters) {
        run.then((res) => w.resolve(waiters.length > 1 ? res.clone() : res), w.reject);
      }
    }
    return released.length;
  }

  private notifyQueue(): void {
    this.deps.onQueueChange?.(this.queued);
  }

  private async dispatch(path: string, options: RequestOptions): Promise<Response> {
    const method = options.method ?? 'GET';
    const headers = new Headers();
    if (options.auth !== false) {
      const token = this.deps.getToken();
      if (token) headers.set('Authorization', `Bearer ${token}`);
    }
    const sim = options.simulate === false ? null : this.deps.getSimSession();
    if (sim) headers.set('X-WebPulse-Sim', sim);

    let body: BodyInit | undefined;
    if (options.body !== undefined) {
      const json = JSON.stringify(options.body);
      headers.set('Content-Type', 'application/json');
      if (options.compress && compressionSupported()) {
        const gz = await gzip(json);
        headers.set('Content-Encoding', 'gzip');
        body = gz;
        this.deps.onCompression?.({
          t: Date.now(),
          path,
          rawBytes: new TextEncoder().encode(json).length,
          sentBytes: gz.length,
        });
      } else {
        body = json;
      }
    }

    const dedupeKey = method === 'GET' ? `${path}|${sim ?? ''}` : null;
    if (dedupeKey) {
      const existing = this.inflight.get(dedupeKey);
      if (existing) return (await existing).clone();
    }

    const run = this.send(path, method, headers, body, options, sim !== null);
    if (dedupeKey) {
      this.inflight.set(dedupeKey, run);
      run.finally(() => this.inflight.delete(dedupeKey)).catch(() => undefined);
    }
    const res = await run;
    return dedupeKey ? res.clone() : res;
  }

  private async send(
    path: string,
    method: string,
    headers: Headers,
    body: BodyInit | undefined,
    options: RequestOptions,
    simulated: boolean,
  ): Promise<Response> {
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = performance.now();
    const record = (ok: boolean, timeout: boolean, status?: number) => {
      if (options.record === false) return;
      this.deps.onSample({
        t: Date.now(),
        latencyMs: Math.round(performance.now() - started),
        ok,
        timeout,
        kind: options.kind ?? 'api',
        status,
        simulated,
      });
    };
    try {
      const res = await fetch(path, { method, headers, body, signal: controller.signal });
      // On serverless hosts a simulated dropped connection arrives as a signalled response;
      // handle it exactly like a real network error (the catch below records and rethrows).
      if (isSimulatedDrop(res.headers)) throw new Error('simulated dropped connection');
      // A response from the service worker's cache says nothing about the network: skip it.
      // A 4xx is a healthy network answering; only 5xx counts as a network-level failure.
      if (res.headers.get('X-WebPulse-Cache') !== 'hit')
        record(res.status < 500, false, res.status);
      return res;
    } catch {
      const timedOut = controller.signal.aborted;
      record(false, timedOut);
      throw new RequestError(
        timedOut ? 'timeout' : 'network',
        timedOut ? `timed out after ${timeoutMs} ms` : 'network request failed',
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /** JSON request; throws RequestError('http') for non-2xx responses. */
  async json<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const res = await this.fetch(path, options);
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new RequestError('http', `invalid JSON from ${path}`, res.status);
      }
    }
    if (!res.ok) {
      const message =
        data && typeof data === 'object' && 'error' in data
          ? String((data as { error: unknown }).error)
          : `HTTP ${res.status}`;
      throw new RequestError('http', message, res.status, data);
    }
    return data as T;
  }
}

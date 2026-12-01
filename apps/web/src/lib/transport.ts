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
  onDeferred?(path: string, priority: Priority): void;
}

const DEFAULT_TIMEOUT_MS = 8000;

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const compressionSupported = (): boolean => typeof CompressionStream !== 'undefined';

/**
 * The single path for every API call. It measures each request (latency, outcome, timeout) for
 * the monitor, applies request priorities from the adaptation policy, deduplicates identical
 * in-flight GETs, and optionally gzips bodies.
 */
export class Transport {
  private readonly inflight = new Map<string, Promise<Response>>();

  constructor(private readonly deps: TransportDeps) {}

  /** Throws DeferredError when the policy says this priority must wait. */
  private gate(path: string, priority: Priority, essential: boolean): void {
    const policy = this.deps.getPolicy();
    if (!policy) return;
    let reason: string | null = null;
    if (priority === 'background' && !policy.allowBackgroundRequests) {
      reason = `background request deferred in ${policy.mode}`;
    } else if (policy.essentialRequestsOnly && priority !== 'critical' && !essential) {
      reason = `only essential requests are sent in ${policy.mode}`;
    }
    if (reason) {
      this.deps.onDeferred?.(path, priority);
      throw new DeferredError(priority, reason);
    }
  }

  /** Low-level: returns the Response (any status). Throws RequestError on network/timeout. */
  async fetch(path: string, options: RequestOptions = {}): Promise<Response> {
    const method = options.method ?? 'GET';
    this.gate(path, options.priority ?? 'normal', options.essential ?? false);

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

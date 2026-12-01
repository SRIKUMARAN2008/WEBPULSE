/**
 * Response header that stands in for a dropped connection. Serverless hosts such as Vercel turn a
 * destroyed socket into their own HTTP 500, so there the simulation answers with this header
 * instead, and clients treat the response exactly like a network error.
 */
export const SIM_FAULT_HEADER = 'X-WebPulse-Simulated-Fault';

/** True if a response is a simulated dropped connection (see SIM_FAULT_HEADER). */
export function isSimulatedDrop(headers: { get(name: string): string | null }): boolean {
  return headers.get(SIM_FAULT_HEADER) === 'disconnect';
}

/** Outcome of one HTTP call as the benchmark clients see it. */
export type HttpResult =
  | { ok: true; status: number; data: unknown; latencyMs: number; bytesSent: number }
  | {
      ok: false;
      kind: 'network' | 'timeout';
      status?: undefined;
      latencyMs: number;
      bytesSent: number;
    };

export interface HttpOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  /** Gzip the JSON body (CompressionStream), when available. */
  compress?: boolean;
}

export type Requester = (path: string, options?: HttpOptions) => Promise<HttpResult>;

async function gzip(text: string): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * A fetch-based requester with a timeout. Works in browsers and Node 20+. `baseUrl` is '' in the
 * browser (same origin) and http://host:port in the CLI.
 */
export function createFetchRequester(
  baseUrl: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Requester {
  return async (path, options = {}) => {
    const headers: Record<string, string> = { ...options.headers };
    let body: string | Uint8Array | undefined;
    let bytesSent = 0;
    if (options.body !== undefined) {
      const json = JSON.stringify(options.body);
      headers['Content-Type'] = 'application/json';
      const gz = options.compress ? await gzip(json) : null;
      if (gz) {
        headers['Content-Encoding'] = 'gzip';
        body = gz;
        bytesSent = gz.length;
      } else {
        body = json;
        bytesSent = new TextEncoder().encode(json).length;
      }
    }
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? 8000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = Date.now();
    try {
      const res = await fetchImpl(`${baseUrl}${path}`, {
        method: options.method ?? 'GET',
        headers,
        body,
        signal: controller.signal,
      });
      const text = await res.text();
      if (isSimulatedDrop(res.headers)) {
        return { ok: false, kind: 'network', latencyMs: Date.now() - started, bytesSent };
      }
      let data: unknown = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
      return { ok: true, status: res.status, data, latencyMs: Date.now() - started, bytesSent };
    } catch {
      return {
        ok: false,
        kind: controller.signal.aborted ? 'timeout' : 'network',
        latencyMs: Date.now() - started,
        bytesSent,
      };
    } finally {
      clearTimeout(timer);
    }
  };
}

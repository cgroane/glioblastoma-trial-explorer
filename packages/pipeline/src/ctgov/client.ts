import { CTGOV_BASE_URL, DATASET_QUERY } from "./query.ts";
import { StudiesPage } from "./raw-schema.ts";

/**
 * Minimal ClinicalTrials.gov v2 client. Failure handling is the point of this file:
 *  - every request has a timeout (a hung upstream must not hang a Lambda until its own 15-min limit)
 *  - transient failures (network, 429, 5xx) retry with exponential backoff + full jitter
 *  - permanent failures (other 4xx) fail fast — retrying a bad request just burns time
 *  - pagination is bounded so a misbehaving nextPageToken can't loop forever
 *  - the page envelope is schema-validated; individual studies are validated later, one by one
 */

export interface FetchOptions {
  pageSize?: number;
  maxPages?: number;
  timeoutMs?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string) => void;
}

export class UpstreamError extends Error {
  override name = "UpstreamError";
  constructor(
    message: string,
    readonly status?: number,
    readonly retryable = false,
  ) {
    super(message);
  }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Fetch every study in the dataset cohort. Returns raw (unvalidated) study objects. */
export async function fetchAllStudies(opts: FetchOptions = {}): Promise<unknown[]> {
  const { pageSize = 200, maxPages = 50 } = opts;
  const studies: unknown[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({ ...DATASET_QUERY, pageSize: String(pageSize) });
    if (pageToken) params.set("pageToken", pageToken);

    const body = await getJsonWithRetry(`${CTGOV_BASE_URL}/studies?${params}`, opts);
    const parsed = StudiesPage.safeParse(body);
    if (!parsed.success) {
      throw new UpstreamError(`Unexpected /studies response shape: ${parsed.error.message}`);
    }
    studies.push(...parsed.data.studies);
    pageToken = parsed.data.nextPageToken;
    if (!pageToken) return studies;
  }
  throw new UpstreamError(`Pagination exceeded ${maxPages} pages — refusing to continue`);
}

async function getJsonWithRetry(url: string, opts: FetchOptions): Promise<unknown> {
  const {
    timeoutMs = 15_000,
    maxAttempts = 4,
    baseDelayMs = 500,
    fetchImpl = fetch,
    sleep = defaultSleep,
    log = () => {},
  } = opts;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetchImpl(url, {
        signal: AbortSignal.timeout(timeoutMs),
        // Generic client id: identifies the tool without leaking anything about who runs it.
        headers: { accept: "application/json", "user-agent": "glioblastoma-trial-explorer/1.0" },
      });
      if (res.ok) return await res.json();

      const retryable = res.status === 429 || res.status >= 500;
      throw new UpstreamError(`HTTP ${res.status} from ClinicalTrials.gov`, res.status, retryable);
    } catch (err) {
      lastError = err;
      const retryable = err instanceof UpstreamError ? err.retryable : true; // network/timeout → retry
      if (!retryable || attempt === maxAttempts) break;
      // Full jitter: random delay in [0, base * 2^(attempt-1)] — spreads retries so we don't stampede.
      const delay = Math.random() * baseDelayMs * 2 ** (attempt - 1);
      log(`attempt ${attempt} failed (${(err as Error).message}); retrying in ${Math.round(delay)}ms`);
      await sleep(delay);
    }
  }
  throw lastError instanceof Error ? lastError : new UpstreamError(String(lastError));
}

/** Run `fn` over `items` with at most `limit` in flight — bounded parallelism instead of N simultaneous writes. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export interface Logger {
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}

/**
 * Structured JSON logs (one object per line). CloudWatch Logs Insights can filter/aggregate on these fields
 * directly — e.g. `filter level = "error" | stats count() by runId`.
 */
export function jsonLogger(base: Record<string, unknown> = {}): Logger {
  const emit = (level: string, msg: string, data?: Record<string, unknown>) =>
    console.log(JSON.stringify({ level, msg, ...base, ...data, ts: new Date().toISOString() }));
  return {
    info: (m, d) => emit("info", m, d),
    warn: (m, d) => emit("warn", m, d),
    error: (m, d) => emit("error", m, d),
  };
}

export const silentLogger: Logger = { info() {}, warn() {}, error() {} };

import { describe, expect, it, vi } from "vitest";
import { fetchAllStudies, UpstreamError } from "./client.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const noSleep = async () => {};

describe("fetchAllStudies", () => {
  it("follows nextPageToken until the last page", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ studies: [{ n: 1 }], nextPageToken: "p2" }))
      .mockResolvedValueOnce(json({ studies: [{ n: 2 }] }));
    const studies = await fetchAllStudies({ fetchImpl, sleep: noSleep });
    expect(studies).toEqual([{ n: 1 }, { n: 2 }]);
    expect(String(fetchImpl.mock.calls[1]?.[0])).toContain("pageToken=p2");
  });

  it("retries transient failures (503, 429) and then succeeds", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({}, 503))
      .mockResolvedValueOnce(json({}, 429))
      .mockResolvedValueOnce(json({ studies: [] }));
    await expect(fetchAllStudies({ fetchImpl, sleep: noSleep })).resolves.toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("retries network errors (e.g. timeouts)", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"))
      .mockResolvedValueOnce(json({ studies: [] }));
    await expect(fetchAllStudies({ fetchImpl, sleep: noSleep })).resolves.toEqual([]);
  });

  it("fails fast on a permanent 4xx without retrying", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({}, 400));
    await expect(fetchAllStudies({ fetchImpl, sleep: noSleep })).rejects.toMatchObject({
      name: "UpstreamError",
      status: 400,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("gives up after maxAttempts", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({}, 502));
    await expect(fetchAllStudies({ fetchImpl, sleep: noSleep, maxAttempts: 3 })).rejects.toBeInstanceOf(
      UpstreamError,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("refuses to paginate forever", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => json({ studies: [], nextPageToken: "again" }));
    await expect(fetchAllStudies({ fetchImpl, sleep: noSleep, maxPages: 3 })).rejects.toThrow(/Pagination/);
  });

  it("rejects a response that isn't the expected envelope", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({ data: "surprise" }));
    await expect(fetchAllStudies({ fetchImpl, sleep: noSleep })).rejects.toThrow(/response shape/);
  });
});

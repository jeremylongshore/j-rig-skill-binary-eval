import { afterEach, describe, expect, it, vi } from "vitest";
import { createFetchTransport } from "./transport.js";
import { DEFAULT_MAX_RESPONSE_BYTES, ResponseTooLargeError } from "./output-limits.js";

/**
 * The default `fetch` transport is the single network-touching code path in the
 * provider adapters. These tests exercise it against a mocked global `fetch`
 * (no real network) so its request shaping + response parsing are covered
 * without coupling the suite to a live endpoint.
 */
describe("createFetchTransport", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("issues a POST with JSON body + headers and parses the JSON response", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    const transport = createFetchTransport();
    const res = await transport({
      url: "https://example.test/v1/chat/completions",
      method: "POST",
      headers: { authorization: "Bearer secret" },
      body: { model: "x", messages: [] },
    });

    expect(res).toEqual({ status: 200, json: { ok: true } });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.test/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: { authorization: "Bearer secret" },
        body: JSON.stringify({ model: "x", messages: [] }),
      }),
    );
  });

  it("returns json:null when the response body is not valid JSON", async () => {
    const fetchMock = vi.fn(
      async () => new Response("<html>not json</html>", { status: 500 }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    const transport = createFetchTransport();
    const res = await transport({
      url: "https://example.test",
      method: "POST",
      headers: {},
      body: {},
    });

    expect(res).toEqual({ status: 500, json: null });
  });

  it("threads the abort signal through to fetch", async () => {
    const fetchMock = vi.fn(
      async () => new Response("{}", { status: 200 }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    const ac = new AbortController();
    const transport = createFetchTransport();
    await transport({
      url: "https://example.test",
      method: "POST",
      headers: {},
      body: {},
      signal: ac.signal,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.test",
      expect.objectContaining({ signal: ac.signal }),
    );
  });

  // Fault injection (bd_000-projects-g0ziy.8.3): a 12 MB response used to be
  // read whole and surfaced only as an unenforceable budget. It is now refused
  // at the cap with its own typed cause.
  const request = { url: "https://example.test", method: "POST" as const, headers: {}, body: {} };

  it("refuses a streamed body that crosses the byte cap and cancels the stream", async () => {
    let cancelled = false;
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(1024));
      },
      cancel() {
        cancelled = true;
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(stream, { status: 200 })),
    );
    const rejection = createFetchTransport({ maxResponseBytes: 4096 })(request);
    await expect(rejection).rejects.toBeInstanceOf(ResponseTooLargeError);
    await expect(rejection).rejects.toThrow(/response too large: .*4096-byte cap/);
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThan(10);
  });

  it("refuses a declared Content-Length over the cap before reading the body", async () => {
    const body = "x".repeat(64);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(body, { status: 200, headers: { "content-length": String(body.length) } }),
      ),
    );
    await expect(createFetchTransport({ maxResponseBytes: 16 })(request)).rejects.toThrow(
      /response too large: .*16-byte cap \(read 64 bytes/,
    );
  });

  it("defaults the cap to 8 MiB, overridable by JRIG_MAX_RESPONSE_BYTES", async () => {
    expect(DEFAULT_MAX_RESPONSE_BYTES).toBe(8 * 1024 * 1024);
    vi.stubEnv("JRIG_MAX_RESPONSE_BYTES", "8");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("0123456789", { status: 200 })),
    );
    await expect(createFetchTransport()(request)).rejects.toBeInstanceOf(ResponseTooLargeError);
    vi.unstubAllEnvs();
  });
});

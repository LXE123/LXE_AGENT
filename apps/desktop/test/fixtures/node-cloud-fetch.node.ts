import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { gzipSync, deflateSync, brotliCompressSync } from "node:zlib";
import { createNodeCloudFetch } from "../../src/main/cloud/node-cloud-fetch.ts";

async function listen(server: net.Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as net.AddressInfo).port;
}

async function unusedPort() {
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise<void>(resolve => probe.close(() => resolve()));
  return port;
}

async function close(server: http.Server) {
  await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
}

async function directRequests() {
  const binary = Buffer.from([0, 128, 255, 42]);
  const encoders = new Map([["gzip", gzipSync], ["deflate", deflateSync], ["br", brotliCompressSync]]);
  const seen: http.IncomingMessage[] = [];
  const disconnected = Promise.withResolvers<void>();
  const cancelled = Promise.withResolvers<void>();
  const server = http.createServer(async (req, res) => {
    seen.push(req);
    const encoding = req.url!.slice(1);
    const encode = encoders.get(encoding);
    if (encode) {
      const compressed = encode(binary);
      res.writeHead(200, { "Content-Encoding": encoding, "Content-Length": compressed.length }).end(compressed);
    } else if (encoding === "invalid-gzip") {
      res.writeHead(200, { "Content-Encoding": "gzip" }).end(binary);
    } else if (encoding === "redirect") {
      res.writeHead(307, { location: "/leak" }).end();
    } else if (encoding === "stream" || encoding === "cancel") {
      res.once("close", () => (encoding === "stream" ? disconnected : cancelled).resolve());
      res.write(binary);
    } else if (encoding === "empty") {
      res.writeHead(204).end();
    } else {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      res.end(Buffer.concat(chunks));
    }
  });
  const port = await listen(server);
  const origin = "http://127.0.0.1:" + port;
  const fetch = createNodeCloudFetch();
  try {
    for (const body of ["plain text", binary, new Uint8Array(binary), Uint8Array.from(binary).buffer]) {
      const response = await fetch(origin, { method: "POST", body, headers: { origin: origin, "sec-fetch-site": "none",
        cookie: "test=1", referer: origin, host: "wrong.invalid", "proxy-authorization": "test", authorization: "Bearer test" } });
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), typeof body === "string" ? Buffer.from(body) : binary);
      const headers = seen.at(-1)!.headers;
      assert.equal(headers.host, new URL(origin).host);
      assert.equal(headers.authorization, "Bearer test");
      for (const name of ["origin", "sec-fetch-site", "cookie", "referer", "proxy-authorization"]) assert.equal(headers[name], undefined);
    }
    for (const encoding of encoders.keys()) {
      const response = await fetch(origin + "/" + encoding);
      assert.equal(response.headers.get("content-length"), null);
      assert.equal(response.headers.get("content-encoding"), null);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), binary);
    }
    assert.equal((await fetch(origin + "/empty")).body, null);
    await assert.rejects((await fetch(origin + "/invalid-gzip")).arrayBuffer(), /header|gzip/i);
    await assert.rejects(fetch(origin + "/redirect", { redirect: "follow" }), /redirect.*307/);
    assert(!seen.some(req => req.url === "/leak"));
    const requestsBefore = seen.length;
    for (const pac of ["SOCKS4 127.0.0.1:1080", "SOCKS localhost:8", "SOCKS5 localhost:0; HTTP localhost:65536", ";"]) {
      await assert.rejects(createNodeCloudFetch({ resolveProxy: async () => pac })(origin), /Unsupported system proxy configuration:/);
    }
    assert.equal(seen.length, requestsBefore);
    for (const resolveProxy of [async () => "DIRECT; PROXY invalid:12", async () => "SOCKS4 127.0.0.1:1080; DIRECT", async () => "  "]) {
      assert.equal((await createNodeCloudFetch({ resolveProxy })(origin + "/empty")).status, 204);
    }
    const afterDirect = seen.length;
    await assert.rejects(createNodeCloudFetch({ resolveProxy: async () => { throw new Error("PAC unavailable"); } })(origin + "/empty"), /PAC unavailable/);
    assert.equal(seen.length, afterDirect);
    const deadPort = await unusedPort();
    assert.equal((await createNodeCloudFetch({ resolveProxy: async () => `PROXY 127.0.0.1:${deadPort}; DIRECT` })(origin + "/empty")).status, 204);
    assert.equal(seen.length, afterDirect + 1);
    await assert.rejects(createNodeCloudFetch({ resolveProxy: async () => `PROXY 127.0.0.1:${deadPort}` })(origin + "/empty"), /ECONNREFUSED/);
    assert.equal(seen.length, afterDirect + 1);
    const waiting = createNodeCloudFetch({ resolveProxy: () => new Promise(() => {}) });
    const abort = new AbortController();
    const pending = waiting(origin, { signal: abort.signal });
    abort.abort(new Error("discovery cancelled"));
    await assert.rejects(pending, /discovery cancelled/);
    await assert.rejects(fetch(origin, { signal: abort.signal }), /discovery cancelled/);
    const controller = new AbortController();
    const stream = await fetch(origin + "/stream", { signal: controller.signal });
    const reader = stream.body!.getReader();
    assert.deepEqual(Buffer.from((await reader.read()).value!), binary);
    controller.abort();
    await assert.rejects(reader.read());
    await disconnected.promise;
    const cancelReader = (await fetch(origin + "/cancel")).body!.getReader();
    await cancelReader.read();
    await cancelReader.cancel();
    await cancelled.promise;
  } finally { await close(server); }
}

async function expectFrame(client: net.Socket, frame: Buffer) {
  const parts: Buffer[] = [];
  let length = 0;
  for await (const part of client.iterator({ destroyOnReturn: false })) {
    parts.push(part);
    length += part.length;
    if (length >= frame.length) {
      assert.deepEqual(Buffer.concat(parts), frame);
      return;
    }
  }
  throw new Error("Client closed during SOCKS5 handshake");
}

async function withSocks5Proxy(handle: (client: net.Socket) => Promise<void>,
  run: (fetch: ReturnType<typeof createNodeCloudFetch>) => Promise<void>) {
  const clients = new Set<net.Socket>();
  const errors: unknown[] = [];
  let connections = 0;
  const proxy = net.createServer(client => {
    connections++;
    clients.add(client);
    client.on("close", () => clients.delete(client));
    void handle(client).catch(error => { errors.push(error); client.destroy(); });
  });
  const port = await listen(proxy);
  try {
    await run(createNodeCloudFetch({ resolveProxy: async () => "SOCKS5 127.0.0.1:" + port }));
    assert.equal(connections, 1);
  } finally {
    for (const client of clients) client.destroy();
    await new Promise<void>(resolve => proxy.close(() => resolve()));
    if (errors.length) throw errors[0];
  }
}

async function socks5Requests(tlsPort: number, tlsRequests: http.IncomingMessage[]) {
  const plainRequests: http.IncomingMessage[] = [];
  const plain = http.createServer((req, res) => { plainRequests.push(req); res.end("through HTTP"); });
  const plainPort = await listen(plain);
  const greeting = Buffer.from([5, 1, 0]);
  const domain = Buffer.from("cloud.invalid");
  const domainAddress = Buffer.concat([Buffer.from([3, domain.length]), domain]);
  const ipv4 = Buffer.from([1, 127, 0, 0, 1]);
  const ipv6 = Buffer.from("0420010db8000000000000000000000001", "hex");
  try {
    for (const { origin, address, port, secure } of [
      { origin: "http://127.0.0.1", address: ipv4, port: plainPort, secure: false },
      { origin: "https://cloud.invalid", address: domainAddress, port: tlsPort, secure: true },
      { origin: "http://[2001:db8::1]", address: ipv6, port: plainPort, secure: false },
    ]) {
      const portBytes = Buffer.alloc(2);
      portBytes.writeUInt16BE(port);
      const wire: Buffer[] = [];
      await withSocks5Proxy(async client => {
        await expectFrame(client, greeting);
        client.write(Buffer.from([5]));
        await new Promise(resolve => setImmediate(resolve));
        client.write(Buffer.from([0]));
        await expectFrame(client, Buffer.concat([Buffer.from([5, 1, 0]), address, portBytes]));
        const upstream = net.connect(port, "127.0.0.1");
        client.on("close", () => upstream.destroy());
        await once(upstream, "connect");
        upstream.on("error", () => client.destroy());
        client.write(Buffer.from([5, 0, 0]));
        await new Promise(resolve => setImmediate(resolve));
        client.write(Buffer.concat([address, portBytes]));
        client.on("data", bytes => wire.push(bytes));
        client.pipe(upstream).pipe(client);
      }, async fetch => {
        const res = await fetch(`${origin}:${port}/inside?q=1#fragment`, { headers: {
          ...(secure && { Authorization: "Bearer socks-inside-only" }),
          "Sec-Fetch-Site": "cross-site", Origin: "https://test.invalid", Cookie: "test=1",
        } });
        assert.equal(await res.text(), secure ? "through TLS" : "through HTTP");
        const req = (secure ? tlsRequests : plainRequests).at(-1)!;
        assert.equal(req.url, "/inside?q=1");
        assert.equal(req.headers.authorization, secure ? "Bearer socks-inside-only" : undefined);
        for (const name of ["sec-fetch-site", "origin", "cookie"]) assert.equal(req.headers[name], undefined);
        assert(wire.length > 0);
        assert(!Buffer.concat(wire).includes("Bearer socks-inside-only"));
      });
    }

    const origin = "http://127.0.0.1:" + plainPort;
    const requestsBefore = plainRequests.length;
    const target = Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, plainPort >> 8, plainPort & 255]);
    await withSocks5Proxy(async client => {
      await expectFrame(client, greeting);
      client.end(Buffer.from([5, 2]));
    }, fetch => assert.rejects(fetch(origin), /SOCKS5 proxy requires unsupported authentication/));
    await withSocks5Proxy(async client => {
      await expectFrame(client, greeting);
      client.write(Buffer.from([5, 0]));
      await expectFrame(client, target);
      client.end(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0]));
    }, fetch => assert.rejects(fetch(origin), /SOCKS5 proxy CONNECT failed \(code 5\)/));
    assert.equal(plainRequests.length, requestsBefore);

    // The origin can send bytes in the same TCP segment as the last reply field.
    await withSocks5Proxy(async client => {
      await expectFrame(client, greeting);
      client.write(Buffer.from([5, 0]));
      await expectFrame(client, target);
      client.write(Buffer.concat([Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 80]),
        Buffer.from("HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nearly")]));
      client.resume();
    }, async fetch => assert.equal(await (await fetch(origin)).text(), "early"));
    const deadSocksPort = await unusedPort();
    assert.equal(await (await createNodeCloudFetch({
      resolveProxy: async () => `SOCKS5 127.0.0.1:${deadSocksPort}; DIRECT`,
    })(origin)).text(), "through HTTP");

    const waiting = Promise.withResolvers<void>(), closed = Promise.withResolvers<void>();
    await withSocks5Proxy(async client => {
      await expectFrame(client, greeting);
      client.on("error", error => assert.equal((error as NodeJS.ErrnoException).code, "ECONNRESET"));
      client.once("close", () => closed.resolve());
      client.resume();
      client.write(Buffer.from([5])); // Partial method selection.
      waiting.resolve();
    }, async fetch => {
      const controller = new AbortController();
      const pending = fetch(origin, { signal: controller.signal });
      await waiting.promise;
      controller.abort();
      await assert.rejects(pending, /abort/i);
      await closed.promise;
    });
  } finally { await close(plain); }
}

async function proxyRequests(root: string, suite: string) {
  const key = join(root, "key.pem"), cert = join(root, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=cloud.invalid", "-addext", "subjectAltName=DNS:cloud.invalid,IP:127.0.0.1",
    "-keyout", key, "-out", cert], { stdio: "pipe" });
  const options = { key: readFileSync(key), cert: readFileSync(cert) };
  tls.setDefaultCACertificates([options.cert.toString()]);
  const inner: http.IncomingMessage[] = [];
  const origin = https.createServer(options, (req, res) => {
    inner.push(req);
    res.end("through TLS");
  });
  const port = await listen(origin);
  try {
    if (suite === "SOCKS5") return await socks5Requests(port, inner);
    assert.equal(await (await createNodeCloudFetch()("https://127.0.0.1:" + port)).text(), "through TLS");
    for (const secure of [false, true]) {
      const connections: http.IncomingMessage[] = [], forwarded: http.IncomingMessage[] = [];
      const waiting = Promise.withResolvers<void>(), closed = Promise.withResolvers<void>();
      const handshaking = Promise.withResolvers<void>(), handshakeClosed = Promise.withResolvers<void>();
      const proxy = secure ? https.createServer(options) : http.createServer();
      proxy.on("request", (req, res) => { forwarded.push(req); res.end("absolute form"); });
      proxy.on("connect", (req, client, head) => {
        connections.push(req);
        if (req.url === "blocked.invalid:443") {
          client.resume();
          client.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
          return;
        }
        if (req.url === "stall.invalid:443") {
          client.resume();
          client.once("end", () => client.end());
          client.once("close", () => closed.resolve());
          waiting.resolve();
          return;
        }
        if (req.url === "handshake.invalid:443") {
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          client.once("data", () => handshaking.resolve());
          client.once("end", () => client.end());
          client.once("close", () => handshakeClosed.resolve());
          return;
        }
        const upstream = net.connect(port, "127.0.0.1", () => {
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          if (head.length) upstream.write(head);
          client.pipe(upstream).pipe(client);
        });
        client.on("error", () => upstream.destroy());
        client.on("close", () => upstream.destroy());
        upstream.on("error", () => client.destroy());
        upstream.on("close", () => client.destroy());
      });
      const proxyPort = await listen(proxy);
      const fetch = createNodeCloudFetch({ resolveProxy: async () =>
        `SOCKS4 127.0.0.1:1080; ${secure ? "HTTPS" : "PROXY"} 127.0.0.1:${proxyPort}; DIRECT` });
      try {
        const response = await fetch("https://cloud.invalid:4443/inside", {
          headers: { Authorization: "Bearer inside-only", "Proxy-Authorization": "private" },
        });
        assert.equal(await response.text(), "through TLS");
        assert.deepEqual(connections[0]!.headers, { host: "cloud.invalid:4443" });
        assert.equal(connections[0]!.url, "cloud.invalid:4443");
        assert.equal(inner.at(-1)!.url, "/inside");
        assert.equal(inner.at(-1)!.headers.authorization, "Bearer inside-only");
        assert.equal(inner.at(-1)!.headers["proxy-authorization"], undefined);
        assert.equal(await (await fetch("http://plain.invalid/absolute?q=1#fragment")).text(), "absolute form");
        assert.equal(forwarded[0]!.url, "http://plain.invalid/absolute?q=1");
        assert.equal(forwarded[0]!.headers.host, "plain.invalid");
        await assert.rejects(fetch("https://wrong.invalid"), /cert|altname/i);
        await assert.rejects(fetch("https://blocked.invalid"), /CONNECT.*407/);
        const controller = new AbortController();
        const pending = fetch("https://stall.invalid", { signal: controller.signal });
        await waiting.promise;
        controller.abort();
        await assert.rejects(pending, /abort/i);
        await closed.promise;
        const tlsAbort = new AbortController();
        const handshake = fetch("https://handshake.invalid", { signal: tlsAbort.signal });
        await handshaking.promise;
        tlsAbort.abort();
        await assert.rejects(handshake, /abort/i);
        await handshakeClosed.promise;
        const deadProxyPort = await unusedPort();
        assert.equal(await (await createNodeCloudFetch({
          resolveProxy: async () => `${secure ? "HTTPS" : "PROXY"} 127.0.0.1:${deadProxyPort}; DIRECT`,
        })("https://127.0.0.1:" + port + "/inside")).text(), "through TLS");
        assert.equal(await (await createNodeCloudFetch({
          resolveProxy: async () => `PROXY 127.0.0.1:${deadProxyPort}; ${secure ? "HTTPS" : "PROXY"} 127.0.0.1:${proxyPort}`,
        })("https://cloud.invalid:4443/inside")).text(), "through TLS");
      } finally { await close(proxy); }
    }
  } finally { await close(origin); }
}

const root = mkdtempSync(join(tmpdir(), "lxe-test-tunnel-"));
try {
  const suite = process.argv[2];
  assert(suite === "HTTP(S)" || suite === "SOCKS5");
  if (suite === "HTTP(S)") await directRequests();
  await proxyRequests(root, suite);
  console.log("node-cloud-fetch-passed", suite);
} finally { rmSync(root, { recursive: true, force: true }); }

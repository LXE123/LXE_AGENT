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

async function listen(server: http.Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as net.AddressInfo).port;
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
    for (const resolveProxy of [async () => "DIRECT; PROXY invalid:12", async () => "SOCKS5 invalid:12",
      async () => { throw new Error("PAC unavailable"); }]) {
      assert.equal((await createNodeCloudFetch({ resolveProxy })(origin + "/empty")).status, 204);
    }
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

async function proxyRequests(root: string) {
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
        `${secure ? "HTTPS" : "PROXY"} 127.0.0.1:${proxyPort}; DIRECT` });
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
      } finally { await close(proxy); }
    }
  } finally { await close(origin); }
}

const root = mkdtempSync(join(tmpdir(), "lxe-test-tunnel-"));
try {
  await directRequests();
  await proxyRequests(root);
  console.log("node-cloud-fetch-passed");
} finally { rmSync(root, { recursive: true, force: true }); }

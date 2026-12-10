import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const page = (name) => readFileSync(join(root, "..", "fixtures", name));
const PAGES = new Map([
  ["/", page("fixture.html")],
  ["/fixture.html", page("fixture.html")],
  ["/coverage.html", page("coverage.html")],
  ["/late.html", page("late.html")],
]);
// /late.html arrives late and parses slowly: headers after 300 ms, the body after <!--flush--> 600 ms later.
const LATE = { arrive: 300, parse: 600 };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function startFixtureServer(port = 8766, path = "/fixture.html?scenario=travel") {
  return new Promise((resolve, reject) => {
    const server = createServer(async (request, response) => {
      const host = request.headers.host ?? "";
      if (!host.startsWith("127.0.0.1") && !host.startsWith("localhost")) {
        response.writeHead(403);
        response.end("Local fixture only");
        return;
      }
      const name = new URL(request.url ?? "/", `http://${host}`).pathname;
      const body = PAGES.get(name);
      if (!body) {
        response.writeHead(404);
        response.end("Not found");
        return;
      }
      const late = name === "/late.html";
      if (late) {
        await sleep(LATE.arrive);
      }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      if (late) {
        const [head, rest] = body.toString().split("<!--flush-->");
        response.write(head);
        await sleep(LATE.parse);
        response.end(rest);
        return;
      }
      response.end(body);
    });
    server.on("error", (error) => {
      if (error && error.code === "EADDRINUSE") {
        resolve({
          server,
          url: `http://127.0.0.1:${port}${path}`,
          close: async () => {},
        });
        return;
      }
      reject(error);
    });
    server.listen(port, "127.0.0.1", () => {
      resolve({
        server,
        url: `http://127.0.0.1:${server.address().port}${path}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const started = await startFixtureServer();
  console.log(started.url);
}

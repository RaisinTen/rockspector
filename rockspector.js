#!/usr/bin/env node

import http from "node:http";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { RocksDB } from "./rocksdb.js";

const args = process.argv.slice(2);

const DB = args[0];
const decoderPath = args.includes("--decoder")
  ? args[args.indexOf("--decoder") + 1]
  : null;

if (!DB) {
  console.error(
    `Use: ./rockspector.js /path/to/db [--decoder ./example-decoder.js]`,
  );
  process.exit(1);
}
if (!fs.existsSync(DB)) {
  console.error(`Missing DB: ${DB}`);
  process.exit(1);
}
if (decoderPath && !fs.existsSync(decoderPath)) {
  console.error(`Missing decoder: ${decoderPath}`);
  process.exit(1);
}

const PORT = process.env.PORT || 0;

let decoder = null;
if (decoderPath) {
  const mod = await import(pathToFileURL(decoderPath).href);
  decoder = mod.default ?? mod.decoder ?? mod;
}
const db = new RocksDB(DB, { decoder });

function json(res, data) {
  res.writeHead(200, {
    "content-type": "application/json",
  });
  res.end(JSON.stringify(data, null, 2));
}

function file(res, name, type) {
  // Resolve relative to this module, not process.cwd()
  const data = fs.readFileSync(new URL(name, import.meta.url));

  res.writeHead(200, {
    "content-type": type,
  });

  res.end(data);
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, "http://localhost");

    if (u.pathname === "/") {
      return file(res, "index.html", "text/html");
    }

    if (u.pathname === "/style.css") {
      return file(res, "style.css", "text/css");
    }

    if (u.pathname === "/script.js") {
      return file(res, "script.js", "application/javascript");
    }

    if (u.pathname === "/api/column-families") {
      return json(res, await db.columnFamilies());
    }

    if (u.pathname === "/api/summary") {
      return json(res, await db.summary());
    }

    if (u.pathname === "/api/files") {
      return json(res, db.files());
    }

    if (u.pathname === "/api/keys") {
      return json(
        res,
        await db.keys(
          Number(u.searchParams.get("limit") || 100),
          u.searchParams.get("cf") || "default",
        ),
      );
    }

    if (u.pathname === "/api/wal") {
      return json(res, db.walFiles());
    }

    if (u.pathname.startsWith("/api/wal/")) {
      return json(
        res,
        await db.walPreview(
          decodeURIComponent(u.pathname.slice(9)),
          Number(u.searchParams.get("limit") || 500),
        ),
      );
    }

    if (u.pathname === "/api/manifest") {
      return json(res, await db.manifest());
    }

    if (u.pathname.startsWith("/api/sst/") && u.pathname.endsWith("/entries")) {
      const name = decodeURIComponent(
        u.pathname.slice(9).replace("/entries", ""),
      );

      return json(
        res,
        await db.sstEntries(name, Number(u.searchParams.get("limit") || 100)),
      );
    }

    if (u.pathname === "/api/sst") {
      return json(res, db.sstFiles());
    }

    if (u.pathname.startsWith("/api/sst/")) {
      return json(
        res,
        await db.sstInfo(decodeURIComponent(u.pathname.slice(9))),
      );
    }

    res.writeHead(404);
    res.end();
  } catch (e) {
    if (!res.headersSent) {
      res.writeHead(500, {
        "content-type": "text/plain",
      });
    }

    res.end(e.stack);
  }
});

server.listen(PORT, () => {
  const port = server.address().port;
  console.log(`Rockspector: http://localhost:${port}`);
});

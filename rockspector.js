#!/usr/bin/env node

import http from "node:http";
import fs from "node:fs";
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
  const mod = await import(decoderPath);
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
  res.writeHead(200, {
    "content-type": type,
  });
  res.end(fs.readFileSync(name));
}

async function manifest() {
  const out = await db.ldb(["manifest_dump", "--json"], 20 * 1024 * 1024);

  const edits = [];

  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < out.length; i++) {
    const c = out[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (c === "\\") {
        escaped = true;
      } else if (c === '"') {
        inString = false;
      }

      continue;
    }

    if (c === '"') {
      inString = true;
      continue;
    }

    if (c === "{") {
      // only start JSON objects that begin with EditNumber
      const rest = out.slice(i, i + 100);

      if (depth === 0 && /"EditNumber"\s*:/.test(rest)) {
        start = i;
        depth = 1;
      } else if (depth > 0) {
        depth++;
      }

      continue;
    }

    if (c === "}" && depth > 0) {
      depth--;

      if (depth === 0 && start >= 0) {
        let jsonText = out.slice(start, i + 1);

        // escape bad control chars inside strings
        jsonText = jsonText.replace(
          /[\x00-\x1F\x7F]/g,
          (ch) => "\\u00" + ch.charCodeAt(0).toString(16).padStart(2, "0"),
        );

        try {
          edits.push(JSON.parse(jsonText));
        } catch (e) {
          console.log("Skipping bad edit");
        }

        start = -1;
      }
    }
  }

  // append global values from the tail text
  const global = out.match(
    /next_file_number\s+(\d+)\s+last_sequence\s+(\d+).*max_column_family\s+(\d+)/,
  );

  if (global) {
    edits.push({
      NextFileNumber: Number(global[1]),
      LastSeq: Number(global[2]),
      MaxColumnFamily: Number(global[3]),
    });
  }

  return edits;
}

function cleanManifestKey(x) {
  if (x === null) return "";

  return String(x).replace(/[\x00-\x1F\x7F-\xFF]/g, (c) => {
    const n = c.charCodeAt(0);
    return `\\x${n.toString(16).padStart(2, "0")}`;
  });
}

function normalizeManifest(edits) {
  const columnFamilies = {};
  const global = {};

  for (const e of edits) {
    if (!e || typeof e !== "object") continue;

    if (e.ColumnFamily === undefined) {
      if (e.NextFileNumber !== undefined) {
        global.nextFileNumber = e.NextFileNumber;
        global.lastSequence = e.LastSeq;
        global.maxColumnFamily = e.MaxColumnFamily;
      }

      continue;
    }

    const cf = e.ColumnFamily;

    if (e.ColumnFamilyDrop) {
      delete columnFamilies[cf];
    } else {
      if (e.ColumnFamilyAdd) {
        columnFamilies[cf] = {
          id: cf,
          name: e.ColumnFamilyAdd,
          logNumber: null,
          comparator: null,
          levels: {},
          blobs: [],
        };
      }

      if (!columnFamilies[cf]) {
        columnFamilies[cf] = {
          id: cf,
          name: cf === 0 ? "default" : `Column Family ${cf}`,
          logNumber: null,
          comparator: null,
          levels: {},
          blobs: [],
        };
      }

      const c = columnFamilies[cf];

      if (e.Comparator) c.comparator = e.Comparator;

      if (e.LogNumber !== undefined) c.logNumber = e.LogNumber;

      if (e.DeletedFiles) {
        for (const f of e.DeletedFiles) {
          const files = c.levels[f.Level];

          if (!files) continue;

          c.levels[f.Level] = files.filter((x) => x.number !== f.FileNumber);
        }
      }

      if (e.AddedFiles) {
        for (const f of e.AddedFiles) {
          if (!c.levels[f.Level]) c.levels[f.Level] = [];

          c.levels[f.Level].push({
            number: f.FileNumber,

            name: `${String(f.FileNumber).padStart(6, "0")}.sst`,

            size: f.FileSize,

            smallest: cleanManifestKey(f.SmallestIKey),

            largest: cleanManifestKey(f.LargestIKey),

            blobFile: f.OldestBlobFile ?? null,
          });
        }
      }

      if (e.BlobFileAdditions) {
        for (const b of e.BlobFileAdditions) {
          c.blobs.push({
            number: b.BlobFileNumber,

            count: b.TotalBlobCount,

            bytes: b.TotalBlobBytes,

            garbageCount: 0,

            garbageBytes: 0,
          });
        }
      }

      if (e.BlobFileGarbages) {
        for (const b of e.BlobFileGarbages) {
          const existing = c.blobs.find((x) => x.number === b.BlobFileNumber);

          if (existing) {
            existing.garbageCount = b.GarbageBlobCount;

            existing.garbageBytes = b.GarbageBlobBytes;
          }
        }
      }

      const deletions =
        e.BlobFileDeletions ?? e.BlobFileDeletion ?? e.DeletedBlobFiles;

      if (deletions) {
        for (const b of deletions) {
          c.blobs = c.blobs.filter((x) => x.number !== b.BlobFileNumber);
        }
      }
    }

    if (e.NextFileNumber !== undefined) {
      global.nextFileNumber = e.NextFileNumber;
    }

    if (e.LastSeq !== undefined) global.lastSequence = e.LastSeq;

    if (e.MaxColumnFamily !== undefined) {
      global.maxColumnFamily = e.MaxColumnFamily;
    }
  }

  return {
    columnFamilies: Object.values(columnFamilies),

    global,
  };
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

    if (u.pathname === "/api/summary") return json(res, await db.summary());

    if (u.pathname === "/api/files") return json(res, db.files());

    if (u.pathname === "/api/keys") {
      return json(
        res,
        await db.keys(
          Number(u.searchParams.get("limit") || 100),
          u.searchParams.get("cf") || "default",
        ),
      );
    }

    if (u.pathname === "/api/wal") return json(res, db.walFiles());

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
      const manifestData = await manifest();

      const normalizedManifest = normalizeManifest(manifestData);

      return json(res, normalizedManifest);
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

    if (u.pathname === "/api/sst") return json(res, db.sstFiles());

    if (u.pathname.startsWith("/api/sst/")) {
      return json(
        res,
        await db.sstInfo(decodeURIComponent(u.pathname.slice(9))),
      );
    }

    res.writeHead(404);
    res.end();
  } catch (e) {
    res.writeHead(500, {
      "content-type": "text/plain",
    });
    res.end(e.stack);
  }
});

server.listen(PORT, () => {
  const port = server.address().port;

  console.log(`Rockspector: http://localhost:${port}`);
});

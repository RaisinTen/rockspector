export function parseWal(text, cfMap) {
  return text
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      const headerMatch = line.match(
        /^(\d+),(\d+),(\d+),(\d+),([A-Z]+)\((\d+)\)\s*:/,
      );

      if (!headerMatch) {
        return [
          {
            raw: line,
          },
        ];
      }

      const sequence = Number(headerMatch[1]);
      const batchCount = Number(headerMatch[2]);
      const recordSize = Number(headerMatch[3]);

      const firstType = headerMatch[5];

      const body =
        firstType +
        "(" +
        headerMatch[6] +
        ") : " +
        line.slice(headerMatch[0].length);

      /*
        Split whenever another operation begins:

        PUT(2) :
        DELETE(2) :
        MERGE(1) :

      */

      const mutations = body
        .split(/\s+(?=[A-Z]+\(\d+\)\s*:)/)
        .map((x) => x.trim())
        .filter(Boolean);

      return mutations.map((mutation) => {
        const opMatch = mutation.match(/^([A-Z]+)\((\d+)\)\s*:\s*(.*)$/);

        if (!opMatch) {
          return {
            sequence,
            batchCount,
            recordSize,
            raw: mutation,
          };
        }

        const type = opMatch[1];

        const cf = cfMap[Number(opMatch[2])];

        const payload = opMatch[3];

        const parts = payload.split(/\s*:\s*/);

        const key = Buffer.from(parts[0].slice(2), "hex");

        let value = null;

        if (parts.length > 1) {
          value = Buffer.from(parts.slice(1).join(":").slice(2), "hex");
        }

        return {
          sequence,
          batchCount,
          recordSize,
          type,
          columnFamily: cf,
          key,
          value,
        };
      });
    });
}

export function parseSstProperties(text) {
  const out = {};

  for (const line of text.split("\n")) {
    const l = line.trim();

    let m;

    m = l.match(/# entries:\s*(\d+)/);
    if (m) out.entries = Number(m[1]);

    m = l.match(/# data blocks:\s*(\d+)/);
    if (m) out.dataBlocks = Number(m[1]);

    m = l.match(/raw key size:\s*(\d+)/);
    if (m) out.rawKeySize = Number(m[1]);

    m = l.match(/raw value size:\s*(\d+)/);
    if (m) out.rawValueSize = Number(m[1]);

    m = l.match(/SST file compression algo:\s*(.+)/);
    if (m) out.compression = m[1].trim();

    m = l.match(/column family name:\s*(.+)/);
    if (m) out.columnFamily = m[1].trim();

    m = l.match(/original file number:\s*(\d+)/);
    if (m) out.fileNumber = Number(m[1]);

    m = l.match(/estimated\) table size:\s*(\d+)/);
    if (m) out.tableSize = Number(m[1]);
  }

  return out;
}

export function parseSstEntries(text) {
  return text
    .split("\n")
    .filter((x) => x.includes("=>"))
    .map((line) => {
      const parts = line.split("=>");

      const left = parts[0].trim();

      const right = parts.slice(1).join("=>").trim();

      const seq = left.match(/seq:(\d+)/)?.[1];

      const type = left.match(/type:(\d+)/)?.[1];

      const key = left
        .replace(/seq:\d+,\s*type:\d+/, "")
        .trim()
        .slice(1, -1);

      return {
        key: Buffer.from(key, "hex"),
        value: Buffer.from(right, "hex"),
        sequence: Number(seq || 0),
        type: Number(type || 0),
      };
    });
}

export function parseScan(text) {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const i = line.indexOf(" ==> ");

      if (i === -1) {
        return {
          raw: line,
        };
      }

      return {
        key: Buffer.from(line.slice(2, i), "hex"),
        value: Buffer.from(line.slice(i + 7), "hex"),
      };
    });
}

export function parseManifest(text) {
  const edits = [];

  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];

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
      const rest = text.slice(i, i + 100);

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
        let jsonText = text.slice(start, i + 1);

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
  const global = text.match(
    /next_file_number\s+(\d+)\s+last_sequence\s+(\d+).*max_column_family\s+(\d+)/,
  );

  if (global) {
    edits.push({
      NextFileNumber: Number(global[1]),
      LastSeq: Number(global[2]),
      MaxColumnFamily: Number(global[3]),
    });
  }

  return normalizeManifest(edits);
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

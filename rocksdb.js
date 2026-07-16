import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  parseWal,
  parseSstProperties,
  parseSstEntries,
  parseScan,
  parseManifest,
} from "./parser.js";

function defaultDecoder(ctx, entries) {
  const decodedKey = "0x" + entries.key.toString("hex");
  const decodedValue = "0x" + entries.value.toString("hex");
  return {
    ...entries,
    key: decodedKey,
    value: decodedValue,
  };
}

export class RocksDB {
  constructor(dbPath, options = {}) {
    this.dbPath = dbPath;
    this.decoder = options.decoder ?? defaultDecoder;
    this.context = {
      dbPath,
      files: () => this.files(),
      columnFamilies: () => this.columnFamilies(),
    };
  }

  async applyDecoder(entries) {
    if (!this.decoder) return entries;

    return await Promise.all(
      entries.map(async (entry) => {
        try {
          return {
            ...(await this.decoder(this.context, entry)),
          };
        } catch (error) {
          return {
            decodeError: error.message,
          };
        }
      }),
    );
  }

  files() {
    return fs.readdirSync(this.dbPath).map((name) => {
      const s = fs.statSync(path.join(this.dbPath, name));
      return {
        name,
        size: s.size,
        modified: s.mtime,
      };
    });
  }

  walFiles() {
    return this.files().filter((x) => x.name.endsWith(".log"));
  }

  sstFiles() {
    return this.files().filter((x) => x.name.endsWith(".sst"));
  }

  run(cmd, args = [], limit = 0) {
    return new Promise((resolve, reject) => {
      const p = spawn(cmd, args);
      let out = "",
        err = "";

      p.stdout.setEncoding("utf8");

      p.stdout.on("data", (d) => {
        if (limit && out.length >= limit) {
          p.kill("SIGTERM");
          return;
        }
        out += d;
        if (limit && out.length > limit) {
          out = out.slice(0, limit);
          p.kill("SIGTERM");
        }
      });

      p.stderr.setEncoding("utf8");

      p.stderr.on("data", (d) => (err += d));

      p.on("error", reject);

      p.on("close", (code) => {
        if (code !== 0 && !out) reject(Error(err || `exit ${code}`));
        else resolve(out);
      });
    });
  }

  ldb(args = [], limit = 0, cf = null) {
    const extra = [];

    if (cf) extra.push(`--column_family=${cf}`);

    return this.run(
      "rocksdb_ldb",
      [`--db=${this.dbPath}`, ...extra, ...args],
      limit,
    );
  }

  async prop(name) {
    try {
      return (await this.ldb(["get_property", name])).trim();
    } catch {
      return null;
    }
  }

  async summary() {
    return {
      database: this.dbPath,
      files: this.files().length,
      wal: this.walFiles().length,
      sst: this.sstFiles().length,
      stats: {
        keys: await this.prop("rocksdb.estimate-num-keys"),
        memtable: await this.prop("rocksdb.cur-size-active-mem-table"),
        sstSize: await this.prop("rocksdb.total-sst-files-size"),
        level0: await this.prop("rocksdb.num-files-at-level0"),
      },
    };
  }

  async columnFamilies() {
    try {
      const out = await this.ldb(["list_column_families"]);

      const match = out.match(/\{([^}]+)\}/);

      const columnFamilies = match
        ? match[1].split(",").map((s) => s.trim())
        : [];

      return columnFamilies;
    } catch {
      return ["default"];
    }
  }

  async columnFamilyMap() {
    if (this._cfMap) return this._cfMap;

    const manifest = await this.manifest();

    const map = {};

    for (const cf of manifest.columnFamilies) {
      map[cf.id] = cf.name;
    }

    // Always present
    map[0] ??= "default";

    this._cfMap = map;

    return map;
  }

  async keys(limit = 100, cf = "default") {
    const out = await this.ldb(
      ["scan", "--hex", `--max_keys=${limit}`],
      1024 * 1024,
      cf,
    );

    const entries = parseScan(out);

    const decoded = await this.applyDecoder(entries);

    return {
      columnFamily: cf,
      entries: decoded, // { key [str], value [str], decodeError [str] }
    };
  }

  async walPreview(name, limit = 500) {
    const out = await this.ldb(
      [
        "dump_wal",
        `--walfile=${path.join(this.dbPath, name)}`,
        "--print_value",
      ],
      5 * 1024 * 1024,
    );

    const cfMap = await this.columnFamilyMap();

    const entries = parseWal(out, cfMap);
    const rows = await this.applyDecoder(entries);

    return {
      file: name,
      count: rows.length,
      rows: rows.slice(0, limit),
      truncated: rows.length > limit,
    };
  }

  async sstInfo(name) {
    const text = await this.run(
      "rocksdb_sst_dump",
      [`--file=${path.join(this.dbPath, name)}`, "--show_properties"],
      2 * 1024 * 1024,
    );

    return {
      file: name,
      ...parseSstProperties(text),
    };
  }

  async sstEntries(name, limit = 100) {
    const out = await this.run(
      "rocksdb_sst_dump",
      [
        `--file=${path.join(this.dbPath, name)}`,
        "--command=scan",
        "--output_hex",
      ],
      5 * 1024 * 1024,
    );

    const entries = await this.applyDecoder(parseSstEntries(out));

    return {
      file: name,
      count: entries.length,
      entries: entries.slice(0, limit),
      truncated: entries.length > limit,
    };
  }

  async manifest() {
    const out = await this.ldb(["manifest_dump", "--json"], 20 * 1024 * 1024);

    return parseManifest(out);
  }
}

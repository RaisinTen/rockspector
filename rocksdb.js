import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

export class RocksDB {
  path;

  constructor(path) {
    this.path = path;
  }

  files() {
    return fs.readdirSync(this.path).map((name) => {
      const s = fs.statSync(path.join(this.path, name));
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
      [`--db=${this.path}`, ...extra, ...args],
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
      database: this.path,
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
}

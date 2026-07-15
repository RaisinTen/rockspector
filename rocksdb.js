import fs from "node:fs";
import path from "node:path";

export class RocksDB {
  #path;

  constructor(path) {
    this.#path = path;
  }

  files() {
    return fs.readdirSync(this.#path).map((name) => {
      const s = fs.statSync(path.join(this.#path, name));
      return {
        name,
        size: s.size,
        modified: s.mtime,
      };
    });
  }
}

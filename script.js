const $ = (s) => globalThis.document.querySelector(s);
const view = $("#view");

async function api(url) {
  const r = await fetch(url);
  const text = await r.text();

  if (!r.ok) throw Error(text);

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

let currentCF = "default";
let currentKeyLimit = 100;

async function loadColumnFamilies() {
  const cfs = await api("/api/column-families");

  const select = $("#cf-select");

  select.innerHTML = "";

  for (const cf of cfs) {
    const option = globalThis.document.createElement("option");

    option.value = cf;
    option.textContent = cf;

    select.appendChild(option);
  }

  currentCF = select.value;

  select.onchange = () => {
    currentCF = select.value;
  };
}

function fileLink(name) {
  if (!name) return "";

  if (name.endsWith(".sst")) {
    return `
      <a href="#" class="file-link sst-link" data-file="${esc(name)}">
        ${esc(name)}
      </a>
    `;
  }

  if (name.endsWith(".log")) {
    return `
      <a href="#" class="file-link wal-link" data-file="${esc(name)}">
        ${esc(name)}
      </a>
    `;
  }

  return esc(name);
}

function esc(x) {
  return String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function card(title, body) {
  return `
  <section class="card">
    <h2>${esc(title)}</h2>
    ${body}
  </section>`;
}

function formatCell(x) {
  if (x === null || x === undefined) return "";

  // backend already detected binary
  if (x?.binary) {
    return `[binary ${x.bytes} bytes]\n` + (x.hex || x.preview || "");
  }

  // backend returned {hex, bytes}
  if (typeof x === "object" && x.hex && x.bytes !== undefined) {
    return `[binary ${x.bytes} bytes]\n` + x.hex;
  }

  if (typeof x === "object") {
    return JSON.stringify(x, null, 2);
  }

  if (typeof x === "string") {
    // detect RocksDB binary keys
    let printable = 0;

    for (const c of x) {
      const n = c.charCodeAt(0);

      if (n >= 32 && n <= 126) {
        printable++;
      }
    }

    const ratio = x.length ? printable / x.length : 1;

    if (ratio < 0.85) {
      return (
        `[binary ${x.length} chars]\n` +
        [...x]
          .map((c) => {
            const n = c.charCodeAt(0);

            if (n < 32 || n > 126) {
              return "\\x" + n.toString(16).padStart(2, "0");
            }

            return c;
          })
          .join("")
      );
    }

    return x;
  }

  return String(x);
}

function renderCell(value) {
  const text = formatCell(value);

  if (typeof value === "string") {
    if (value.endsWith(".sst") || value.endsWith(".log")) {
      return `
        <div class="cell">
          ${fileLink(value)}
        </div>
      `;
    }
  }

  const limit = 150;

  if (text.length <= limit) {
    return `
      <div class="cell">
        <div class="cell-text">${esc(text)}</div>
      </div>
    `;
  }

  return `
    <div class="cell collapsed" data-full="${encodeURIComponent(text)}">
      <div class="cell-text">${esc(text.slice(0, limit))}<span class="ellipsis">...</span></div>
      <button class="cell-toggle">Show full (${text.length} chars)</button>
    </div>
  `;
}

function table(rows) {
  if (!rows || !rows.length) return "<i>Empty</i>";

  const cols = [...new Set(rows.flatMap((x) => Object.keys(x)))];

  let out = '<table class="data-table"><tr>';

  for (const c of cols) out += `<th>${esc(c)}</th>`;

  out += "</tr>";

  for (const r of rows) {
    out += "<tr>";

    for (const c of cols) out += `<td>${renderCell(r[c])}</td>`;

    out += "</tr>";
  }

  out += "</table>";

  return out;
}

async function overview() {
  const s = await api("/api/summary");

  $("#summary").textContent = s.database;

  view.innerHTML =
    card(
      "RocksDB Overview",
      `
      <p>
        RocksDB stores data as key-value records.
        New writes are first logged, then organized into sorted string table files.
      </p>

      <div class="grid">

        <div class="stat">
          <div class="stat-label">
            Stored records
          </div>
          <div class="stat-value">
            ${s.stats.keys ?? "Unknown"}
          </div>
        </div>

        <div class="stat">
          <div class="stat-label">
            Write-ahead logs (WAL)
          </div>
          <div class="stat-value">
            ${s.wal}
          </div>
        </div>

        <div class="stat">
          <div class="stat-label">
            SST files
          </div>
          <div class="stat-value">
            ${s.sst}
          </div>
        </div>

      </div>
      `,
    ) +
    card(
      "How RocksDB organizes data",
      `
      <div class="explain-flow">

        <div>
          <b>Application writes</b>
          <br>
          Your program changes data
        </div>

        <div class="arrow">→</div>

        <div>
          <b>WAL</b>
          <br>
          Safe record of recent changes
        </div>

        <div class="arrow">→</div>

        <div>
          <b>SST files</b>
          <br>
          Permanent sorted storage
        </div>

        <div class="arrow">→</div>

        <div>
          <b>LSM Tree</b>
          <br>
          File organization and compaction
        </div>

      </div>
      `,
    ) +
    card(
      "Raw RocksDB Properties",
      table(
        Object.entries(s.stats).map(([k, v]) => ({
          property: k,
          value: v,
        })),
      ),
    );
}

async function files() {
  const f = await api("/api/files");

  view.innerHTML = card("Files", table(f));
}

async function keys() {
  currentKeyLimit = 100;

  await loadKeys();
}

async function loadKeys() {
  const k = await api(
    `/api/keys?limit=${currentKeyLimit}&cf=${encodeURIComponent(currentCF)}`,
  );

  view.innerHTML = card(
    "Keys",
    `
      <p>
        These are the key-value records stored in this column family.
        Keys may appear as text or binary data depending on how the application encoded them.
      </p>

      <div class="grid">

        <div class="stat">
          <div class="stat-label">
            Column Family
          </div>
          <div class="stat-value">
            ${k.columnFamily}
          </div>
        </div>

        <div class="stat">
          <div class="stat-label">
            Showing
          </div>
          <div class="stat-value">
            ${currentKeyLimit}
          </div>
        </div>

        <div class="stat">
          <div class="stat-label">
            Storage Model
          </div>
          <div class="stat-value">
            Sorted key-value pairs
          </div>
        </div>

      </div>

      <br>

      ${table(k.entries)}

      <div class="action">
        <button id="moreKeys">
          Load more
        </button>
      </div>
    `,
  );

  $("#moreKeys").onclick = async () => {
    currentKeyLimit += 100;

    await loadKeys();
  };
}

async function wal() {
  const w = await api("/api/wal");

  view.innerHTML =
    card(
      "Write-Ahead Log (WAL)",
      `
      <p>
        WAL is the first durable storage layer in RocksDB.
        Every write is appended here before RocksDB flushes data into SST files.
      </p>

      <div class="grid">

        <div class="stat">
          <div class="stat-label">
            Purpose
          </div>
          <div class="stat-value">
            Crash recovery
          </div>
        </div>

        <div class="stat">
          <div class="stat-label">
            Contains
          </div>
          <div class="stat-value">
            Write operations
          </div>
        </div>

        <div class="stat">
          <div class="stat-label">
            Lifecycle
          </div>
          <div class="stat-value">
            Temporary
          </div>
        </div>

      </div>
      `,
    ) +
    card(
      "WAL Files",
      `
      <p>
        Each file contains a sequence of database mutations.
        Open a file to inspect individual PUT, DELETE, and MERGE operations.
      </p>

      ${table(w)}
      `,
    );
}

async function showWal(name, limit = 500) {
  view.innerHTML = card(
    name,
    `<div class="loading">Loading WAL preview...</div>`,
  );

  const data = await api(`/api/wal/${encodeURIComponent(name)}?limit=${limit}`);

  view.innerHTML = card(
    name,
    `
      <p>
        This WAL file contains the ordered history of writes made to RocksDB.
        Each row is a mutation that was recorded before the data was moved into SST files.
      </p>

      <div class="grid">

        <div class="stat">
          <div class="stat-label">
            Total mutations
          </div>
          <div class="stat-value">
            ${data.count}
          </div>
        </div>

        <div class="stat">
          <div class="stat-label">
            Loaded
          </div>
          <div class="stat-value">
            ${Math.min(limit, data.count)}
          </div>
        </div>

        <div class="stat">
          <div class="stat-label">
            Record types
          </div>
          <div class="stat-value">
            PUT / DELETE / MERGE
          </div>
        </div>

      </div>

      <br>

      ${table(
        data.rows.map((row) => ({
          sequence: row.sequence,
          type: row.type,
          columnFamily: row.columnFamily,
          key: row.key,
          value: row.value,
          rawKey: row.keyRaw,
          rawValue: row.valueRaw,
        })),
      )}

      ${
        data.truncated
          ? `
          <div class="action">
            <button id="moreWal">
              Load more
            </button>
          </div>
          `
          : ""
      }
    `,
  );

  const more = $("#moreWal");

  if (more) {
    more.onclick = () => showWal(name, limit + 500);
  }
}

async function sst() {
  const s = await api("/api/sst");

  view.innerHTML =
    card(
      "Sorted String Tables (SST)",
      `
      <p>
        SST files are RocksDB's permanent on-disk storage format.
        They contain sorted key-value records created when data is flushed
        from memory or compacted between levels.
      </p>

      <div class="grid">

        <div class="stat">
          <div class="stat-label">
            Purpose
          </div>
          <div class="stat-value">
            Persistent storage
          </div>
        </div>

        <div class="stat">
          <div class="stat-label">
            Contains
          </div>
          <div class="stat-value">
            Sorted records
          </div>
        </div>

        <div class="stat">
          <div class="stat-label">
            Managed by
          </div>
          <div class="stat-value">
            LSM Tree
          </div>
        </div>

      </div>
      `,
    ) +
    card(
      "SST Files",
      `
      <p>
        Open a file to inspect metadata and individual entries.
      </p>

      ${table(s)}
      `,
    );
}

async function showSst(name) {
  view.innerHTML = card(
    name,
    `<div class="loading">
       Loading SST...
       </div>`,
  );

  const info = await api("/api/sst/" + encodeURIComponent(name));

  view.innerHTML = card(
    name,
    table([
      {
        property: "Entries",
        value: info.entries,
      },
      {
        property: "Data blocks",
        value: info.dataBlocks,
      },
      {
        property: "Compression",
        value: info.compression || "-",
      },
    ]) +
      `
      <div class="action">
        <button id="showEntries">
          Show entries
        </button>
      </div>
      `,
  );

  $("#showEntries").onclick = () => showSstEntries(name);
}

async function showSstEntries(name, limit = 100) {
  const data = await api(
    `/api/sst/${encodeURIComponent(name)}/entries?limit=${limit}`,
  );

  view.innerHTML = card(
    `${name} entries`,
    `
      <div>
        <span class="badge">
          ${data.count} entries
        </span>

        ${
          data.truncated
            ? `<span class="badge">
                 showing first ${limit}
               </span>`
            : ""
        }
      </div>

      <br>

      ${table(data.entries)}

      ${
        data.truncated
          ? `
        <div class="action">
          <button id="moreSst">
            Load more
          </button>
        </div>
        `
          : ""
      }
    `,
  );

  const more = $("#moreSst");

  if (more) {
    more.onclick = () => showSstEntries(name, limit + 100);
  }
}

async function manifest() {
  const m = await api("/api/manifest");

  let html = "";

  for (const cf of m.columnFamilies) {
    html += card(
      `Column Family: ${cf.name}`,
      table([
        {
          property: "ID",
          value: cf.id,
        },
        {
          property: "Log number",
          value: cf.logNumber,
        },
        {
          property: "Comparator",
          value: cf.comparator,
        },
      ]),
    );

    for (const [level, files] of Object.entries(cf.levels)) {
      html += card(`Level ${level} (${files.length} files)`, table(files));
    }

    if (cf.blobs.length) {
      html += card("Blob Files", table(cf.blobs));
    }
  }

  html += card(
    "Global",
    table([
      {
        property: "Next file number",
        value: m.global.nextFileNumber,
      },
      {
        property: "Last sequence",
        value: m.global.lastSequence,
      },
      {
        property: "Max column family",
        value: m.global.maxColumnFamily,
      },
    ]),
  );

  view.innerHTML = html;
}

async function lsm() {
  const m = await api("/api/manifest");

  let html = "";

  for (const cf of m.columnFamilies) {
    html += `
      <section class="card">
        <h2>${esc(cf.name)}</h2>
    `;

    for (const [level, files] of Object.entries(cf.levels)) {
      html += `
        <div class="lsm-level">
          <h3>
            Level ${level}
            (${files.length} files)
          </h3>

          <div class="lsm-files">
      `;

      for (const f of files) {
        html += `
          <div class="sst-box">

            <div class="sst-title">
              ${fileLink(f.name)}
            </div>

            <div>
              ${formatBytes(f.size)}
            </div>

            <div class="range">
              ${esc(f.smallest)}
              →
              ${esc(f.largest)}
            </div>

          </div>
        `;
      }

      html += `
          </div>
        </div>
      `;
    }

    html += "</section>";
  }

  view.innerHTML = html;
}

function formatBytes(n) {
  if (!n) return "-";

  const units = ["B", "KB", "MB", "GB"];

  let i = 0;

  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }

  return `${n.toFixed(1)} ${units[i]}`;
}

function fillFileList(element, files, onClick) {
  element.innerHTML = "";

  for (const file of files) {
    const a = globalThis.document.createElement("a");

    a.href = "#";
    a.textContent = file.name;

    a.onclick = (e) => {
      e.preventDefault();
      onClick(file.name);
    };

    element.appendChild(a);
  }
}

async function refreshSidebar() {
  const [wal, sst] = await Promise.all([api("/api/wal"), api("/api/sst")]);

  fillFileList($("#wal-list"), wal, showWal);

  fillFileList($("#sst-list"), sst, showSst);
}

const pages = {
  overview,
  files,
  keys,
  wal,
  sst,
  manifest,
  lsm,
};

globalThis.document.querySelectorAll("[data-page]").forEach((b) => {
  b.onclick = () => {
    pages[b.dataset.page]();
  };
});

globalThis.document.addEventListener("click", (e) => {
  const btn = e.target.closest(".cell-toggle");

  if (!btn) return;

  const cell = btn.closest(".cell");
  const textDiv = cell.querySelector(".cell-text");
  const full = decodeURIComponent(cell.dataset.full);

  const expanded = !cell.classList.contains("collapsed");

  if (expanded) {
    textDiv.textContent = full.slice(0, 150) + "...";
    cell.classList.add("collapsed");
    btn.textContent = `Show full (${full.length} chars)`;
  } else {
    textDiv.textContent = full;
    cell.classList.remove("collapsed");
    btn.textContent = "Collapse";
  }
});

globalThis.document.addEventListener("click", (e) => {
  const sst = e.target.closest(".sst-link");

  if (sst) {
    e.preventDefault();
    showSst(sst.dataset.file);
    return;
  }

  const wal = e.target.closest(".wal-link");

  if (wal) {
    e.preventDefault();
    showWal(wal.dataset.file);
  }
});

$("#refresh").onclick = async () => {
  await refreshSidebar();

  await overview();
};

(async () => {
  await loadColumnFamilies();

  await refreshSidebar();

  await overview();
})();

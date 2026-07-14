import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";


const execFileAsync = promisify(execFile);


const DB = process.argv[2];


if (!DB) {
    throw new Error(
        `Use with: ${process.execPath} /path/to/db`
    );
}


if (!fs.existsSync(DB)) {
    throw new Error(
        `Database not found in ${DB}`
    );
}


const PORT = 8080;



async function run(cmd, args) {

    const { stdout } =
        await execFileAsync(
            cmd,
            args,
            {
                maxBuffer: 1024 * 1024 * 50
            }
        );

    return stdout;

}



function json(res, data) {

    res.writeHead(
        200,
        {
            "content-type":
                "application/json"
        }
    );

    res.end(
        JSON.stringify(
            data,
            null,
            2
        )
    );

}



function serve(res, file, type) {

    res.writeHead(
        200,
        {
            "content-type": type
        }
    );

    res.end(
        fs.readFileSync(file)
    );

}



/*
 * FILES
 */

function files() {

    return fs.readdirSync(DB)
        .map(name => {

            const full =
                path.join(DB, name);

            const stat =
                fs.statSync(full);


            return {
                name,
                size: stat.size,
                type:
                    stat.isDirectory()
                        ? "directory"
                        : "file"
            };

        });

}



/*
 * COLUMN FAMILIES
 */

async function columnFamilies() {

    const out =
        await run(
            "rocksdb_ldb",
            [
                `--db=${DB}`,
                "list_column_families"
            ]
        );


    return out
        .trim()
        .split("\n")
        .filter(Boolean);

}



/*
 * KEYS
 */

async function keys() {

    const out =
        await run(
            "rocksdb_ldb",
            [
                `--db=${DB}`,
                "scan"
            ]
        );


    return out
        .trim()
        .split("\n")
        .filter(Boolean)
        .map(line => {

            const i =
                line.indexOf(" ==> ");


            if (i === -1) {

                return {
                    key: line,
                    value: null
                };

            }


            return {
                key:
                    line.slice(0, i),

                value:
                    line.slice(i + 5)
            };

        });

}



/*
 * SINGLE KEY
 */

async function getKey(key) {

    const out =
        await run(
            "rocksdb_ldb",
            [
                `--db=${DB}`,
                "get",
                key
            ]
        );


    return {
        key,
        value:
            out.trim()
    };

}



/*
 * ROCKSDB PROPERTIES
 */

async function stats() {

    const properties = [

        "rocksdb.estimate-num-keys",

        "rocksdb.num-files-at-level0",

        "rocksdb.cur-size-active-mem-table",

        "rocksdb.cur-size-all-mem-tables",

        "rocksdb.size-all-mem-tables",

        "rocksdb.total-sst-files-size",

        "rocksdb.live-sst-files-size",

        "rocksdb.num-live-versions",

        "rocksdb.num-running-compactions",

        "rocksdb.num-running-flushes"

    ];


    const result = {};


    for (const p of properties) {

        try {

            result[p] =
                (
                    await run(
                        "rocksdb_ldb",
                        [
                            `--db=${DB}`,
                            "get_property",
                            p
                        ]
                    )
                )
                .trim();

        }
        catch {

            result[p] =
                "unsupported";

        }

    }


    return result;

}



/*
 * WAL
 */

function walFiles() {

    return fs.readdirSync(DB)
        .filter(
            x => x.endsWith(".log")
        )
        .sort()
        .map(file => {

            const full =
                path.join(DB,file);


            return {
                file,
                size:
                    fs.statSync(full).size
            };

        });

}



async function readWal(file) {

    return await run(
        "rocksdb_ldb",
        [
            `--db=${DB}`,
            "dump_wal",
            `--walfile=${file}`,
            "--print_value"
        ]
    );

}



/*
 * SST
 */

async function ssts() {

    const list =
        fs.readdirSync(DB)
        .filter(
            x => x.endsWith(".sst")
        );


    const result = [];


    for (const file of list) {

        const info =
            await run(
                "rocksdb_sst_dump",
                [
                    `--file=${path.join(DB,file)}`,
                    "--show_properties"
                ]
            );


        result.push({
            file,
            info
        });

    }


    return result;

}



/*
 * LIVE FILES
 */

async function liveFiles() {

    return await run(
        "rocksdb_ldb",
        [
            `--db=${DB}`,
            "dump_live_files"
        ]
    );

}



/*
 * MANIFEST
 */

async function manifest() {

    return await run(
        "rocksdb_ldb",
        [
            `--db=${DB}`,
            "manifest_dump",
            "--json"
        ]
    );

}



async function tree() {

    try {

        return JSON.parse(
            await manifest()
        );

    }
    catch {

        return {
            error:
                "Manifest JSON unavailable"
        };

    }

}



/*
 * HTTP
 */

const server =
http.createServer(
async (req,res)=>{

try {


    if (req.url === "/") {

        return serve(
            res,
            "index.html",
            "text/html"
        );

    }


    if (req.url === "/style.css") {

        return serve(
            res,
            "style.css",
            "text/css"
        );

    }


    if (req.url === "/script.js") {

        return serve(
            res,
            "script.js",
            "application/javascript"
        );

    }



    if (req.url === "/api/files")
        return json(
            res,
            files()
        );


    if (req.url === "/api/cf")
        return json(
            res,
            await columnFamilies()
        );


    if (req.url === "/api/keys")
        return json(
            res,
            await keys()
        );


    if (req.url.startsWith("/api/key/")) {

        const key =
            decodeURIComponent(
                req.url.slice(9)
            );


        return json(
            res,
            await getKey(key)
        );

    }



    if (req.url === "/api/stats")
        return json(
            res,
            await stats()
        );



    if (req.url === "/api/wal/files")
        return json(
            res,
            walFiles()
        );



    if (req.url.startsWith("/api/wal/")) {

        const file =
            decodeURIComponent(
                req.url.slice(9)
            );


        return json(
            res,
            {
                file,
                text:
                    await readWal(
                        path.join(DB,file)
                    )
            }
        );

    }



    if (req.url === "/api/sst")
        return json(
            res,
            await ssts()
        );



    if (req.url === "/api/live-files")
        return json(
            res,
            {
                text:
                    await liveFiles()
            }
        );



    if (req.url === "/api/manifest")
        return json(
            res,
            {
                text:
                    await manifest()
            }
        );



    if (req.url === "/api/tree")
        return json(
            res,
            await tree()
        );



    res.writeHead(404);
    res.end();


}
catch(err) {

    res.writeHead(500);

    res.end(
        err.stack
    );

}


});


server.listen(
    PORT,
    ()=>{

        console.log(
            `RockScope: http://localhost:${PORT}`
        );

        console.log(
            `Database: ${DB}`
        );

    }
);

const http = require("node:http")
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);

const DB = process.argv[2];

if (!DB) {
  throw new Error(`Use with: ${process.execPath} /path/to/db`);
}

if (!fs.existsSync(DB)) {
  throw new Error(`Database not found in ${DB}`);
}

const PORT = 8080;

async function run(cmd, args) {
  const { stdout, stderr } = await execFileAsync(cmd, args);
  if (stderr) console.error(stderr);
  return stdout;
}


async function dbFiles() {
  return fs.readdirSync(DB).map(name => {
    const stat = fs.statSync(path.join(DB, name));

    return {
      name,
      size: stat.size
    };
  });
}


async function scan() {
  const out = await run(
    "rocksdb_ldb",
    [
      `--db=${DB}`,
      "scan",
      "--hex"
    ]
  );

  return out
    .trim()
    .split("\n")
    .filter(Boolean)
    .map(line => {

      const [key,value] = line.split(" ==> ");

      return {
        key,
        value
      };
    });
}


async function manifest() {

  return await run(
    "rocksdb_ldb",
    [
      `--db=${DB}`,
      "manifest_dump"
    ]
  );
}


async function wal() {

  const files = fs.readdirSync(DB)
    .filter(x => x.endsWith(".log"));

  if (!files.length)
    return "";

  return await run(
    "rocksdb_ldb",
    [
      `--db=${DB}`,
      "dump_wal",
      `--walfile=${path.join(DB, files[0])}`,
      "--print_value"
    ]
  );
}


function json(res, data) {
  res.writeHead(200,{
    "content-type":"application/json"
  });

  res.end(JSON.stringify(data,null,2));
}


function file(res,file) {

  res.writeHead(200,{
    "content-type":"text/html"
  });

  res.end(
    fs.readFileSync(file)
  );
}



const server=http.createServer(async(req,res)=>{

  try {

    if(req.url=="/"){
      return file(res,"index.html");
    }

    if(req.url=="/style.css"){
      res.writeHead(200,{
        "content-type":"text/css"
      });
      return res.end(
        fs.readFileSync("style.css")
      );
    }


    if(req.url=="/script.js"){
      res.writeHead(200,{
        "content-type":"application/javascript"
      });
      return res.end(
        fs.readFileSync("script.js")
      );
    }


    if(req.url=="/api/files"){
      return json(res, await dbFiles());
    }


    if(req.url=="/api/keys"){
      return json(res, await scan());
    }


    if(req.url=="/api/manifest"){
      return json(res,{
        text: await manifest()
      });
    }


    if(req.url=="/api/wal"){
      return json(res,{
        text: await wal()
      });
    }


    res.writeHead(404);
    res.end();


  } catch(e){

    res.writeHead(500);

    res.end(
      e.stack
    );

  }

});


server.listen(PORT,()=>{
  console.log(
    `http://localhost:${PORT}`
  );
});

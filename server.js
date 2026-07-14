import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {spawn} from "node:child_process";
import {parseWal} from "./parser.js";

const DB=process.argv[2];
if(!DB) throw Error(`Use: node server.js /path/to/db`);
if(!fs.existsSync(DB)) throw Error(`Missing DB: ${DB}`);

const PORT=8080;

function run(cmd,args=[],limit=0){
  return new Promise((resolve,reject)=>{
    const p=spawn(cmd,args);
    let out="",err="";

    p.stdout.on("data",d=>{
      if(limit&&out.length>=limit){
        p.kill("SIGTERM");
        return;
      }
      out+=d;
      if(limit&&out.length>limit){
        out=out.slice(0,limit);
        p.kill("SIGTERM");
      }
    });

    p.stderr.on("data",d=>err+=d);

    p.on("error",reject);

    p.on("close",code=>{
      if(code!==0&& !out)
        reject(Error(err||`exit ${code}`));
      else
        resolve(out);
    });
  });
}

function ldb(args=[],limit=0){
  return run(
    "rocksdb_ldb",
    [`--db=${DB}`,...args],
    limit
  );
}

function json(res,data){
  res.writeHead(200,{
    "content-type":"application/json"
  });
  res.end(JSON.stringify(data,null,2));
}

function text(res,data){
  res.writeHead(200,{
    "content-type":"text/plain"
  });
  res.end(data);
}

function file(res,name,type){
  res.writeHead(200,{
    "content-type":type
  });
  res.end(fs.readFileSync(name));
}

function files(){
  return fs.readdirSync(DB).map(name=>{
    const s=fs.statSync(path.join(DB,name));
    return {
      name,
      size:s.size,
      modified:s.mtime
    };
  });
}

function walFiles(){
  return files().filter(x=>x.name.endsWith(".log"));
}

function sstFiles(){
  return files().filter(x=>x.name.endsWith(".sst"));
}

async function prop(name){
  try{
    return (await ldb([
      "get_property",
      name
    ])).trim();
  }catch{
    return null;
  }
}

async function summary(){
  return {
    database:DB,
    files:files().length,
    wal:walFiles().length,
    sst:sstFiles().length,
    stats:{
      keys:await prop(
        "rocksdb.estimate-num-keys"
      ),
      memtable:await prop(
        "rocksdb.cur-size-active-mem-table"
      ),
      sstSize:await prop(
        "rocksdb.total-sst-files-size"
      ),
      level0:await prop(
        "rocksdb.num-files-at-level0"
      )
    }
  };
}

async function keys(limit=100){
  const out=await ldb([
    "scan",
    `--max_keys=${limit}`
  ],1024*1024);

  return out
    .trim()
    .split("\n")
    .filter(Boolean)
    .map(x=>{
      const i=x.indexOf(" ==> ");
      return {
        key:i<0?x:x.slice(0,i),
        value:i<0?null:x.slice(i+5)
      };
    });
}

async function walPreview(name,limit=500){

  const out=await ldb([
    "dump_wal",
    `--walfile=${path.join(DB,name)}`,
    "--print_value"
  ],5*1024*1024);


  const rows=parseWal(out);

  return {
    file:name,
    count:rows.length,
    rows:rows.slice(0,limit),
    truncated:rows.length>limit
  };

}

async function sstInfo(name){
  return {
    file:name,
    text:await run(
      "rocksdb_sst_dump",
      [
        `--file=${path.join(DB,name)}`,
        "--show_properties"
      ],
      2*1024*1024
    )
  };
}

async function manifest(){
  try{
    return JSON.parse(
      await ldb([
        "manifest_dump",
        "--json"
      ],5*1024*1024)
    );
  }catch{
    return await ldb([
      "manifest_dump"
    ],5*1024*1024);
  }
}


http.createServer(async(req,res)=>{

try{

  const u=new URL(
    req.url,
    "http://localhost"
  );

  if(u.pathname==="/"){
    return file(
      res,
      "index.html",
      "text/html"
    );
  }

  if(u.pathname==="/style.css"){
    return file(
      res,
      "style.css",
      "text/css"
    );
  }

  if(u.pathname==="/script.js"){
    return file(
      res,
      "script.js",
      "application/javascript"
    );
  }

  if(u.pathname==="/api/summary")
    return json(res,await summary());

  if(u.pathname==="/api/files")
    return json(res,files());

  if(u.pathname==="/api/keys"){
    return json(
      res,
      await keys(
        Number(
          u.searchParams.get("limit")||100
        )
      )
    );
  }

  if(u.pathname==="/api/wal")
    return json(res,walFiles());

  if(u.pathname.startsWith("/api/wal/")){
    return json(
      res,
      await walPreview(
        decodeURIComponent(
          u.pathname.slice(9)
        ),
        Number(
          u.searchParams.get("limit")||500
        )
      )
    );
  }

  if(u.pathname==="/api/sst")
    return json(res,sstFiles());

  if(u.pathname.startsWith("/api/sst/")){
    return json(
      res,
      await sstInfo(
        decodeURIComponent(
          u.pathname.slice(9)
        )
      )
    );
  }

  if(u.pathname==="/api/manifest")
    return json(res,await manifest());

  res.writeHead(404);
  res.end();

}catch(e){
  res.writeHead(500,{
    "content-type":"text/plain"
  });
  res.end(e.stack);
}

}).listen(PORT,()=>{
  console.log(`RockScope: http://localhost:${PORT}`);
  console.log(`DB: ${DB}`);
});

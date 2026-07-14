import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {spawn} from "node:child_process";

const DB=process.argv[2];
if(!DB) throw Error(`Use with: ${process.execPath} server.js /path/to/db`);
if(!fs.existsSync(DB)) throw Error(`Database not found: ${DB}`);

const PORT=8080;
const PUBLIC=".";

const cache=new Map();

async function run(cmd,args=[]){
  return new Promise((resolve,reject)=>{
    const p=spawn(cmd,args);
    let out="",err="";
    p.stdout.on("data",d=>out+=d);
    p.stderr.on("data",d=>err+=d);
    p.on("error",reject);
    p.on("close",code=>{
      if(code!==0) reject(Error(err||`exit ${code}`));
      else resolve(out);
    });
  });
}

function ldb(...args){
  return run("rocksdb_ldb",[`--db=${DB}`,...args]);
}

async function cached(key,fn,ms=2000){
  const now=Date.now();
  const c=cache.get(key);
  if(c&&now-c.time<ms) return c.value;
  const value=await fn();
  cache.set(key,{time:now,value});
  return value;
}

function send(res,obj){
  res.writeHead(200,{"content-type":"application/json"});
  res.end(JSON.stringify(obj,null,2));
}

function serve(res,file,type){
  res.writeHead(200,{"content-type":type});
  res.end(fs.readFileSync(file));
}

function listFiles(){
  return fs.readdirSync(DB).map(name=>{
    const full=path.join(DB,name);
    const s=fs.statSync(full);
    return{
      name,
      size:s.size,
      ext:path.extname(name),
      mtime:s.mtimeMs
    };
  });
}

function walFiles(){
  return listFiles().filter(f=>f.ext===".log");
}

function sstFiles(){
  return listFiles().filter(f=>f.ext===".sst");
}

async function property(name){
  try{
    return (await ldb("get_property",name)).trim();
  }catch{
    return null;
  }
}

async function summary(){
  const stats={
    keys:await property("rocksdb.estimate-num-keys"),
    memtable:await property("rocksdb.cur-size-active-mem-table"),
    sstSize:await property("rocksdb.total-sst-files-size"),
    level0:await property("rocksdb.num-files-at-level0")
  };

  return{
    database:DB,
    files:listFiles().length,
    wal:walFiles().length,
    sst:sstFiles().length,
    stats
  };
}

async function scan(limit=100){
  const out=await ldb("scan",`--max_keys=${limit}`);
  return out.trim().split("\n").filter(Boolean).map(line=>{
    const i=line.indexOf(" ==> ");
    return{
      key:i==-1?line:line.slice(0,i),
      value:i==-1?null:line.slice(i+5)
    };
  });
}

async function manifest(){
  try{
    return JSON.parse(await ldb("manifest_dump","--json"));
  }catch{
    return await ldb("manifest_dump");
  }
}

async function wal(file){
  return await ldb(
    "dump_wal",
    `--walfile=${path.join(DB,file)}`,
    "--print_value"
  );
}

async function sst(file){
  return await run(
    "rocksdb_sst_dump",
    [
      `--file=${path.join(DB,file)}`,
      "--show_properties"
    ]
  );
}

const mime={
  ".html":"text/html",
  ".css":"text/css",
  ".js":"application/javascript"
};

http.createServer(async(req,res)=>{

try{

  const u=new URL(req.url,"http://x");

  if(u.pathname==="/"){
    return serve(res,"index.html","text/html");
  }

  if(u.pathname==="/style.css"){
    return serve(res,"style.css","text/css");
  }

  if(u.pathname==="/script.js"){
    return serve(res,"script.js","application/javascript");
  }

  if(u.pathname==="/api/summary"){
    return send(res,await cached("summary",summary));
  }

  if(u.pathname==="/api/files"){
    return send(res,listFiles());
  }

  if(u.pathname==="/api/keys"){
    const limit=Number(u.searchParams.get("limit")||100);
    return send(res,await scan(limit));
  }

  if(u.pathname==="/api/wal"){
    return send(res,walFiles());
  }

  if(u.pathname.startsWith("/api/wal/")){
    const file=decodeURIComponent(u.pathname.slice(9));
    return send(res,{
      file,
      text:await wal(file)
    });
  }

  if(u.pathname==="/api/sst"){
    return send(res,sstFiles());
  }

  if(u.pathname.startsWith("/api/sst/")){
    const file=decodeURIComponent(u.pathname.slice(9));
    return send(res,{
      file,
      text:await sst(file)
    });
  }

  if(u.pathname==="/api/manifest"){
    return send(res,await cached("manifest",manifest,5000));
  }

  res.writeHead(404);
  res.end();

}catch(e){
  res.writeHead(500,{"content-type":"text/plain"});
  res.end(e.stack);
}

}).listen(PORT,()=>{
  console.log(`RockScope`);
  console.log(`DB: ${DB}`);
  console.log(`http://localhost:${PORT}`);
});

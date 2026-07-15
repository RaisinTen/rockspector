import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {spawn} from "node:child_process";
import {
 parseWal,
 parseSstProperties,
 parseSstEntries,
 parseScan
} from "./parser.js";

const DB=process.argv[2];
if(!DB) throw Error(`Use: node server.js /path/to/db`);
if(!fs.existsSync(DB)) throw Error(`Missing DB: ${DB}`);

const PORT=8080;

function run(cmd,args=[],limit=0){
  return new Promise((resolve,reject)=>{
    const p=spawn(cmd,args);
    let out="",err="";

    p.stdout.setEncoding("utf8");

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

    p.stderr.setEncoding("utf8");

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

function ldb(args=[],limit=0,cf=null){

  const extra=[];

  if(cf)
    extra.push(
      `--column_family=${cf}`
    );

  return run(
    "rocksdb_ldb",
    [
      `--db=${DB}`,
      ...extra,
      ...args
    ],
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

async function columnFamilies(){

  try{
    const out=await ldb([
      "list_column_families"
    ]);

    const match = out.match(/\{([^}]+)\}/);

    const columnFamilies = match
      ? match[1].split(',').map(s => s.trim())
      : [];

    // return out
    //   .split("\n")
    //   .map(x=>x.trim())
    //   .filter(Boolean);

    return columnFamilies

  }catch{
    return ["default"];
  }

}

function sstFiles(){
  return files().filter(x=>x.name.endsWith(".sst"));
}

async function sstEntries(name,limit=100){
  const out=await run(
    "rocksdb_sst_dump",
    [
      `--file=${path.join(DB,name)}`,
      "--command=scan",
      "--output_hex"
    ],
    5*1024*1024
  );


  const entries=parseSstEntries(out);

  return {
    file:name,
    count:entries.length,
    entries:entries.slice(0,limit),
    truncated:entries.length>limit
  };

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

async function keys(
  limit=100,
  cf="default"
){

  const out=await ldb(
    [
      "scan",
      "--hex",
      `--max_keys=${limit}`
    ],
    1024*1024,
    cf
  );


  return {
    columnFamily:cf,
    entries:parseScan(out)
  };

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

  const text=await run(
    "rocksdb_sst_dump",
    [
      `--file=${path.join(DB,name)}`,
      "--show_properties"
    ],
    2*1024*1024
  );


  return {
    file:name,
    ...parseSstProperties(text)
  };

}

async function manifest(){

  const out = await ldb([
    "manifest_dump",
    "--json"
  ],20*1024*1024);


  const edits=[];

  let depth=0;
  let start=-1;
  let inString=false;
  let escaped=false;


  for(let i=0;i<out.length;i++){

    const c=out[i];


    if(inString){

      if(escaped){
        escaped=false;
      }
      else if(c==="\\"){
        escaped=true;
      }
      else if(c==='"'){
        inString=false;
      }

      continue;
    }


    if(c==='"'){
      inString=true;
      continue;
    }


    if(c==="{"){

      // only start JSON objects that begin with EditNumber
      const rest=out.slice(i,i+100);

      if(
        depth===0 &&
        /"EditNumber"\s*:/.test(rest)
      ){
        start=i;
        depth=1;
      }
      else if(depth>0){
        depth++;
      }

      continue;
    }


    if(c==="}" && depth>0){

      depth--;

      if(depth===0 && start>=0){

        let jsonText =
          out.slice(start,i+1);


        // escape bad control chars inside strings
        jsonText =
          jsonText.replace(
            /[\x00-\x1F\x7F]/g,
            ch =>
              "\\u00"+
              ch.charCodeAt(0)
                .toString(16)
                .padStart(2,"0")
          );


        try{

          edits.push(
            JSON.parse(jsonText)
          );

        }catch(e){

          console.log(
            "Skipping bad edit"
          );

        }


        start=-1;

      }

    }

  }


  // append global values from the tail text
  const global =
    out.match(
      /next_file_number\s+(\d+)\s+last_sequence\s+(\d+).*max_column_family\s+(\d+)/
    );


  if(global){

    edits.push({

      NextFileNumber:Number(global[1]),
      LastSeq:Number(global[2]),
      MaxColumnFamily:Number(global[3])

    });

  }


  return edits;

}

function cleanManifestKey(x){

  if(x == null)
    return "";

  return String(x)
    .replace(
      /[\x00-\x1F\x7F-\xFF]/g,
      c=>{
        const n=c.charCodeAt(0);
        return `\\x${n.toString(16).padStart(2,"0")}`;
      }
    );

}


function normalizeManifest(edits){

  const columnFamilies={};
  const global={};


  for(const e of edits){

    if(!e || typeof e !== "object")
      continue;

    if(e.ColumnFamily===undefined){

      if(e.NextFileNumber!==undefined){

        global.nextFileNumber=e.NextFileNumber;
        global.lastSequence=e.LastSeq;
        global.maxColumnFamily=e.MaxColumnFamily;

      }

      continue;
    }


    const cf=e.ColumnFamily;


    if (e.ColumnFamilyDrop) {
      delete columnFamilies[cf];
    } else {
      if(e.ColumnFamilyAdd){

        columnFamilies[cf]={
          id:cf,
          name:e.ColumnFamilyAdd,
          logNumber:null,
          comparator:null,
          levels:{},
          blobs:[]
        };

      }


      if(!columnFamilies[cf])
        columnFamilies[cf]={
          id:cf,
          name:cf===0 ? "default" : `Column Family ${cf}`,
          logNumber:null,
          comparator:null,
          levels:{},
          blobs:[]
        };


      const c=columnFamilies[cf];


      if(e.Comparator)
        c.comparator=e.Comparator;


      if(e.LogNumber!==undefined)
        c.logNumber=e.LogNumber;


      if (e.DeletedFiles) {

        for (const f of e.DeletedFiles) {

          const files = c.levels[f.Level];

          if (!files)
            continue;

          c.levels[f.Level] =
            files.filter(
              x => x.number !== f.FileNumber
            );

        }

      }

      if (e.AddedFiles) {

        for (const f of e.AddedFiles) {

          if (!c.levels[f.Level])
            c.levels[f.Level] = [];

          c.levels[f.Level].push({

            number: f.FileNumber,

            size: f.FileSize,

            smallest: cleanManifestKey(
              f.SmallestIKey
            ),

            largest: cleanManifestKey(
              f.LargestIKey
            ),

            blobFile:
              f.OldestBlobFile ?? null

          });

        }

      }


      if(e.BlobFileAdditions){

        for(const b of e.BlobFileAdditions){

          c.blobs.push({

            number:b.BlobFileNumber,

            count:b.TotalBlobCount,

            bytes:b.TotalBlobBytes,

            garbageCount:0,

            garbageBytes:0

          });

        }

      }


      if(e.BlobFileGarbages){

        for(const b of e.BlobFileGarbages){

          const existing =
            c.blobs.find(
              x=>x.number===b.BlobFileNumber
            );


          if(existing){

            existing.garbageCount=
              b.GarbageBlobCount;

            existing.garbageBytes=
              b.GarbageBlobBytes;

          }

        }

      }


      const deletions =
        e.BlobFileDeletions ??
        e.BlobFileDeletion ??
        e.DeletedBlobFiles;

      if (deletions) {

        for (const b of deletions) {

          c.blobs = c.blobs.filter(
            x => x.number !== b.BlobFileNumber
          );

        }

      }

    }


    if(e.NextFileNumber!==undefined)
      global.nextFileNumber=e.NextFileNumber;

    if(e.LastSeq!==undefined)
      global.lastSequence=e.LastSeq;

    if(e.MaxColumnFamily!==undefined)
      global.maxColumnFamily=e.MaxColumnFamily;

  }


  return {
    columnFamilies:
      Object.values(columnFamilies),

    global

  };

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

  if(u.pathname==="/api/column-families")
    return json(res,await columnFamilies());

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
        ),
        u.searchParams.get("cf")||"default"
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

  if(u.pathname==="/api/manifest") {

    const manifestData = await manifest();

    const normalizedManifest =
      normalizeManifest(manifestData);

    return json(
      res,
      normalizedManifest
    );

  }

  if(u.pathname.startsWith("/api/sst/") && u.pathname.endsWith("/entries")){

    const name=decodeURIComponent(
      u.pathname
        .slice(9)
        .replace("/entries","")
    );


    return json(
      res,
      await sstEntries(
        name,
        Number(
          u.searchParams.get("limit")||100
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

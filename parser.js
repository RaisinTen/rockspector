export function parseWal(text){

  return text
    .split("\n")
    .filter(Boolean)
    .flatMap(line=>{

      const headerMatch=line.match(
        /^(\d+),(\d+),(\d+),(\d+),([A-Z]+)\((\d+)\)\s*:/
      );


      if(!headerMatch){

        return [{
          raw:line
        }];

      }


      const sequence=Number(headerMatch[1]);
      const batchCount=Number(headerMatch[2]);
      const recordSize=Number(headerMatch[3]);
      const columnFamily=Number(headerMatch[4]);


      const firstType=headerMatch[5];


      const body =
        firstType + "(" + headerMatch[6] + ") : " +
        line.slice(headerMatch[0].length);


      /*
        Split whenever another operation begins:

        PUT(2) :
        DELETE(2) :
        MERGE(1) :

      */

      const mutations=body
        .split(/\s+(?=[A-Z]+\(\d+\)\s*:)/)
        .map(x=>x.trim())
        .filter(Boolean);


      return mutations.map(mutation=>{

        const opMatch=mutation.match(
          /^([A-Z]+)\((\d+)\)\s*:\s*(.*)$/
        );


        if(!opMatch){

          return {
            sequence,
            batchCount,
            recordSize,
            raw:mutation
          };

        }


        const type=opMatch[1];

        const cf=Number(opMatch[2]);

        const payload=opMatch[3];


        const parts=payload.split(
          /\s*:\s*/
        );


        const key=decodeHex(parts[0]);


        let value=null;

        if(parts.length>1){

          value=decodeHex(
            parts.slice(1).join(":")
          );

        }


        return {

          sequence,

          batchCount,

          recordSize,


          type,

          columnFamily:cf,


          key:key.text,

          keyRaw:key.raw,


          value:value
            ? prettyValue(value.text)
            : null,

          valueRaw:value
            ? value.raw
            : null

        };

      });

    });

}


function prettyValue(s){

  try{
    return JSON.stringify(
      JSON.parse(s),
      null,
      2
    );
  }
  catch{
    return s;
  }

}



function decodeHex(v){

  if(!v)
    return {
      text:"",
      raw:""
    };


  if(!v.startsWith("0x"))
    return {
      text:v,
      raw:v
    };


  const raw=v;


  const buf=Buffer.from(
    v.slice(2),
    "hex"
  );


  const text=buf.toString("utf8");


  if(isReadable(text)){

    return {
      text,
      raw
    };

  }


  return {
    text:"<binary>",
    raw
  };

}



export function parseSstProperties(text){

  const out={};


  for(const line of text.split("\n")){

    const l=line.trim();


    let m;


    m=l.match(
      /# entries:\s*(\d+)/
    );

    if(m)
      out.entries=Number(m[1]);


    m=l.match(
      /# data blocks:\s*(\d+)/
    );

    if(m)
      out.dataBlocks=Number(m[1]);


    m=l.match(
      /raw key size:\s*(\d+)/
    );

    if(m)
      out.rawKeySize=Number(m[1]);


    m=l.match(
      /raw value size:\s*(\d+)/
    );

    if(m)
      out.rawValueSize=Number(m[1]);


    m=l.match(
      /compression:\s*(.+)/
    );

    if(m)
      out.compression=m[1].trim();

  }


  return out;

}



export function parseSstEntries(text){

  return text
    .split("\n")
    .filter(x=>x.includes("=>"))
    .map(line=>{

      const parts=line.split("=>");


      const left=parts[0].trim();

      const right=parts
        .slice(1)
        .join("=>")
        .trim();


      const seq=
        left.match(/seq:(\d+)/)?.[1];


      const type=
        left.match(/type:(\d+)/)?.[1];


      const key=
        left
          .replace(/seq:\d+,\s*type:\d+/,"")
          .trim();


      return {
        key:decodeHexValue(key),
        value:decodeHexValue(right),
        sequence:Number(seq||0),
        type:Number(type||0)
      };

    });

}



export function parseScan(text){

  return text
    .split("\n")
    .filter(Boolean)
    .map(line=>{

      const i=line.indexOf(" ==> ");


      if(i===-1){

        return {
          raw:line
        };

      }


      return {

        key:decodeHexValue(
          line.slice(0,i)
        ),


        value:decodeHexValue(
          line.slice(i+5)
        )

      };

    });

}



function decodeHexValue(v){

  if(!v)
    return "";


  if(!v.startsWith("0x"))
    return v;


  const buf=Buffer.from(
    v.slice(2),
    "hex"
  );


  const text=buf.toString("utf8");


  if(isReadable(text)){
    return text;
  }


  return {
    binary:true,
    bytes:buf.length,
    hex:v,
    preview:v.slice(0,100)
  };

}



function isReadable(s){

  if(!s)
    return false;


  let good=0;


  for(const c of s){

    const n=c.charCodeAt(0);


    if(n>=32 && n<=126)
      good++;

  }


  return good/s.length>0.85;

}

export function parseManifest(text){

  const result={
    columnFamilies:[],
    global:{}
  };


  let current=null;
  let section=null;


  for(const line of text.split("\n")){

    const l=line.trim();


    if(!l)
      continue;


    const cf=l.match(
      /^--------------- Column family "(.+)"\s+\(ID (\d+)\)/
    );


    if(cf){

      current={
        name:cf[1],
        id:Number(cf[2]),
        logNumber:null,
        comparator:null,
        levels:[],
        blobs:[]
      };

      result.columnFamilies.push(current);

      section=null;

      continue;

    }


    if(!current){

      let m;


      m=l.match(
        /^next_file_number (\d+)/
      );

      if(m)
        result.global.nextFileNumber=Number(m[1]);


      m=l.match(
        /last_sequence (\d+)/
      );

      if(m)
        result.global.lastSequence=Number(m[1]);


      m=l.match(
        /max_column_family (\d+)/
      );

      if(m)
        result.global.maxColumnFamily=Number(m[1]);


      continue;
    }


    let m;


    m=l.match(
      /^log number:\s*(\d+)/
    );

    if(m)
      current.logNumber=Number(m[1]);


    m=l.match(
      /^comparator:\s*(.+)/
    );

    if(m)
      current.comparator=m[1];


    m=l.match(
      /^--- level (\d+) ---/
    );

    if(m){

      section={
        level:Number(m[1]),
        files:[]
      };

      current.levels.push(section);

      continue;

    }


    m=l.match(
      /^(\d+):(\d+)\[(.*?)\.\.(.*?)\].*blob_file:(\d+)/
    );


    if(m && section){

      section.files.push({

        number:Number(m[1]),

        size:Number(m[2]),

        smallest:m[3],

        largest:m[4],

        blobFile:Number(m[5])

      });

      continue;

    }


    m=l.match(
      /^blob_file_number:\s*(\d+).*total_blob_count:\s*(\d+).*total_blob_bytes:\s*(\d+).*garbage_blob_count:\s*(\d+).*garbage_blob_bytes:\s*(\d+)/
    );


    if(m){

      current.blobs.push({

        number:Number(m[1]),
        count:Number(m[2]),
        bytes:Number(m[3]),
        garbageCount:Number(m[4]),
        garbageBytes:Number(m[5])

      });

    }


  }


  return result;

}

export function parseWal(text){

  return text
    .split("\n")
    .filter(Boolean)
    .map(line=>{

      const parts=line.split(" : ");

      const header=parts[0];

      const m=header.match(
        /^(\d+),(\d+),(\d+),(\d+),([A-Z]+)\((\d+)\)/
      );

      if(!m){
        return {
          raw:line
        };
      }


      const key=decodeHex(parts[1]);
      const value=decodeHex(parts[2]);


      return {
        sequence:Number(m[1]),
        type:m[5],
        columnFamily:Number(m[6]),

        key:key.text,
        keyRaw:key.raw,

        value:prettyValue(value.text),
        valueRaw:value.raw,
      };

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

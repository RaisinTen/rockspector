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
  }catch{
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


function isReadable(s){

  if(!s)
    return false;


  let printable=0;

  for(const c of s){

    const n=c.charCodeAt(0);

    if(
      n===9 ||
      n===10 ||
      n===13 ||
      (n>=32 && n<=126)
    ){
      printable++;
    }

  }


  return printable/s.length > 0.85;

}

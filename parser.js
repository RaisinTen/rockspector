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

      return {
        sequence:Number(m[1]),
        type:m[5],
        columnFamily:Number(m[6]),
        key:decodeHex(parts[1]),
        value:decodeHex(parts[2])
      };

    });

}


function decodeHex(v){

  if(!v)
    return null;

  if(!v.startsWith("0x"))
    return v;

  return Buffer
    .from(v.slice(2),"hex")
    .toString();

}

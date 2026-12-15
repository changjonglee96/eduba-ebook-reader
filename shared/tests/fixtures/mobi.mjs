// Generates small Mobipocket 6 files for tests (PalmDOC or uncompressed text, EXTH, one PNG image).
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
// PalmDOC literal encoding: plain ASCII bytes are literal, other bytes go in 1-8 byte runs.
function palmdoc(bytes){const out=[];for(let i=0;i<bytes.length;){const b=bytes[i];if(b===0||(b>=9&&b<0x80)){out.push(b);i++;continue}let n=0;while(n<8&&i+n<bytes.length&&!(bytes[i+n]===0||(bytes[i+n]>=9&&bytes[i+n]<0x80)))n++;out.push(n,...bytes.subarray(i,i+n));i+=n}return Buffer.from(out)}
export function makeMobi({html,compression=2,encryption=0,version=6,title='Built-in Title',author='저자 이름',cover=true}){
  const text=Buffer.from(html,'utf8'),records=[];
  for(let i=0;i<text.length;i+=4096){const chunk=text.subarray(i,i+4096);records.push(Buffer.concat([compression===2?palmdoc(chunk):chunk,Buffer.from([0])]))} // trailing multibyte entry
  const exthItems=[[100,Buffer.from(author)],[524,Buffer.from('ko')],...(cover?[[201,Buffer.from([0,0,0,0])]]:[])];
  const exthBody=Buffer.concat(exthItems.map(([type,data])=>{const head=Buffer.alloc(8);head.writeUInt32BE(type);head.writeUInt32BE(data.length+8,4);return Buffer.concat([head,data])}));
  const exth=Buffer.alloc(12);exth.write('EXTH');exth.writeUInt32BE(exthBody.length+12,4);exth.writeUInt32BE(exthItems.length,8);
  const name=Buffer.from(title),headerLength=0xe8,r0=Buffer.alloc(16+headerLength);
  r0.writeUInt16BE(compression,0);r0.writeUInt32BE(text.length,4);r0.writeUInt16BE(records.length,8);r0.writeUInt16BE(4096,10);r0.writeUInt16BE(encryption,12);
  r0.write('MOBI',16);r0.writeUInt32BE(headerLength,20);r0.writeUInt32BE(2,24);r0.writeUInt32BE(65001,28);r0.writeUInt32BE(version,36);
  const firstImage=records.length+1;r0.writeUInt32BE(firstImage,80);r0.writeUInt32BE(16+headerLength+exth.length+exthBody.length,84);r0.writeUInt32BE(name.length,88);
  r0.writeUInt32BE(firstImage,108);r0.writeUInt32BE(0x40,128);r0.writeUInt16BE(1,0xf2);
  const all=[Buffer.concat([r0,exth,exthBody,name,Buffer.alloc(4)]),...records,png];
  const header=Buffer.alloc(78+all.length*8+2);header.write('test',0);header.write('BOOKMOBI',60);header.writeUInt16BE(all.length,76);
  let offset=header.length;all.forEach((record,i)=>{header.writeUInt32BE(offset,78+i*8);offset+=record.length});
  return Buffer.concat([header,...all]);
}

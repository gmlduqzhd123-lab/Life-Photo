// Flat UTF-8 ZIP archives with stored (uncompressed) entries.
const localSignature = 0x04034b50;
const centralSignature = 0x02014b50;
const endSignature = 0x06054b50;
const localSize = 30;
const centralSize = 46;
const endSize = 22;
const utf8 = 0x0800;
const maxEntries = 100;
const maxNameBytes = 255;
export const maxZipBytes = 256 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8',{fatal:true});

const crcTable = Uint32Array.from({length:256},(_,value) => {
  for (let bit = 0; bit < 8; bit++) value = (value & 1 ? 0xedb88320 : 0) ^ (value >>> 1);
  return value;
});

async function crc32(blob) {
  let crc = 0xffffffff;
  const block = 1024 * 1024;
  for (let start = 0; start < blob.size; start += block) {
    const bytes = new Uint8Array(await blob.slice(start,start + block).arrayBuffer());
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function safeName(name) {
  return name && name !== '.' && name !== '..' && !/[/\\:\p{Cc}]/u.test(name);
}

function zipHeader(signature,size) {
  const view = new DataView(new ArrayBuffer(size));
  view.setUint32(0,signature,true);
  return view;
}

function fileHeader(header,start,checksum,size,nameLength) {
  header.setUint16(start,20,true);
  header.setUint16(start + 2,utf8,true);
  header.setUint16(start + 8,33,true);
  header.setUint32(start + 10,checksum,true);
  header.setUint32(start + 14,size,true);
  header.setUint32(start + 18,size,true);
  header.setUint16(start + 22,nameLength,true);
}

export async function writeStoredZip(entries) {
  if (!entries.length || entries.length > maxEntries) throw Error('ZIP에 담을 파일 수를 확인해 주세요.');
  const names = new Set();
  const prepared = entries.map(({name,blob}) => {
    const bytes = encoder.encode(name);
    if (!safeName(name) || bytes.length > maxNameBytes || names.has(name)) throw Error('ZIP에 담을 파일명을 확인해 주세요.');
    names.add(name);
    return {bytes,blob};
  });
  const archiveSize = prepared.reduce((size,{bytes,blob}) => size + localSize + centralSize + bytes.length * 2 + blob.size,endSize);
  if (archiveSize > maxZipBytes) throw Error('ZIP은 256MB까지 저장할 수 있어요. 사진을 나누어 선택해 주세요.');

  const files = [], directory = [];
  let offset = 0, directorySize = 0;
  for (const {bytes,blob} of prepared) {
    const checksum = await crc32(blob);
    const local = zipHeader(localSignature,localSize);
    fileHeader(local,4,checksum,blob.size,bytes.length);
    files.push(local.buffer,bytes,blob);

    const central = zipHeader(centralSignature,centralSize);
    central.setUint16(4,20,true);
    fileHeader(central,6,checksum,blob.size,bytes.length);
    central.setUint32(42,offset,true);
    directory.push(central.buffer,bytes);
    offset += localSize + bytes.length + blob.size;
    directorySize += centralSize + bytes.length;
  }
  const end = zipHeader(endSignature,endSize);
  end.setUint16(8,entries.length,true);
  end.setUint16(10,entries.length,true);
  end.setUint32(12,directorySize,true);
  end.setUint32(16,offset,true);
  return new Blob([...files,...directory,end.buffer],{type:'application/zip'});
}

function invalidZip() {
  return Error('ZIP 내용이 손상되었거나 형식이 달라요. 상상네컷에서 저장한 ZIP을 골라 주세요.');
}

function readHeader(view,start) {
  if (view.getUint16(start + 2,true) !== utf8 || view.getUint16(start + 4,true) !== 0) throw invalidZip();
  const crc = view.getUint32(start + 10,true);
  const size = view.getUint32(start + 14,true);
  const nameLength = view.getUint16(start + 22,true);
  if (size !== view.getUint32(start + 18,true) || !nameLength || nameLength > maxNameBytes
    || view.getUint16(start + 24,true) !== 0) throw invalidZip();
  return {crc,size,nameLength};
}

function decodeName(bytes) {
  let name;
  try { name = decoder.decode(bytes); }
  catch { throw invalidZip(); }
  if (!safeName(name)) throw invalidZip();
  return name;
}

export async function readStoredZip(archive) {
  if (archive.size > maxZipBytes) throw Error('256MB 이하의 ZIP을 골라 주세요.');
  if (archive.size < endSize) throw invalidZip();
  const endStart = archive.size - endSize;
  const end = new DataView(await archive.slice(endStart).arrayBuffer());
  const count = end.getUint16(10,true);
  const directorySize = end.getUint32(12,true);
  const directoryStart = end.getUint32(16,true);
  if (end.getUint32(0,true) !== endSignature || end.getUint32(4,true) !== 0 || end.getUint16(8,true) !== count
    || !count || count > maxEntries || end.getUint16(20,true) !== 0 || directoryStart + directorySize !== endStart
    || directorySize > count * (centralSize + maxNameBytes) || directorySize < count * (centralSize + 1)) throw invalidZip();
  const directory = new DataView(await archive.slice(directoryStart,endStart).arrayBuffer());
  const entries = new Map();
  let directoryOffset = 0, fileOffset = 0;
  for (let index = 0; index < count; index++) {
    if (directoryOffset + centralSize > directorySize || directory.getUint32(directoryOffset,true) !== centralSignature
      || directory.getUint32(directoryOffset + 32,true) !== 0 || directory.getUint32(directoryOffset + 42,true) !== fileOffset) {
      throw invalidZip();
    }
    const {crc,size,nameLength} = readHeader(directory,directoryOffset + 6);
    const nameStart = directoryOffset + centralSize;
    directoryOffset = nameStart + nameLength;
    if (directoryOffset > directorySize || fileOffset + localSize + nameLength + size > directoryStart) throw invalidZip();
    const name = decodeName(new Uint8Array(directory.buffer,nameStart,nameLength));
    if (entries.has(name)) throw invalidZip();
    const fileStart = fileOffset + localSize + nameLength;
    const local = new DataView(await archive.slice(fileOffset,fileStart).arrayBuffer());
    const matchingHeader = readHeader(local,4);
    if (local.getUint32(0,true) !== localSignature || matchingHeader.crc !== crc || matchingHeader.size !== size
      || matchingHeader.nameLength !== nameLength || decodeName(new Uint8Array(local.buffer,localSize)) !== name) throw invalidZip();
    fileOffset = fileStart + size;
    const blob = archive.slice(fileStart,fileOffset);
    if (await crc32(blob) !== crc) throw invalidZip();
    entries.set(name,{blob,crc});
  }
  if (fileOffset !== directoryStart || directoryOffset !== directorySize) throw invalidZip();
  return entries;
}

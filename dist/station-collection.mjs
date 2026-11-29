import {eventFilename} from './event-mode.mjs?v=event-review-queue';
import {updateStationResults} from './event-stations.mjs?v=event-review-queue';
import {pngPrintDimensions} from './batch-print.mjs?v=event-review-queue';
import {readStoredZip,writeStoredZip} from './stored-zip.mjs?v=event-review-queue';

const resultName = 'station-result.json';
const jsonBytes = 1024 * 1024;
const pngBytes = 32 * 1024 * 1024;
const archiveIdentity = new WeakMap();

function validatedResult(data) {
  return updateStationResults([],[data]).files[0];
}

async function readResultFile(blob) {
  if (blob.size > jsonBytes) throw Error('촬영대 결과 JSON 파일은 1MB까지 가져올 수 있어요.');
  let data;
  try { data = JSON.parse(await blob.text()); }
  catch { throw Error('촬영대 결과 JSON을 읽지 못했어요.'); }
  return validatedResult(data);
}

function currentPhotoNames(result) {
  const event = {...result.event,station:result.station,groups:Array(result.event.total).fill('unassigned'),
    outputs:Object.fromEntries(result.rows.map(row => [row.number,row.output]))};
  const names = new Map();
  for (const row of result.rows) {
    if (row.state !== 'done') continue;
    const {captured,target} = row.output || {};
    const variants = captured < target ? [captured + '컷',captured + '컷_작게'] : ['완성','작게'];
    event.current = row.number;
    for (const variant of variants) names.set(eventFilename(event,variant,'png'),row.number);
  }
  return names;
}

function canonicalName(name) {
  return name.normalize('NFC').replace(/ ?\(\d+\)(?=\.png$)/i,'').replace(/\.png$/i,'.png');
}

export async function inspectStationCollectionPhotos(data,files) {
  const result = validatedResult(data);
  const names = currentPhotoNames(result);
  const candidates = new Map();
  const issues = [];
  for (const file of files) {
    const number = names.get(canonicalName(file.name));
    if (!number) {
      issues.push({name:file.name,reason:'이 촬영대의 확정 PNG와 파일명이 달라요.'});
      continue;
    }
    try {
      if (file.size > pngBytes) throw Error('32MB 이하의 PNG를 골라 주세요.');
      pngPrintDimensions(new Uint8Array(await file.slice(0,24).arrayBuffer()));
      const list = candidates.get(number) || [];
      list.push(file);
      candidates.set(number,list);
    } catch (error) {
      issues.push({name:file.name,reason:error.message});
    }
  }
  const photos = [];
  for (const [number,list] of candidates) {
    if (list.length === 1) photos.push(list[0]);
    else issues.push({name:number + '모둠',reason:'같은 모둠의 PNG가 여러 개예요. 사용할 파일 하나를 골라 주세요.'});
  }
  return {photos,issues};
}

export async function createStationCollection(data,photos) {
  const result = validatedResult(data);
  const checked = await inspectStationCollectionPhotos(result,photos);
  if (!checked.photos.length || checked.issues.length) throw Error('확정된 모둠 PNG를 하나 이상 골라 주세요.');
  return writeStoredZip([
    {name:resultName,blob:new Blob([JSON.stringify(result)],{type:'application/json'})},
    ...checked.photos.map(file => ({name:file.name.normalize('NFC'),blob:file}))
  ]);
}

export async function readStationCollection(file) {
  if (!/\.zip$/i.test(file.name)) return {data:await readResultFile(file),photos:[]};
  const entries = await readStoredZip(file);
  const resultEntry = entries.get(resultName);
  if (!resultEntry) throw Error('ZIP 안에서 촬영대 결과 JSON을 찾지 못했어요.');
  entries.delete(resultName);
  const data = await readResultFile(resultEntry.blob);
  const photos = [...entries].map(([name,{blob,crc}]) => {
    const photo = new File([blob],name,{type:'image/png'});
    archiveIdentity.set(photo,JSON.stringify([name,blob.size,crc]));
    return photo;
  });
  const checked = await inspectStationCollectionPhotos(data,photos);
  if (!checked.photos.length || checked.issues.length) throw Error('ZIP 안의 PNG와 촬영대 결과 파일을 다시 확인해 주세요.');
  return {data,photos};
}

export function appendCollectionPhotos(previous,incoming) {
  const seen = new Set(previous.map(photo => archiveIdentity.get(photo)).filter(Boolean));
  const files = previous.slice();
  for (const photo of incoming) {
    const key = archiveIdentity.get(photo);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    files.push(photo);
  }
  return files;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {changeEventGroup,eventFilename,eventRound} from '../dist/event-mode.mjs';
import {openStationAssignment,stationAssignment,stationResult} from '../dist/event-stations.mjs';
import {readStoredZip,writeStoredZip} from '../dist/stored-zip.mjs';
import {appendCollectionPhotos,createStationCollection,inspectStationCollectionPhotos,readStationCollection} from '../dist/station-collection.mjs';

const id = 'abcdef12-2222-4444-8888-111111111111';
const stationId = 'aaaabbcc-2222-4444-8888-111111111111';
const event = {id,title:'학교 축제',total:3,round:eventRound(id,new Date('2026-11-29T00:00Z'))};
const station = {id:stationId,name:'운동장',first:1,last:3,generation:2,routes:[{number:1,owner:stationId,step:1}]};
const start = () => openStationAssignment(stationAssignment(event,station,{})).event;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG9sAAAAASUVORK5CYII=','base64');
const photo = name => new File([png],name,{type:'image/png'});

test('station ZIP includes normalized result JSON and the selected Korean-named PNG byte for byte',async () => {
  const active = start();
  const latest = photo(eventFilename(active,'2컷','png'));
  const result = stationResult(changeEventGroup(active,'complete',undefined,{captured:2,target:4}));
  const zip = await createStationCollection(result,[latest]);
  assert.equal(zip.type,'application/zip');
  const file = new File([zip],'학교축제.zip',{type:zip.type});
  const restored = await readStationCollection(file);
  assert.deepEqual(restored.data,result);
  assert.equal(restored.photos[0].name,latest.name);
  assert.deepEqual(new Uint8Array(await restored.photos[0].arrayBuffer()),new Uint8Array(png));
  assert.deepEqual([...await readStoredZip(file)].map(([name]) => name),['station-result.json',latest.name]);
  assert.equal(appendCollectionPhotos(restored.photos,(await readStationCollection(file)).photos).length,1);

  const json = await readStationCollection(new File([JSON.stringify(result)],'result.json'));
  assert.deepEqual(json,{data:result,photos:[]});
});

test('ZIP accepts the approved revision and assignment route while rejecting other rounds, earlier crops and duplicate groups',async () => {
  const active = start();
  const partial = changeEventGroup(active,'complete',undefined,{captured:2,target:4});
  const retake = changeEventGroup(partial,'retry',1);
  const done = changeEventGroup(retake,'complete',undefined,{captured:4,target:4});
  const latest = eventFilename(retake,'완성','png');
  const result = stationResult(done);
  const checked = await inspectStationCollectionPhotos(result,[
    photo(latest.replace(/\.png$/,' (1).PNG')),
    photo(latest.replace('_r1_','_')),
    photo(latest.replace('_ABCDEF12_','_DEADBEEF_')),
    photo(eventFilename(active,'2컷','png')),
    photo(eventFilename(retake,'2컷','png'))
  ]);
  assert.equal(checked.photos.length,1);
  assert.equal(checked.issues.length,4);
  assert.equal((await inspectStationCollectionPhotos(result,[photo(latest),photo(eventFilename(retake,'작게','png'))])).photos.length,0);
});

test('invalid filenames, corrupt archive entries and non-PNG payloads are rejected',async () => {
  await assert.rejects(writeStoredZip([{name:'../outside.png',blob:new Blob(['a'])}]),/파일명/);
  const active = start();
  const latest = eventFilename(active,'완성','png');
  const result = stationResult(changeEventGroup(active,'complete',undefined,{captured:4,target:4}));
  await assert.rejects(createStationCollection(result,[new File(['not a photo'],latest)]),/확정된 모둠 PNG/);
  const zip = await createStationCollection(result,[photo(latest)]);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  bytes[50] ^= 1;
  await assert.rejects(readStationCollection(new File([bytes],'damaged.zip')),/ZIP 내용이 손상/);
  const mismatched = await writeStoredZip([
    {name:'station-result.json',blob:new Blob([JSON.stringify(result)])},
    {name:latest.replace('_r1_','_'),blob:photo(latest)}
  ]);
  await assert.rejects(readStationCollection(new File([mismatched],'stale.zip')),/PNG와 촬영대 결과/);
});

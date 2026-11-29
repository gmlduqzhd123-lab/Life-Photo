import test from 'node:test';
import assert from 'node:assert/strict';
import {changeEventGroup,eventPrintLabel,eventRound} from '../dist/event-mode.mjs';
import {openStationAssignment,stationAssignment,stationResult} from '../dist/event-stations.mjs';
import {changeStationPrint,selectStationBatch,stationPrintView,validateStationPrinting} from '../dist/station-print.mjs';
import {eventBackup,openEventBackup} from '../dist/event-backup.mjs';

const id = 'abcdef12-2222-4444-8888-111111111111';
const event = {id,title:'학교 축제',total:36,round:eventRound(id,new Date('2026-11-29T00:00Z'))};
const station = {id:'aaaabbcc-2222-4444-8888-111111111111',name:'운동장',first:1,last:36,generation:1};
const start = () => openStationAssignment(stationAssignment(event,station,{})).event;
const finish = state => changeEventGroup(state,'complete',undefined,{captured:4,target:4});

test('consolidated PDF, physical confirmation and reprint remain separated by confirmed output version', () => {
  const done = finish(finish(start()));
  let round = {files:[stationResult(done)]};
  const initially = stationPrintView(round);
  const entries = [1,2].map(number => ({number,key:initially.keys[number],copies:1}));
  round = {...round,printing:changeStationPrint(round,{groups:entries,pages:1})};
  assert.equal(eventPrintLabel(stationPrintView(round).event,1),'PDF 준비');
  round = {...round,printing:changeStationPrint(round,{groups:[entries[0]],state:'printed'})};
  assert.equal(eventPrintLabel(stationPrintView(round).event,1),'인쇄 확인');
  round = {...round,printing:changeStationPrint(round,{groups:[entries[1]],state:'reprint'})};
  assert.equal(eventPrintLabel(stationPrintView(round).event,2),'재출력 필요');
  round.files = [stationResult(finish(changeEventGroup(done,'retry',1)))];
  const after = stationPrintView(round);
  assert.equal(eventPrintLabel(after.event,1),'출력 대기');
  assert.equal(eventPrintLabel(after.event,2),'재출력 필요');
  assert.throws(() => changeStationPrint(round,{groups:[entries[0]],state:'printed'}),/최신 촬영 결과/);
});

test('batch selection continues after 30 and event backup carries sanitized central print metadata', () => {
  const numbers = Array.from({length:36},(_,index) => index + 1);
  assert.deepEqual(selectStationBatch(numbers,30),{groups:numbers.slice(0,30),remaining:6});
  const state = finish(start());
  const round = {files:[stationResult(state)]};
  const key = stationPrintView(round).keys[1];
  const withBatch = changeStationPrint(round,{groups:[{number:1,key,copies:2}],pages:1});
  const withAudit = changeStationPrint({...round,printing:withBatch},
    {audit:{rows:[{number:1,key,files:2,duplicates:1,older:0,newer:0}],skipped:1}});
  const backup = openEventBackup(JSON.parse(JSON.stringify(eventBackup(state,{},round.files,withAudit,9))));
  assert.equal(backup.roundRevision,9);
  assert.equal(backup.printing.audit.rows[0].duplicates,1);
  assert.equal(backup.printing.batches[0].groups[0].copies,2);
  const bad = {...withAudit,batches:[{...withAudit.batches[0],groups:[{number:1,key,copies:5}]}]};
  assert.throws(() => validateStationPrinting(bad,36),/합산 인쇄/);
});

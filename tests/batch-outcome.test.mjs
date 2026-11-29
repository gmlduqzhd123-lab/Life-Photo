import test from 'node:test';
import assert from 'node:assert/strict';
import {addPrintBatch,changeEventGroup,confirmEventPrint,eventPrintBatchCandidates,eventRound,normalizeEvent,settleEventPrintBatch} from '../dist/event-mode.mjs';
import {openStationAssignment,stationAssignment,stationResult} from '../dist/event-stations.mjs';
import {changeStationPrint,stationPrintBatchCandidates,stationPrintView} from '../dist/station-print.mjs';

const id = 'abcdef12-2222-4444-8888-111111111111';
const event = {id,title:'인쇄 확인',total:3,round:eventRound(id,new Date('2026-11-29T00:00Z'))};
const photo = {captured:4,target:4};
const finish = state => changeEventGroup(state,'complete',undefined,photo);
const complete = state => finish(finish(finish(state)));
const numbers = [1,2,3];

test('local batch records exceptions and confirms the remainder without changing previous confirmations',() => {
  const ready = complete(normalizeEvent({...event,completed:0}));
  const batch = addPrintBatch(ready,numbers.map(number => ({number,copies:1})),2,'2026-11-29T00:00:00Z');
  const checked = confirmEventPrint(batch,[1]);
  assert.deepEqual(eventPrintBatchCandidates(checked,1).map(group => group.number),[2,3]);
  assert.throws(() => settleEventPrintBatch(checked,1,[1]),/미확인 모둠/);
  const settled = settleEventPrintBatch(checked,1,[2]);
  assert.deepEqual(settled.printed,[1,3]);
  assert.deepEqual(settled.reprint,[2]);
  assert.equal(settled.revision,checked.revision + 1);
});

test('combined batch outcome keeps a newer PDF or photo and preexisting print confirmations intact',() => {
  const station = {id:'aaaabbcc-2222-4444-8888-111111111111',name:'운동장',first:1,last:3,generation:1};
  const done = complete(openStationAssignment(stationAssignment(event,station,{})).event);
  const round = {files:[stationResult(done)]};
  const firstView = stationPrintView(round);
  const entries = numbers.map(number => ({number,key:firstView.keys[number],copies:1}));
  const first = {...round,printing:changeStationPrint(round,{groups:entries,pages:2})};
  const second = {...first,printing:changeStationPrint(first,{groups:[entries[2]],pages:1})};
  const already = {...second,printing:changeStationPrint(second,{groups:[entries[0]],state:'printed'})};
  const ready = stationPrintView(already);
  assert.deepEqual(stationPrintBatchCandidates(ready,already.printing,1).map(group => group.number),[2]);
  assert.throws(() => changeStationPrint(already,{batchOutcome:{number:1,reprint:[3]}}),/미확인 모둠/);
  const printing = changeStationPrint(already,{batchOutcome:{number:1,reprint:[2]}});
  assert.equal(printing.decisions[1].state,'printed');
  assert.equal(printing.decisions[2].state,'reprint');
  assert.equal(printing.decisions[3],undefined);
  const replaced = {...already,printing,files:[stationResult(finish(changeEventGroup(done,'retry',2)))]};
  assert.equal(stationPrintView(replaced).event.reprint.includes(2),false);
  assert.throws(() => changeStationPrint(replaced,{batchOutcome:{number:1,reprint:[]}}),/미확인 모둠/);
  const last = changeStationPrint(replaced,{batchOutcome:{number:2,reprint:[]}});
  assert.equal(last.decisions[3].state,'printed');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {addPrintBatch,archiveEvent,canRetryGroup,changeEventGroup,confirmEventPrint,eventFilePrefix,eventFilename,
  eventGroupNumber,eventOutputRoute,eventOutputVersion,eventPrintLabel,eventRound,latestPrintBatch} from '../dist/event-mode.mjs';
import {mergeStationResults,openStationAssignment,previewStationTransfer,stationAssignment,stationResult} from '../dist/event-stations.mjs';
import {eventReportCsv,inspectEventFiles} from '../dist/studio-flow.mjs';

const id = 'abcdef12-2222-4444-8888-111111111111';
const initial = {id,title:'체육대회',total:2,round:eventRound(id,new Date('2026-11-29T04:00:00Z')),
  groups:['active','waiting'],completed:0,current:1,revision:0};
const captured = {captured:4,target:4};

test('a fully saved group can be retaken, and only a confirmed attempt replaces its output and print state',() => {
  const original = eventFilename(initial,'완성','png');
  const saved = changeEventGroup(initial,'complete',undefined,captured);
  assert.equal(canRetryGroup(saved,1),true);
  assert.equal(canRetryGroup(saved,2),false);
  const batched = addPrintBatch(saved,[{number:1,copies:1}],1,'2026-11-29T04:00:00Z');
  const printed = confirmEventPrint(batched,[1]);
  const pending = changeEventGroup(printed,'retry',1);
  assert.equal(eventGroupNumber(pending),1);
  assert.equal(eventPrintLabel(pending,1),'인쇄 확인');
  assert.equal(eventOutputVersion(pending.outputs[1]),0);
  assert.equal(latestPrintBatch(pending,1).number,1);
  assert.equal(canRetryGroup(pending,1),false);
  assert.throws(() => changeEventGroup(pending,'complete',undefined,{captured:3,target:4}),/모든 컷/);
  const pendingFile = eventFilename(pending,'완성','png');
  assert.match(pendingFile,new RegExp('_01모둠_v' + pending.retryVersion + '_완성[.]png$'));
  assert.deepEqual(inspectEventFiles(pending,[original,pendingFile]).rows[0].png,[0]);

  const canceled = changeEventGroup(pending,'cancel-retry');
  assert.equal(eventGroupNumber(canceled),2);
  assert.deepEqual(canceled.outputs,printed.outputs);
  assert.equal(eventPrintLabel(canceled,1),'인쇄 확인');
  const retry = changeEventGroup(canceled,'retry',1);
  assert.notEqual(retry.retryVersion,pending.retryVersion);
  assert.match(eventFilename(retry,'인쇄_A4','pdf'),new RegExp('_01모둠_v' + retry.retryVersion + '_인쇄_A4[.]pdf$'));
  const confirmed = changeEventGroup(retry,'complete',undefined,captured);
  assert.equal(confirmed.completed,1);
  assert.equal(eventGroupNumber(confirmed),2);
  assert.equal(confirmed.outputs[1].version,retry.retryVersion);
  assert.equal(latestPrintBatch(confirmed,1),undefined);
  assert.equal(confirmed.printBatches.length,1);
  assert.equal(eventPrintLabel(confirmed,1),'출력 대기');

  const file = eventFilename(retry,'완성','png');
  const audit = inspectEventFiles(confirmed,[original,pendingFile,file,file.replace('.png',' (1).png')]);
  assert.deepEqual(audit.rows[0].png,[2,3]);
  assert.equal(audit.rows[0].older,2);
  assert.equal(audit.rows[0].newer,0);
  assert.equal(audit.rows[0].duplicates,1);
  assert.match(eventReportCsv(confirmed,audit),/확정 사진 버전/);
  const archived = archiveEvent(confirmed,audit,'2026-11-29T04:10:00Z');
  assert.equal(archived.outputs[1].version,retry.retryVersion);
  assert.equal(archived.inspection.rows[0].older,2);
  assert.equal(inspectEventFiles(archived,[original]).rows[0].missing,true);
});

test('old completed groups and pre-upgrade pending retakes remain usable',() => {
  const legacy = changeEventGroup(initial,'complete');
  assert.equal(canRetryGroup(legacy,1),true);
  const resumed = {...legacy,retry:1,revision:2};
  const filename = eventFilename(resumed,'완성','png');
  assert.equal(filename,eventFilePrefix(resumed) + '_01모둠_v2_완성.png');
  const saved = changeEventGroup(resumed,'complete',undefined,{captured:2,target:2});
  assert.deepEqual(saved.outputs[1],{captured:2,target:2,version:2});
  assert.deepEqual(inspectEventFiles(saved,[filename]).rows[0].png,[0]);
});

test('merged printing rejects late photos from the previous station even at the same output version',() => {
  const a = {id:'abcdef01-2222-4444-8888-111111111111',generation:1,name:'A',first:1,last:1};
  const b = {id:'abcdef02-2222-4444-8888-111111111111',generation:1,name:'B',first:2,last:2};
  const open = scope => openStationAssignment(stationAssignment(initial,scope,{})).event;
  const {plan} = previewStationTransfer([a,b],[],a.id,b.id,initial.total);
  const previous = open(a);
  const receiver = open(plan.find(station => station.id === b.id));
  const oldName = eventFilename(previous,'완성','png');
  const nextName = eventFilename(receiver,'완성','png');
  assert.match(nextName,/_01모둠_r1_완성[.]png$/);
  const complete = event => changeEventGroup(event,'complete',undefined,captured);
  const result = event => mergeStationResults([stationResult(complete(previous)),stationResult(event)],plan).event;
  const merged = result(complete(receiver));
  assert.equal(eventOutputRoute(merged,1),1);
  assert.deepEqual(inspectEventFiles(merged,[oldName,nextName]).rows[0].png,[1]);
  assert.equal(inspectEventFiles(merged,[oldName]).rows[0].missing,true);

  const retry = changeEventGroup(complete(receiver),'retry',1);
  const retakeName = eventFilename(retry,'완성','png');
  assert.match(retakeName,/_01모둠_r1_v[1-9][0-9]*_완성[.]png$/);
  const latest = inspectEventFiles(result(complete(retry)),[oldName,nextName,retakeName]).rows[0];
  assert.deepEqual(latest.png,[2]);
  assert.equal(latest.older,2);
});

test('an uninspected row stays uninspected in the CSV of a partially restored audit',() => {
  const event = changeEventGroup(changeEventGroup(initial,'complete',undefined,captured),'complete',undefined,captured);
  const firstFile = eventFilename(initial,'완성','png');
  const inspected = inspectEventFiles(event,[firstFile]);
  const rows = inspected.rows.map(row => row.number === 1 ? row : {...row,checked:false});
  const csv = eventReportCsv(event,{...inspected,rows});
  assert.match(csv,/"1","완료","1개","0"/);
  assert.match(csv,/"2","완료","미점검","","","전체 저장 4\/4"/);
  assert.doesNotMatch(csv,/"2","완료","누락"/);
});

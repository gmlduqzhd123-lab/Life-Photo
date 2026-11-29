import test from 'node:test';
import assert from 'node:assert/strict';
import {archiveEvent,changeEventGroup,eventRound,normalizeEvent,reviewEventOutput} from '../dist/event-mode.mjs';
import {eventCaptureSummary,eventCaptureSummaryText,matchesGroupNumber} from '../dist/event-status.mjs';
import {eventBackup,openEventBackup} from '../dist/event-backup.mjs';
import {openStationAssignment,stationAssignment,stationResult} from '../dist/event-stations.mjs';
import {changeStationPrint,stationPrintView} from '../dist/station-print.mjs';

const id = 'abc12345-2222-4444-8888-111111111111';
const event = {id,title:'교실 축제',total:4,completed:0,round:eventRound(id,new Date('2026-11-29T00:00Z'))};
const full = {captured:4,target:4};
const partial = {captured:1,target:4};
const finish = (state,output) => changeEventGroup(state,'complete',undefined,output);

test('event summary separates complete, partial, accepted, and legacy uncounted output',() => {
  let state = normalizeEvent(event);
  state = finish(finish(finish(state,partial),full));
  assert.deepEqual(eventCaptureSummary(state),{full:1,partial:1,accepted:0,retake:0,remaining:1,unknown:1,conflict:0});
  state = reviewEventOutput(state,1,'accepted');
  assert.match(eventCaptureSummaryText(state),/전체 촬영 1모둠 · 일부 저장 1모둠 · 미촬영 1모둠 · 일부 결과 확정 1모둠/);
  assert.equal(archiveEvent(state,null,'2026-11-29T01:00Z').outputs[1].partialReview,'accepted');
  assert.equal(openEventBackup(eventBackup(state,{})).event.outputs[1].partialReview,'accepted');
  assert.throws(() => reviewEventOutput(state,2,'accepted'),/일부 저장/);
  const retry = changeEventGroup(state,'retry',1);
  assert.equal(changeEventGroup(retry,'cancel-retry').outputs[1].partialReview,'accepted');
  assert.equal(finish(retry,full).outputs[1].partialReview,undefined);
});

test('central partial review remains bound to the same approved photo and round',() => {
  const assigned = openStationAssignment(stationAssignment(event,{name:'A',first:1,last:4},{})).event;
  const state = finish(assigned,partial);
  const round = {files:[stationResult(state)]};
  const key = stationPrintView(round).keys[1];
  const printing = changeStationPrint(round,{groups:[{number:1,key}],partialReview:'retake'});
  assert.equal(stationPrintView({...round,printing}).event.outputs[1].partialReview,'retake');
  const approved = openEventBackup(eventBackup(normalizeEvent(event),{},round.files,printing)).printing;
  assert.equal(approved.partialReviews[1].state,'retake');
  const reshot = finish(changeEventGroup(state,'retry',1),full);
  assert.equal(stationPrintView({files:[stationResult(reshot)],printing}).event.outputs[1].partialReview,undefined);
  const locallyApproved = reviewEventOutput(state,1,'accepted');
  assert.equal(stationPrintView({files:[stationResult(locallyApproved)]}).event.outputs[1].partialReview,'accepted');
});

test('group-number search matches whole numbers and accepts normal mobile input variants',() => {
  assert.equal(matchesGroupNumber(17,'１７ 모둠'),true);
  assert.equal(matchesGroupNumber(7,'07'),true);
  assert.equal(matchesGroupNumber(17,'1'),false);
  assert.equal(matchesGroupNumber(17,'17 대기'),false);
  assert.equal(matchesGroupNumber(17,' '),true);
});

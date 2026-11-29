import test from 'node:test';
import assert from 'node:assert/strict';
import {changeEventGroup,eventGroupTotal,eventRound} from '../dist/event-mode.mjs';
import {applyStationAssignment,mergeStationResults,openStationAssignment,
  previewStationTransfer,stationAssignment,stationNumbers,stationPlan,stationResult} from '../dist/event-stations.mjs';

const id = 'abcdef00-2222-4444-8888-111111111111';
const event = {id,title:'운동회',total:20,round:eventRound(id,new Date('2026-11-29T02:00Z'))};
const A = {id:'abcdef01-2222-4444-8888-111111111111',generation:1,name:'A',first:1,last:10};
const B = {id:'abcdef02-2222-4444-8888-111111111111',generation:1,name:'B',first:11,last:20};
const C = {id:'abcdef03-2222-4444-8888-111111111111',generation:1,name:'C',first:17,last:20};
const open = station => openStationAssignment(JSON.parse(JSON.stringify(stationAssignment(event,station,{})))).event;
const complete = state => changeEventGroup(state,'complete',undefined,{captured:4,target:4});

test('offline transfer keeps completed groups from both stations and omits moved rows from an overdue source file',() => {
  const stopped = [1,2,3,4].reduce(state => complete(state),open(A));
  const receiver = complete(open(B));
  const oldA = stationResult(stopped);
  const oldB = stationResult(receiver);
  const preview = previewStationTransfer([A,B],[oldA,oldB],A.id,B.id,event.total);
  assert.deepEqual(preview.complete,[1,2,3,4]);
  assert.deepEqual(preview.moving,[5,6,7,8,9,10]);
  assert.deepEqual(stationPlan(preview.plan,event.total).missing,[]);
  const smaller = preview.plan.find(station => station.id === A.id);
  const larger = preview.plan.find(station => station.id === B.id);
  assert.deepEqual(stationNumbers(smaller),[1,2,3,4]);
  assert.equal(eventGroupTotal(open(larger)),16);

  const overdueA = stationResult(complete(stopped));
  const beforeReceiverUpdate = mergeStationResults([oldA,overdueA,oldB],preview.plan);
  assert.equal(beforeReceiverUpdate.event.groups[4],'waiting');
  assert.equal(beforeReceiverUpdate.event.completed,5);
  assert.equal(beforeReceiverUpdate.sources[1],A.id);
  assert.equal(beforeReceiverUpdate.sources[11],B.id);
  assert.throws(() => applyStationAssignment(complete(stopped),open(smaller)),/완료한 모둠/);

  const revisedB = applyStationAssignment(receiver,open(larger));
  assert.equal(revisedB.current,12);
  assert.deepEqual(revisedB.outputs,receiver.outputs);
  assert.equal(revisedB.completed,1);
  assert.throws(() => applyStationAssignment(revisedB,open(B)),/새로운 배정 파일/);
  const withNewB = mergeStationResults([overdueA,stationResult(revisedB)]);
  assert.equal(withNewB.event.groups[4],'waiting');
  assert.equal(withNewB.event.completed,5);
  assert.deepEqual(withNewB.conflict,[]);
});

test('the latest ownership follows a second transfer and a station may have a sparse or empty scope',() => {
  const left = {...A,last:4};
  const middle = {...B,first:7,last:16};
  const right = {...C,first:5,last:6};
  const a = open(left);
  const preview = previewStationTransfer([left,middle,right],[stationResult(a)],left.id,middle.id,event.total);
  const retired = preview.plan.find(station => station.id === left.id);
  const receiving = preview.plan.find(station => station.id === middle.id);
  assert.equal(eventGroupTotal(open(retired)),0);
  assert.equal(open(retired).current,null);
  assert.deepEqual(stationResult(open(retired)).rows,[]);
  assert.deepEqual(stationNumbers(receiving),[1,2,3,4,7,8,9,10,11,12,13,14,15,16]);
  const revised = applyStationAssignment(open(middle),open(receiving));
  const second = previewStationTransfer(preview.plan,[stationResult(revised)],middle.id,right.id,event.total);
  const latest = second.plan.find(station => station.id === right.id);
  assert.equal(latest.routes.find(route => route.number === 1).step,2);
  const current = complete(open(latest));
  const merged = mergeStationResults([stationResult(complete(a)),stationResult(revised),stationResult(current)]);
  assert.equal(merged.event.groups[0],'done');
  assert.equal(merged.event.fileRoutes[1],2);
  assert.equal(merged.sources[1],right.id);
  assert.equal(merged.event.completed,1);
  assert.deepEqual(merged.conflict,[]);
});

test('station result aggregation keeps approved output versions through transfer',() => {
  const a = complete(open(A));
  a.outputs[1].version = 3;
  const file = stationResult(a);
  const moved = previewStationTransfer([A,B],[file],A.id,B.id,event.total);
  assert.equal(mergeStationResults([file],moved.plan).event.outputs[1].version,3);
});

test('returning a group to its original station does not revive a result from before the transfer',() => {
  const original = open(A);
  const staleA = stationResult(complete(original));
  const initialMove = previewStationTransfer([A,B],[],A.id,B.id,event.total);
  const returned = previewStationTransfer(initialMove.plan,[],B.id,A.id,event.total);
  const currentA = returned.plan.find(station => station.id === A.id);
  assert.equal(currentA.routes.find(route => route.number === 1).step,2);
  assert.equal(mergeStationResults([staleA],returned.plan).event.groups[0],'waiting');
  const later = previewStationTransfer(returned.plan,[staleA],A.id,B.id,event.total);
  assert.ok(later.moving.includes(1));
  assert.equal(mergeStationResults([staleA,stationResult(complete(open(currentA)))],returned.plan).event.groups[0],'done');
});

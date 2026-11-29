import assert from 'node:assert/strict';
import test from 'node:test';
import {changeEventGroup,eventRound} from '../dist/event-mode.mjs';
import {openStationAssignment,stationAssignment,stationResult,updateStationResults} from '../dist/event-stations.mjs';
import {previewStationIntake} from '../dist/station-intake.mjs';

function eventFor(id) {
  return {id,title:'학교 축제',total:4,round:eventRound(id,new Date('2026-11-29T00:00Z'))};
}

const event = eventFor('abcdef12-2222-4444-8888-111111111111');
const other = eventFor('abcdef21-2222-4444-8888-111111111111');
const stations = [
  {id:'aaaabbbb-2222-4444-8888-111111111111',generation:1,name:'A 촬영대',first:1,last:2},
  {id:'bbbbcccc-2222-4444-8888-111111111111',generation:1,name:'B 촬영대',first:3,last:4}
];
const start = (index,round = event) => openStationAssignment(stationAssignment(round,stations[index],{})).event;
const complete = state => changeEventGroup(state,'complete',undefined,{captured:4,target:4});
const input = (name,state,photos) => ({name,data:stationResult(state),photos});
const saved = (...files) => ({...updateStationResults([],files),revision:4,plan:stations});

test('mixed result previews retain a valid file without applying a wrong round or broken file', () => {
  const entries = [
    input('A.json',complete(start(0))),
    {name:'손상.json',error:'JSON을 읽을 수 없어요.'},
    input('지난 회차.json',complete(start(1,other))),
    {name:'배정.json',data:stationAssignment(event,stations[1],{})}
  ];
  const preview = previewStationIntake(entries,[],{activeEvent:{...event,stationPlan:stations}});
  assert.deepEqual(preview.rows.map(row => row.status),['ready','invalid','other','invalid']);
  assert.deepEqual(preview.rows.find(row => row.applicable).changes,[1,2]);
  assert.deepEqual(preview.plan,stations);
  assert.equal(preview.expectedRevision,null);

  const byRound = previewStationIntake(entries,[],{selectedRoundId:other.id});
  assert.equal(byRound.round.id,other.id);
  assert.deepEqual(byRound.rows.map(row => row.status),['other','invalid','ready','invalid']);
});

test('station previews only apply the latest result and permit PNGs from an already applied package', () => {
  const mostRecent = complete(start(0));
  const previous = saved(stationResult(mostRecent));
  const choices = [
    input('old.json',start(0)),
    input('same.json',mostRecent),
    input('package.zip',mostRecent,[{name:'accepted.png'}])
  ];
  const preview = previewStationIntake(choices,[previous],{activeEvent:event});
  assert.equal(preview.expectedRevision,4);
  assert.deepEqual(preview.rows.map(({status,applicable}) => [status,applicable]),
    [['older',false],['same',false],['same',true]]);

  const next = complete(mostRecent);
  const latest = previewStationIntake([...choices,input('next.json',next),input('next-copy.json',next)],[previous]);
  assert.deepEqual(latest.rows.map(row => row.status),['older','older','older','ready','duplicate']);
  assert.deepEqual(latest.rows.at(-2).changes,[2]);
});

test('equal-version conflicting results are withheld without rejecting a different station', () => {
  const a = complete(start(0));
  const aPartial = {...a,outputs:{1:{captured:1,target:4}}};
  const b = complete(start(1));
  const preview = previewStationIntake([input('a1.json',a),input('a2.json',aPartial),input('b.json',b)],[]);
  assert.deepEqual(preview.rows.map(row => row.status),['conflict','conflict','ready']);

  const known = saved(stationResult(a));
  const existing = previewStationIntake([input('a2.json',aPartial),input('b.json',b)],[known]);
  assert.deepEqual(existing.rows.map(row => row.status),['conflict','ready']);
});

test('overlap previews identify affected groups and old JSON remains readable', () => {
  const overlap = openStationAssignment(stationAssignment(event,{...stations[1],first:2},{})).event;
  const previous = saved(stationResult(complete(start(0))));
  const preview = previewStationIntake([input('B.json',complete(overlap))],[previous]);
  assert.deepEqual(preview.rows[0].conflicts,[2]);
  assert.ok(preview.rows[0].applicable);

  const legacy = stationResult(complete(start(0)));
  legacy.version = 1;
  delete legacy.revision;
  const old = previewStationIntake([{name:'V1.json',data:legacy}],[]);
  assert.equal(old.rows[0].status,'ready');
});

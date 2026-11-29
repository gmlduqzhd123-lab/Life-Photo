import {isPartialOutput,PARTIAL_REVIEWS} from './event-status.mjs?v=event-review-queue';

const assignmentKind = 'life-photo-station';
const resultKind = 'life-photo-station-result';
const states = ['waiting','active','held','done'];
const stationId = value => typeof value === 'string' && /^[0-9a-f-]{20,40}$/i.test(value);

export function eventIdentity(event) {
  const {id,title,total,round} = event || {};
  if (typeof id !== 'string' || !/^[0-9a-f-]{20,40}$/i.test(id)
    || typeof title !== 'string' || !title.trim() || title.length > 36
    || !Number.isInteger(total) || total < 1 || total > 99
    || !/^\d{4}-\d{2}-\d{2}$/.test(round?.date) || !/^[A-F0-9]{8}$/.test(round?.code)
    || round.code !== id.replaceAll('-','').slice(0,8).toUpperCase()) {
    throw Error('행사 이름과 회차가 있는 촬영대 파일을 선택해 주세요.');
  }
  return {id,title,total,round:{date:round.date,code:round.code}};
}

export function stationScope(station,total) {
  const {name,first,last} = station || {};
  if (typeof name !== 'string' || !name.trim() || name.length > 24
    || ![first,last].every(Number.isInteger) || first < 1 || last < first || last > total) {
    throw Error('촬영대 이름과 담당 모둠 범위를 확인해 주세요.');
  }
  const scope = {name:name.trim().normalize('NFC'),first,last};
  if (station.id !== undefined) {
    if (!stationId(station.id)
      || !Number.isSafeInteger(station.generation) || station.generation < 1) {
      throw Error('촬영대 배정 식별자를 확인해 주세요.');
    }
    Object.assign(scope,{id:station.id,generation:station.generation});
  }
  if (station.groups !== undefined) {
    if (!scope.id || !Array.isArray(station.groups) || station.groups.length > total
      || new Set(station.groups).size !== station.groups.length
      || station.groups.some(number => !Number.isInteger(number) || number < first || number > last)) {
      throw Error('촬영대 담당 모둠 목록을 확인해 주세요.');
    }
    scope.groups = [...station.groups].sort((a,b) => a - b);
  }
  if (station.routes !== undefined) {
    if (!scope.id || !Array.isArray(station.routes) || station.routes.length > total
      || station.routes.some(route => !Number.isInteger(route?.number) || route.number < 1 || route.number > total
        || !stationId(route.owner) || !Number.isSafeInteger(route.step) || route.step < 1)
      || new Set(station.routes.map(route => route.number)).size !== station.routes.length) {
      throw Error('촬영대 이관 기록을 확인해 주세요.');
    }
    scope.routes = station.routes.map(({number,owner,step}) => ({number,owner,step})).sort((a,b) => a.number - b.number);
  }
  return scope;
}

export function stationNumbers(station) {
  return station.groups || Array.from({length:station.last - station.first + 1},(_,index) => station.first + index);
}

function latestRoutes(stations) {
  const latest = new Map();
  for (const station of stations) for (const {number,owner,step} of station.routes || []) {
    const current = latest.get(number);
    if (!current || current.step < step) latest.set(number,{step,owners:new Set([owner])});
    else if (current.step === step) current.owners.add(owner);
  }
  return latest;
}

function ownsStationRow(station,number,route) {
  return !route || (route.owners.has(station.id) && station.routes?.some(item =>
    item.number === number && item.owner === station.id && item.step === route.step));
}

export function stationPlan(entries,total) {
  if (!Array.isArray(entries) || entries.length > total) throw Error('촬영대 배정 수를 확인해 주세요.');
  const plan = entries.map(entry => stationScope(entry,total));
  const taken = new Map(), names = new Set(), ids = new Set();
  for (const station of plan) {
    const {name,id} = station;
    const normalized = name.toLocaleLowerCase('ko');
    if (names.has(normalized) || !id || ids.has(id)) throw Error('촬영대 이름은 서로 다르게 지정해 주세요.');
    names.add(normalized);
    ids.add(id);
    for (const number of stationNumbers(station)) {
      if (taken.has(number)) throw Error(number + '모둠의 촬영대 배정이 겹쳐요.');
      taken.set(number,id);
    }
  }
  for (const [number,{owners}] of latestRoutes(plan)) {
    if (owners.size !== 1 || !owners.has(taken.get(number))) throw Error(number + '모둠의 이관 배정을 확인해 주세요.');
  }
  const missing = Array.from({length:total},(_,index) => index + 1).filter(number => !taken.has(number));
  return {plan:plan.sort((a,b) => a.first - b.first),missing};
}

export function readPinHash(pinHash) {
  if (pinHash === undefined) return undefined;
  if (typeof pinHash !== 'string' || !/^[a-f0-9]{64}$/.test(pinHash)) throw Error('교사 메뉴 잠금 설정을 확인해 주세요.');
  return pinHash;
}

export function stationAssignment(event,station,settings) {
  const identity = eventIdentity(event);
  if (event.station) throw Error('전체 행사를 운영하는 화면에서 배정 파일을 만들어 주세요.');
  return {kind:assignmentKind,version:2,event:identity,station:stationScope(station,identity.total),settings,
    pinHash:readPinHash(event.pinHash)};
}

export function openStationAssignment(data) {
  if (data?.kind !== assignmentKind || ![1,2].includes(data.version)) throw Error('촬영대 배정 파일을 골라 주세요.');
  const event = eventIdentity(data.event);
  const station = stationScope(data.station,event.total);
  const assigned = new Set(stationNumbers(station));
  const current = stationNumbers(station)[0] ?? null;
  const groups = Array.from({length:event.total},(_,index) => index+1 === current ? 'active'
    : assigned.has(index+1) ? 'waiting' : 'unassigned');
  return {event:{...event,station,groups,completed:0,current,revision:0,
    pinHash:data.version === 2 ? readPinHash(data.pinHash) : undefined},settings:data.settings};
}

export function applyStationAssignment(current,incoming) {
  if (!current.station?.id || current.station.id !== incoming.station?.id
    || !current.round || !sameEventRound(current,incoming)) {
    throw Error('이 기기에서 운영하는 회차와 촬영대의 배정 파일을 선택해 주세요.');
  }
  if (incoming.station.generation <= current.station.generation) throw Error('현재보다 새로운 배정 파일을 선택해 주세요.');
  const assigned = new Set(stationNumbers(incoming.station));
  if (current.groups.some((state,index) => state === 'done' && !assigned.has(index + 1))) {
    throw Error('완료한 모둠이 변경 범위에 있어요. 촬영대 결과를 저장해 운영 담당자에게 전달해 주세요.');
  }
  const groups = current.groups.map((state,index) => assigned.has(index+1)
    ? state === 'unassigned' ? 'waiting' : state : 'unassigned');
  const number = groups.indexOf('active') + 1 || groups.indexOf('waiting') + 1 || null;
  if (number) groups[number-1] = 'active';
  return {...current,station:incoming.station,pinHash:incoming.pinHash,groups,current:number,revision:current.revision + 1,
    reprint:current.reprint?.filter(group => assigned.has(group))};
}

export function stationResult(event) {
  const identity = eventIdentity(event);
  const station = stationScope(event.station,identity.total);
  const rows = [];
  for (const number of stationNumbers(station)) {
    const state = event.groups[number-1];
    const output = event.outputs?.[number];
    const marker = event.replacedAfterBatch?.[number] || 0;
    const prepared = event.printBatches?.some(batch => batch.number > marker && batch.groups.some(group => group.number === number));
    rows.push({number,state,output,printed:!!event.printed?.includes(number),reprint:!!event.reprint?.includes(number),prepared:!!prepared});
  }
  return {kind:resultKind,version:2,event:identity,station,rows,revision:event.revision ?? 0};
}

function readResult(data) {
  if (data?.kind !== resultKind || ![1,2].includes(data.version)) throw Error('촬영대 결과 파일을 골라 주세요.');
  const event = eventIdentity(data.event);
  const station = stationScope(data.station,event.total);
  const revision = data.version === 1 ? -1 : data.revision;
  if (!Number.isSafeInteger(revision) || revision < (data.version === 1 ? -1 : 0)) throw Error('촬영대 결과 버전을 확인해 주세요.');
  const assigned = stationNumbers(station);
  if (!Array.isArray(data.rows) || data.rows.length !== assigned.length) throw Error('촬영대 모둠 범위가 달라요.');
  const rows = data.rows.map((row,index) => {
    const number = assigned[index];
    if (row?.number !== number || !states.includes(row.state)) throw Error('촬영대 결과의 모둠 번호를 확인해 주세요.');
    let output;
    if (row.output) {
      const {captured,target,version,partialReview} = row.output;
      if (row.state !== 'done' || ![2,3,4].includes(target)
        || !Number.isInteger(captured) || captured < 1 || captured > target
        || (version !== undefined && (!Number.isSafeInteger(version) || version < 0))) {
        throw Error('저장한 컷 수를 확인해 주세요.');
      }
      if (partialReview !== undefined && (!isPartialOutput(row.output) || !PARTIAL_REVIEWS.includes(partialReview))) {
        throw Error('일부 저장 검토 기록을 확인해 주세요.');
      }
      output = {captured,target,...(version ? {version} : {}),...(partialReview ? {partialReview} : {})};
    }
    return {number,state:row.state,output,printed:row.printed === true,reprint:row.reprint === true,prepared:row.prepared === true};
  });
  return {kind:resultKind,version:data.version,event,station,rows,...(data.version === 2 ? {revision} : {})};
}

export const stationKey = ({id,name,first,last}) => id || JSON.stringify([name,first,last]);

export function compareStationResultVersion(left,right) {
  return (left.station.generation || 0) - (right.station.generation || 0)
    || (left.revision ?? -1) - (right.revision ?? -1);
}

export function sameEventRound(a,b) {
  return a.id === b.id && a.title === b.title && a.total === b.total
    && a.round.code === b.round.code && a.round.date === b.round.date;
}

export function updateStationResults(previous,files) {
  if (!files.length) throw Error('합칠 촬영대 결과 파일을 선택해 주세요.');
  const incoming = files.map(readResult);
  const {event} = incoming[0];
  if ([...previous,...incoming].some(item => !sameEventRound(item.event,event))) {
    throw Error('같은 행사의 같은 회차 결과만 합칠 수 있어요.');
  }
  const results = new Map(previous.map(item => [stationKey(item.station),item]));
  let updated = 0, ignored = 0;
  for (const item of incoming) {
    const key = stationKey(item.station);
    const saved = results.get(key);
    if (saved) {
      const order = compareStationResultVersion(item,saved);
      const identical = JSON.stringify(saved) === JSON.stringify(item);
      if (order < 0 || identical) { ignored++; continue; }
      if (!order && item.version === 2) throw Error(item.station.name + ' 촬영대에 같은 버전의 다른 결과가 있어요. 사용할 파일을 확인해 주세요.');
    }
    results.set(key,item);
    updated++;
  }
  if (results.size > 99) throw Error('한 회차에 보관할 촬영대가 너무 많아요.');
  return {event,files:[...results.values()],updated,ignored};
}

export function previewStationTransfer(entries,files,sourceId,targetId,total) {
  const {plan} = stationPlan(entries,total);
  const source = plan.find(station => station.id === sourceId);
  const target = plan.find(station => station.id === targetId);
  if (!source || !target || sourceId === targetId) throw Error('서로 다른 촬영대를 선택해 주세요.');
  const snapshot = files.find(file => file.station.id === source.id);
  const previous = latestRoutes(plan);
  const saved = new Set(snapshot?.rows.filter(row => row.state === 'done' && ownsStationRow(snapshot.station,row.number,
    previous.get(row.number))).map(row => row.number));
  const complete = stationNumbers(source).filter(number => saved.has(number));
  const moving = stationNumbers(source).filter(number => !saved.has(number));
  if (!moving.length) return {plan,complete,moving,hasResult:!!snapshot};
  const step = Math.max(0,...Array.from(previous.values(),route => route.step)) + 1;
  const transferring = new Set(moving);
  const routes = moving.map(number => ({number,owner:targetId,step}));
  const updated = plan.map(station => {
    if (station.id !== sourceId && station.id !== targetId) return station;
    const groups = (station.id === sourceId ? complete : [...stationNumbers(station),...moving]).sort((a,b) => a - b);
    return {...station,groups,generation:station.generation + 1,
      first:groups[0] ?? station.first,last:groups.at(-1) ?? station.last,
      routes:[...(station.routes || []).filter(route => !transferring.has(route.number)),...routes]};
  });
  return {plan:stationPlan(updated,total).plan,complete,moving,hasResult:!!snapshot};
}

export function mergeStationResults(files,plan = []) {
  const {event,files:results} = updateStationResults([],files);
  const assigned = Array.from({length:event.total},() => []);
  const routes = latestRoutes([...results.map(result => result.station),...plan]);
  const names = new Map([...results.map(result => result.station),...plan].map(station => [station.id,station.name]));
  for (const {station,rows} of results) for (const row of rows) {
    if (ownsStationRow(station,row.number,routes.get(row.number))) assigned[row.number-1].push({...row,station:station.name,
      source:station.id || 'legacy:' + stationKey(station)});
  }
  const outputs = {}, fileRoutes = {}, printed = [], reprint = [], prepared = [];
  const conflict = [], pending = [], sources = {};
  const groups = assigned.map((entries,index) => {
    const number = index + 1;
    const owners = routes.get(number)?.owners;
    if (entries.length > 1 || owners?.size > 1) {
      conflict.push({number,stations:owners?.size > 1 ? [...owners].map(owner => names.get(owner) || '이전 촬영대')
        : entries.map(entry => entry.station)});
      return 'conflict';
    }
    const entry = entries[0];
    if (entry?.state !== 'done') {
      pending.push(number);
      return entry?.state || 'waiting';
    }
    if (entry.output) outputs[number] = entry.output;
    if (routes.has(number)) fileRoutes[number] = routes.get(number).step;
    sources[number] = entry.source;
    if (entry.reprint) reprint.push(number);
    else if (entry.printed) printed.push(number);
    if (entry.prepared) prepared.push(number);
    return 'done';
  });
  return {event:{...event,groups,outputs,fileRoutes,printed,reprint,prepared,completed:groups.filter(state => state === 'done').length},
    conflict,pending,stationCount:results.length,sources};
}

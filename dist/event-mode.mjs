import {applyPartialReview,isPartialOutput,PARTIAL_REVIEWS} from './event-status.mjs?v=event-review-queue';

export function normalizeEvent(event) {
  if (Array.isArray(event.groups)) return event;
  const groups = Array.from({length:event.total}, (_, index) => index < event.completed ? 'done' : 'waiting');
  const current = groups.indexOf('waiting') + 1 || null;
  if (current) groups[current - 1] = 'active';
  return {...event, groups, current, revision:0};
}

export function eventGroupNumber(event) {
  return event ? event.retry || normalizeEvent(event).current : null;
}

export function eventGroupTotal(event) {
  return event.station ? event.station.groups?.length ?? event.station.last - event.station.first + 1 : event.total;
}

export function canRetryGroup(event,group) {
  return !event.retry && Number.isInteger(group) && event.groups[group - 1] === 'done';
}

export function eventOutputVersion(output) {
  return output?.version ?? 0;
}

export function eventOutputRoute(event,number) {
  const station = event.station;
  return event.fileRoutes?.[number] ?? station?.routes?.find(route => route.number === number && route.owner === station.id)?.step ?? 0;
}

function retryOutputVersion(event) {
  return event.retryVersion ?? Math.max(event.revision,eventOutputVersion(event.outputs?.[event.retry]) + 1);
}

export function changeEventGroup(event, action, group, output) {
  event = normalizeEvent(event);
  const {groups:previous,current,revision,retry} = event;
  if (retry) {
    if (action === 'cancel-retry') return {...event,retry:null,retryVersion:undefined,revision:revision + 1};
    if (action !== 'complete') throw Error('재촬영을 마치거나 취소해 주세요.');
    const previousOutput = event.outputs?.[retry];
    if (!output || !validOutput(output) || output.captured !== output.target
      || (previousOutput && output.target !== previousOutput.target)) throw Error('모든 컷을 채운 뒤 재촬영 결과를 확정해 주세요.');
    const outputs = {...event.outputs,[retry]:{captured:output.captured,target:output.target,version:retryOutputVersion(event)}};
    return {...event,retry:null,retryVersion:undefined,outputs,revision:revision + 1,
      printed:(event.printed || []).filter(number => number !== retry),
      reprint:(event.reprint || []).filter(number => number !== retry),
      replacedAfterBatch:{...event.replacedAfterBatch,[retry]:event.printBatches?.at(-1)?.number || 0}};
  }
  if (action === 'retry') {
    if (!canRetryGroup(event,group)) throw Error('저장을 마친 모둠을 골라 주세요.');
    const retryVersion = Math.max(revision,eventOutputVersion(event.outputs?.[group])) + 1;
    return {...event,retry:group,retryVersion,revision:retryVersion};
  }
  const groups = previous.slice();
  let outputs = event.outputs;
  if (action === 'select') {
    if (!Number.isInteger(group) || !['held','waiting'].includes(groups[group - 1])) {
      throw Error('대기 또는 보류 중인 모둠을 선택해 주세요.');
    }
    if (current) groups[current - 1] = 'waiting';
  } else {
    if (!current || !['complete','hold'].includes(action)) throw Error('진행 중인 모둠을 확인해 주세요.');
    if (action === 'complete' && output) {
      const {captured,target} = output;
      if (!validOutput(output)) throw Error('저장한 컷 수를 확인해 주세요.');
      outputs = {...outputs,[current]:{captured,target}};
    }
    groups[current - 1] = action === 'complete' ? 'done' : 'held';
    group = groups.indexOf('waiting') + 1 || null;
  }
  if (group) groups[group - 1] = 'active';
  return {...event, groups, current:group, completed:groups.filter(state => state === 'done').length, revision:revision + 1,
    ...(outputs ? {outputs} : {})};
}

export function eventPrintLabel(event,number) {
  if (event.reprint?.includes(number)) return '재출력 필요';
  if (event.printed?.includes(number)) return '인쇄 확인';
  if (event.groups[number - 1] !== 'done') return '';
  return event.prepared?.includes(number) || latestPrintBatch(event,number) ? 'PDF 준비' : '출력 대기';
}

export function latestPrintBatch(event,number) {
  const threshold = event.replacedAfterBatch?.[number] || 0;
  return event.printBatches?.findLast(batch => batch.number > threshold && batch.groups.some(group => group.number === number));
}

export function addPrintBatch(event,entries,pages,createdAt) {
  const groups = new Map();
  for (const {number,copies} of entries) {
    if (!Number.isInteger(number) || event.groups[number - 1] !== 'done' || number === event.retry
      || !Number.isInteger(copies) || copies < 1) throw Error('PDF에 담을 모둠을 확인해 주세요.');
    groups.set(number,(groups.get(number) || 0) + copies);
  }
  if (!groups.size || !Number.isInteger(pages) || pages < 1 || !Number.isFinite(Date.parse(createdAt))) {
    throw Error('인쇄 묶음 정보를 확인해 주세요.');
  }
  const previous = event.printBatches || [];
  const batch = {number:(previous.at(-1)?.number || 0) + 1,createdAt,pages,
    groups:[...groups].map(([number,copies]) => ({number,copies}))};
  return {...event,printBatches:[...previous,batch],revision:event.revision + 1};
}

export function confirmEventPrint(event,numbers) {
  const groups = new Set(numbers);
  if (!groups.size || [...groups].some(number => !Number.isInteger(number)
    || event.groups[number - 1] !== 'done' || event.retry === number)) throw Error('저장을 마친 모둠을 선택해 주세요.');
  return {...event,printed:[...new Set([...(event.printed || []),...groups])],
    reprint:(event.reprint || []).filter(number => !groups.has(number)),revision:event.revision + 1};
}

export function reviewEventOutput(event,number,decision) {
  if (!Number.isInteger(number) || event.groups[number - 1] !== 'done' || event.retry === number) {
    throw Error('재촬영을 마친 뒤 일부 저장 기록을 확인해 주세요.');
  }
  const output = applyPartialReview(event.outputs?.[number],decision);
  return {...event,outputs:{...event.outputs,[number]:output},revision:event.revision + 1};
}

export function eventPrintBatchCandidates(event,batchNumber) {
  const batch = event.printBatches?.find(entry => entry.number === batchNumber);
  return (batch?.groups || []).filter(({number}) =>
    event.groups[number - 1] === 'done' && event.retry !== number && eventPrintLabel(event,number) !== '인쇄 확인'
    && latestPrintBatch(event,number)?.number === batchNumber);
}

export function settleEventPrintBatch(event,batchNumber,reprintNumbers) {
  const candidates = eventPrintBatchCandidates(event,batchNumber);
  const exceptions = new Set(reprintNumbers);
  if (!candidates.length || [...exceptions].some(number => !candidates.some(group => group.number === number))) {
    throw Error('이 묶음의 미확인 모둠을 다시 확인해 주세요.');
  }
  const printed = new Set(event.printed), reprint = new Set(event.reprint);
  for (const {number} of candidates) {
    if (exceptions.has(number)) { printed.delete(number); reprint.add(number); }
    else { reprint.delete(number); printed.add(number); }
  }
  return {...event,printed:[...printed],reprint:[...reprint],revision:event.revision + 1};
}

function validOutput({captured,target}) {
  return Number.isInteger(target) && target >= 2 && target <= 4
    && Number.isInteger(captured) && captured >= 1 && captured <= target;
}

export function eventOutputLabel(output) {
  if (!output) return '';
  const {captured,target} = output;
  return (captured < target ? '일부 저장 ' : '전체 저장 ') + captured + '/' + target;
}

export function eventFilenamePart(title) {
  return title.normalize('NFC').replace(/[\p{Cc}<>:"/\\|?*]/gu,' ')
    .trim().replace(/\s+/g,'_').replace(/^\.+|\.+$/g,'') || '상상네컷_행사';
}

export function eventRound(id,date = new Date()) {
  return {
    date:new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(date),
    code:id.replaceAll('-','').slice(0,8).toUpperCase()
  };
}

export function eventFilePrefix(event) {
  return [eventFilenamePart(event.title),event.round?.date,event.round?.code].filter(Boolean).join('_');
}

export function eventFilename(event, variation, extension) {
  const group = eventGroupNumber(event);
  if (!group) return null;
  const route = eventOutputRoute(event,group);
  const version = event.retry ? retryOutputVersion(event) : eventOutputVersion(event.outputs?.[group]);
  return [eventFilePrefix(event),String(group).padStart(2,'0') + '모둠',route ? 'r' + route : '',version ? 'v' + version : '',variation]
    .filter(Boolean).join('_') + '.' + extension;
}

export function archiveEvent(current,report,closedAt) {
  const event = normalizeEvent(current);
  const {id,title,total,completed,groups} = event;
  const outputs = {};
  for (let index = 0; index < groups.length; index++) {
    const number = index + 1;
    const output = event.outputs?.[number];
    if (groups[index] === 'done' && output && validOutput(output)) {
      const version = eventOutputVersion(output);
      const partialReview = isPartialOutput(output) && PARTIAL_REVIEWS.includes(output.partialReview) ? output.partialReview : undefined;
      outputs[number] = {captured:output.captured,target:output.target,...(version ? {version} : {}),
        ...(partialReview ? {partialReview} : {})};
    }
  }
  const round = event.round ? {date:event.round.date,code:event.round.code} : undefined;
  const station = event.station ? {...event.station} : undefined;
  const reprint = (event.reprint || []).filter(number => Number.isInteger(number) && number >= 1 && number <= total);
  const printed = (event.printed || []).filter(number => Number.isInteger(number) && number >= 1 && number <= total);
  const inspection = report ? {skipped:report.skipped,pendingLegacy:report.pendingLegacy || 0,
    rows:groups.map((group,index) => {
      const number = index + 1;
      const checked = report.rows.find(row => row.number === number);
      const files = checked?.files || 0;
      return {number,group,files,duplicates:checked?.duplicates || 0,missing:group === 'done' && !files,
        older:checked?.older || 0,newer:checked?.newer || 0,
        reprint:reprint.includes(number),output:outputs[number],printStatus:eventPrintLabel(event,number)};
    })} : null;
  return {id,title,total,completed,groups:[...groups],round,station,reprint,printed,outputs,closedAt,inspection,
    revision:event.revision,stationPlan:event.stationPlan,printBatches:event.printBatches,replacedAfterBatch:event.replacedAfterBatch};
}

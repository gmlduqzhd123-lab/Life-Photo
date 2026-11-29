import {eventOutputVersion} from './event-mode.mjs?v=event-wrapup';
import {mergeStationResults} from './event-stations.mjs?v=event-wrapup';

const statusNames = ['printed','reprint','waiting'];

export function stationPrintKey(aggregate,number) {
  if (aggregate.event.groups[number - 1] !== 'done') return null;
  const output = aggregate.event.outputs[number];
  return JSON.stringify([aggregate.sources?.[number] || '',aggregate.event.fileRoutes?.[number] || 0,
    output?.captured || 0,output?.target || 0,eventOutputVersion(output)]);
}

export function stationPrintView(round) {
  const merged = mergeStationResults(round.files,round.plan);
  const {event} = merged;
  const {batches = [],decisions = {}} = round.printing || {};
  const printed = new Set(event.printed), reprint = new Set(event.reprint), prepared = new Set(event.prepared);
  const keys = {};
  for (const [index,state] of event.groups.entries()) {
    if (state !== 'done') continue;
    const number = index + 1;
    const key = keys[number] = stationPrintKey(merged,number);
    const decision = decisions[number];
    if (decision?.key === key) {
      printed.delete(number);
      reprint.delete(number);
      if (decision.state === 'printed') printed.add(number);
      if (decision.state === 'reprint') reprint.add(number);
    }
  }
  for (const batch of batches) for (const {number,key} of batch.groups) {
    if (keys[number] === key) prepared.add(number);
  }
  return {...merged,event:{...event,printed:[...printed],reprint:[...reprint],prepared:[...prepared]},keys};
}

export function checkStationPrintGroups(view,groups) {
  const seen = new Set();
  if (!groups.length || groups.some(({number,key}) => {
    if (!view.keys[number] || view.keys[number] !== key || seen.has(number)) return true;
    seen.add(number);
    return false;
  })) throw Error('최신 촬영 결과가 바뀌었어요. 모둠을 다시 확인해 주세요.');
}

export function changeStationPrint(round,operation) {
  const view = stationPrintView(round);
  const printing = round.printing || {};
  if (operation.audit) {
    const {rows,skipped} = operation.audit;
    if (rows.length) checkStationPrintGroups(view,rows);
    return {...printing,audit:{rows,skipped}};
  }
  const {groups,state,pages} = operation;
  checkStationPrintGroups(view,groups);
  if (pages) {
    const batches = printing.batches || [];
    const batch = {number:(batches.at(-1)?.number || 0) + 1,createdAt:new Date().toISOString(),pages,groups};
    return {...printing,batches:[...batches,batch]};
  }
  if (!statusNames.includes(state)) throw Error('인쇄 상태를 확인해 주세요.');
  const decisions = {...printing.decisions};
  for (const {number,key} of groups) decisions[number] = {key,state};
  return {...printing,decisions};
}

export function validateStationPrinting(data,total) {
  if (data === undefined) return undefined;
  const validCount = count => Number.isSafeInteger(count) && count >= 0;
  const validKey = key => typeof key === 'string' && key.length > 0 && key.length <= 300;
  const validNumber = number => Number.isInteger(number) && number >= 1 && number <= total;
  const invalid = () => Error('백업에 담긴 합산 인쇄 이력을 확인해 주세요.');
  if (!data || typeof data !== 'object') throw invalid();
  const decisions = {};
  for (const [number,decision] of Object.entries(data.decisions || {})) {
    if (!validNumber(Number(number)) || !validKey(decision?.key) || !statusNames.includes(decision.state)) throw invalid();
    decisions[Number(number)] = {key:decision.key,state:decision.state};
  }
  function cleanGroups(groups,values) {
    if (!Array.isArray(groups) || groups.length > total) throw invalid();
    const seen = new Set();
    return groups.map(group => {
      const {number,key} = group || {};
      if (!validNumber(number) || !validKey(key) || seen.has(number)) throw invalid();
      seen.add(number);
      return {number,key,...values(group)};
    });
  }
  if (data.batches !== undefined && !Array.isArray(data.batches)) throw invalid();
  const batches = (data.batches || []).map((batch,index) => {
    if (batch?.number !== index + 1 || typeof batch.createdAt !== 'string' || !Number.isFinite(Date.parse(batch.createdAt))
      || !validCount(batch.pages) || batch.pages < 1 || !batch.groups?.length) throw invalid();
    const groups = cleanGroups(batch.groups,({copies}) => {
      if (!validCount(copies) || copies < 1 || copies > 4) throw invalid();
      return {copies};
    });
    return {number:batch.number,pages:batch.pages,createdAt:batch.createdAt,groups};
  });
  let audit;
  if (data.audit) {
    if (!validCount(data.audit.skipped)) throw invalid();
    const rows = cleanGroups(data.audit.rows,({files,duplicates,older,newer}) => {
      if (![files,duplicates,older,newer].every(validCount)) throw invalid();
      return {files,duplicates,older,newer};
    });
    audit = {rows,skipped:data.audit.skipped};
  }
  return {decisions,batches,audit};
}

export function selectStationBatch(numbers,limit) {
  return {groups:numbers.slice(0,limit),remaining:Math.max(0,numbers.length - limit)};
}

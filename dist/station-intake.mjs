import {compareStationResultVersion,eventIdentity,mergeStationResults,sameEventRound,stationKey,updateStationResults} from './event-stations.mjs?v=event-review-queue';

function snapshot(data) {
  return updateStationResults([], [data]).files[0];
}

function latestFirst(a,b) {
  return compareStationResultVersion(b,a);
}

function fingerprint(view,number) {
  const {event} = view;
  return JSON.stringify([
    event.groups[number - 1],event.outputs[number],event.fileRoutes[number],
    event.printed.includes(number),event.reprint.includes(number),event.prepared.includes(number),
    view.sources[number],view.conflict.find(row => row.number === number)?.stations.slice().sort()
  ]);
}

function groupChanges(before,after) {
  return after.event.groups.flatMap((_,index) => {
    const number = index + 1;
    if (!before) return after.event.groups[index] === 'waiting' ? [] : [number];
    return fingerprint(before,number) === fingerprint(after,number) ? [] : [number];
  });
}

function groupPreview(rows,previous) {
  const saved = previous && JSON.stringify(previous);
  const latest = [...rows.map(row => row.result),...(previous ? [previous] : [])].sort(latestFirst)[0];
  const current = rows.filter(row => compareStationResultVersion(row.result,latest) === 0);
  const ambiguous = new Set(current.map(row => JSON.stringify(row.result))).size > 1;
  let chosen = false;
  for (const row of rows) {
    if (compareStationResultVersion(row.result,latest) < 0) {
      row.status = 'older';
      continue;
    }
    const serialized = JSON.stringify(row.result);
    if (saved === serialized) {
      row.status = 'same';
    } else if (ambiguous || (previous?.version === 2 && compareStationResultVersion(row.result,previous) === 0)) {
      row.status = 'conflict';
    } else if (chosen) {
      row.status = 'duplicate';
    } else {
      row.status = 'ready';
      chosen = true;
    }
    row.applicable = row.status === 'ready'
      || ((row.status === 'same' || row.status === 'duplicate') && row.photos.length > 0);
  }
}

export function previewStationIntake(entries,savedRounds,{activeEvent,selectedRoundId} = {}) {
  const savedById = new Map(savedRounds.map(round => [round.event.id,round]));
  const rounds = new Map();
  const rows = entries.map((entry,index) => {
    const {name,photos = []} = entry;
    try {
      if (entry.error) throw Error(entry.error);
      const result = snapshot(entry.data);
      return {index,name,photos,result,status:'other',applicable:false,changes:[],conflicts:[]};
    } catch (error) {
      return {index,name,status:'invalid',error:error.message,applicable:false};
    }
  });

  const active = activeEvent && eventIdentity(activeEvent);
  for (const {result} of rows) {
    if (!result) continue;
    const {event} = result;
    if (!rounds.has(event.id)) rounds.set(event.id,savedById.get(event.id)?.event || event);
  }
  const round = active || rounds.get(selectedRoundId) || rounds.values().next().value;
  const saved = round && savedById.get(round.id);
  const previous = saved?.files || [];
  const plan = active && !activeEvent.station ? activeEvent.stationPlan || [] : saved?.plan || [];
  const sameRound = rows.filter(row => row.result && round && sameEventRound(row.result.event,round));
  const byStation = new Map();
  for (const row of sameRound) {
    const key = stationKey(row.result.station);
    if (!byStation.has(key)) byStation.set(key,[]);
    byStation.get(key).push(row);
  }
  const previousByStation = new Map(previous.map(item => [stationKey(item.station),item]));
  for (const [key,group] of byStation) groupPreview(group,previousByStation.get(key));

  const before = previous.length ? mergeStationResults(previous,plan) : null;
  const applicable = sameRound.filter(row => row.status === 'ready');
  if (applicable.length) {
    const after = mergeStationResults(updateStationResults(previous,applicable.map(row => row.result)).files,plan);
    const newConflicts = new Set(after.conflict.filter(({number}) => !before || fingerprint(before,number) !== fingerprint(after,number))
      .map(({number}) => number));
    for (const row of applicable) {
      const afterOne = mergeStationResults(updateStationResults(previous,[row.result]).files,plan);
      row.changes = groupChanges(before,afterOne);
      row.conflicts = row.result.rows.map(({number}) => number).filter(number => newConflicts.has(number));
    }
  }
  return {rows,round,rounds:[...rounds.values()],expectedRevision:saved ? saved.revision || 0 : null,plan};
}

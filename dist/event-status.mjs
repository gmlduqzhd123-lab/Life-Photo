export const PARTIAL_REVIEWS = ['accepted','retake'];

export function isPartialOutput(output) {
  return !!output && Number.isInteger(output.captured) && Number.isInteger(output.target)
    && output.captured > 0 && output.captured < output.target;
}

export function partialReviewLabel(output) {
  if (!isPartialOutput(output)) return '';
  return {accepted:'일부 결과 확정',retake:'재촬영 표시'}[output.partialReview] || '일부 저장 검토 필요';
}

export function applyPartialReview(output,decision) {
  if (!isPartialOutput(output) || ![...PARTIAL_REVIEWS,'open'].includes(decision)) {
    throw Error('일부 저장한 모둠을 선택해 주세요.');
  }
  const result = {...output};
  if (decision === 'open') delete result.partialReview;
  else result.partialReview = decision;
  return result;
}

export function eventCaptureSummary(event) {
  const summary = {full:0,partial:0,accepted:0,retake:0,remaining:0,unknown:0,conflict:0};
  for (const [index,state] of event.groups.entries()) {
    if (state === 'unassigned') continue;
    const output = event.outputs?.[index + 1];
    if (state === 'conflict') summary.conflict++;
    else if (state !== 'done') summary.remaining++;
    else if (isPartialOutput(output)) {
      summary.partial++;
      if (PARTIAL_REVIEWS.includes(output.partialReview)) summary[output.partialReview]++;
    } else if (output && Number.isInteger(output.captured) && output.captured > 0 && output.captured === output.target) {
      summary.full++;
    } else summary.unknown++;
  }
  return summary;
}

export function eventCaptureSummaryText(event) {
  const {full,partial,accepted,retake,remaining,unknown,conflict} = eventCaptureSummary(event);
  return ['전체 촬영 ' + full + '모둠','일부 저장 ' + partial + '모둠','미촬영 ' + remaining + '모둠',
    accepted ? '일부 결과 확정 ' + accepted + '모둠' : '',
    retake ? '재촬영 표시 ' + retake + '모둠' : '',
    unknown ? '컷 수 미기록 ' + unknown + '모둠' : '',
    conflict ? '번호 중복 ' + conflict + '모둠' : ''].filter(Boolean).join(' · ');
}

export function matchesGroupNumber(number,query) {
  const text = query.normalize('NFKC').trim();
  return !text || (/^\d{1,2}(?:\s*모둠)?$/.test(text) && number === Number(text.match(/^\d+/)[0]));
}

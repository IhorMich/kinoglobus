import {planPolicyRebalance} from '../_shared/editorial-policy-rebalance.mjs';

export async function planPolicy(input){
  const identity={
    today:input.today,
    activeVersion:input.activeVersion,
    draftVersion:input.policy?.version,
    revision:input.revision
  };

  if(
    !/^\d{4}-\d{2}-\d{2}$/.test(identity.today)||
    !Number.isSafeInteger(identity.activeVersion)||
    !Number.isSafeInteger(identity.draftVersion)||
    identity.activeVersion===identity.draftVersion||
    !/^[a-f0-9]{32}$/.test(identity.revision)||
    !['candidates','calendar','history','pins']
      .every(k=>Array.isArray(input[k]))
  ){
    throw Error('INVALID_POLICY_PREVIEW');
  }

  const result={
    ...identity,
    ready:false,
    candidateCounts:{
      movie:input.candidates.filter(x=>x.media==='movie').length,
      tv:input.candidates.filter(x=>x.media==='tv').length
    },
    pins:input.pins.length
  };

  const plans=[];

  try{
    for(const media of ['movie','tv']){
      plans.push(planPolicyRebalance({
        media,
        today:input.today,
        candidates:input.candidates,
        calendar:input.calendar,
        history:input.history,
        pins:input.pins,
        policy:input.policy
      }));
    }
  }catch(error){
    if(
      typeof error.message!=='string'||
      !/^[A-Z_]+(?::\d{4}-\d{2}-\d{2})?$/.test(error.message)
    ){
      throw error;
    }

    result.reason=error.message;
    result.conflictDate=error.date??null;
    result.conflictMedia=error.media??null;
    result.conflictReason=error.reason??null;

    return result;
  }

  const entries=[];
  const changes=[];

  const addDays=(value,n)=>new Date(
    Date.parse(value+'T00:00:00Z')+n*86400000
  ).toISOString().slice(0,10);

  for(const plan of plans){
    if(plan.planned.length!==358)throw Error('INVALID_PLAN_LENGTH');

    const ids=new Set();
    const dates=new Set();

    const existing=new Map(
      input.calendar
        .filter(x=>x.media===plan.media)
        .map(x=>[x.date,x])
    );

    for(const x of plan.planned){
      if(
        x.media!==plan.media||
        !Number.isSafeInteger(x.id)||x.id<=0||
        !['E','D'].includes(x.category)||
        ids.has(x.id)||dates.has(x.date)
      ){
        throw Error('INVALID_PLAN_ENTRY');
      }

      ids.add(x.id);
      dates.add(x.date);

      entries.push({
        media:x.media,
        date:x.date,
        id:x.id,
        category:x.category
      });

      const old=existing.get(x.date);

      if(!old||old.id!==x.id||old.category!==x.category){
        changes.push({
          media:x.media,
          date:x.date,
          previousId:old?.id??null,
          replacementId:x.id,
          previousCategory:old?.category??null,
          category:x.category
        });
      }
    }

    for(let n=8;n<=365;n++){
      if(!dates.has(addDays(input.today,n))){
        throw Error('INCOMPLETE_PLAN_DATES');
      }
    }

    for(const category of ['E','D']){
      if(
        plan.counts[category]!==
        input.policy[plan.media][category].slots
      ){
        throw Error('INVALID_PLAN_QUOTA');
      }
    }
  }

  if(entries.length!==716)throw Error('INVALID_BATCH');

  entries.sort(
    (a,b)=>a.date.localeCompare(b.date)||
      a.media.localeCompare(b.media)
  );

  changes.sort(
    (a,b)=>a.date.localeCompare(b.date)||
      a.media.localeCompare(b.media)
  );

  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(entries)));
  const planDigest=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');

  Object.assign(result,{
    ready:true,
    planDigest,
    entries,
    changes,
    summary:{
      positions:716,
      protectedPositions:16,
      replaced:changes.filter(
        x=>x.previousId!==null&&
          x.previousId!==x.replacementId
      ).length,
      added:changes.filter(
        x=>x.previousId===null
      ).length,
      categoryChanged:changes.filter(
        x=>x.previousId!==null&&
          x.previousCategory!==x.category
      ).length,
      unchanged:716-changes.length,
      movie:plans[0].counts,
      tv:plans[1].counts
    }
  });

  return result;
}

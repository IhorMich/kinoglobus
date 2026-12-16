import {rankCandidates} from './editorial-selection.mjs';

const day=86400000;
export function prioritize({today,scanStart,scanEnd,candidates,calendar,history}) {
    const start=Date.parse(today);
    const offset=row=>(Date.parse(row.date)-start)/day;
    const future=calendar.filter(row=>offset(row)>0 && offset(row)<=365);
    // Keep room for both media's missing days in the existing SQL batch.
    const capacity=Math.max(0,28-(730-future.length));
    const changes=[];
    const updated=calendar.map(row=>({...row}));
    if (!capacity) return {changes,calendar:updated};
    for (const media of ['movie','tv']) {
        const works=new Map(candidates.filter(w=>w.media===media).map(w=>[w.id,w]));
        const rows=updated.filter(r=>r.media===media).sort((a,b)=>a.date.localeCompare(b.date));
        const active=new Set(rows.filter(r=>r.date>=today).map(r=>r.id));
        const last=new Map();
        for (const row of [...history,...rows]) {
            if(row.media===media && row.date<today) {
                last.set(row.id,Math.max(last.get(row.id)??-Infinity,Date.parse(row.date)));
            }
        }
        const fresh=w=>w.release>=scanStart && w.release<=scanEnd && w.release<today && Date.parse(w.release)>=start-7*day;
        const pool=[...works.values()].filter(w=>fresh(w)&&!active.has(w.id));
        if(!pool.length) continue;
        for (const [index,row] of rows.entries()) {
            if(changes.length>=capacity) break;
            const old=works.get(row.id);
            if(row.pinned === true || offset(row)<8 || offset(row)>365 || !old || old.release>=scanStart || Date.parse(old.release)>=start-7*day || old.category!==row.category) continue;
            const available=pool.filter(w=>w.category===row.category && !active.has(w.id) &&
                Date.parse(row.date)-(last.get(w.id)??-Infinity)>=365*day);
            if(!available.length) continue;
            const recent=rows.slice(Math.max(0,index-7),index).map(r=>works.get(r.id)).filter(Boolean);
            const [best]=rankCandidates({media,category:row.category,candidates:available,
                recent,referenceDay:today,scanStart,scanEnd});
            if(!best) continue;
            changes.push({media,date:row.date,id:best.id,category:row.category,previousId:row.id});
            active.add(best.id);
            row.id=best.id;
        }
    }
    return {changes,calendar:updated};
}

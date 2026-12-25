export function problemRows(issues,lines){
  const indices=new Set();
  for(const issue of issues){
    for(const match of issue.matchAll(/строк[а-яё]*\s*№?\s*(\d+)(?:\s*(?:и|,|–|-)\s*№?\s*(\d+))?/gi)){
      for(const n of match.slice(1)) if(n>0 && n<=lines.length) indices.add(Number(n)-1);
    }
  }
  for(let i=1;i<lines.length;i++){
    if(lines[i].text && lines[i-1].text && lines[i].t-lines[i-1].t<.12){
      indices.add(i-1);indices.add(i);
    }
  }
  return [...indices];
}

export function planTiming(lines,changes,duration){
  if(!Array.isArray(changes)) throw Error('Не удалось разобрать ответ ИИ');
  const limit=duration>0?duration:86400;
  const times=lines.map(l=>l.t), seen=new Set(), local=new Set();
  for(const {line,seconds} of changes){
    const i=line-1;
    if(!Number.isInteger(line)||!lines[i]||seen.has(i)||!Number.isFinite(seconds)||seconds<0||seconds>=limit)
      throw Error('ИИ вернул недопустимое время или номер строки');
    seen.add(i);
    if(Math.abs(seconds-times[i])>=.05) times[i]=+seconds.toFixed(3);
  }
  // Redistribute only actual overlaps. Never fill arbitrary instrumental gaps.
  for(let i=1;i<times.length;i++){
    if(times[i]-times[i-1]>=.12 || !lines[i].text || !lines[i-1].text) continue;
    if(times[i]<times[i-1] && (seen.has(i)||seen.has(i-1))) throw Error('ИИ нарушил порядок строк');
    let end=i+1;
    while(end<times.length && times[end]-times[i-1]<.12) end++;
    const right=times[end]??Math.min(limit,times[i-1]+6);
    const gap=(right-times[i-1])/(end-i+1);
    if(gap<.12) continue;
    for(let j=i;j<end;j++){
      times[j]=+(times[i-1]+gap*(j-i+1)).toFixed(3);
      local.add(j);
    }
    i=end-1;
  }
  // Local fallback for reports where the AI is unavailable. Repair a line that
  // stayed at or moved before the previous line, even when the report has no
  // explicit row numbers.
  for(let i=1;i<times.length;i++){
    if(!lines[i].text || !lines[i-1].text || times[i] > times[i-1]) continue;
    let end=i+1;
    while(end<times.length && times[end] <= times[i-1]) end++;
    const right=times[end] ?? Math.min(limit,times[i-1]+6);
    const gap=(right-times[i-1])/(end-i+1);
    if(gap < .05) continue;
    for(let j=i;j<end;j++){
      times[j]=+(times[i-1]+gap*(j-i+1)).toFixed(3);
      local.add(j);
    }
    i=end-1;
  }
  if(times.some((t,i)=>t<0||t>limit||t<times[i-1])) throw Error('Проверьте порядок строк и длительность трека');
  return times.flatMap((t,i)=>Math.round(t*1000)===Math.round(lines[i].t*1000)?[]:
    [{i,from:lines[i].t,to:t,text:lines[i].text,local:local.has(i)}]);
}
export function stamp(seconds){
  const ms=Math.round(seconds*1000);
  return Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
}

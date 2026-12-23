const assert = require('node:assert/strict');
const {openRoom,snapshot}=require('../src/rooms');
const {generateCode:code,validCode,rateLimit,busy}=require('../src/room-channel');
for (let n=0;n<500;n++) assert.match(code(),/^[a-zA-Z0-9]{6}$/);
for (const bad of ['','A7K2Q','A7K2Q90','A-K2Q9','А7K2Q9','A K2Q9']) assert(!validCode(bad));
assert(validCode('A7K2Q9'));
const permit=rateLimit(2);
assert(permit(0) && permit(1) && !permit(2) && permit(60000));
const track={id:'yt:abcdefghijk',source:'yt',title:'Test',path:'private'};
const song={queue:[{source:'local',path:'private'},track],currentId:track.id,playing:true,pos:12};
assert(!JSON.stringify(snapshot(song)).includes('private'));
assert.equal(snapshot(song).index,0);
assert.equal(snapshot({...song,queue:[track,track],index:1}).index,1);
assert.equal(snapshot({...song,currentId:'local:123'}).playing,false);
if (process.argv.includes('--live')) (async()=>{
  const invite=code();
  const connections=[];
  const start=(options)=>{const c=openRoom({notify:()=>{},...options});connections.push(c);return c.ready};
  let updates=[];
  async function waitFor(fn) {
    for(let i=0;i<80;i++){if(fn())return;await new Promise(r=>setTimeout(r,100))}
    throw Error('Timeout waiting for '+fn);
  }
  try {
    const simultaneous=code();
    const race=await Promise.allSettled(['X','Y'].map(name=>start({code:simultaneous,host:true,name})));
    assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
    assert.equal(race.find(r=>r.status==='rejected').reason.message,busy);
    for(const c of connections.splice(0)) c.close();
    console.log('Simultaneous reservation OK');
    await start({code:invite,host:true,name:'A'});
    const host=connections[0];
    await assert.rejects(start({code:invite,host:true,name:'collision'}),err=>err.message===busy);
    const bad = invite.slice(0,-1)+(invite.endsWith('1')?'2':'1');
    await assert.rejects(start({code:bad,host:false,name:'wrong'}),/Неверный код/);
    assert.equal(host.info().members.length,1);
    console.log('Collision and wrong secret rejected');
    assert(host.publish(song));
    const guest=await start({code:invite,host:false,name:'B',notify:m=>updates.push(m)});
    assert.equal(guest.members.length,2);
    assert.equal(host.info().members.length,2);
    assert.equal(guest.state.currentId,track.id);
    assert.equal(connections.at(-1).publish(song),false);
    host.publish({...song,playing:false,pos:42});
    await waitFor(()=>updates.some(s=>s.pos===42 && !s.playing));
    console.log('Join, roster, current track, pause and seek OK');
    connections.at(-1).close();
    await waitFor(()=>host.info().members.length===1);
    console.log('Leave OK');
    await assert.rejects(start({code:(invite.startsWith('ZZ')?'YY':'ZZ')+code().slice(2),host:false,name:'C',timeout:5000}),/Нет ответа/);
    console.log('Unknown room rejected');
  } finally { for(const c of connections)c.close(); }
})().catch(e=>{console.error(e); process.exitCode=1;});

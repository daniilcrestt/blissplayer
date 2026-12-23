const assert = require('node:assert/strict');
const {openRoom,snapshot}=require('../src/rooms');
const code=()=>require('node:crypto').randomBytes(16).toString('base64url');
const track={id:'yt:abcdefghijk',source:'yt',title:'Test',path:'private'};
const song={queue:[{source:'local',path:'private'},track],currentId:track.id,playing:true,pos:12};
assert(!JSON.stringify(snapshot(song)).includes('private'));
assert.equal(snapshot(song).index,0);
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
    await start({code:invite,host:true,name:'A'});
    const host=connections[0];
    assert(host.publish(song));
    const guest=await start({code:invite,host:false,name:'B',notify:m=>updates.push(m)});
    assert.equal(guest.members.length,2);
    assert.equal(host.info().members.length,2);
    assert.equal(guest.state.currentId,track.id);
    host.publish({...song,playing:false,pos:42});
    await waitFor(()=>updates.some(s=>s.pos===42 && !s.playing));
    console.log('Join, roster, current track, pause and seek OK');
    connections[1].close();
    await waitFor(()=>host.info().members.length===1);
    console.log('Leave OK');
    await assert.rejects(start({code:code(),host:false,name:'C',timeout:5000}),/Нет ответа/);
    console.log('Unknown room rejected');
  } finally { for(const c of connections)c.close(); }
})().catch(e=>{console.error(e); process.exitCode=1;});

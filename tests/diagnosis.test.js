'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const D=require('../web/js/diagnosis.js')
const Rally=require('../web/js/rally.js')
const F=require('../web/js/flight.js')
const P=require('../web/js/playbook.js')
const [fh,bh]=D.library

test('time to impact uses incoming bounce, respects slow motion and never uses flight duration',()=>{
  assert.equal(D.metrics(fh).wait,400)
  assert.equal(D.metrics(bh).wait,700)
  assert.equal(D.metrics({...fh,scale:2}).wait,200)
  for(const change of [{scale:0},{arrival:null},{arrival:-1},{arrival:fh.hit.t},{stroke:'发球'},
    {stroke:'截击'},{arrival:fh.hit.t+.1},{hit:{...fh.hit,confirmed:false}},{hit:{...fh.hit,unknown:true}}]){
    assert.equal(D.metrics({...fh,dt:.833,...change}).wait,undefined)
  }
  assert.equal(D.metrics(bh).elbow,undefined)
  assert.equal(D.metrics(fh).forward,undefined)
  assert.ok(Number.isFinite(D.metrics({...fh,view:'侧面向右'}).forward))
})

test('only comparable contacts produce numeric differences',()=>{
  assert.ok(D.assess(fh,fh).rows.every(row=>row.delta===0))
  for(const s of [{...fh,hand:'左手'},{...fh,view:'正面'},{...fh,view:'正面或背面'},bh,
    {...fh,hit:{...fh.hit,confirmed:false}},{...fh,demo:true}]){
    const d=D.assess(s,fh)
    assert.ok(d.note)
    assert.ok(d.rows.every(row=>row.delta===null))
  }
  assert.deepEqual(D.metrics({...fh,demo:true}),{})
  assert.ok(D.assess({...bh,grip:'单手'},bh).rows.every(row=>row.delta===null))
  assert.ok(D.assess({...bh,grip:undefined},bh).note)
  const doubles=D.assess({...fh,widthMode:'双打'},fh)
  assert.equal(doubles.rows.find(row=>row.key==='margin').delta,null)
})

test('the map shows only measured ground displacements and supported references',()=>{
  const mine={...fh,origin:undefined}
  const single=P.compareRoutes(mine,null,'右路',F.single)
  assert.doesNotMatch(single,/NaN|undefined|#ffad67/)
  assert.equal(single.match(/<circle/g).length,1)
  const pair=P.compareRoutes(mine,bh,'深区',F.single)
  assert.match(pair,/#ffad67/)
  assert.equal(pair.match(/<circle/g).length,3)
})

test('different contact heights suppress posture advice and arm-angle deltas',()=>{
  const low={...fh,hit:{...fh.hit,ball:[.8,.6]}}
  const {rows,tips,heightGap}=D.assess(low,fh)
  assert.ok(heightGap)
  assert.equal(rows.find(x=>x.key==='lean').delta,null)
  assert.equal(rows.find(x=>x.key==='elbow').delta,null)
  assert.ok(rows.find(x=>x.key==='height').delta< -40)
  assert.match(tips[0][1],/高度相近/)
  assert.doesNotMatch(tips[0][1],/够球|肘角/)
})

test('missing or ambiguous body does not remove independent landing and timing evidence',()=>{
  for(const frames of [[],[null,{multi:true}]]){
    const d=D.metrics({...fh,frames})
    assert.deepEqual(d,{depth:3.56,margin:1.53,wait:400})
  }
  const d=D.assess({...fh,flight:true,uncertain:true},fh)
  assert.equal(d.mine.depth,undefined)
  assert.equal(d.mine.margin,undefined)
  assert.match(d.tips[2][1],/证据不足/)
})

test('route drills depend on actual depth, direction, target and line margin',()=>{
  const advice=(p,goal)=>D.assess({...fh,flight:true,landing:{...fh.landing,...p}},fh,goal).tips[2][1]
  assert.match(advice({depth:6}),/过网瞄准点/)
  assert.match(advice({depth:6,margin:-.1}),/出界/)
  assert.match(advice({area:'本方半场'}),/本方场地/)
  assert.match(advice({},'左路'),/目标为左路/)
  assert.match(advice({},'右路'),/已落在/)
  assert.match(D.assess({...fh,landing:null},fh).tips[2][1],/近景/)
})

test('incoming bounce requires coherent tracks before and after the bounce near contact',()=>{
  const cal=F.calibration([[.21,.81],[.79,.81],[.64,.26],[.36,.26]],'single')
  const frames=Array.from({length:55},(_,i)=>{
    const t=i/60,d=t-.5,y=t<=.5?.25+.85*t:.675-.3*d+.6*d*d
    return {t,balls:[[.45+.075*t,y,.92,.88]]}
  })
  const hit={t:.9,p:frames.at(-1).balls[0].slice(0,2)}
  const bounce=(frames,start=hit,scale=1)=>Rally.incoming(frames,cal,16/9,start,scale)
  assert.equal(bounce(frames),.5)
  assert.equal(bounce(frames.map(f=>({...f,t:f.t*2})),{...hit,t:1.8},2),1)
  assert.equal(bounce(frames.slice(32)),null)
  assert.equal(bounce(frames.slice(0,30)),null)
  assert.equal(bounce(frames,{...hit,p:[.2,.7]}),null)
  assert.equal(bounce(frames,hit,0),null)
  assert.equal(bounce([]),null)
})

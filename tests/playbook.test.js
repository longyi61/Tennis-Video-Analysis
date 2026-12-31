'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const F=require('../web/js/flight.js')
const P=require('../web/js/playbook.js')
const C=require('../web/js/clips.js')
const Footwork=require('../web/js/footwork.js')

test('Direction is defined by the two endpoints and current court width',()=>{
  const r={origin:[1.6,-2],landing:{x:-3,y:23}}
  assert.equal(P.route(r),'异侧')
  assert.equal(P.route(r,F.doubles),'涉及中路')
  assert.equal(P.route({...r,origin:[-2,0]}),'同侧')
  assert.equal(P.route({...r,origin:null}),'')
})
test('Backcourt share excludes missing, short and out bounces and counts the baseline',()=>{
  const shots=[[2,23.77],[2,F.net+F.service],[5,22],[1,8],[4,25]].map(([x,y])=>({origin:[2,0],landing:{x,y}}))
  shots.push({landing:null},{landing:{x:0,y:22}})
  const {placed,inside,deep,routes}=P.placement(shots)
  assert.deepEqual([placed.length,inside.length,deep.length,routes.length],[6,3,2,5])
  assert.equal(P.placement(shots,F.doubles).deep.length,3)
})
test('Movement ignores jitter, implausible jumps and holes, and respects file time scale',()=>{
  const points=[0,.5,1,1.01,1.51,6,7].map((x,i)=>({x,t:i*.4+(i===6?.4:0),y:0}))
  const record={points,period:.4,total:8}
  const m=P.movement(record,2)
  assert.equal(m.distance,1.5)
  assert.equal(m.seconds,1.6)
  assert.equal(m.speed,6.75)
  assert.equal(P.movement(record,0).speed,null)
  assert.equal(P.movement().distance,null)
  assert.deepEqual(m.zones,[7,0,0])
})
test('Footwork keeps the continuous candidate chain, without making up positions for missing frames',()=>{
  const frames=Array.from({length:10},(_,i)=>({t:i/5,candidates:i===4?[]:[{x:i/10,y:0,score:.85}]}))
  frames[3].candidates.push({x:8,y:10,score:1})
  const path=Footwork.track(frames)
  assert.equal(path.length,9)
  assert.ok(path.every(p=>p.x<=1&&p.t!==.8))
  const frame={width:160,height:90,data:new Uint8Array(160*90*4)}
  assert.deepEqual(Footwork.locate(frame,frame,{image:([x,y])=>[x/20+.5,.9-y/30]}),[])
})
test('Highlight segments clamp to file bounds, preserve chronological order and merge overlaps',()=>{
  assert.deepEqual(C.bounds({t:.1,endT:1.8},2,2),[0,2])
  const input=[[4,5],[1,2],[1.3,3],[2,2.1],[5,7]]
  assert.deepEqual(C.merge(input,8),[[1,3],[4,7]])
  assert.deepEqual(input[1],[1,2])
  for(const r of [[-1,2],[0,9],[1,1.001],[3,1],[NaN,4]])assert.throws(()=>C.merge([r],8,1/30))
})

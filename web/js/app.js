'use strict'
const $=id=>document.getElementById(id)
const T=Tennis, {clamp,nearest}=T
const video=$('video'), dialog=$('dialog'), stage=$('stage'), canvas=$('ink')
const ESC=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
document.querySelectorAll('[data-icon]').forEach(el=>el.outerHTML=icon(el.dataset.icon,el.dataset.size||20))
function stageName(i){
  if(current().unknown)return i===3?'待确认时刻':'参考帧 '+(i+1)
  if(i===3&&!current().confirmed)return '击球候选'
  const names={
    '发球':['准备姿势','抛球蓄力','向上挥拍','击球瞬间','随挥落地','回位准备'],
    '截击':['准备姿势','转肩架拍','迎球','击球瞬间','向前送拍','回位准备']
  }
  return (names[session.stroke]||T.labels)[i]
}
let session=T.sample(), phases=T.phases(session), phase=3, time=3, tab=0, rate=1
let playing=false, loop=false, tick=0, timer=0, lock=false, job, codexBusy=false
let env={token:'',codex:'offline'}, overlay=[true,true,true,false]
const current=()=>session.hits[session.index]
const still=()=>session.demo||session.archive
const onHit=t=>Math.abs(current().t-t)<.45/session.fps
function clock(t){
  const units=Math.round(t*100)
  const two=n=>String(n).padStart(2,'0')
  return two(Math.floor(units/6000))+':'+two(Math.floor(units/100)%60)+'.'+two(units%100)
}
const stamp=t=>session.demo?'第 '+(t+1)+' 帧':clock(t)
const side=()=>session.hand==='右手'?'r':'l'
const imgElement=() => still() ? $('sampleImage') : video
const measure=()=>T.measure(session,phases[3],current().ball)
function toast(str){
  clearTimeout(timer);$('toast').textContent=str;$('toast').hidden=false
  timer=setTimeout(()=>$('toast').hidden=true,3400)
}
async function status(){
  const offline={token:'',codex:'offline'}
  try{
    const response=['localhost','127.0.0.1'].includes(location.hostname)&&await fetch('/api/status')
    env=response.ok?await response.json():offline
  }catch{env=offline}
  const ready=env.codex==='ready'
  const label=(env.token&&env.vision?'本地分析可用':env.token?'本地分析受限':'本地服务未连接')+' · '+(ready?'AI 教练已连接':'AI 教练未连接')
  $('statusDot').className=ready?'ready':''
  $('accountLabel').textContent=label
  $('account').title=label+'（查看 Codex 连接）'
  $('account').setAttribute('aria-label',$('account').title)
}
async function post(path,data,signal){
  const r=await fetch('/api/'+path,{method:'POST',headers:{'X-Swing-Token':env.token},body:data,signal})
  if(!r.ok)throw Error((await r.json().catch(()=>null))?.error||'无法连接本机分析服务，请重新启动网页。')
  return r
}
function button(id,text,kind='primary'){return '<button class="btn '+kind+'" id="'+id+'">'+text+'</button>'}
function modal(title,body,foot='',wide=false,busy=false){
  pause()
  $('flightVideo').pause()
  $('dialogTitle').textContent=title
  $('dialogBody').innerHTML=body+'<div id="error" role="alert" class="error" hidden></div>'
  $('dialogFoot').innerHTML=foot
  dialog.className=wide?'wide':''
  lock=busy;$('close').hidden=busy
  if(!dialog.open)dialog.showModal()
}
function fail(e){
  if(!dialog.open){toast(e.message);return}
  $('error').hidden=false;$('error').textContent=e.message
}
$('close').onclick=()=>dialog.close()
dialog.oncancel=e=>{if(lock)e.preventDefault()}
dialog.onclick=e=>{
  if(e.target!==dialog||lock)return
  const b=dialog.getBoundingClientRect()
  if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)dialog.close()
}
function fit(W,H,w,h){
  const k=Math.min(W/w,H/h)
  return [(W-w*k)/2,(H-h*k)/2,w*k,h*k]
}
function draw(ctx,W,H,f,ball,markOnly=false){
  const [x,y,w,h]=fit(W,H,session.width,session.height), k=clamp(w/850,.65,1.6)
  const xy=p=>[x+w*p[0],y+h*p[1]]
  const dot=(a,r,fill,stroke,b=1.5)=>{
    ctx.beginPath();ctx.arc(...a,r*k,0,2*Math.PI)
    if(fill){ctx.fillStyle=fill;ctx.fill()}
    if(stroke){ctx.lineWidth=k*b;ctx.strokeStyle=stroke;ctx.stroke()}
  }
  const line=(a,b,color,width=2)=>{
    ctx.beginPath();ctx.lineWidth=k*width;ctx.strokeStyle=color;ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke()
  }
  const tag=(str,a,light=false)=>{
    ctx.font='600 '+Math.max(11,14*k)+'px -apple-system, Arial, sans-serif'
    const tw=ctx.measureText(str).width+19*k,th=28*k
    const tx=clamp(a[0]-tw/2,3,W-tw-3),ty=clamp(a[1]-th/2,3,H-th-3)
    ctx.fillStyle=light?'#c3fc54':'rgba(12,23,21,.82)'
    ctx.beginPath();ctx.roundRect(tx,ty,tw,th,6*k);ctx.fill()
    ctx.fillStyle=light?'#1b2c0a':'white';ctx.textBaseline='middle'
    ctx.fillText(str,tx+9.5*k,ty+th*.51)
  }
  const p=f?.p||{},lime='#c2ff49'
  ctx.save();ctx.lineCap='round';ctx.lineJoin='round'
  if(!markOnly&&overlay[3]){
    const points=session.frames.filter(r=>r.t<=f.t&&r.t>=f.t-(session.demo?5:.6))
    ctx.setLineDash([4*k,5*k])
    let prev
    for(const frame of points){
      const wr=frame.p[side()+'Wrist']
      if(wr&&prev)line(xy(prev),xy(wr),'#57effa',2.8)
      prev=wr
    }
    ctx.setLineDash([])
  }
  if(overlay[0]&&!markOnly){
    const joints=T.joints.map(n=>p[n]&&xy(p[n]))
    for(const [a,b] of T.links)if(joints[a]&&joints[b]){
      line(joints[a],joints[b],'#0d1d1d40',4.4);line(joints[a],joints[b],lime,2.7)
    }
    for(const a of joints.slice(1))if(a){
      dot(a,6.3,'#0b262a44');dot(a,4.6,lime,'white',1.9)
    }
  }
  if(overlay[2]&&!markOnly){
    const m=T.measure(session,f),wr=p[side()+'Elbow']
    const leg=p.lKnee?'l':'r',knee=p[leg+'Knee'], kneeAngle=leg==='l'?m.left:m.right
    function angleLabel(pt,n,dx,dy){
      if(!pt||n===null)return
      const a=xy(pt), b=[a[0]+dx*k,a[1]+dy*k]
      ctx.setLineDash([3*k,3*k]);line(a,b,'#ffffffda',1.3);ctx.setLineDash([])
      tag(n+'°',b)
    }
    angleLabel(wr,m.elbow,35,-44)
    angleLabel(knee,kneeAngle,53,8)
  }
  if(ball&&(overlay[1]||markOnly)){
    const b=xy(ball)
    dot(b,23,'#ceff4115',lime,1.8);dot(b,17,null,'#ffffffe5',1.2)
    if(markOnly){dot(b,2.8,'#ff4c20','white')}
    else{
      const dx=(b[0]>.82*W?-1:1)*k,dy=(b[1]<Math.max(.24*H,58+60*k)?1:-1)*k
      const a=[b[0]+49*dx,b[1]+57*dy]
      line([b[0]+15*dx,b[1]+18*dy],a,lime,1.6)
      line(a,[a[0]+22*dx,a[1]],lime,1.6)
      tag(current().confirmed?'击球点':'候选球心',[a[0]+49*dx,a[1]],true)
    }
  }
  ctx.restore()
}
function paint(){
  const w=stage.clientWidth,h=stage.clientHeight
  if(!w||!h)return
  const ratio=window.devicePixelRatio||1
  if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){
    canvas.width=w*ratio;canvas.height=h*ratio
  }
  const ctx=canvas.getContext('2d')
  ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h)
  const fi=nearest(session.frameTimes,time)
  const selected=phases[phase]
  const frame=still()||Math.abs(selected.t-time)<.0001?selected:session.frames[fi]
  draw(ctx,w,h,frame,onHit(time)?current().ball:null)
}
function refresh(){
  const progress=still()?phase/5:time/session.duration
  $('progress').style.width=100*progress+'%'
  $('seek').value=still()?phase:time
  $('time').innerHTML=still()?('0'+(phase+1)+' <span>/ 06 帧</span>'):clock(time)+' <span>/ '+clock(session.duration)+'</span>'
  $('phaseLabel').textContent=!still()&&Math.abs(time-phases[phase].t)>.26?'视频回放':stageName(phase)
  document.querySelectorAll('.phase').forEach((el,i)=>el.classList.toggle('active',phase===i))
  paint()
}
function go(t,i=null){
  if(still()){
    phase=i??nearest(phases.map(f=>f.t),t);time=phases[phase].t
    $('sampleImage').src=session.thumbs[phase]
  }else{
    const j=nearest(session.times,t)
    time=session.times[j]
    phase=i??(onHit(time)?3:nearest(phases.map(f=>f.t),time))
    video.currentTime=Math.min(session.duration-.00001,time+.00001)
  }
  refresh()
  if(tab===0)panel()
}
function pause(){
  playing=false;clearTimeout(tick);video.pause()
  $('play').innerHTML=icon('Play');$('play').setAttribute('aria-label','播放')
}
function slide(){
  tick=setTimeout(()=>{
    if(!playing)return
    if(phase===5&&!loop){pause();return}
    const j=(phase+1)%6;go(phases[j].t,j);slide()
  },850/rate)
}
function toggle(){
  if(playing){pause();return}
  playing=true;$('play').innerHTML=icon('Pause');$('play').setAttribute('aria-label','暂停')
  if(still()){if(phase===5)go(phases[0].t,0);slide()}
  else{
    if(time>=session.times.at(-1))go(0)
    video.playbackRate=rate
    video.play().catch(()=>{pause();toast('无法播放，请尝试其他视频格式。')})
  }
}
function frameTime(t){
  if(playing&&!still()){
    time=t
    phase=onHit(t)?3:nearest(phases.map(f=>f.t),time)
    refresh()
  }
}
function listen(){
  if(video.requestVideoFrameCallback) video.requestVideoFrameCallback((_,meta)=>{frameTime(meta.mediaTime);listen()})
  else video.ontimeupdate=()=>frameTime(video.currentTime)
}
listen()
video.onended=()=>{pause();go(session.times.at(-1))}
function step(d){
  pause()
  if(still()){const i=clamp(phase+d,0,5);go(phases[i].t,i)}
  else go(session.times[clamp(nearest(session.times,time)+d,0,session.times.length-1)])
}
$('prev').onclick=()=>step(-1);$('next').onclick=()=>step(1);$('play').onclick=toggle
$('seek').oninput=e=>{
  pause()
  if(still()){const i=Math.round(+e.target.value);go(phases[i].t,i)}
  else go(+e.target.value)
}
stage.onclick=e=>{if(!e.target.closest('button,.popup'))toggle()}
$('loop').onclick=()=>{loop=!loop;video.loop=loop;$('loop').classList.toggle('on',loop);$('loop').setAttribute('aria-pressed',loop)}
function popup(id,items,active,change){
  const menu=$(id)
  menu.innerHTML=items.map((label,i)=>'<button>'+label+(active(i)?icon('Check',16):'')+'</button>').join('')
  Array.from(menu.children).forEach((el,i)=>el.onclick=()=>{change(i);menu.hidden=true})
  menu.hidden=!menu.hidden
}
$('speed').onclick=()=>{
  const speeds=[.25,.5,.75,1,1.5,2]
  popup('speedMenu',speeds.map(n=>n+'×'),i=>speeds[i]===rate,i=>{
    rate=speeds[i];$('speed').textContent=rate+'×';video.playbackRate=rate
  })
}
$('layers').onclick=()=>popup('layerMenu',['身体骨架','击球点','关节角度','手腕轨迹'],i=>overlay[i],i=>{overlay[i]=!overlay[i];paint()})
document.addEventListener('click',e=>{
  if(!e.target.closest('#layers,#layerMenu'))$('layerMenu').hidden=true
  if(!e.target.closest('#speed,#speedMenu'))$('speedMenu').hidden=true
})
$('large').onclick=async()=>{
  const deck=$('deck')
  if(document.fullscreenElement)return document.exitFullscreen()
  if(deck.classList.contains('full'))deck.classList.remove('full')
  else try{await deck.requestFullscreen()}catch{deck.classList.add('full')}
}
document.addEventListener('keydown',e=>{
  if(!$('courtPage').hidden||dialog.open||e.target.matches('input,select,textarea'))return
  if(e.key==='Escape'){$('deck').classList.remove('full');$('layerMenu').hidden=true;$('speedMenu').hidden=true}
  if(e.code==='Space'){e.preventDefault();toggle()}
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1)}
})
function render(){
  $('toast').hidden=true
  session.frameTimes=session.frames.map(f=>f.t)
  const demo=session.demo
  $('title').textContent=session.stroke+(['正手','反手','其他'].includes(session.stroke)?'击球':'')+'分析'
  $('sample').hidden=!(demo||session.archive)
  $('sample').textContent=demo?'示例':'已保存'
  $('meta').textContent=session.hand+'持拍 · '+(session.view.startsWith('侧面')?'侧面':session.view)
  $('sampleImage').hidden=!still();video.hidden=!!still()
  stage.classList.toggle('portrait',session.height>session.width)
  $('seek').max=still()?5:session.duration
  $('markers').innerHTML=still()?'':session.hits.map(h=>'<i style="left:'+100*h.t/session.duration+'%"></i>').join('')
  $('hits').hidden=session.hits.length<2
  $('hits').innerHTML='挥拍 '+(session.index+1)+' / '+session.hits.length+icon('ChevronDown',14)
  $('phases').innerHTML=phases.map((frame,i)=>'<button class="phase"><span class="thumb"><img alt="" src="'+session.thumbs[i]+'">'+
    (demo?'':'<time>'+clock(frame.t)+'</time>')+'</span><span class="phaseName"><b>0'+(i+1)+'</b>'+stageName(i)+'</span></button>').join('')
  Array.from($('phases').children).forEach((b,i)=>b.onclick=()=>{pause();go(phases[i].t,i)})
  $('notice').textContent=demo?'示例为 AI 生成的六张分解图，角度按图中标注计算。上传视频后可逐帧回放。':
    session.archive?'已保存六张关键帧和分析结果，原视频未保存。':
    [session.name,session.manual?'每秒 30 步预览':session.fps.toFixed(1)+' fps',session.manual?'手动模式':session.frames.filter(f=>f.multi).length>.1*session.frames.length?'检测到多人，请核对分析对象':current().unknown?'未定位到挥拍':current().stages?'已标记阶段':'阶段按挥拍时刻估算',current().confirmed?'已校准':'触球时刻待确认'].join('  ·  ')
  $('save').hidden=!!still()
  $('calibrate').hidden=!!session.archive
  $('setPhase').hidden=!!still()||!!current().unknown
  $('config').disabled=!!still()
  $('config').lastElementChild.hidden=!!still()
  go(current().t,3)
  if(tab!==0)panel()
}
const heading=(title,content)=>'<section><h3>'+title+'</h3><p>'+content+'</p></section>'
const line=(name,text)=>'<div class="line"><span>'+name+'</span><b>'+text+'</b></div>'
function insights(){
  const m=measure(),hit=current(),other=session.hand==='右手'?'left':'right'
  const leg=m[other]!==null?other:other==='left'?'right':'left', knee=m[leg],legName=leg==='left'?'左膝':'右膝'
  const prep=T.measure(session,phases[1]), wrist=side()+'Wrist'
  const rise=phases[3].p[wrist]&&phases[4].p[wrist]?(phases[3].p[wrist][1]-phases[4].p[wrist][1])*100:null
  const change=prep[leg]==null||knee==null?null:knee-prep[leg]
  const timing=session.demo?'图示击球帧':hit.confirmed?'已确认的击球帧':'待确认的挥拍帧'
  const legDesc=change==null?'观察膝关节屈伸':Math.abs(change)<=3?'与引拍时接近':'比引拍时'+(change>0?'伸展 ':'弯曲 ')+Math.abs(change)+'°'
  const direction=!hit.ball?'尚未标记球心':m.offset==null?'需侧面视角和清晰肩髋':Math.abs(m.offset)<.1?'接近髋部中线':m.offset>0?'位于身体前方':'位于身体后方'
  const advice=session.stroke==='发球'?'先练抛球，让球从伸展的持拍臂上方落下。对照击球帧，检查是否需要侧身追球。':
    session.stroke==='截击'?'缩短向后引拍，用小步调整距离。把拍头保持在手腕上方，观察触球后拍面是否稳定。':
    m.offset!=null&&m.offset<.12?'用慢速喂球提前完成转肩。逐帧对照球心与髋部，检查能否在身前从容触球。':
    m.ratio!=null&&m.ratio>1?'练习提早移动或退后半步。比较不同位置的触球高度，观察手臂能否自然向前伸展。':
    m.ratio!=null&&m.ratio<0?'用小步靠近落点并屈膝降低身体。对比两次低球回放，观察躯干能否保持稳定。':
    '请同伴定点喂 5 个球。提前转肩，用调整步留出挥拍空间，比较每次触球时球心相对髋部的位置。'
  const metrics=[
    ['Arm','持拍臂肘角',m.elbow,m.elbow>=155?'手臂接近伸直':m.elbow>=120?'手臂自然弯曲':'肘部弯曲较多',
      '取持拍侧肩、肘、腕三点，在肘部测量夹角。接近 180° 表示手臂在画面内接近伸直。',
      '慢速挥拍，观察触球前后肘部是否顺畅伸展。正手可以屈臂或直臂，避免刻意锁肘。'],
    ['Lean','躯干倾角',m.lean,m.lean<10?'躯干接近直立':m.lean<25?'躯干有一定倾斜':'躯干倾斜明显',
      '肩部中点与髋部中点的连线相对画面竖直线的夹角。相机倾斜会改变测量结果。',
      '回看引拍到随挥时的头部位置，用小步调整距离，减少临时伸腰够球。'],
    ['Knee',legName+'夹角',knee,legDesc,
      '取同侧髋、膝、踝三点，在膝部测量夹角。'+['left','right'].map((x,i)=>['左','右'][i]+'膝 '+(m[x]==null?'不可见':m[x]+'°')).join('，')+'。',
      '比较引拍和挥拍时的屈伸变化，再看随挥后能否平稳迈出下一步。仅凭膝角无法确定重心和发力。'],
    ['Height',hit.confirmed?'击球高度':'候选球高度',m.height,direction,
      '用画面内髋部中点到肩部中点的垂直高度作参照。'+(m.ratio==null?'标记球心后可以计算相对高度。':'本帧球心高度约为该高度的 '+Math.round(m.ratio*100)+'%，髋部为 0%，肩部为 100%。'),
      advice]
  ]
  const tips=[
    ['调整击球空间',advice],
    ['观察下肢支撑',change===null?'对照引拍与击球画面，观察双脚是否稳定。下次把髋、膝、脚踝都拍进画面。':
      legName+'在'+timing+'的夹角为 '+knee+'°，'+legDesc+'。慢速重复这一动作，检查随挥后能否顺势回位。'],
    ['检查随挥',rise===null?'让手腕和拍头全程入镜，比较触球前后的挥拍方向。':
      '随挥帧中，持拍腕相对'+timing+(Math.abs(rise)<2?'高度接近。':(rise>0?'上移':'下移')+'了约 '+Math.abs(Math.round(rise))+'% 的画面高度。')+'用慢放检查手臂和躯干是否连贯。']
  ]
  if(hit.unknown){
    tips.splice(0,tips.length,
      ['确认挥拍时刻','当前只找到了画面变化，无法确认挥拍。请用逐帧按钮找到拍面最接近球的画面。'],
      ['补充关键点','选择「校准击球点」，标出球心及缺失的关节。看不清球时可以只确认时间。'],
      ['重新拍摄','保持画面稳定，让一名球员的身体、球拍和网球同时入镜。'])
  }
  return {metrics,tips,direction,timing}
}
function panel(){
  const m=measure(),h=current(),{metrics,tips,direction,timing}=insights()
  const j=phase
  const otherFrame=j!==3&&Math.abs(time-phases[j].t)<.0001
  const frameTag=otherFrame?stageName(j)+' · '+stamp(phases[j].t):timing
  if(otherFrame){
    const a=T.measure(session,phases[j])
    const description=(n,v)=>v==null||n==null?'本帧二维投影角':Math.abs(v-n)<2?'与击球参考帧接近':'比击球参考帧'+(v>n?'大 ':'小 ')+Math.abs(v-n)+'°'
    const names=['持拍臂肘角','躯干倾角','左膝夹角','右膝夹角']
    names.forEach((name,i)=>{
      const n=a.angles[name]
      metrics[i]=[i<2?metrics[i][0]:'Knee',name,n,description(m.angles[name],n),
        i<2?metrics[i][4]:'取髋、膝、踝三个关节的画面投影测量夹角。',i<2?metrics[i][5]:metrics[2][5]]
    })
  }
  $('tabs').querySelectorAll('button').forEach((b,i)=>{b.classList.toggle('active',tab===i);b.setAttribute('aria-pressed',tab===i)})
  const out=$('result')
  if(tab===0){
    out.innerHTML=metrics.map(([symbol,label,v,desc],i)=>'<button class="metric"><span class="badge">'+icon(symbol,24)+'</span><span class="metricCopy"><strong>'+label+'</strong><small>'+
      (v==null?(i===3&&!otherFrame&&!h.ball?'点击标记球心':'关节点不清晰'):desc)+'</small></span><span class="metricValue '+(i===3&&!otherFrame?'word':'')+'">'+
      (v==null?'—':i===3&&!otherFrame?v:v+'°')+'</span>'+icon('ChevronRight',16,'chev')+'</button>').join('')
    Array.from(out.children).forEach((el,i)=>el.onclick=()=>{
      if(i===3&&!otherFrame){tab=1;panel();return}
      const [,name,v,desc,how,why]=metrics[i]
      modal(name,'<div class="detail"><img src="'+session.thumbs[otherFrame?j:3]+'" alt="分析帧">'+heading(frameTag+' · '+(v==null?'无法测量':v+'°'),(v==null?'关节被遮挡或超出画面。':desc+'。')+how)+heading('练习建议',why)+'</div>',
        session.archive||otherFrame?'':button('adjust','校准时刻和关节'))
      if($('adjust'))$('adjust').onclick=()=>{go(h.t,3);calibrate()}
    })
  }else if(tab===1){
    out.innerHTML='<div class="copyarea">'+line(h.confirmed?'击球时刻':'参考时刻',stamp(h.t))+
      line('球心高度',m.height??'待测量')+line('相对髋部的位置',m.offset==null?'—':(Math.abs(m.offset)<.1?'髋部附近':m.offset>0?'身前 ':'身后 ')+
        (Math.abs(m.offset)<.1?'':Math.abs(m.offset).toFixed(2)+' 倍躯干长'))+
      '<p>'+(!h.confirmed?(h.unknown?'未识别到可靠的挥拍。':h.ball?'根据持拍腕移动和附近的黄绿色物体选取。':'根据持拍腕的移动速度选取。')+'请逐帧确认触球时间，点选球心。':
      !h.ball?'已确认时刻，尚未标记球心。':m.offset==null?'身前距离需在侧面视角下标记球心，并确保双肩和髋部清晰可见。':
      '球心'+direction+'。以画面中肩髋中点的间距作参照，结果受拍摄角度影响。')+'</p>'+
      (!session.archive?button('repoint',icon('Crosshair',17)+'校准击球点','light'):'')+'</div>'
    if($('repoint'))$('repoint').onclick=()=>{go(h.t,3);calibrate()}
  }else{
    out.innerHTML='<div class="copyarea">'+tips.map(([title,p])=>heading(title,p)).join('')+'</div>'
  }
  $('coachTitle').textContent=h.ai?'AI 教练复盘':'AI 教练'
  $('coachText').textContent=h.ai?'查看 Codex 分析结果':session.demo?'使用 Codex 深入分析动作':'用我的 Codex 分析这次挥拍'
}
$('tabs').onclick=e=>{if(e.target.dataset.tab){tab=+e.target.dataset.tab;panel()}}
function settings(file=null,full=!$('courtPage').hidden){
  const select=(id,title,options,val)=>'<label class="field">'+title+'<select id="'+id+'">'+options.map(o=>'<option '+(o===val?'selected':'')+'>'+o+'</option>').join('')+'</select></label>'
  modal(file?'分析新视频':'分析设置',
    '<div class="filebox">'+icon('FileVideo',20)+ESC(file?.name||session.name)+'<small>'+
    (file?(file.size/1048576).toFixed(1)+' MB · 选择与拍摄机位相符的分析方式。':'更改设置后会重新查找挥拍候选，当前标记和 AI 结果将重置。')+'</small></div>'+
    (file?'<div class="modeChoice"><button id="modeStroke">近景动作</button><button id="modeFlight">后场球路</button></div>':'')+
    '<div id="strokeFields">'+select('stroke','击球类型',['正手','反手','发球','截击','其他'],session.stroke)+select('hand','持拍手',['右手','左手'],session.hand)+
    select('view','拍摄视角及击球方向',['侧面向右','侧面向左','背面','正面','其他视角',...(!file&&session.view==='正面或背面'?['正面或背面']:[])],file?'其他视角':session.view)+'</div>'+
    '<div id="flightFields" hidden>'+select('courtKind','球场标定',['自动识别场线','双打场地四角','单打场地四角','发球区四个外角'],'自动识别场线')+
    select('courtWidth','落点参照',['单打','双打'],'单打')+
    select('captureRate','视频文件的时间倍率',['原速','慢动作 2 倍','慢动作 4 倍','慢动作 8 倍','时长不确定，仅看落点'],'原速')+
    '<p id="flightQuality" class="note" role="status" hidden></p>'+
    '<p class="muted">自动分析近场击球，生成球速统计、战术图和跑动热图，可按球剪辑。请固定机位，拍全两条底线、单打边线和近场球员双脚。最长 30 分钟，最大 2 GB。</p></div>'+
    '<div class="note">'+icon('ShieldCheck',18)+(env.token?'视频仅在本机临时处理。使用 Codex 前会另行确认。':'当前为手动模式。双击项目内的「启动网球分析.command」可启用本机姿态识别和 Codex。')+'</div>',
    button('back','取消','light')+button('analyze',file?'开始分析':'重新分析'))
  function setMode(court){
    full=court
    $('flightFields').hidden=!court;$('strokeFields').hidden=court
    $('modeFlight')?.classList.toggle('selected',court)
    if(file)$('analyze').textContent=court?'分析整段视频':'开始分析'
    $('modeStroke')?.classList.toggle('selected',!court)
  }
  if(file){
    setMode(full)
    checkFlightSize(file,$('flightQuality'))
    $('modeFlight').onclick=()=>setMode(true)
    $('modeStroke').onclick=()=>setMode(false)
  }
  $('back').onclick=()=>dialog.close()
  $('analyze').onclick=()=>{
    if(full&&file){
      if(!env.token){fail(Error('请双击「启动网球分析.command」，从本机网页打开全场球路。'));return}
      upload(file,{flight:true,kind:['auto','doubles','single','service'][$('courtKind').selectedIndex],widthMode:$('courtWidth').value,scale:[1,2,4,8,0][$('captureRate').selectedIndex]})
      return
    }
    const cfg={stroke:$('stroke').value,hand:$('hand').value,view:$('view').value}
    if(file)upload(file,cfg)
    else{const updated={...session,...cfg};T.detect(updated);switchHit(updated.index,updated)}
  }
}
$('config').onclick=()=>settings()
function showSample(){
  pause()
  if(session.url)URL.revokeObjectURL(session.url)
  Court.leave();session=T.sample();phases=T.phases(session);tab=0;render()
}
$('home').onclick=()=>{
  if(still()){showSample();return}
  modal('返回示例','<p class="bodyCopy">当前视频会从页面移除。需要以后查看时，请先保存分析记录。</p>',button('keep','继续复盘','light')+button('reset','返回示例'))
  $('keep').onclick=()=>dialog.close();$('reset').onclick=()=>{dialog.close();showSample()}
}
$('work').onclick=()=>{Court.leave();tab=0;panel();window.scrollTo({top:0,behavior:'smooth'})}
$('guide').onclick=()=>!$('courtPage').hidden?Court.guide():modal('拍摄指南','<div class="detail">'+
  heading('01　机位与方向','手机固定在身体侧面，镜头与腰部大致齐平。让镜头保持水平，记录球员往画面左侧还是右侧击球。')+
  heading('02　完整入镜','横屏拍摄，尽量只保留一位球员。引拍、触球和随挥时都要看得到脚、持拍手、拍头和球。')+
  heading('03　清晰度与时长','尽量在光线充足的场地使用 60 fps 或更高帧率。建议每段 5–15 秒，支持 2 分钟、500 MB 以内的 MP4、MOV 和 WebM。')+
  heading('04　确认触球点','先用左右方向键逐帧找到球与拍面最接近的画面，点击「校准击球点」标记球心。两帧之间也可能发生触球。')+
  '<p class="muted">近景仅显示画面投影。需要球速和落点时，请固定机位拍摄全场并选择「后场球路」。</p></div>',button('pickNow',icon('Upload',17)+'选择视频'))
$('guide').addEventListener('click',()=>{if($('pickNow'))$('pickNow').onclick=()=>{dialog.close();$('upload').click()}})
status()
render()
new ResizeObserver(paint).observe(stage)

function choose(file){
  if(!file||lock&&dialog.open)return
  if(!file.size||(!file.type.startsWith('video/')&&!/\.(mp4|mov|webm|m4v|avi)$/i.test(file.name))){
    toast('请选择有效的网球视频。');return
  }
  if(file.size>2**31){toast('请选择 2 GB 以内的视频。');return}
  settings(file)
}
$('upload').onclick=()=>{$('file').value='';$('file').click()}
$('file').onchange=e=>choose(e.target.files[0])
window.ondragover=e=>{
  if(!e.dataTransfer.types.includes('Files'))return
  e.preventDefault();if(!dialog.open)$('drop').hidden=false
}
window.ondragleave=e=>{if(!e.relatedTarget)$('drop').hidden=true}
window.ondrop=e=>{e.preventDefault();$('drop').hidden=true;if(!dialog.open)choose(e.dataTransfer.files[0])}
function progress(label,value){
  $('progressText').textContent=label
  $('bar').style.width=clamp(Math.round(value*100),1,100)+'%'
}
function waitFor(el,event,signal){
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(error,15000)
    function release(){
      clearTimeout(timeout)
      el.removeEventListener(event,done);el.removeEventListener('error',error)
      signal?.removeEventListener('abort',abort)
    }
    function error(){release();reject(Error('浏览器无法解码该片段，请尝试 H.264 编码的 MP4。'))}
    function abort(){release();reject(new DOMException('取消','AbortError'))}
    function done(){release();resolve()}
    el.addEventListener(event,done);el.addEventListener('error',error)
    if(signal?.aborted)abort()
    else signal?.addEventListener('abort',abort,{once:true})
  })
}
async function checkFlightSize(file,note){
  const url=URL.createObjectURL(file),v=document.createElement('video')
  try{
    v.preload='metadata'
    const ready=waitFor(v,'loadedmetadata')
    v.src=url
    await ready
    const w=v.videoWidth,h=v.videoHeight
    if(!w||!h||!note.isConnected||Math.min(w,h)>=900)return
    note.textContent=w+'×'+h+' · '+(w<320||h<180?'分辨率不足以自动标场，手动标场也可能漏检。':'快速击球容易漏检。')+'建议使用 1080p、60 fps 原片。'
    note.hidden=false
  }catch{
    // The local conversion path can still handle a browser-unsupported codec.
  }finally{
    v.removeAttribute('src');v.load();URL.revokeObjectURL(url)
  }
}
async function reader(url,signal){
  const v=document.createElement('video')
  v.muted=true;v.playsInline=true;v.preload='auto'
  const loaded=waitFor(v,'loadeddata',signal)
  v.src=url
  await loaded
  if(!v.videoWidth||!v.videoHeight||!Number.isFinite(v.duration))throw Error('无法读取视频尺寸或时长。')
  return v
}
async function seek(v,t,signal){
  const target=Math.min(v.duration-.00001,t+.00001)
  if(Math.abs(v.currentTime-target)<.00002&&v.readyState>=2&&!v.seeking)return
  const loaded=waitFor(v,'seeked',signal)
  v.currentTime=target;await loaded
}
function imageData(v,n=1100){
  const c=document.createElement('canvas')
  const r=Math.min(1,n/Math.max(v.videoWidth,v.videoHeight))
  c.width=Math.round(v.videoWidth*r);c.height=Math.round(v.videoHeight*r)
  c.getContext('2d').drawImage(v,0,0,c.width,c.height)
  return c.toDataURL('image/jpeg',.87)
}
async function exact(v,signal){
  const c=document.createElement('canvas')
  c.width=c.height=512
  const ctx=c.getContext('2d')
  const [, ,w,h]=fit(512,512,v.videoWidth||v.width,v.videoHeight||v.height)
  ctx.fillRect(0,0,512,512)
  ctx.drawImage(v,(512-w)/2,(512-h)/2,w,h)
  const data=ctx.getImageData(0,0,512,512).data
  for(let i=0;i<data.length;i+=4){
    const r=data[i];data[i]=data[i+2];data[i+2]=r
  }
  return T.parse(await (await post('pose',data,signal)).json(),[w/512,h/512])
}
async function scan(s,file,signal){
  const r=await post(s.flight?'flight':'scan',file,signal)
  const stream=r.body.getReader(),decoder=new TextDecoder()
  let rest='',meta,done=false
  for(;;){
    const chunk=await stream.read()
    if(chunk.done)break
    const parts=(rest+decoder.decode(chunk.value,{stream:true})).split('\n')
    rest=parts.pop()
    for(const str of parts){
      if(!str)continue
      const raw=JSON.parse(str)
      if(raw.error)throw Error(raw.error)
      if(raw.done){done=true;continue}
      if(!meta){
        meta=raw;s.fps=meta.fps;s.step=meta.step;s.streamDuration=meta.duration;s.times=raw.times.filter(t=>t<s.duration)
        if(s.flight)s.soundCues=(raw.soundCues||[]).filter(t=>Number.isFinite(t)&&t>=0&&t<s.duration)
        continue
      }
      if(raw.t>=s.duration)continue
      s.frames.push(s.flight?raw:T.parse(raw,meta.scale,s.frames.at(-1)))
      progress((s.flight?'逐帧寻找网球 · ':'识别身体关节和网球 · ')+s.frames.length+' / '+meta.target+' 帧',.06+.83*s.frames.length/meta.target)
    }
  }
  if(!done||!s.frames.length||!s.times.length)throw Error('未能完成视频读取，请重新分析。')
}
async function manualScan(s,v,signal){
  s.manual=true;s.fps=30
  s.times=Array.from({length:Math.ceil(30*s.duration)},(_,i)=>i/30)
  const c=document.createElement('canvas');c.width=80;c.height=48
  const ctx=c.getContext('2d',{willReadFrequently:true})
  let last
  const count=clamp(Math.round(s.duration*8),2,100)
  for(let i=0;i<count;i++){
    const t=s.times[Math.round((s.times.length-1)*i/(count-1))]
    await seek(v,t,signal);ctx.drawImage(v,0,0,80,48)
    const d=ctx.getImageData(0,0,80,48).data
    let motion=0
    if(last)for(let j=1;j<d.length;j+=4)motion+=Math.abs(last[j]-d[j])
    last=d;s.frames.push({p:{},t,balls:[],motion:motion/(80*48)})
    progress('查找画面变化 · 手动模式',.85*i/count)
  }
}
async function preparePhases(s,v,signal){
  const selected=T.phases(s), thumbs=[]
  for(let i=0;i<6;i++){
    if(signal?.aborted)throw new DOMException('取消','AbortError')
    progress('提取动作关键帧 · '+(i+1)+' / 6',.9+i*.016)
    await seek(v,selected[i].t,signal)
    thumbs.push(imageData(v))
    if(!s.manual){
      const fresh=await exact(v,signal)
      selected[i].p=fresh.p
    }
  }
  if(s.hits[s.index].custom)selected[3].p=s.hits[s.index].custom
  s.thumbs=thumbs
  return selected
}
function pending(title,msg){
  job=new AbortController()
  modal(title,'<p class="bodyCopy" id="progressText">'+msg+'</p><div class="trackBar"><div id="bar"></div></div><p class="muted">本机处理，结束后自动清理临时副本。</p>',button('cancelJob','取消','light'),false,true)
  $('cancelJob').onclick=()=>{job.abort();dialog.close()}
  return job.signal
}
async function upload(file,cfg){
  if(!cfg.flight&&file.size>500*1024*1024){toast('近景分析支持 500 MB 以内的视频。');return}
  const signal=pending('正在分析视频','正在读取视频…')
  let url=URL.createObjectURL(file),v
  try{
    try{v=await reader(url,signal)}
    catch(e){
      if(signal.aborted||!env.token)throw e
      progress('浏览器不支持原编码，正在本机转换播放格式…',.04)
      const converted=await post(cfg.flight?'flight-convert':'convert',file,signal)
      file=Object.assign(await converted.blob(),{name:file.name})
      URL.revokeObjectURL(url);url=URL.createObjectURL(file)
      v=await reader(url,signal)
    }
    if(v.duration>(cfg.flight?1800.01:120.01)||v.duration<.05)throw Error(cfg.flight?'请选择时长在 0.05 秒到 30 分钟之间的视频。':'请选择时长在 0.05 秒到 2 分钟之间的视频。')
    const s={...cfg,name:file.name,url,duration:v.duration,width:v.videoWidth,height:v.videoHeight,frames:[]}
    progress('提取视频时间轴…',.05)
    if(cfg.flight&&!env.token)throw Error('全场球路需要本机服务。')
    if(env.token)await scan(s,file,signal)
    else await manualScan(s,v,signal)
    if(cfg.flight){
      s.clip=file
      if(cfg.kind==='auto')await Court.analyse(s,v,signal)
      if(signal.aborted)return
      Court.open(s)
      url=null;dialog.close();return
    }
    T.detect(s)
    const slices=await preparePhases(s,v,signal)
    if(signal.aborted)return
    if(session.url)URL.revokeObjectURL(session.url)
    Court.leave();session=s;phases=slices;video.src=url;url=null;tab=0
    render();dialog.close()
    if(s.manual)toast('手动模式按每秒 30 步预览，请校准时间和关节。')
    else if(current().unknown)toast('未找到可靠的挥拍时刻，请逐帧校准。')
    else toast('找到 '+s.hits.length+' 个挥拍候选，请核对击球点。')
  }catch(e){
    if(!signal.aborted)modal('未能完成分析','<p class="bodyCopy">'+ESC(e.message)+'</p>',button('retryUpload','重新选择视频'))
    if($('retryUpload'))$('retryUpload').onclick=()=>{dialog.close();$('upload').click()}
  }finally{if(url)URL.revokeObjectURL(url)}
}
async function switchHit(index,source=session){
  const signal=pending('更新分析','读取相邻视频帧…')
  const next={...source,index}
  try{
    const v=await reader(next.url,signal)
    const slices=await preparePhases(next,v,signal)
    if(signal.aborted)return
    session=next;phases=slices;render();dialog.close()
  }catch(e){if(!signal.aborted){dialog.close();toast(e.message)}}
}
$('hits').onclick=()=>{
  modal('选择挥拍片段',session.hits.map((h,i)=>'<div class="historyItem"><button data-id="'+i+'">'+icon(i===session.index?'CircleCheck':'CirclePlay')+'第 '+(i+1)+' 次 · '+clock(h.t)+'　'+(h.confirmed?'已确认':h.ball?'有候选球心':'待确认')+'</button></div>').join(''))
  document.querySelectorAll('[data-id]').forEach(el=>el.onclick=()=>switchHit(+el.dataset.id))
}
function modifyHit(h){
  const hits=session.hits.slice()
  hits[session.index]=h
  const unique=hits.filter(other=>other===h||Math.abs(other.t-h.t)>.5/session.fps).sort((a,b)=>a.t-b.t)
  return {s:{...session,hits:unique},index:unique.indexOf(h)}
}
async function calibrate(){
  const demo=session.demo
  if(session.archive)return
  const h=current()
  let t=demo?h.t:session.times[nearest(session.times,time)]
  let ball=onHit(t)?h.ball:null,p=onHit(t)?{...phases[3].p}:{}
  let v,seq=0,ready=false
  const keys=['ball',...T.joints.slice(1)]
  const names=['网球中心','右肩','右肘','右腕','左肩','左肘','左腕','右髋','右膝','右踝','左髋','左膝','左踝']
  modal('校准击球点','<div id="markView"><canvas id="mark"></canvas></div>'+
    (demo?'':'<input aria-label="查找触球帧" id="calRange" type="range" disabled min="0" max="'+(session.times.length-1)+'" step="1"><div class="row cal-row"><button id="calPrev" disabled>← 上一帧</button><span id="calTime"></span><button id="calNext" disabled>下一帧 →</button></div>')+
    '<label class="field">标记位置<select id="joint">'+names.map((n,i)=>'<option value="'+keys[i]+'">'+n+'</option>').join('')+'</select></label>'+
    '<p class="muted" id="markInfo"></p>',button('unset','清除当前点','light')+button('confirmMark','确认并更新'),true)
  const c=$('mark'),ctx=c.getContext('2d')
  const ratio=Math.min(1100/session.width,740/session.height)
  c.width=Math.round(ratio*session.width);c.height=Math.round(ratio*session.height)
  function redraw(){
    ctx.drawImage(v,0,0,c.width,c.height)
    const key=$('joint').value
    draw(ctx,c.width,c.height,{p,t},ball,true)
    if(key!=='ball'){
      for(const [a,b] of Object.entries(p)){
        ctx.beginPath();ctx.arc(b[0]*c.width,b[1]*c.height,a===key?10:5,0,2*Math.PI)
        ctx.fillStyle=a===key?'#ff7243':'#c1ff45';ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=2;ctx.stroke()
      }
    }
    $('markInfo').textContent=(key==='ball'?(ball?'已标出球心。':'暂未标记球心，可只确认时间。'):'按球员自身左右标记。')+'点击画面设置'+names[keys.indexOf(key)]+'。'+(demo?'示例仅可修正位置。':'切换帧会重置本次标记。')
  }
  async function update(value){
    const id=++seq
    ready=false;$('confirmMark').disabled=true
    t=clamp(value,0,session.times.at(-1))
    if(!demo){
      $('calRange').value=nearest(session.times,t)
      $('calTime').textContent=clock(t)+' · 第 '+(nearest(session.times,t)+1)+' 帧'
      $('calPrev').disabled=t===0;$('calNext').disabled=t===session.times.at(-1)
      try{await seek(v,t)}catch(e){if(id===seq)fail(e);return}
      if(id!==seq||!$('mark'))return
      ball=onHit(t)?h.ball:null;p=onHit(t)?{...phases[3].p}:{}
      if(!onHit(t)&&!session.manual){
        try{
          const fresh=await exact(v)
          if(id!==seq||!$('mark'))return
          p=fresh.p
        }catch{}
      }
    }
    if(id!==seq||!$('mark'))return
    ready=true;$('confirmMark').disabled=false;redraw()
  }
  $('confirmMark').disabled=true
  try{
    if(demo){v=new Image();v.src=session.thumbs[3];await v.decode()}
    else v=await reader(session.url)
  }catch(e){fail(e);return}
  if($('mark')!==c)return
  if(!demo){
    $('calRange').disabled=false
    $('calRange').oninput=e=>update(session.times[+e.target.value])
    $('calPrev').onclick=()=>update(session.times[Math.max(0,nearest(session.times,t)-1)])
    $('calNext').onclick=()=>update(session.times[Math.min(session.times.length-1,nearest(session.times,t)+1)])
  }
  $('joint').onchange=()=>{if(ready)redraw()}
  function set(pt){
    if(!ready)return
    const key=$('joint').value
    if(key==='ball')ball=pt
    else if(pt)p[key]=pt
    else delete p[key]
    redraw()
  }
  c.onclick=e=>{
    const b=c.getBoundingClientRect(),[x,y,w,h]=fit(b.width,b.height,c.width,c.height)
    const a=(e.clientX-b.left-x)/w,d=(e.clientY-b.top-y)/h
    if(a>=0&&a<=1&&d>=0&&d<=1)set([a,d])
  }
  $('unset').onclick=()=>set(null)
  $('confirmMark').onclick=()=>{
    const updated={t,ball,confirmed:true,custom:p,stages:onHit(t)?h.stages:null}
    if(demo){session.hits[0]=updated;phases[3].p=p;dialog.close();render();return}
    const {s,index}=modifyHit(updated)
    switchHit(index,s)
  }
  update(t)
}
$('calibrate').onclick=calibrate

const stateText={
  ready:'已连接本机登录的 ChatGPT 账号',
  missing:'未找到本机 Codex CLI',
  account:'请使用已登录 ChatGPT 的本机 Codex',
  'signed-out':'Codex 未登录。上传视频、分析动作和查看球路无需登录，使用 AI 教练时再登录即可。',
  version:'当前 Codex 版本缺少本工具所需的运行选项',
  offline:'未连接本机服务。请双击项目内的「启动网球分析.command」'
}
async function account(){
  modal('本地分析与 AI 教练','<div class="box row">'+icon('Codex',25)+'<b id="connectionState">'+$('accountLabel').textContent+'</b></div>'+
    '<p id="connectionDetail" class="bodyCopy">'+stateText[env.codex]+'</p>'+
    '<div class="detail">'+heading('个人账号','使用这台电脑上已登录的 Codex CLI，无需在网页填写密钥。请在自己的电脑及账号下使用。')+
    heading('发送范围','每次先预览当前挥拍的关键帧、击球设置和测量值。确认后由本机 Codex 发送至 OpenAI 处理，会使用你的账号额度。完整视频和音频不会作为附件提交。')+
    heading('如何使用','上传视频，逐帧校准触球时刻，再选择「AI 教练」。你可以针对击球点、步法或随挥获取建议。')+'</div>',
    button('checkAccount','刷新状态','light')+button('ask',!$('courtPage').hidden?'球路复盘':session.demo?'上传视频':'AI 教练'))
  const state=$('connectionState')
  const detail=$('connectionDetail')
  $('checkAccount').onclick=account
  $('ask').onclick=()=>{dialog.close();if(!$('courtPage').hidden)Court.coach();else if(session.demo)$('upload').click();else coach()}
  await status()
  state.textContent=$('accountLabel').textContent
  detail.textContent=stateText[env.codex]
}
$('account').onclick=account
function photoGrid(items){
  return '<div class="photos">'+items.map(({src,time})=>'<div><img src="'+src+'" alt="关键帧"><small>'+stamp(time)+'</small></div>').join('')+'</div>'
}
function showAI(){
  modal('AI 教练复盘','<div class="box row">'+icon('Codex',22)+'Codex · '+ESC(current().focus)+' · '+stamp(current().t)+'</div><p class="aiText" id="answer"></p>'+
    '<p class="note">基于选定的静态画面。请结合原视频核对时机和球拍位置。</p>',
    button('reportFromAI','导出报告','light')+button('again','重新分析'))
  $('answer').textContent=current().ai
  $('reportFromAI').onclick=report
  $('again').onclick=()=>coach(true)
}
async function coach(retry=false){
  if(current().ai&&!retry){showAI();return}
  if(session.demo){
    modal('用我的 Codex 分析','<div class="detail">'+heading('先上传一段真实训练视频','当前为六张 AI 示意图。上传视频后，网页会提取挥拍前后的关键帧，供你的 Codex 分析。')+
      heading('你来决定何时发送','本地分析和校准不会调用 Codex。你可以先预览图片和测量数据，再确认是否发送。')+
      '<p class="muted">'+stateText[env.codex]+'</p></div>',button('settingsAI','查看连接','light')+button('aiPick',icon('Upload',18)+'上传视频'))
    $('settingsAI').onclick=account
    $('aiPick').onclick=()=>{dialog.close();$('upload').click()}
    return
  }
  if(codexBusy)return
  const s=session,hit=current(),m=measure()
  modal('用我的 Codex 分析','<p class="bodyCopy" id="preparing">正在准备关键帧…</p>')
  const promptPage=$('preparing')
  const items=phases.map((f,i)=>({src:s.thumbs[i],time:f.t}))
  try{
    await status()
    if(!s.archive){
      const v=await reader(s.url),j=nearest(s.times,hit.t)
      for(const idx of [j-1,j+1]){
        if(idx<0||idx>=s.times.length)continue
        const t=s.times[idx]
        await seek(v,t);items.push({src:imageData(v),time:t})
      }
    }
  }catch(e){fail(e);return}
  if(!dialog.open||$('preparing')!==promptPage)return
  const unique=items.sort((a,b)=>a.time-b.time).filter((x,i,a)=>!i||x.time!==a[i-1].time)
  const angles=Object.entries(m.angles).filter(([,v])=>v!=null).map(([k,v])=>k+' '+v+'°')
  const known=env.codex==='ready'
  const description=[s.stroke,s.hand+'持拍',s.view,(hit.confirmed?'已确认 ':'候选 ')+clock(hit.t),...angles,
    hit.ball?'球心坐标 '+hit.ball.map(n=>n.toFixed(4)).join(' / '):'未标球心'].join(' · ')
  modal('用我的 Codex 分析',photoGrid(unique)+
    '<div class="bodyCopy">'+description+'</div><label class="field">分析重点<select id="focus">'+
    ['综合动作','击球时机与空间','步法与平衡','引拍与随挥'].map(n=>'<option>'+n+'</option>').join('')+'</select></label>'+
    (!hit.confirmed?'<div class="note warning">'+icon('CircleAlert',17)+'尚未确认触球时刻，建议先校准。</div>':'')+
    '<div class="note">'+icon('ShieldCheck',18)+'<span>确认后将通过你的本机 Codex 向 OpenAI 发送以上 '+unique.length+' 张画面、时间和测量数据，消耗个人账号额度。图片可能包含人脸或场地信息。不会附上原视频、文件名和音频。</span></div>'+
    (known?'':'<p class="note warning">'+stateText[env.codex]+'</p>'),
    (!hit.confirmed&&!s.archive?button('beforeAI','先校准','light'):'')+
    (known?button('sendAI',icon('Codex',19)+'确认发送并分析'):button('conn','连接说明')),true)
  if($('conn'))$('conn').onclick=account
  if($('beforeAI'))$('beforeAI').onclick=()=>{go(hit.t,3);calibrate()}
  if(!known)return
  $('sendAI').onclick=async()=>{
    if(codexBusy)return
    const focus=$('focus').value
    const payload={confirm:true,focus,hand:s.hand,stroke:s.stroke,view:s.view,hit:hit.t,
      confirmed:!!hit.confirmed,ball:hit.ball,angles:m.angles,
      frames:unique.map(f=>({time:f.time,jpeg:f.src.split(',')[1]}))}
    codexBusy=true
    modal('Codex 正在分析','<p class="bodyCopy">已提交 '+unique.length+' 张关键帧。等待个人 Codex 返回建议，最长约 3 分钟。</p><div class="loading"></div>', '', false,true)
    try{
      const data=await (await post('codex',JSON.stringify(payload))).json()
      if(!data.message)throw Error('没有收到分析内容。')
      hit.ai=data.message;hit.focus=focus
      panel();showAI()
    }catch(e){
      modal('Codex 分析未完成','<p class="bodyCopy">'+ESC(e.message)+'</p>',button('conn','查看连接','light')+button('previewAgain','返回预览'))
      $('conn').onclick=account;$('previewAgain').onclick=()=>coach(true)
    }finally{codexBusy=false}
  }
}
$('coach').onclick=()=>coach()
function record(){
  return {archive:true,created:Date.now(),name:session.name,stroke:session.stroke,hand:session.hand,
    view:session.view,width:session.width,height:session.height,frames:phases,thumbs:session.thumbs,
    times:phases.map(p=>p.t),hits:[current()],index:0,duration:session.duration,fps:session.fps}
}
function database(action,mode='readonly'){
  return new Promise((resolve,reject)=>{
    // Keep heavy trajectory data and any optional video out of the history list.
    const req=indexedDB.open('SwingLab',2)
    req.onupgradeneeded=()=>{
      for(const name of ['reviews','flights']){
        if(!req.result.objectStoreNames.contains(name))req.result.createObjectStore(name,{keyPath:'created'})
      }
    }
    req.onerror=()=>reject(Error('无法打开本机记录，请检查浏览器存储权限。'))
    req.onblocked=()=>toast('请关闭本机网页的其他旧标签页以更新分析记录。')
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction(['reviews','flights'],mode)
      db.onversionchange=()=>db.close()
      tx.onabort=tx.onerror=()=>{db.close();reject(Error('无法读写本机记录，请检查浏览器的存储权限及可用空间。'))}
      try{
        const cmd=action(tx.objectStore('reviews'),tx.objectStore('flights'))
        tx.oncomplete=()=>{db.close();resolve(cmd.result)}
      }catch(e){tx.abort();db.close();reject(e)}
    }
  })
}
$('save').onclick=async()=>{
  try{await database(store=>store.put(record()),'readwrite');toast('已在本浏览器保存六张关键帧和复盘结果。')}
  catch(e){toast(e.message)}
}
async function historyList(){
  let arr
  try{arr=(await database(store=>store.getAll())).reverse()}catch(e){toast(e.message);return}
  modal('分析记录','<div class="muted">仅保存在当前浏览器。清除本站数据会同时删除记录及所选的视频副本。</div>'+
    (arr.length?arr.map((item,i)=>{
      const title=item.flight?'全场球路 · '+item.count+' 拍 · '+(item.replay?'含视频':'含击球图'):item.stroke+' · '+clock(item.hits[0].t)
      return '<div class="historyItem"><button data-record="'+i+'"><img alt="" src="'+ESC(item.flight?item.cover:item.thumbs[3])+'"><span>'+ESC(item.name)+'<small>'+
        ESC(title)+' · '+new Date(item.created).toLocaleString('zh-CN')+'</small></span></button><button data-del="'+i+'" aria-label="删除该记录">'+icon('Trash2',18)+'</button></div>'
    }).join(''):
      '<div class="box" style="margin-top:20px">暂无记录。分析后可保存近景动作或整段球路。</div>'),
      button('archiveSample','查看示例','light')+button('archiveUpload','上传视频'))
  async function openRecord(next){
    if(next.flight){
      const control=$('archiveUpload')
      try{
        const saved=await database((_,details)=>details.get(next.created))
        if(!saved)throw Error('本机没有找到该段球路数据。')
        if(!dialog.open||control!==$('archiveUpload'))return
        Court.restore(saved)
        dialog.close()
      }catch(e){fail(e)}
      return
    }
    const show=()=>{
      dialog.close()
      if(session.url)URL.revokeObjectURL(session.url)
      Court.leave();session=next;phases=T.phases(session);tab=0;render()
    }
    if(still())return show()
    modal('切换记录','<p class="bodyCopy">当前视频将从页面移除，是否先保存本次复盘？</p>',button('leave','直接切换','light')+button('saveAndLeave','保存并切换'))
    $('leave').onclick=show
    $('saveAndLeave').onclick=async()=>{try{await database(store=>store.put(record()),'readwrite');show()}catch(e){fail(e)}}
  }
  $('archiveSample').onclick=()=>openRecord(T.sample())
  $('archiveUpload').onclick=()=>{dialog.close();$('upload').click()}
  document.querySelectorAll('[data-record]').forEach(b=>b.onclick=()=>openRecord(arr[+b.dataset.record]))
  document.querySelectorAll('[data-del]').forEach(b=>b.onclick=()=>{
    const item=arr[+b.dataset.del]
    modal('删除记录','<p class="bodyCopy">删除「'+ESC(item.name)+'」的本机分析记录'+(item.replay?'和视频副本':'')+'？原文件不受影响。</p>',
      button('no','取消','light')+button('yes','删除'))
    $('no').onclick=historyList
    $('yes').onclick=async()=>{try{await database((store,details)=>{
      if(item.flight)details.delete(item.created)
      return store.delete(item.created)
    },'readwrite');historyList()}catch(e){fail(e)}}
  })
}
$('history').onclick=historyList
function report(){
  const {tips,metrics,timing,direction}=insights(),h=current(),m=measure()
  const content=[
    'SwingLab | '+$('title').textContent+(session.demo?'（分解图示例）':''),
    session.name+' · '+session.hand+'持拍 · '+session.view,
    timing+' · '+stamp(h.t)+(h.ball?' · 球心位置（自左、自上）'+h.ball.map(n=>(100*n).toFixed(1)+'%').join(' / '):' · 球心未标记'),
    '', '击球帧测量',
    ...Object.entries(m.angles).map(([k,v])=>k+'  '+(v==null?'无法测量':v+'°')),
    (h.confirmed?'击球高度':'候选球高度')+'  '+(m.height??'无法测量'),
    '相对髋部的位置  '+direction+(m.offset!=null?' · '+Math.abs(m.offset).toFixed(2)+' 倍躯干长':''),
    '', session.demo?'动作分解示例':h.stages?'动作分解（含手动标记）':'动作分解（阶段估计）',
    ...phases.map((f,i)=>{
      const n=T.measure(session,f)
      return stamp(f.t)+'  '+stageName(i)+'  '+Object.entries(n.angles).map(([k,v])=>k+' '+(v==null?'—':v+'°')).join(' · ')
    }),
    '', '训练建议',...tips.map(([title,copy])=>title+'　'+copy),
    ...(h.ai?['','Codex 复盘 · '+h.focus,h.ai]:[]),
    '', '测量来自单机位的画面投影，受视角、遮挡和帧率影响。'+(session.demo?'示例为 AI 分解图，不是真实录像。':'')
  ].join('\n')
  modal('导出分析报告','<div id="paper"><h2>SwingLab · '+$('title').textContent+'</h2>'+
    photoGrid(phases.map((f,i)=>({src:session.thumbs[i],time:f.t})))+
    '<p class="aiText" id="reportText"></p></div>',button('download',icon('Download',17)+'下载文本','light')+
      button('print','打印 / 保存 PDF'),true)
  $('reportText').textContent=content
  $('print').onclick=()=>window.print()
  $('download').onclick=()=>{
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob(['\ufeff',content],{type:'text/plain;charset=utf-8'}))
    a.download='SwingLab-'+session.stroke+'-'+(session.demo?'示例':h.t.toFixed(2))+'-复盘.txt'
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  }
}
$('export').onclick=report

// Replacing a keyframe invalidates only the selected stroke's coaching reply.
$('setPhase').onclick=async()=>{
  pause()
  const s=session, selected=s.times[nearest(s.times,time)], h=current()
  const enabled=phases.map((_,i)=>i!==3&&selected>(phases[i-1]?.t??-1)&&selected<(phases[i+1]?.t??Infinity))
  modal('标记动作阶段','<div class="detail"><img alt="选中画面" id="chosenFrame"><p>将 '+clock(selected)+' 的画面设为当前挥拍的关键帧。请保持阶段的先后顺序。</p></div>'+
    '<label class="field">动作阶段<select id="labelStage">'+enabled.map((ok,i)=>i===3?'':'<option value="'+i+'" '+(ok?'':'disabled')+'>'+stageName(i)+' · '+clock(phases[i].t)+'</option>').join('')+'</select></label>'+
    '<p class="muted">使用下方的「校准击球点」更改触球帧。更换关键帧后需重新请求 AI 建议。</p>',
    button('autoStage','恢复自动分段','light')+button('labelNow','设为关键帧'))
  const target=$('chosenFrame')
  $('labelNow').disabled=!enabled.some(Boolean)
  $('autoStage').disabled=!h.stages
  function updateStages(stages){
    const next={...s,hits:s.hits.map(candidate=>candidate===h?{...h,stages,ai:null}:candidate)}
    switchHit(next.index,next)
  }
  $('autoStage').onclick=()=>updateStages(null)
  $('labelNow').onclick=()=>{
    const i=+$('labelStage').value
    if(!enabled[i])return
    updateStages(phases.map((f,j)=>j===i?selected:f.t))
  }
  try{
    const v=await reader(s.url);await seek(v,selected);target.src=imageData(v)
  }catch(e){if($('chosenFrame')===target)fail(e)}
}

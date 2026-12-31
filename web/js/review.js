'use strict'
const Review=(()=>{
  const D=Diagnosis, offsets=[-.25,0,.20]
  const fmt=(x,unit='')=>Number.isFinite(x)?x+unit:'—'
  const choice=(id,label,items,value)=>'<label>'+label+'<select id="'+id+'">'+items.map(([key,name])=>
    '<option value="'+ESC(key)+'"'+(key===value?' selected':'')+'>'+ESC(name)+'</option>').join('')+'</select></label>'
  const opt=items=>items.map(x=>[x,x])
  function diagram(s,i){
    const p=s.frames[i]?.p||{},point=k=>p[T.joints[k]]
    const xy=a=>[a[0]*s.width,a[1]*s.height]
    const line=(a,b,c,w)=>'<line x1="'+a[0]+'" y1="'+a[1]+'" x2="'+b[0]+'" y2="'+b[1]+'" stroke="'+c+'" stroke-width="'+w+'" stroke-linecap="round"/>'
    const dot=(a,r,c)=>'<circle cx="'+a[0]+'" cy="'+a[1]+'" r="'+r+'" fill="'+c+'"/>'
    const box='0 0 '+s.width+' '+s.height
    const built=!!s.source,w=built?6:Math.max(s.width,s.height)*.006
    const body=built?'#dcf2ec':'#ccff65'
    let svg='<svg viewBox="'+box+'" aria-hidden="true">'
    if(built){
      svg+=line([0,219],[400,219],'#496665',2)
      for(let x=20;x<400;x+=40)svg+=line([x,0],[x,320],'#274546',1)
    }
    for(const [a,b] of T.links){
      if(point(a)&&point(b))svg+=line(xy(point(a)),xy(point(b)),body,w)
    }
    if(point(0)&&built){
      const mid=T.mid(point(1),point(4))
      if(mid)svg+=line(xy(point(0)),xy(mid),body,w)
      svg+=dot(xy(point(0)),12,body)
    }
    for(const key of Object.keys(p)){
      const wrist=key===(s.hand==='左手'?'lWrist':'rWrist')
      if(key!=='nose')svg+=dot(xy(p[key]),w*(wrist?1.38:.86),wrist?'#ffac53':built?'#b5f34b':'#fff')
    }
    if(i===1&&s.hit.ball)svg+=dot(xy(s.hit.ball),w*1.2,'#ffe254')
    return svg+'</svg>'
  }
  function panel(s,i,title){
    const f=s.frames[i],src=s.images?.[i]
    const moment=s.demo?'图示':!f?'未入镜':i===1?'触拍参考帧':(f.t>s.hit.t?'+':'')+Math.round(1000*(f.t-s.hit.t)/(s.scale||1))+(s.scale?' ms':' 视频毫秒')
    const image=src?'<img src="'+ESC(src)+'" alt="'+ESC(title)+'">':''
    return '<figure><div class="rv-media">'+(f&&(src||s.source)?image+diagram(s,i):'<span>缺少对应画面</span>')+
      '</div><figcaption>'+ESC(title)+'<small>'+moment+'</small></figcaption></figure>'
  }
  function drawFlight(s,r){
    const trail=s.path.map((q,i)=>{
      const move=!i||q.t-s.path[i-1].t>.12*(s.scale||1)
      return (move?'M':'L')+q.p[0]*1000+' '+q.p[1]*1000
    }).join(' ')
    const img=s.thumbnail?'<img src="'+ESC(s.thumbnail)+'" alt="触拍时的全场画面">':''
    const dot=s.end?'<ellipse cx="'+s.end.p[0]*1000+'" cy="'+s.end.p[1]*1000+'" rx="10" ry="'+(10*s.aspect)+'" fill="#ffb957" stroke="#123"/>':''
    const sample=r?.source&&!D.assess(s,r).note?r:null
    const goal=s.stroke==='发球'?'':$('rvGoal').value
    const map=s.uncertain?'':Playbook.compareRoutes(s,sample,goal,s.widthMode==='双打'?Flight.doubles:Flight.single)
    return '<figure class="rv-track'+(map?'':' rv-full')+'"><div class="rv-media" style="aspect-ratio:'+s.aspect+'">'+img+
      '<svg viewBox="0 0 1000 1000" preserveAspectRatio="none"><path d="'+trail+'" fill="none" stroke="#caff54" stroke-width="3"/>'+dot+
      '</svg></div><figcaption>本球的二维轨迹<small>绿线为球路'+(s.end?'，橙点为第一跳':'，第一跳待确认')+'</small></figcaption></figure>'+
      (map?'<figure class="rv-track"><div class="rv-media" style="aspect-ratio:800/444">'+map+'</div><figcaption>落点与水平位移<small>绿色为本球'+(sample?'，橙色为参考':'')+(goal?'，浅色为目标区':'')+'</small></figcaption></figure>':'')
  }
  function selectedImages(s,r,i){
    $('rvPictures').innerHTML=i===3?drawFlight(s,r):panel(s,i,s.demo?'动作示例':'本次录像')+
      (r?panel(r,i,r.source?'职业参考 · 关节示意':'参考录像'):'')
    for(const b of $('rvTabs').children)b.setAttribute('aria-pressed',String(+b.dataset.i===i))
  }
  async function flight(session,a,cal,scale,m,coverage,widthMode,path,index){
    const signal=pending('职业对照','读取近场球员的触拍前后画面…')
    const hit=a.start,aspect=session.width/session.height
    const stroke=a.review?.stroke??(a.serve?'发球':'')
    const autoTime=a.review?.autoTime??true
    const arrival=autoTime&&session.frames?.length?Rally.incoming(session.frames,cal,aspect,hit,scale):a.review?.arrival
    const s={flight:true,scale,arrival,autoTime,grip:a.review?.grip,
      view:'背面',hand:a.review?.hand||'右手',stroke,
      frames:[],images:[],hit:{t:hit.t,confirmed:!hit.inferred&&!a.partial},url:session.url,times:session.times,
      aspect,origin:m?.origin,landing:m?.landing,route:m?Playbook.route(m,widthMode==='单打'?Flight.single:Flight.doubles):'',
      coverage,uncertain:!m||!Number.isFinite(coverage)||coverage<.70||hit.inferred||a.partial||
        (scale&&m.dt<.32)||(a.streak&&m.origin?.[1]>Flight.net-6.4),
      thumbnail:a.thumbnail,path,end:m?a.end:null,dt:scale?m?.dt:null,widthMode,index,owner:a}
    try{
      const v=session.url?await reader(session.url,signal):null
      const W=session.width,H=session.height
      const unit=Math.abs(cal.image([.5,0])[0]-cal.image([-.5,0])[0])*W
      const h=Math.min(H,Math.max(100,unit*4)),w=Math.min(W,1.36*h)
      const x=clamp(hit.p[0]*W-w/2,0,W-w)
      const y=clamp(a.foot?a.foot[1]*H-.73*h:hit.p[1]*H-.47*h,0,H-h)
      const c=document.createElement('canvas')
      const resize=Math.min(1,1100/Math.max(w,h))
      s.width=c.width=Math.round(resize*w);s.height=c.height=Math.round(resize*h)
      s.hit.ball=[(hit.p[0]*W-x)/w,(hit.p[1]*H-y)/h]
      for(const [i,d] of offsets.entries()){
        const aim=hit.t+d*(scale||1)
        const t=session.times[nearest(session.times,aim)]
        if(!v||Math.abs(t-aim)>.06*(scale||1)){
          s.frames.push(null);s.images.push(null);continue
        }
        progress('定位肩、髋与持拍臂…',.2+i*.3)
        await seek(v,t,signal)
        c.getContext('2d').drawImage(v,x,y,w,h,0,0,c.width,c.height)
        s.images.push(c.toDataURL('image/jpeg',.88))
        let pose={}
        if(env.token)try{pose=await exact(c,signal)}catch(e){if(signal.aborted)return}
        s.frames.push({p:pose.p||{},multi:!!pose.multi,t})
      }
      if(!v){
        s.width=W;s.height=H;s.hit.ball=hit.p;s.frames[1]={t:hit.t,p:{}};s.images[1]=a.thumbnail
      }
      if(signal.aborted)return
      await open(s,signal)
    }catch(e){if(!signal.aborted){dialog.close();toast(e.message)}}
  }
  async function motion(){
    const signal=pending('职业对照','读取关键帧和本机参考记录…')
    const s=D.fromRecord(session,phases,current())
    Object.assign(s,{url:session.url,times:session.times,owner:current(),archive:session.archive})
    await open(s,signal)
  }
  async function open(s,signal){
    let saved=[]
    try{saved=(await database(store=>store.getAll())).filter(x=>!x.flight&&!x.demo&&x.created!==session.created).reverse().map(x=>D.fromRecord(x))}catch{}
    if(signal.aborted)return
    const refs=[...D.library,...saved]
    const refOptions=refs.map((r,i)=>[String(i),r.source?r.name:'已保存 · '+(r.grip||'')+r.stroke+' · '+r.view+' · '+r.name+' · '+clock(r.hit.t)])
    const defaultRef=()=>String(refs.findIndex(r=>r.stroke===s.stroke&&s.hand===r.hand&&s.view===r.view&&r.hit.confirmed&&
      (s.stroke!=='反手'||s.grip===r.grip)))
    const preferred=()=>defaultRef()!=='-1'?defaultRef():String(D.library.findIndex(r=>r.stroke===s.stroke))
    let active=1
    const cfg=s.flight?choice('rvStroke','本拍类型',[['','选择类型'],...opt(['正手','反手','发球','截击','其他'])],s.stroke)+
      choice('rvHand','持拍手',opt(['右手','左手']),s.hand):
      '<div class="rv-info">'+ESC(s.stroke)+' · '+ESC(s.hand)+' · '+ESC(s.view)+'</div>'
    const target=s.flight?choice('rvGoal','落点目标',opt(['深区','左路','中路','右路']),s.owner.review?.goal||'深区'):
      !s.demo?choice('rvScale','录像倍率',[['1','原速'],['2','慢动作 2 倍'],['4','慢动作 4 倍'],['8','慢动作 8 倍'],['0','不确定']],String(s.scale)):''
    const keys=['触拍前','触拍','随挥',...(s.flight?['实际球路']:[])]
    modal('职业对照与诊断','<div id="rv"><div class="rv-settings">'+cfg+
      choice('rvGrip','反手方式',[['','请选择'],...opt(['双手','单手'])],s.grip||'')+
      choice('rvRef','对照样本',[['-1','仅看本球'],...refOptions],preferred())+target+'</div>'+
      '<div id="rvTabs">'+keys.map((x,i)=>'<button data-i="'+i+'">'+x+'</button>').join('')+'</div>'+
      '<div id="rvPictures"></div><p id="rvSource"></p><p id="rvNote" role="status"></p>'+
      '<div id="rvMetrics"></div><div id="rvTime"></div><div id="rvTips"></div><div id="rvAIBox" aria-live="polite" hidden></div>'+
      '<details id="rvHelp"><summary>如何更换参考录像和解读差异</summary>'+
      '<p>将有权使用的职业录像按「近景动作」上传，选择击球类型、持拍手和机位，校准触拍后保存。在自己的复盘中从「对照样本」选择该记录。已保存的个人录像也可作为参照。</p>'+
      '<p>关节角为二维投影，相机高度和透视会影响读数。身前距离以躯干长度为单位。两拍触球高度相差超过 40 个百分点时，隐藏躯干、手臂和身前距离的差值。这是筛选参考用的经验规则。双手反手请选同一握拍方式。</p>'+
      '<p>自动阶段间隔不能代表引拍用时。落点距离为负表示估计出界，内置样本按单打线测量。二维球路无法确定旋转、过网高度或真实三维弧线。</p></details></div>',
      (!s.flight&&!s.archive&&!s.demo?button('rvCal','校准击球点','light'):'')+
      (!s.demo&&s.images[1]&&s.hit.confirmed&&!s.hit.unknown?button('rvAI','用我的 Codex 复盘','light'):'')+
      button('rvPrint','打印 / 保存 PDF','light')+button('rvDone','完成'),true)
    dialog.classList.add('reviewDialog')
    dialog.scrollTop=0
    $('rvDone').onclick=()=>dialog.close()
    $('rvPrint').onclick=()=>window.print()
    if($('rvCal'))$('rvCal').onclick=()=>{go(s.hit.t,3);calibrate()}
    const ref=()=>refs[+$('rvRef').value]
    function update(){
      $('rvGrip').parentNode.hidden=s.stroke!=='反手'
      const r=ref(),goal=$('rvGoal')?.value||'深区'
      const verdict=D.assess(s,r,goal)
      const {rows,note,tips}=verdict
      $('rvAIBox').hidden=true
      $('rvAIBox').replaceChildren()
      if($('rvAI')){
        $('rvAI').disabled=!s.stroke||(s.stroke==='反手'&&!s.grip)||!!s.frames[1]?.multi
        $('rvAI').onclick=()=>preview(s,r,verdict,goal)
      }
      if($('rvGoal'))$('rvGoal').disabled=s.stroke==='发球'
      selectedImages(s,r,active)
      $('rvSource').innerHTML=r?.source?'<a href="'+D.source+'" target="_blank" rel="noopener noreferrer">德约科维奇对纳达尔 · 样本来源 ↗</a>　60 fps · 来球弹地约第 '+r.bounce+' 帧，触拍约第 '+r.frame+' 帧（从 0 起）。关节和落点均为估计，仅代表这一拍。':
        r?'参考来自本机保存记录。请自行确认录像内容。':'可选择内置正手、双手反手或本机保存的录像。'
      const info=s.flight?'第 '+(s.index+1)+' 拍 · '+(s.owner.start.manual?'手动标记':'自动估计')+' · 跟踪覆盖 '+Math.round(100*s.coverage)+'%'+(s.dt&&!s.uncertain?' · 出球至落地 '+s.dt.toFixed(2)+' 秒':''):''
      const route=!s.uncertain&&s.route?'击球与落点'+s.route+'，落在'+s.landing.zone:''
      $('rvNote').textContent=[info,route,note,verdict.heightGap?'触球高度相差较大，暂不比较姿势角度。':''].filter(Boolean).join('　')
      $('rvNote').hidden=!$('rvNote').textContent
      const table=rows.map(({key,label,a,b,delta,unit})=>'<tr><th>'+label+'</th><td>'+fmt(a,unit)+'</td><td>'+fmt(b,unit)+'</td><td>'+(delta>0?'+':'')+fmt(delta,key==='height'?' 个百分点':unit)+'</td></tr>').join('')
      const hint=rows.some(row=>row.key==='height')?'<small>触球高度以髋为 0%，肩为 100%。负值表示低于髋部。</small>':''
      $('rvMetrics').innerHTML=table?'<table><thead><tr><th>触拍与球路</th><th>本球</th><th>参考</th><th>本球 − 参考</th></tr></thead><tbody>'+table+'</tbody></table>'+hint:''
      $('rvTips').innerHTML=tips.map(([name,tip],i)=>'<section><h3><b>0'+(i+1)+'</b>'+name+'</h3><p>'+ESC(tip)+'</p></section>').join('')
      const timed=['正手','反手'].includes(s.stroke)&&s.scale
      $('rvTime').hidden=!timed||!s.url
      if(!$('rvTime').hidden){
        $('rvTime').innerHTML='<button class="slim" id="rvMark">'+(s.arrival==null?'标记来球弹地':(s.autoTime?'核对自动识别的来球弹地':'修改来球弹地'))+'</button><span>'+(s.arrival==null?'选择触拍前球在本方场地的反弹帧':'弹地 '+clock(s.arrival)+' → 触拍 '+clock(s.hit.t))+'</span>'
        $('rvMark').onclick=()=>mark(s,update)
      }
      if(!s.demo){
        if(s.flight)s.owner.review={hand:s.hand,stroke:s.stroke,grip:s.grip,goal,arrival:s.arrival,autoTime:s.autoTime}
        else if(!s.archive){s.owner.arrival=s.arrival;s.owner.reviewScale=s.scale;s.owner.grip=s.grip}
      }
    }
    for(const b of $('rvTabs').children)b.onclick=()=>{active=+b.dataset.i;selectedImages(s,ref(),active)}
    for(const id of ['rvStroke','rvHand','rvGrip','rvRef','rvGoal','rvScale']){
      const field=$(id)
      if(field)field.onchange=()=>{
        if(s.flight){s.stroke=$('rvStroke').value;s.hand=$('rvHand').value}
        if(id==='rvGrip')s.grip=field.value
        if(id==='rvStroke'||id==='rvHand'||id==='rvGrip')$('rvRef').value=preferred()
        if(id==='rvScale')s.scale=+field.value
        update()
      }
    }
    update()
  }
  async function preview(s,r,verdict,goal){
    if(codexBusy)return
    const box=$('rvAIBox')
    box.hidden=false
    box.innerHTML='<p>正在检查本机 Codex 状态…</p>'
    const loading=box.firstChild
    await status()
    if(!dialog.open||!loading.isConnected)return
    const items=s.frames.flatMap((f,i)=>f&&s.images[i]?.startsWith('data:image/jpeg;base64,')?
      [{time:f.t,src:s.images[i]}]:[]).filter((f,i,a)=>!i||a[i-1].time!==f.time)
    const ref=Object.fromEntries(verdict.rows.filter(row=>row.delta!=null).map(row=>[row.key,row.b]))
    const data={mode:'review',stroke:s.stroke,hand:s.hand,view:s.view,grip:s.stroke==='反手'?s.grip:'无',
      contact:s.flight&&!s.owner.start.manual?'自动估计':'人工确认',
      source:Object.keys(ref).length?(r.source?'内置职业单拍':'本机记录'):'无',
      mine:verdict.mine,ref,goal:s.flight&&s.stroke!=='发球'?goal:'无',widthMode:s.widthMode||'无',
      zone:Number.isFinite(verdict.mine.depth)?s.landing.zone:'未知'}
    const describe=values=>verdict.rows.filter(row=>row.key in values)
      .map(row=>row.label+' '+fmt(values[row.key],row.unit)).join('、')||'无'
    const desc=[(data.grip==='无'?'':data.grip)+data.stroke,data.hand,data.view,'触拍'+data.contact,'边线 '+data.widthMode,
      '目标 '+data.goal,'落点 '+data.zone].join(' · ')
    const ready=env.codex==='ready'&&items.length
    box.innerHTML='<h3>发送预览</h3><div class="photos">'+items.map(item=>'<div><img alt="本球关键帧" src="'+ESC(item.src)+'"><small>'+clock(item.time)+'</small></div>').join('')+
      '</div><p>'+ESC(desc)+'</p><p>本球　'+ESC(describe(data.mine))+'</p><p>参考（'+data.source+'）　'+ESC(describe(ref))+'</p>'+
      '<p>确认后通过本机 Codex 向 OpenAI 发送以上 '+items.length+' 张本球画面、时间、设置和测量值，会消耗个人账号额度。画面可能含人脸。参考图片、文件名、原片和音频留在本机。切换对照设置会清除本次 AI 答复，可先打印保存。</p>'+
      (ready?button('rvSend','确认发送并分析'):'<p>'+ESC(stateText[env.codex]||'无法准备关键帧')+'</p>')+
      button('rvHide','取消','light')
    box.scrollIntoView({block:'nearest'})
    $('rvHide').onclick=()=>{box.hidden=true;box.replaceChildren()}
    if(!ready)return
    $('rvSend').onclick=async()=>{
      if(codexBusy)return
      codexBusy=true
      data.confirm=true
      data.frames=items.map(f=>({time:f.time,jpeg:f.src.split(',')[1]}))
      box.innerHTML='<h3>Codex 复盘</h3><p class="aiText">已提交，请保留当前页面。最长约 3 分钟。</p>'
      const answer=box.lastChild
      const controls=dialog.querySelectorAll('.rv-settings select,#rvAI,#rvDone,#rvTime button,#rvTime input,#rvCal,#rvPrint')
      const enabled=Array.from(controls).filter(el=>!el.disabled)
      enabled.forEach(el=>el.disabled=true)
      lock=true;$('close').hidden=true
      try{
        const result=await (await post('codex',JSON.stringify(data))).json()
        answer.textContent=result.message||'没有收到分析内容。'
      }catch(e){answer.textContent=e.message}
      finally{
        codexBusy=false;lock=false;$('close').hidden=false
        enabled.forEach(el=>el.disabled=false)
        box.scrollIntoView({block:'nearest'})
      }
    }
  }
  function mark(s,update){
    if($('rvAI'))$('rvAI').disabled=true
    const end=nearest(s.times,s.hit.t)-1
    if(end<0){update();$('rvTime').textContent='片头没有触拍前的画面。';return}
    const start=nearest(s.times,Math.max(0,s.hit.t-2.5*s.scale))
    const i=clamp(nearest(s.times,s.arrival??(s.hit.t-.45*s.scale)),start,end)
    const el=$('rvTime')
    el.innerHTML='<div id="rvEditor"><video muted playsinline preload="auto"></video><input aria-label="来球弹地帧" type="range" min="'+start+'" max="'+end+'" step="1" value="'+i+'">'+
      '<div class="row"><button id="rvLeft">上一帧</button><span></span><button id="rvRight">下一帧</button>'+
      '<button id="rvClear">清除</button><button id="rvCancel">取消</button>'+button('rvConfirm','确认弹地帧')+'</div></div>'
    const v=el.querySelector('video'),range=el.querySelector('input')
    function refresh(){
      const k=+range.value
      $('rvConfirm').disabled=true
      v.currentTime=s.times[k]+.00001
      el.querySelector('span').textContent=clock(s.times[k])
      $('rvLeft').disabled=k===start;$('rvRight').disabled=k===end
    }
    $('rvConfirm').disabled=true
    v.onloadedmetadata=()=>{if(el.contains(v))refresh()}
    v.onseeked=()=>{if(el.contains(v))$('rvConfirm').disabled=false}
    v.onerror=()=>{if(el.contains(v))el.querySelector('span').textContent='无法读取原片'}
    v.src=s.url
    range.oninput=refresh
    $('rvLeft').onclick=()=>{range.stepDown();refresh()}
    $('rvRight').onclick=()=>{range.stepUp();refresh()}
    $('rvCancel').onclick=update
    $('rvClear').onclick=()=>{s.arrival=null;s.autoTime=false;update()}
    $('rvConfirm').onclick=()=>{s.arrival=s.times[+range.value];s.autoTime=false;update()}
  }
  $('compareMotion').onclick=motion
  return {flight}
})()

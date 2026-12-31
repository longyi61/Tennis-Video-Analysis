'use strict'
// A shot stores the selected contact (ball), its ground projection, image observations,
// and the first bounce (ground). Only ground marks enter the homography.
const Court=(()=>{
  const F=Flight,v=$('flightVideo'),page=$('courtPage'),field=$('field'),trail=$('trail')
  const kinds={doubles:'双打场地四角',single:'单打场地四角',service:'发球区四个外角'}
  const green='#c3ff4f',orange='#ffb552',blue='#65e9ff'
  let s,cal,corners=[],shots=[],index=0,mode='court',timeIndex=0,lines=true,editing=false
  let widthMode='单打',scale=1,kind='doubles',calibrated=false,history=[],tick=0
  let reference=null, replayStop=null, sequence=null
  let filter='all', galleryIds=new Set(), live=null
  let view='stats',showTrack=true,mini=false
  const stillFrame=()=>s?.archive&&!s.url
  const shot=()=>shots[index]
  const now=()=>s.times[timeIndex]
  const fmt=t=>t.toFixed(3)+' s'
  const speedText=m=>m?.speed?Math.round(m.speed):'—'
  const points=()=>shot().path.filter(a=>!shot().end||a.t<=shot().end.t)
  const active=()=>!page.hidden&&!!s
  const size=()=>fit(field.clientWidth,field.clientHeight,s.width,s.height)
  const calculate=(a=shot())=>calibrated&&cal&&a.start?.confirmed?
    F.calculate(cal,a.start,a.foot,a.end,s.times,scale,widthMode==='单打'?F.single:F.doubles):null
  const select=(id,opts,val)=>'<select id="'+id+'">'+opts.map(([k,t])=>'<option value="'+k+'" '+(k==val?'selected':'')+'>'+t+'</option>').join('')+'</select>'
  const empty=()=>({path:[]})
  function leave(){
    sequence=null;replayStop=null
    v.pause();page.hidden=true;$('actionPage').hidden=false
    $('courtTab').classList.remove('nav-active');$('work').classList.add('nav-active')
  }
  function enter(){
    pause();$('actionPage').hidden=true;page.hidden=false
    $('courtTab').classList.add('nav-active');$('work').classList.remove('nav-active')
    draw();window.scrollTo({top:0})
  }
  async function analyse(source,video,signal,marks=null){
    const c=document.createElement('canvas'),ctx=c.getContext('2d',{willReadFrequently:true})
    const take=width=>{
      c.width=Math.min(width,source.width);c.height=Math.round(c.width*source.height/source.width)
      ctx.drawImage(video,0,0,c.width,c.height)
      return ctx.getImageData(0,0,c.width,c.height)
    }
    const samples=[],fits=[],auto=!marks
    if(auto)source.kind='single'
    for(let i=0;i<7;i++){
      if(signal.aborted)return
      progress('识别球场标线，检查固定机位…',.89+i*.006)
      await seek(video,source.times[Math.floor(i*(source.times.length-1)/7)],signal)
      samples.push(take(640))
      if(auto&&i%2===0){
        const result=CourtFit.detect(take(960),F)
        if(result)fits.push(result)
      }
    }
    const distance=(a,b)=>Math.max(...a.map(([x,y],i)=>Math.hypot(x-b[i][0],y-b[i][1])))
    const tiny=source.width<320||source.height<180
    if(auto&&fits.length<2){
      source.notice=tiny?'当前视频为 '+source.width+'×'+source.height+'，低于自动标场所需的 320×180。手动标场后仍可能看不清网球，请优先使用高清原片。':
        '未能自动对齐场线。请一次标出四角，标定完成后会自动分析整段。'
      return
    }
    if(auto){
      marks=fits[0]
      if(fits.some(p=>distance(p,marks)>.015)){
        source.notice='画面中的球场位置发生变化。请使用固定机位、无转场的视频。'
        return
      }
    }
    const projection=F.calibration(marks,source.kind)
    const bg=Rally.background(samples)
    await seek(video,source.times[0],signal)
    const ref=lineProfile(video,projection)
    const candidates=Rally.detect(source.frames,projection,source.width/source.height,source.scale)
    const results=[]
    let movedCount=0
    for(const [n,a] of candidates.entries()){
      if(signal.aborted)return
      progress('核对击球与第一跳 · '+(n+1)+' / '+candidates.length+' 拍',.93+.03*n/candidates.length)
      await seek(video,a.start.t,signal)
      if(shifted(ref,lineProfile(video,projection))){movedCount++;continue}
      a.thumbnail=imageData(video,480)
      const foot=Rally.stance(a,take(640),bg,projection)
      // The ball alone cannot distinguish a serve from a moving object
      // near the far player. Check for a high contact at the near baseline.
      if(a.serve&&(!foot||Math.abs(projection.world(foot)[1])>2.5))continue
      if(foot&&a.end){
        const [x,y]=projection.world(foot)
        if(Math.abs(x)<11&&y>=-9&&y<F.net)a.foot=foot
      }
      if(a.end){
        await seek(video,a.end.t,signal)
        if(shifted(ref,lineProfile(video,projection))){movedCount++;continue}
      }
      results.push(a)
    }
    source.movement=null
    if(!movedCount){
      // Use a separate lower-resolution background so stance and ball estimates stay independent.
      try{
        const rate=source.scale||1,period=.2*rate,duration=Math.min(source.duration,source.streamDuration||Infinity)
        const total=Math.ceil(duration/period),frames=[],positions=[]
        progress('提取固定机位背景…',.96)
        for(let i=0;i<11;i++){
          if(signal.aborted)return
          await seek(video,duration*i/11,signal)
          frames.push(take(384))
        }
        const background=Rally.background(frames)
        let displaced=false
        for(let i=0;i<total;i++){
          if(signal.aborted)return
          if(i%5===0)progress('追踪近场跑动 · '+(i+1)+' / '+total,.96+.04*i/total)
          await seek(video,i*period,signal)
          if(i%10===0)displaced=shifted(ref,lineProfile(video,projection))
          positions.push({t:i*.2,candidates:displaced?[]:Footwork.locate(take(384),background,projection)})
        }
        const points=Footwork.track(positions).map(({t,x,y})=>({t:t*rate,x,y}))
        source.movement={total,period,points}
      }catch(e){
        if(signal.aborted)return
        console.warn('跑动识别中断',e)
      }
    }
    source.batch={marks,ref,results,auto}
    source.notice=movedCount?'场线错位，已排除 '+movedCount+' 段候选球路。请使用固定机位。':
      results.length?'':'已标定场地，未找到连续的近场击球轨迹。请检查画面清晰度，或点击画面补充击球。'
    if(tiny||source.height<900||source.frames.length*(source.scale||1)/source.duration<40){
      source.notice+=' 当前分辨率或帧率较低，快速来球可能漏检。建议使用固定机位的 1080p、60 fps 原片。'
    }
  }
  function applyBatch(){
    const {marks,ref,results}=s.batch
    corners=marks;cal=F.calibration(marks,kind);reference=ref
    calibrated=true;shots=results.length?[...results]:[empty()];index=Math.max(0,shots.findIndex(a=>!a.excluded&&a.start?.confirmed));history=[]
    lines=false;mode=results.length?'review':'start'
    if(shot().start)jump(shot().start.t)
    render()
  }
  function open(source){
    filter='all'
    view='stats';showTrack=true;mini=false
    $('mini').classList.remove('left')
    $('gallery').open=false
    reference=null;replayStop=null;sequence=null
    if(s?.url&&s.url!==source.url&&s!==live?.s)URL.revokeObjectURL(s.url)
    if(!source.archive&&live){
      if(live.s.url!==source.url)URL.revokeObjectURL(live.s.url)
      live=null
    }
    s=source;kind=s.kind;widthMode=s.widthMode;scale=s.scale
    timeIndex=0;shots=[empty()];index=0;corners=[];cal=null;mode='court';calibrated=false;lines=true;history=[]
    v.pause()
    if(s.url)v.src=s.url
    else{v.removeAttribute('src');v.load()}
    v.playbackRate=.5;$('slowFlight').textContent='0.5×'
    v.hidden=$('courtDeck').querySelector('.controls').hidden=!!stillFrame()
    $('savedFrame').hidden=!stillFrame()
    if(!stillFrame())$('savedFrame').removeAttribute('src')
    $('returnFlight').hidden=!s.archive||!live
    $('courtSetup').hidden=$('newShot').hidden=!!s.archive
    $('courtSample').textContent=s.archive?'已保存':'模拟示例'
    $('flightSeek').max=s.times.length-1
    $('courtSample').hidden=!s.sim&&!s.archive
    $('courtMeta').textContent=s.name+' · '+s.fps.toFixed(1)+' fps'
    soundMarkers()
    enter()
    if(s.batch){applyBatch();return}
    if(s.sim){
      // These are known reference marks on the simulated court. Run detection on the actual clip.
      corners=[[88.3,657.36],[1191.7,657.36],[857.99,175.85],[422.01,175.85]].map(([x,y])=>[x/1280,y/720])
      cal=F.calibration(corners);lockCourt()
      if(shot().end){
        shot().start.confirmed=true;shot().end.confirmed=true
        shot().foot=[760.46/1280,630.13/720];mode='review';jump(shot().end.t)
      }
    }
    render()
  }
  function soundMarkers(){
    const times=$('cueTimes')
    times.replaceChildren()
    const cues=s.url?s.soundCues||[]:[]
    $('audioCues').hidden=!cues.length
    $('cueCount').textContent=cues.length+' 处'
    for(const time of cues){
      const b=document.createElement('button')
      b.textContent=clock(time)
      b.setAttribute('aria-pressed','false')
      b.onclick=()=>{
        times.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false')
        b.setAttribute('aria-pressed','true')
        jump(time)
        $('courtDeck').scrollIntoView({block:'nearest'})
      }
      times.append(b)
    }
  }
  function restore(saved){
    if(!saved.batch?.results?.length)throw Error('这条记录没有可用的击球。')
    F.calibration(saved.batch.marks,saved.kind)
    // Preserve an unfinished live review while browsing saved sessions.
    if(s&&!s.archive&&!s.sim)live={s,cal,corners,shots,index,mode,timeIndex,lines,widthMode,scale,kind,calibrated,history,reference,filter,view,showTrack,mini}
    const url=saved.clip?URL.createObjectURL(saved.clip):null
    open({...saved,archive:true,flight:true,url,notice:(saved.notice||'')})
  }
  $('returnFlight').onclick=()=>{
    if(!live)return
    const previous=live
    open(previous.s)
    ;({cal,corners,shots,index,mode,timeIndex,lines,widthMode,scale,kind,calibrated,history,reference,filter,view,showTrack,mini}=previous)
    jump(now());render()
  }
  $('saveFlight').onclick=()=>{
    const total=shots.filter(a=>a.start?.confirmed&&!a.excluded).length
    const clip=s.clip
    modal('保存整段分析','<div class="filebox">'+icon('Film',20)+ESC(s.name)+'<small>'+total+' 拍 · '+clock(s.duration)+'</small></div>'+
      '<p class="bodyCopy">在当前浏览器保存全部球路、跑动位置、触拍图、标记与已有教练建议。保留视频副本后，可在记录中回放并剪辑合辑。</p>'+
      '<label class="keep-clip"><input id="keepClip" type="checkbox">同时保留视频副本，方便逐帧回放（'+(clip.size/1048576).toFixed(1)+' MB）</label>'+
      '<p class="muted">默认仅保存分析结果。清除本站数据后，记录与视频副本会一并删除。</p>',
      button('discardSave','取消','light')+button('confirmSave','保存到分析记录'))
    $('discardSave').onclick=()=>dialog.close()
    $('confirmSave').onclick=async()=>{
      const created=Date.now(),keep=$('keepClip').checked
      const {name,fps,width,height,duration,times,step,notice}=s
      const item={created,flight:true,name,cover:shots.find(a=>a.thumbnail&&!a.excluded)?.thumbnail,
        count:total,replay:keep}
      const data={created,name,width,height,fps,times,duration,streamDuration:s.streamDuration,movement:s.movement,soundCues:s.soundCues,step,kind,widthMode,scale,notice,
        batch:{marks:corners,auto:s.batch.auto,results:shots},clip:keep?clip.slice(0,clip.size,clip.type):null}
      const control=$('confirmSave')
      control.disabled=true
      try{
        await database((store,details)=>{details.add(data);return store.add(item)},'readwrite')
        if(control===$('confirmSave'))dialog.close()
        toast(keep?'已保存整段分析及视频副本。':'已保存整段分析及触拍图。')
      }catch(e){control.disabled=false;if(control===$('confirmSave'))fail(e)}
    }
  }
  async function demo(){
    if(s){enter();render();return}
    await status()
    if(!env.token){guide();return}
    try{
      const res=await fetch('assets/court-demo.mp4')
      if(!res.ok)throw Error('请重新启动本机网页，加载球路示例。')
      await upload(new File([await res.blob()],'模拟球路.mp4',{type:'video/mp4'}),
        {flight:true,sim:true,kind:'doubles',widthMode:'单打',scale:1})
    }catch(e){toast(e.message)}
  }
  $('courtTab').onclick=demo
  if(location.hash==='#court')queueMicrotask(demo)
  function guide(){
    modal('后场拍摄与计算','<div class="detail">'+
      heading('机位固定，使用原速','在近端底线后方中线附近架高手机，横屏拍下两端底线和四角。建议 1080p 或更高、60 fps 以上，保持光线充足，避免移动、变焦和超广角畸变。')+
      heading('整段自动识别','上传后选择「后场球路」。系统自动识别近场击球、网球轨迹、第一跳和场线，按落点和速度分别统计。点击图中序号可回看该拍。')+
      heading('战术图与小球场','战术图从左向右看，编号表示第一跳。播放画面可开启「小球场」，蓝点表示近场球员，绿线指向橙色落点。点击小球场可切换左右位置。')+
      heading('跑动热图','适用于近场只有一位球员的固定机位。按设定倍率每 0.2 秒估计一次脚下位置。覆盖率表示识别到位置的采样比例，静止、遮挡、画面抖动和多人入镜会影响测量。')+
      heading('剪辑合辑','从全程概览或战术图选择「剪辑合辑」，勾选想回看的球，调整起止时间后预览或导出。保存分析记录时勾选视频副本，日后还可剪辑。')+
      heading('标线不完整时','依次点近左、近右、远右、远左。若底线被裁掉，可在设置中选择两条发球线与单打边线的四个交点。整段只需标定一次。')+
      heading('自动估算与修正','根据近场球员站位和触拍画面估计球心下方的地面位置。球被遮挡、网前截击或快速移动时可能有偏差，可从下方步骤修改。')+
      heading('速度与轨迹','水平平均速度 = 两个地面标记的直线距离 ÷ 实际飞行时长。视频中的曲线来自二维球心，俯视图只连起终点。单机位无法直接测得离拍初速、三维弧高和旋转。')+
      heading('估算误差','显示的速度范围只考虑起止各错一帧。地面标记、远端像素、镜头畸变和慢放倍率会另行影响结果。压线球请复核原视频。')+'</div>',
      button('pickNow',icon('Upload',16)+'上传后场视频'))
    $('pickNow').onclick=()=>{dialog.close();$('upload').click()}
  }
  $('flightHelp').onclick=guide
  function jump(t){
    sequence=null;replayStop=null;v.pause();timeIndex=nearest(s.times,t)
    if(stillFrame())$('savedFrame').src=shot().thumbnail
    else v.currentTime=Math.min(v.duration||s.duration,now()+.00001)
    refresh()
  }
  function shift(n){jump(s.times[clamp(timeIndex+n,0,s.times.length-1)])}
  function refresh(){
    $('flightTime').textContent=clock(now())+' / '+clock(s.duration)
    $('flightSeek').value=timeIndex
    const a=shot()
    $('shotLabel').textContent=sequence?'连续回放 '+(sequence.pos+1)+' / '+sequence.ids.length+' · 第 '+(index+1)+' 球':
      a.start?.t===now()?'击球帧':a.end?.t===now()?'首次落地':'第 '+(timeIndex+1)+' 帧'
    draw()
  }
  function animate(){
    if(!s||v.paused||page.hidden)return
    timeIndex=nearest(s.times,v.currentTime);refresh()
    if(replayStop!==null&&v.currentTime>=replayStop){finishClip();return}
    tick=requestAnimationFrame(animate)
  }
  v.onplay=()=>{$('runFlight').innerHTML=icon('Pause');cancelAnimationFrame(tick);animate()}
  v.onpause=()=>{
    if(!v.paused)return
    $('runFlight').innerHTML=icon('Play');cancelAnimationFrame(tick)
    if(sequence&&!v.ended){sequence=null;replayStop=null;refresh()}
  }
  v.onended=()=>{timeIndex=s.times.length-1;finishClip()}
  function finishClip(){
    if(sequence&&sequence.pos+1<sequence.ids.length){
      playList(sequence.ids,sequence.pos+1)
      return
    }
    v.pause();sequence=null;replayStop=null;refresh()
  }
  function playList(ids,pos=0){
    if(!s.url||!ids.length)return
    selectShot(ids[pos])
    const a=shot()
    const lead=Math.max(0,a.start.t-.23*(scale||1))
    jump(lead)
    sequence={ids,pos}
    replayStop=(a.end||a.path.at(-1)||a.start).t+.22*(scale||1)
    if(!pos)$('courtDeck').scrollIntoView({block:'start',behavior:'smooth'})
    v.play().catch(e=>{
      if(e.name!=='AbortError'){sequence=null;replayStop=null;toast('无法开始连续回放。')}
    })
  }
  v.onloadedmetadata=()=>{if(s){v.currentTime=now()+.00001;refresh()}}
  $('runFlight').onclick=()=>v.paused?v.play().catch(()=>toast('无法播放此格式。')):v.pause()
  $('flightSeek').oninput=e=>jump(s.times[+e.target.value])
  $('backFlight').onclick=()=>shift(-1);$('stepFlight').onclick=()=>shift(1)
  $('jumpHit').onclick=()=>jump(shot().start.t);$('jumpEnd').onclick=()=>jump(shot().end.t)
  $('slowFlight').onclick=()=>{
    const speeds=[.25,.5,1]
    v.playbackRate=speeds[(speeds.indexOf(v.playbackRate)+1)%3]
    $('slowFlight').textContent=v.playbackRate+'×'
  }
  $('courtLines').onclick=()=>{lines=!lines;draw()}
  $('expandFlight').onclick=async()=>{
    const deck=$('courtDeck')
    if(document.fullscreenElement)return document.exitFullscreen()
    if(deck.classList.contains('full'))deck.classList.remove('full')
    else try{await deck.requestFullscreen()}catch{deck.classList.add('full')}
  }
  document.addEventListener('keydown',e=>{
    if(!active()||dialog.open||e.target.matches('input,select,textarea'))return
    if(e.key==='Escape')$('courtDeck').classList.remove('full')
    if(stillFrame())return
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();shift(e.key==='ArrowLeft'?-1:1)}
    if(e.code==='Space'&&!e.target.matches('button,[role=button]')){e.preventDefault();$('runFlight').click()}
  })
  function stroke(ctx,a,b,color,width=2,dash=[]){
    if(!a||!b||!a.every(Number.isFinite)||!b.every(Number.isFinite))return
    ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash)
    ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke();ctx.setLineDash([])
  }
  function dot(ctx,xy,r,color,border='white'){
    ctx.beginPath();ctx.arc(...xy,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill()
    if(border){ctx.lineWidth=1.6;ctx.strokeStyle=border;ctx.stroke()}
  }
  $('miniToggle').onclick=()=>{mini=!mini;draw()}
  $('mini').onclick=()=>$('mini').classList.toggle('left')
  $('mini').onkeydown=e=>{
    if(e.key==='Enter'||e.key===' '){e.preventDefault();$('mini').click()}
  }
  function draw(){
    if(!active()||!field.clientWidth)return
    const [x,y,w,h]=size(),ratio=window.devicePixelRatio||1
    if(trail.width!==Math.round(field.clientWidth*ratio)||trail.height!==Math.round(field.clientHeight*ratio)){
      trail.width=field.clientWidth*ratio;trail.height=field.clientHeight*ratio
    }
    const ctx=trail.getContext('2d'),xy=p=>[x+w*p[0],y+h*p[1]],a=shot()
    ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,field.clientWidth,field.clientHeight)
    ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip()
    $('courtLines').classList.toggle('on',lines)
    if(cal&&(lines||mode==='court')){
      for(const [p,q] of F.lines())stroke(ctx,xy(cal.image(p)),xy(cal.image(q)),mode==='court'?'#baff44':'#9efaefad',1.65,[7,4])
    }
    if(mode==='court')corners.forEach((p,i)=>{
      const pt=xy(p)
      dot(ctx,pt,9,green);ctx.fillStyle='#15331c';ctx.font='bold 12px Arial';ctx.textAlign='center'
      ctx.fillText(i+1,pt[0],pt[1]+4)
    })
    if(a.start&&mode!=='court'){
      const path=points()
      ctx.lineJoin='round';ctx.lineCap='round'
      path.forEach((p,j)=>{
        if(!j)return
        const prev=path[j-1],dashed=p.t-prev.t>Math.max(.06,2.3/s.fps)
        if(p.t-prev.t<.12)stroke(ctx,xy(prev.p),xy(p.p),green,2.6,dashed?[3,6]:[])
        if(p.manual||j%4===0)dot(ctx,xy(p.p),2.1,'#fff',null)
      })
      if(a.foot){
        stroke(ctx,xy(a.start.p),xy(a.foot),blue,1.8,[5,4])
        dot(ctx,xy(a.foot),4,blue)
      }
      const marker=(p,str,color)=>{
        const [u,d]=xy(p),k=w<540?.78:1
        dot(ctx,[u,d],10*k,'#1112',color)
        const tx=clamp(u+(color===orange&&a.start.p[0]>p[0]?-70:12)*k,x+2,x+w-60*k),ty=clamp(d-27*k,y+3,y+h-28*k)
        ctx.beginPath();ctx.roundRect(tx,ty,56*k,23*k,5);ctx.fillStyle=color;ctx.fill()
        ctx.font='600 '+12*k+'px sans-serif';ctx.fillStyle='#162220';ctx.textAlign='center'
        ctx.fillText(str,tx+28*k,ty+16*k)
      }
      marker(a.start.p,a.start.confirmed?'击球':'候选',green)
      if(a.end)marker(a.end.p,a.end.confirmed?'落点':'待核对',orange)
      const here=path.find(pt=>pt.t===now())
      if(here)dot(ctx,xy(here.p),5,'#fff6','white')
    }
    ctx.restore()
    $('miniToggle').hidden=!calibrated||(!s.batch&&!s.sim)
    $('miniToggle').setAttribute('aria-pressed',String(mini))
    $('mini').hidden=!mini||$('miniToggle').hidden
    if(!$('mini').hidden){
      let m
      try{m=calculate(a)}catch{}
      Playbook.mini($('mini'),s.movement,now(),a,m)
    }
  }
  new ResizeObserver(draw).observe(field)
  function drawMap(m){
    const map=$('courtMap'),ctx=map.getContext('2d')
    ctx.clearRect(0,0,760,430)
    // Rotate the floor plan clockwise. The player's left reads at the top.
    const xy=([x,y])=>[380+(y-F.net)*24,215+x*24]
    ctx.fillStyle='#dce7e5';ctx.fillRect(0,0,760,430)
    ctx.fillStyle='#477c88';ctx.fillRect(...xy([-F.doubles/2,0]),24*F.length,24*F.doubles)
    ctx.fillStyle='#326672';ctx.fillRect(...xy([-F.single/2,0]),24*F.length,24*F.single)
    for(const [a,b] of F.lines())stroke(ctx,xy(a),xy(b),'#eaf3f2',2.7)
    stroke(ctx,xy([-6.1,F.net]),xy([6.1,F.net]),'#173d42',5)
    ctx.fillStyle='#415f63';ctx.textAlign='center';ctx.font='500 24px sans-serif'
    ctx.fillText('近端',50,222);ctx.fillText('远端',710,222)
    ctx.fillText('左路',380,50);ctx.fillText('右路',380,402)
    if(!m)return
    const dest=xy([m.landing.x,m.landing.y])
    if(m.origin){
      const src=xy(m.origin)
      stroke(ctx,src,dest,green,4,[10,8]);dot(ctx,src,10,green)
    }
    dot(ctx,dest,15,'#ffb54855',orange);dot(ctx,dest,7,orange)
  }
  const cornerNames=['近端左角','近端右角','远端右角','远端左角']
  // Compare painted lines at contact and bounce against the fixed calibration frame.
  // Only reject on strong evidence of camera movement, not on an isolated occlusion.
  function lineProfile(frame,projection=cal){
    if(frame.readyState<2||!projection)return null
    const c=document.createElement('canvas'),w=c.width=Math.min(960,frame.videoWidth)
    const h=c.height=Math.round(w*frame.videoHeight/frame.videoWidth)
    const ctx=c.getContext('2d')
    ctx.drawImage(frame,0,0,w,h)
    const rgba=ctx.getImageData(0,0,w,h).data
    const luma=(x,y)=>{
      const i=(Math.round(y)*w+Math.round(x))*4
      return (rgba[i]+2*rgba[i+1]+rgba[i+2])/4
    }
    const support=[]
    for(const line of F.lines()){
      const [[x,y],[u,d]]=line.map(p=>{const [i,j]=projection.image(p);return [i*w,j*h]})
      const len=Math.hypot(u-x,d-y),dx=(d-y)/len,dy=(x-u)/len
      for(let k=1;k<40;k++){
        const px=x+(u-x)*k/40,py=y+(d-y)*k/40
        if(px<9||py<9||px>w-10||py>h-10)continue
        const sample=n=>luma(px+n*dx,py+n*dy)
        const value=Math.max(...[-3,-2,-1,0,1,2,3].map(sample))
        support.push(value>105&&value-Math.max(sample(-8),sample(8))>18)
      }
    }
    return support
  }
  function shifted(ref,check){
    if(!ref||!check)return false
    const n=ref.filter(Boolean).length
    return n>=50&&check.filter((ok,i)=>ok&&ref[i]).length<n*.42
  }
  function verifyFrame(t){
    if(t!==now()||v.seeking){
      if(t!==now())jump(t)
      toast('请在目标帧加载完成后核对标记。');return false
    }
    if(shifted(reference,lineProfile(v))){
      toast('场线与标定画面明显错位，请选用固定机位片段并重新标定。');return false
    }
    return true
  }
  async function lockCourt(){
    try{cal=F.calibration(corners,kind)}catch(e){toast(e.message);return}
    if(!s.sim){
      const signal=pending('分析整段球路','正在检查击球和落点…')
      try{
        const player=await reader(s.url,signal)
        const next={...s,kind,widthMode,scale}
        await analyse(next,player,signal,corners)
        if(signal.aborted)return
        s=next;dialog.close();applyBatch();window.scrollTo({top:0})
      }catch(e){if(!signal.aborted)fail(e)}
      return
    }
    reference=s.sim?null:lineProfile(v)
    calibrated=true;index=0;history=[]
    shots=F.suggest(s.frames,cal,s.width/s.height)
    if(!shots.length)shots.push(empty())
    mode='start';lines=false
    if(shot().start)jump(shot().start.t)
    render()
  }
  function selectShot(i){
    v.pause();index=i;history=[]
    const a=shot()
    mode=!a.start?.confirmed?'start':!a.end?.confirmed&&!a.auto?'end':'review'
    if(a.start)jump(a.start.t)
    render()
  }
  function saveUndo(){
    if(history.length>=20)history.shift()
    history.push({data:structuredClone(shot()),mode})
    delete shot().ai
    if(shot().auto)shot().corrected=true
  }
  function setStart(pt){
    if(!verifyFrame(now()))return
    saveUndo()
    const start={t:now(),p:pt,confirmed:true,manual:true}
    const path=F.follow(s.frames,start,s.width/s.height,3*(scale||1))
    shots[index]={start,path,end:F.bounce(path,cal,s.width/s.height),thumbnail:imageData(v,480)}
    mode='foot';render()
  }
  function setEnd(t,p){
    const a=shot()
    if(t<=a.start.t){toast('请先前进到击球后的首次触地帧。');return}
    if(!verifyFrame(t))return
    const end={t,p,confirmed:true}
    try{F.calculate(cal,a.start,a.foot,end,s.times,scale||1)}catch(e){toast(e.message);return}
    saveUndo()
    a.end=end;delete a.reason;mode='review';jump(t);render()
  }
  function setPoint(p){
    v.pause()
    if(mode==='court'){
      if(corners.length===4){toast('四个角已经标出，若需修改可撤销上一个角。');return}
      corners.push(p)
      if(corners.length===4){try{cal=F.calibration(corners,kind)}catch(e){corners.pop();toast(e.message)}}
    }else if(mode==='start'){
      if(shot().start?.confirmed&&shot().end?.confirmed){
        modal('重新标记击球','当前球的轨迹、落点和 AI 结果将重新计算。',button('replaceHit','重新标记'))
        $('replaceHit').onclick=()=>{dialog.close();setStart(p)}
        return
      }
      return setStart(p)
    }else if(mode==='foot'){
      const a=shot(),[x,y]=cal.world(p)
      if(!verifyFrame(a.start.t))return
      if(!Number.isFinite(x+y)||Math.abs(x)>12||y<-10||y>F.net+1){toast('请选择近场击球位置正下方的地面。');return}
      if(p[1]<=a.start.p[1]){toast('请在球心下方点出地面位置。');return}
      saveUndo();a.foot=p;mode=a.end?.confirmed?'review':'end'
      if(a.end)jump(a.end.t)
    }else if(mode==='end')return setEnd(now(),p)
    else if(mode==='path'){
      const a=shot()
      if(now()<=a.start.t||(a.end?.confirmed&&now()>=a.end.t)){toast('请在击球与首次落地之间标记球心。');return}
      saveUndo()
      const pt={t:now(),p,manual:true}
      const update=F.follow(s.frames,pt,s.width/s.height,3*(scale||1))
      const next=a.path.find(q=>q.t>pt.t&&q.manual)
      a.path=[...a.path.filter(q=>q.t<pt.t),...update.filter(q=>!next||q.t<next.t),...a.path.filter(q=>next&&q.t>=next.t)]
      if(!a.end?.confirmed)a.end=F.bounce(a.path,cal,s.width/s.height)
    }
    render()
  }
  function cursor(e){
    const rect=trail.getBoundingClientRect(),[x,y,w,h]=size()
    return [(e.clientX-rect.left-x)/w,(e.clientY-rect.top-y)/h]
  }
  function magnify(e){
    if(!v.paused||mode==='review'||v.readyState<2)return
    const [x,y]=cursor(e),m=$('zoom'),ctx=m.getContext('2d')
    m.style.right=x>.6?'auto':'10px';m.style.left=x>.6?'10px':'auto';m.hidden=false
    ctx.clearRect(0,0,246,246)
    ctx.drawImage(v,x*v.videoWidth-36,y*v.videoHeight-36,72,72,0,0,246,246)
    for(const k of [-1,1]){
      stroke(ctx,[123+k*5,123],[123+k*32,123],green,2);stroke(ctx,[123,123+k*5],[123,123+k*32],green,2)
    }
    dot(ctx,[123,123],2,orange,null)
  }
  trail.onpointerdown=e=>{v.pause();editing=true;trail.setPointerCapture(e.pointerId);magnify(e)}
  trail.onpointermove=magnify
  trail.onpointerup=e=>{
    $('zoom').hidden=true
    if(!editing)return
    editing=false
    const p=cursor(e)
    if(p.some(n=>n<0||n>1))return
    if(stillFrame())return
    if(mode==='review')$('runFlight').click()
    else setPoint(p)
  }
  trail.onpointercancel=trail.onpointerleave=()=>{$('zoom').hidden=true;editing=false}
  function changeMode(step){
    v.pause();mode=step
    if((step==='foot'||step==='start')&&shot().start)jump(shot().start.t)
    if(step==='end'&&shot().end)jump(shot().end.t)
    render()
  }
  function replay(){
    const a=shot()
    if(!a.start||!s.url)return
    jump(a.start.t)
    replayStop=(a.end||a.path.at(-1)||a.start).t+.25
    v.play().catch(()=>toast('无法播放视频。'))
  }
  function renderEdit(){
    const a=shot(),n=corners.length
    const steps=[['court','标定球场',false],['start','击球',!calibrated],['foot','地面点',!a.start?.confirmed],['end','落点',!a.start?.confirmed],['review','复盘',!a.end?.confirmed&&!a.auto]]
    $('flightSteps').innerHTML=steps.map(([key,name,disabled],i)=>'<button data-step="'+key+'" '+(disabled?'disabled':'')+' class="'+(key===mode?'active':'')+'"><b>'+(i+1)+'</b>'+name+'</button>').join('')
    $('flightSteps').querySelectorAll('button').forEach(b=>b.onclick=()=>{
      if(b.dataset.step==='court'&&calibrated){setup();return}
      changeMode(b.dataset.step)
    })
    const body=$('editBody')
    let title,copy,actions=[]
    const add=(id,text,fn,kind='light')=>actions.push({id,text,fn,kind})
    if(mode==='court'){
      title=n<4?'点击画面中的'+cornerNames[n]+'　'+n+' / 4':'核对虚线与球场白线'
      copy=n<4?kinds[kind]+'，依次标记近左、近右、远右、远左。'+(kind==='service'?'选择两条发球线与单打边线的交点。':'点击底线与对应边线交点。')+'按住画面可放大。':'请核对发球线与边线。整个片段须保持机位固定，镜头移动会使标定失效。'
      if(n)add('popCorner','撤销上一个角',()=>{corners.pop();cal=null;render()})
      if(n===4)add('lockCourt','标线吻合，查找击球',lockCourt,'primary')
    }else if(mode==='start'){
      title=a.start?'核对击球帧与球心':'逐帧找到击球，点击球心'
      copy='拖动时间轴，用左右方向键逐帧微调。点击画面内近场球员击出时的网球，系统会向后追踪。'
      if(a.start&&!a.start.confirmed)add('useStart','确认候选击球',()=>{if(verifyFrame(a.start.t))setStart(a.start.p)},'primary')
      if(a.start?.confirmed)add('toFoot','定位地面点',()=>changeMode('foot'),'primary')
    }else if(mode==='foot'){
      title='点出击球时网球正下方的地面'
      copy='参考脚下的场地标线，估计球心垂直投到地面的位置。不要点空中的球。若无法估计，可以只分析轨迹和落点。'
      add('noFoot','跳过测速',()=>{saveUndo();delete a.foot;changeMode('end')})
    }else if(mode==='end'){
      title=a.end?'核对第一跳的触地点':'找到首次落地帧，点击触地处'
      copy='在球反弹前后逐帧查看。点击球与场地接触的位置即可修正落点。若落地不可见，请保留未确认状态。'
      if(a.end)add('useEnd',a.end.confirmed?'保留当前落点':'确认候选落点',()=>setEnd(a.end.t,a.end.p),'primary')
      add('fixPath','修正轨迹',()=>changeMode('path'))
    }else if(mode==='path'){
      title='逐帧补标网球中心'
      copy='在轨迹中断或识别错误处点击真实球心，将从这一帧重新追踪至下一处手动标记。已确认的落点保持不变。'
      add('toEnd',a.end?.confirmed?'查看结果':'核对落点',()=>changeMode(a.end?.confirmed?'review':'end'),'primary')
      if(a.path.length>1)add('trimPath','移除本帧起的追踪点',()=>{saveUndo();a.path=a.path.filter(p=>p.t<now()||p===a.start);if(!a.end?.confirmed)a.end=null;render()})
    }else{
      title='击球 '+fmt(a.start.t)+(a.end?'　→　首次落地 '+fmt(a.end.t):'　·　未见可靠第一跳')
      copy=a.end?'绿色为画面中的网球轨迹，橙色为首次落地位置。'+(coverage()<.6?'球路观测不完整，可补标球心。':'可逐帧检查轨迹是否跟随网球。'):
        '仅显示已追踪的球路。若被对方截击或离开画面，本拍不计入球速和落点统计。'
      if(a.start.inferred)copy+=' 触球时刻由前后轨迹推算，可能受遮挡影响。'
      if(a.partial)copy+=' 视频从发球触拍附近开始，请核对触拍帧。此拍不计入常规球速统计。'
      add('fixPath','修正轨迹',()=>changeMode('path'))
      if(a.end)add('toFoot',a.foot?'修改地面点':'补充测速',()=>changeMode('foot'))
      if(a.auto)add('excludeShot',a.excluded?'恢复统计':'排除误检',()=>{a.excluded=!a.excluded;render()})
      add('replay','回看这一球',replay,'primary')
    }
    if(mode!=='court'&&history.length)add('undoFlight','撤销',()=>{const last=history.pop();shots[index]=last.data;changeMode(last.mode)})
    body.innerHTML='<h3>'+title+'</h3><p class="muted">'+copy+'</p><div class="row">'+actions.map(a=>button(a.id,a.text,a.kind)).join('')+'</div>'
    for(const action of actions)$(action.id).onclick=action.fn
  }
  function coverage(a=shot()){
    const stop=a.end||a.path.at(-1)
    if(!stop||!a.start)return 0
    const first=nearest(s.times,a.start.t),last=nearest(s.times,stop.t)
    const step=s.step||1
    return Math.min(1,a.path.filter(p=>p.t<=stop.t).length/Math.max(1,1+Math.round((last-first)/Math.max(1,step))))
  }
  function inspectShot(i){
    selectShot(i);$('courtDeck').scrollIntoView({block:'start',behavior:'smooth'})
  }
  function gallery(){
    const grid=$('trailCards')
    grid.replaceChildren()
    if(!$('gallery').open||$('gallery').hidden)return
    const w=480,h=Math.round(w*s.height/s.width)
    const circle=([x,y],r,c)=>'<circle cx="'+x*w+'" cy="'+y*h+'" r="'+r+'" fill="'+c+'" stroke="#182e39" stroke-width="1.5"/>'
    shots.forEach((a,i)=>{
      if(!a.thumbnail||!galleryIds.has(i))return
      const card=document.createElement('button')
      const pts=a.path.filter(p=>!a.end||p.t<=a.end.t)
      let prev=a.start
      const line=pts.map(point=>{
        const cmd=(point.t-prev.t)/(scale||1)>.12?'M':'L'
        prev=point
        return cmd+(point.p[0]*w).toFixed(2)+' '+(point.p[1]*h).toFixed(2)
      }).join('')
      const d='M'+a.start.p[0]*w+' '+a.start.p[1]*h+line
      let m
      try{m=calculate(a)}catch{}
      card.innerHTML='<figure><img loading="lazy" alt="" src="'+a.thumbnail+'"><svg viewBox="0 0 '+w+' '+h+'" aria-hidden="true">'+
        '<path d="'+d+'" fill="none" stroke="#153b43" stroke-width="4"/><path d="'+d+'" fill="none" stroke="'+green+'" stroke-width="2.4"/>'+
        circle(a.start.p,4.3,green)+(a.end?.confirmed?circle(a.end.p,5.6,orange):'')+'</svg></figure>'+
        '<footer><b>第 '+(i+1)+' 拍'+(a.serve?' · 发球':'')+'</b><time>'+clock(a.start.t)+'</time><strong>'+(m?.speed?m.speed.toFixed(1)+' km/h':m?'仅落点':'仅轨迹')+'</strong></footer>'
      card.onclick=()=>inspectShot(i)
      grid.append(card)
    })
  }
  $('gallery').ontoggle=gallery
  function overview(){
    const container=$('overview')
    $('audioCues').hidden=!s.url||!s.soundCues?.length||shots.some(a=>a.start?.confirmed&&!a.excluded)
    container.hidden=$('seeAll').hidden=(!s.batch&&!s.sim)||!calibrated
    $('saveFlight').hidden=container.hidden||!!s.sim||!!s.archive||!shots.some(a=>a.start?.confirmed&&!a.excluded)
    $('gallery').hidden=true
    $('batchNotice').hidden=!s.notice
    $('batchNotice').textContent=s.notice||''
    if(container.hidden)return
    const rows=[]
    shots.forEach((a,i)=>{
      if(!a.start?.confirmed||a.excluded)return
      let m
      try{m=calculate(a)}catch{}
      const reason=!m?a.reason||'未确认第一跳':!scale?'倍率未知':!m.speed?'测速条件不足':
        a.partial?'片头发球 · 请核对触拍帧':a.start.inferred?'触拍受遮挡 · 推算':m.dt<.32?'飞行时间短 · 误差较大':
        a.streak&&m.origin?.[1]>F.net-6.4?'网前触拍 · 建议复核':''
      let origin=m?.origin
      if(!origin&&a.foot){
        const [x,y]=cal.world(a.foot)
        if(Math.abs(x)<=12&&y>=-10&&y<=F.net+1)origin=[x,y]
      }
      rows.push({index:i,t:a.start.t,speed:m?.speed||null,dt:scale?m?.dt:null,landing:m?.landing||null,
        origin,endT:(a.end||a.path.at(-1)||a.start).t,
        coverage:coverage(a),reason,auto:a.auto&&!a.corrected,selected:i===index})
    })
    galleryIds=new Set(Overview.filterRows(rows,filter).map(r=>r.index))
    $('gallery').hidden=!shots.some((a,i)=>a.thumbnail&&galleryIds.has(i))
    gallery()
    Overview.render(container,rows,inspectShot,{filter,view,showTrack,movement:s.movement,scale,sim:s.sim,
      width:widthMode==='单打'?F.single:F.doubles,
      onView:key=>{view=key;overview()},onTrack:()=>{showTrack=!showTrack;overview()},
      onClips:s.clip?list=>Clips.open(s,list,scale):null,
      onPlay:s.url?playList:null,onFilter:next=>{
      sequence=null;replayStop=null;v.pause()
      filter=next
      const list=Overview.filterRows(rows,filter)
      if(list.length&&!list.some(r=>r.index===index))selectShot(list[0].index)
      else overview()
    }})
  }
  $('seeAll').onclick=()=>$('overview').scrollIntoView({block:'start',behavior:'smooth'})
  function resultLines(m){
    const l=m.landing
    return [['一跳位置',l.zone+' · '+l.area],['距远端底线',Math.abs(l.depth).toFixed(2)+' m '+(l.depth>=0?'内':'外')],
      ['距'+widthMode+'边线',Math.abs(l.margin).toFixed(2)+' m '+(l.margin>=0?'内':'外')],
      ['球心轨迹',points().length+' 帧 · 覆盖 '+Math.round(100*coverage())+'%']]
  }
  function render(){
    const a=shot()
    let m,error
    try{m=calculate()}catch(e){error=e.message}
    $('jumpHit').disabled=!a.start;$('jumpEnd').disabled=!a.end
    $('newShot').disabled=!calibrated||!a.start
    $('courtReport').disabled=!m&&(!a.start?.confirmed||!points().length)
    $('compareFlight').hidden=!!s.sim||!a.start?.confirmed||!!a.excluded
    $('shotList').hidden=shots.length===1
    $('shotList').innerHTML=select('shotChoice',shots.map((r,i)=>[i,'第 '+(i+1)+' 球　'+(r.start?clock(r.start.t):'请标记')+'　'+(r.excluded?'已排除':r.auto&&!r.end?'仅轨迹':r.corrected?'已修正':r.auto?'自动估算':r.end?.confirmed?'已复核':'待复核')]),index)
    $('shotChoice').onchange=e=>selectShot(+e.target.value)
    const description=m?.speed?'起止各偏差 1 帧时约 '+Math.round(m.range[0])+'–'+Math.round(m.range[1])+' km/h。仅反映时间误差。':
      error||m?.warning||a.reason||(m?!scale?'视频倍率未知，仅显示落点和轨迹。':'补充击球时球心正下方的地面点即可测速。':'确认击球、地面点和首次落地后估算。')
    $('flightStats').innerHTML='<div class="speedLine"><strong>'+speedText(m)+'</strong><small>km/h</small><span>水平平均速度</span></div>'+
      '<p class="muted">'+description+'</p>'+line('水平位移',m?.distance?m.distance.toFixed(2)+' m':'—')+line('飞行时间',m&&scale?m.dt.toFixed(3)+' s':'—')
    drawMap(m)
    $('placement').innerHTML=m?resultLines(m).map(r=>line(...r)).join('')+(Math.min(Math.abs(m.landing.depth),Math.abs(m.landing.margin))<.3?'<p class="muted">接近场线，无法据此判罚。</p>':''):
      line('首次落地',a.end?'候选 '+fmt(a.end.t):'待标记')+line('球心轨迹',points().length+' 帧')
    $('flightCoach').disabled=!s.sim&&!m
    $('flightCoach').hidden=!!s.archive&&!a.ai
    $('flightCTAText').textContent=s.sim?'上传后场视频开始分析':a.ai?'查看 Codex 分析结果':'用我的 Codex 分析这一球'
    $('flightNote').textContent=(s.sim?'模拟轨迹用于演示，非实测运动员数据。':s.batch?.auto?'自动标定 · ':'')+kinds[kind]+' · '+widthMode+' · '+(!scale?'时间倍率未知':scale===1?'原速':'慢动作 '+scale+' 倍')+'。速度受地面标记与透视误差影响，不代表出拍初速。'
    overview()
    if(s.archive){
      $('flightSteps').hidden=true
      $('editBody').innerHTML='<h3>已保存的球路</h3><p class="muted">'+(s.url?'可逐帧回放，或点击回看选中球路。':'保存时只保留了触拍图，可点击上方图表切换击球，查看轨迹和落点。')+'</p>'+
        (s.url&&a.start?button('replay','回看这一球'):'')
      if($('replay'))$('replay').onclick=replay
    }else{$('flightSteps').hidden=false;renderEdit()}
    refresh()
  }
  $('newShot').onclick=()=>{shots.push(empty());selectShot(shots.length-1)}
  function setup(){
    modal('球场设置','<label class="field">标定参考'+select('settingKind',Object.entries(kinds),kind)+'</label>'+
      '<label class="field">落点参照'+select('settingWidth',[['单打','单打'],['双打','双打']],widthMode)+'</label>'+
      '<label class="field">文件时间倍率'+select('settingRate',[[1,'原速'],[2,'慢动作 2 倍'],[4,'慢动作 4 倍'],[8,'慢动作 8 倍'],[0,'不确定，仅看落点']],scale)+'</label>'+
      '<p class="muted">更换标定参考或重新标定会清除本片段的球路标记。修改参照或倍率会清除已有 AI 建议。</p>',
      button('resetCourt','重新标定','light')+button('applySettings','应用'))
    function apply(reset){
      const next=$('settingKind').value
      const rate=+$('settingRate').value, width=$('settingWidth').value
      if(next!==kind||reset){
        kind=next;cal=null;corners=[];shots=[empty()];index=0;mode='court';calibrated=false;lines=true;history=[]
        delete s.batch;delete s.notice;delete s.movement
      }
      if(rate!==scale||width!==widthMode){
        widthMode=width;scale=rate
        shots.forEach(a=>delete a.ai);history=[]
      }
      dialog.close();render()
    }
    $('resetCourt').onclick=()=>apply(true);$('applySettings').onclick=()=>apply(false)
  }
  $('courtSetup').onclick=setup
  function resultText(m){
    return ['第 '+(index+1)+' 球 · '+widthMode+' · '+(scale?'视频时间倍率 '+scale:'原始时间未知'),
      '击球 '+fmt(shot().start.t)+' → 首次落地 '+fmt(shot().end.t),
      m.speed?'水平平均速度约 '+speedText(m)+' km/h，水平位移 '+m.distance.toFixed(2)+' m，飞行 '+m.dt.toFixed(3)+' s。':'缺少可靠的测速条件，未计算球速。',
      ...resultLines(m).map(r=>r.join('　'))].join('\n')
  }
  function report(){
    const a=shot()
    let m
    try{m=calculate()}catch(e){toast(e.message);return}
    if(!a.start?.confirmed)return
    const trailOnly='第 '+(index+1)+' 球 · 击球 '+fmt(a.start.t)+'\n'+(a.reason||'未确认第一跳')+
      '。仅导出跟踪到的球心位置。\n轨迹覆盖 '+Math.round(coverage()*100)+'%'
    const content=['SwingLab · 全场球路分析'+(s.sim?'（模拟示例）':''),s.name,m?resultText(m):trailOnly,
      m?.speed?'起止各偏差一帧对应 '+m.range.map(Math.round).join('–')+' km/h。未包含标定、机位和地面点误差。':'',
      '俯视图虚线表示水平位移。二维球心轨迹只能反映画面内的运动。此速度不代表出拍初速，落点不作为压线判罚。',
      a.ai?'\nCodex 复盘\n'+a.ai:''].filter(Boolean).join('\n')
    const photo=m?$('courtMap').toDataURL():a.thumbnail
    modal('球路报告','<div id="paper">'+(photo?'<img id="flightPhoto" alt="'+(m?'俯视落点示意':'触拍画面')+'" src="'+photo+'">':'')+'<p class="aiText" id="flightReportText"></p></div>',
      button('exportPoints','下载轨迹 CSV','light')+button('printFlight','打印 / 保存 PDF'),true)
    $('flightReportText').textContent=content
    $('printFlight').onclick=()=>window.print()
    $('exportPoints').onclick=()=>{
      const rows=points().map(q=>[q.t,q.p[0].toFixed(6),q.p[1].toFixed(6),q.t===a.start.t?'击球':q.manual?'手动':'识别'])
      if(m)rows.push([a.end.t,...a.end.p.map(n=>n.toFixed(6)),'首次触地'])
      const csv='\ufeff视频秒数,图像水平比例,图像垂直比例,来源\n'+rows.map(row=>row.join(',')).join('\n')
      const link=document.createElement('a')
      link.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
      link.download='SwingLab-球路-'+(index+1)+'.csv';link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),1000)
    }
  }
  $('courtReport').onclick=report
  $('compareFlight').onclick=()=>{
    const a=shot()
    let m
    try{m=calculate()}catch(e){toast(e.message);return}
    Review.flight(s,a,cal,scale,m,coverage(),widthMode,points(),index)
  }
  function answer(){
    modal('Codex 球路复盘','<div class="box row">'+icon('Codex',21)+'第 '+(index+1)+' 球 · '+fmt(shot().start.t)+' → '+fmt(shot().end.t)+'</div><p id="flightAnswer" class="aiText"></p>',
      (s.archive?'':button('flightAgain','重新分析','light'))+button('aiReport','查看报告'))
    $('flightAnswer').textContent=shot().ai
    if($('flightAgain'))$('flightAgain').onclick=()=>coach(true)
    $('aiReport').onclick=report
  }
  function markedFrame(reader,t,a,path){
    const c=document.createElement('canvas'),ctx=c.getContext('2d')
    const r=Math.min(1,1450/s.width,1450/s.height)
    c.width=s.width*r;c.height=s.height*r
    ctx.drawImage(reader,0,0,c.width,c.height)
    const pt=t===a.end.t?a.end.p:path.find(q=>q.t===t)?.p
    if(pt)dot(ctx,[pt[0]*c.width,pt[1]*c.height],Math.max(8,c.width/85),'transparent',t===a.end.t?orange:green)
    if(t===a.start.t&&a.foot)dot(ctx,[a.foot[0]*c.width,a.foot[1]*c.height],5,blue)
    return c.toDataURL('image/jpeg',.86)
  }
  async function coach(retry=false){
    if(s.sim){$('upload').click();return}
    const a=shot()
    if(a.ai&&!retry){answer();return}
    if(s.archive){toast('请从原视频分析页发起新的教练复盘。');return}
    if(codexBusy)return
    let m
    try{m=calculate()}catch(e){toast(e.message);return}
    if(!m){toast('请先核对击球帧和首次落地。');return}
    modal('用我的 Codex 分析球路','<p id="flightWait" class="muted">正在提取击球、飞行和落地画面…</p>')
    const guard=$('flightWait')
    const path=points(),i=nearest(s.times,a.start.t),j=nearest(s.times,a.end.t)
    const near=t=>path.reduce((best,p)=>Math.abs(p.t-t)<Math.abs(best.t-t)?p:best,path[0]).t
    const interior=[.22,.48,.74].map(f=>{
      const t=a.start.t+(a.end.t-a.start.t)*f
      return Math.abs(near(t)-t)<.06?near(t):s.times[nearest(s.times,t)]
    })
    const stamps=[...new Set([s.times[i],s.times[i+1],...interior,s.times[j-1],s.times[j],s.times[j+1]])].filter(Number.isFinite).sort((a,b)=>a-b)
    const images=[]
    try{
      await status()
      const readerVideo=await reader(s.url)
      for(const t of stamps){
        if(!dialog.open||$('flightWait')!==guard)return
        await seek(readerVideo,t)
        images.push({time:t,src:markedFrame(readerVideo,t,a,path)})
      }
    }catch(e){if($('flightWait')===guard)fail(e);return}
    if(!dialog.open||$('flightWait')!==guard)return
    const track=path.filter((_,i)=>i%Math.ceil(path.length/40)===0).map(q=>[q.t,...q.p])
    const payload={mode:'flight',confirm:true,frames:images.map(q=>({time:q.time,jpeg:q.src.split(',')[1]})),
      hit:a.start.t,end:a.end.t,scale,widthMode,kind,origin:m.origin||null,landing:[m.landing.x,m.landing.y],
      speed:m.speed??null,range:m.range??null,track,coverage:coverage(),auto:!!a.auto,inferred:!!a.start.inferred}
    const known=env.codex==='ready'
    modal('用我的 Codex 分析球路','<div class="photos">'+images.map(q=>'<div><img src="'+q.src+'" alt="球路关键帧"><small>'+fmt(q.time)+'</small></div>').join('')+
      '<p class="muted" style="white-space:pre-line">'+ESC(resultText(m))+'</p>'+
      '<div class="note">'+icon('ShieldCheck',18)+'确认后，将用本机个人 Codex 向 OpenAI 发送以上 '+images.length+' 张标记图、时间、'+track.length+' 个画面轨迹点和本球测量数据，消耗账号额度。画面中可能包含人脸。不会附上视频、音频或文件名。</div>'+
      (known?'':'<p class="error">'+stateText[env.codex]+'</p>'),known?button('sendFlight',icon('Codex')+'确认发送并分析'):'',true)
    if(!known)return
    $('sendFlight').onclick=async()=>{
      if(codexBusy)return
      codexBusy=true
      modal('Codex 正在复盘球路','<p class="bodyCopy">正在核对飞行轨迹、速度估计和落点深度。</p><div class="loading"></div>','',false,true)
      try{
        const result=await (await post('codex',JSON.stringify(payload))).json()
        if(!result.message)throw Error('Codex 未返回文字。')
        a.ai=result.message;render();answer()
      }catch(e){modal('分析未完成','<p>'+ESC(e.message)+'</p>',button('tryFlight','返回预览'));$('tryFlight').onclick=()=>coach(true)}
      finally{codexBusy=false}
    }
  }
  $('flightCoach').onclick=()=>coach()
  return {open,leave,guide,coach,analyse,restore}
})()

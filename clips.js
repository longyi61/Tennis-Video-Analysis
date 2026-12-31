'use strict'
const Clips=(()=>{
  function merge(ranges,duration,min=.001){
    const result=[]
    for(const [a,b] of ranges.slice().sort((p,q)=>p[0]-q[0])){
      if(!Number.isFinite(a)||!Number.isFinite(b)||a<0||b>duration||b-a<min-1e-8)throw Error('请检查所选片段的时间，片段须在视频内且至少包含一帧。')
      const last=result.at(-1)
      if(last&&a<=last[1])last[1]=Math.max(last[1],b)
      else result.push([a,b])
    }
    if(result.length>600)throw Error('一次最多导出 600 段，请减少所选片段。')
    return result
  }
  function bounds(r,rate,duration){
    const lead=.55*(rate||1),tail=.4*(rate||1)
    const clip=t=>Math.min(duration,Math.max(0,Math.round(t*1000)/1000))
    return [clip(r.t-lead),clip(Math.max(r.t+tail,r.endT||0)+tail)]
  }
  function open(source,rows,scale){
    const duration=Math.floor(1000*Math.min(source.duration,source.streamDuration||source.duration))/1000
    const field=(i,label,t)=>'<input type="number" aria-label="第 '+i+' 球'+label+'秒数" min="0" max="'+duration+'" step=".001" value="'+t.toFixed(3)+'">'
    const list=rows.map(r=>{
      const [a,b]=bounds(r,scale,duration),i=r.index+1
      return '<div class="clip-row"><label><input type="checkbox" checked aria-label="选择第 '+i+' 球"><b>第 '+i+' 球</b><small>'+(r.speed?r.speed.toFixed(1)+' km/h':'未测速')+'</small></label>'+
        field(i,'开始',a)+field(i,'结束',b)+'<button aria-label="预览第 '+i+' 球" title="预览这一球">'+icon('Play',16)+'</button></div>'
    }).join('')
    modal('剪辑击球合辑','<div class="clip-edit"><div class="clip-left"><video id="clipVideo" muted playsinline preload="auto"></video><div class="clip-info"><strong id="clipTime"></strong><span id="clipNow"></span></div></div>'+
      '<div class="clip-right"><div class="clip-row clip-head"><label><input id="clipAll" type="checkbox" checked>全选</label><span>开始 / 秒</span><span>结束 / 秒</span><span>试看</span></div>'+
      '<div id="clipList">'+list+'</div></div></div>'+
      '<p class="muted clip-hint">按原片时间顺序合并重叠片段。仅在本机生成原速、无声 MP4，保留原画面，最长边 1920 像素。</p>',
      button('clipPreview','预览合辑','light')+button('clipExport',icon('Download',16)+'导出 MP4'),true)
    const video=$('clipVideo'),preview=$('clipPreview'),save=$('clipExport'),all=$('clipAll'),listBox=$('clipList')
    const entries=[...listBox.children].map(el=>{
      const [check,start,end]=el.querySelectorAll('input')
      return {el,check,start,end,play:el.querySelector('button')}
    })
    const selected=()=>entries.filter(e=>e.check.checked)
    const ranges=segs=>merge(segs.map(({start,end})=>[start.valueAsNumber,end.valueAsNumber]),duration,1/source.fps)
    let loop=0,controller=null
    const time=$('clipNow')
    function stop(){
      cancelAnimationFrame(loop);loop=0;video.pause()
      preview.textContent='预览合辑'
    }
    function update(){
      stop()
      $('error').hidden=true
      const segs=selected(),n=segs.length
      all.checked=n===entries.length;all.indeterminate=n>0&&!all.checked
      preview.disabled=save.disabled=!n
      $('clipTime').textContent='已选 '+n+' 球'
      try{
        const cuts=ranges(segs),total=cuts.reduce((s,[a,b])=>s+b-a,0)
        $('clipTime').textContent+=' · '+cuts.length+' 段 · '+total.toFixed(2)+' 秒'
      }catch(e){preview.disabled=save.disabled=true;fail(e)}
    }
    function play(segs){
      stop()
      $('error').hidden=true
      let cuts
      try{cuts=ranges(segs)}catch(e){return fail(e)}
      let i=0
      function next(){
        video.currentTime=cuts[i][0]
        video.play().catch(e=>{if(e.name!=='AbortError'&&video.isConnected&&dialog.open){stop();fail(e)}})
      }
      function tick(){
        if(!video.seeking&&(video.ended||video.currentTime>=cuts[i][1])){
          if(++i===cuts.length){stop();return}
          next()
        }
        loop=requestAnimationFrame(tick)
      }
      next();loop=requestAnimationFrame(tick)
      preview.textContent='暂停预览'
    }
    video.ontimeupdate=()=>time.textContent=video.currentTime.toFixed(2)+' s'
    video.src=source.url
    video.currentTime=bounds(rows[0],scale,duration)[0]
    for(const e of entries)e.play.onclick=()=>play([e])
    all.onchange=()=>{for(const e of entries)e.check.checked=all.checked;update()}
    listBox.oninput=update
    preview.onclick=()=>loop?stop():play(selected())
    dialog.addEventListener('close',()=>{
      stop();controller?.abort()
      video.removeAttribute('src');video.load()
    },{once:true})
    update()
    save.onclick=async()=>{
      stop()
      const meta=new TextEncoder().encode(JSON.stringify(ranges(selected())))
      const header=new DataView(new ArrayBuffer(4))
      header.setUint32(0,meta.length)
      const blob=new Blob([header.buffer,meta,source.clip])
      controller=new AbortController()
      const {signal}=controller
      const controls=[all,preview,save,...listBox.querySelectorAll('input,button')]
      controls.forEach(b=>b.disabled=true)
      const old=save.innerHTML
      save.textContent='正在本机导出…'
      try{
        const response=await post('highlights',blob,signal)
        const result=await response.blob()
        if(signal.aborted||!video.isConnected||!dialog.open)return
        const link=document.createElement('a')
        link.href=URL.createObjectURL(result)
        link.download='SwingLab-击球合辑.mp4';link.click()
        setTimeout(()=>URL.revokeObjectURL(link.href),30000)
        dialog.close();toast('合辑已生成，正在下载 MP4。')
      }catch(e){
        if(!signal.aborted&&video.isConnected){
          controls.forEach(b=>b.disabled=false)
          save.innerHTML=old;fail(e)
        }
      }
    }
  }
  return {open,bounds,merge}
})()
if(typeof module!=='undefined')module.exports=Clips

'use strict'
window.tableVoice=(()=>{
 const peers=new Map()
 let owner='',mic=null,wanted='',ticket=0,press=null,hear=true
 const el=id=>document.getElementById(id)
 const hold=el('hold'),live=el('live'),listen=el('listen')
 const supported=!!(window.RTCPeerConnection&&navigator.mediaDevices?.getUserMedia)
 const tell=(q,msg)=>{
   if(peers.get(q.id)!==q||socket?.readyState!==1)return
   send('voice',{to:q.id,target:q.key,data:btoa(JSON.stringify(msg))})
 }
 function paint(){
   hold.classList.toggle('sending',!!mic&&wanted==='hold')
   hold.querySelector('span').textContent=wanted==='hold'?(mic?'松开静音':'请求中…'):'按住说话'
   hold.disabled=wanted==='live'
   live.textContent=wanted==='live'?(mic?'关麦':'取消开麦'):'常开麦'
   live.classList.toggle('sending',wanted==='live')
   live.setAttribute('aria-pressed',String(wanted==='live'))
   listen.textContent=!hear?'恢复收听':[...peers.values()].some(q=>q.blocked)?'点听语音':'收听中'
   listen.setAttribute('aria-pressed',String(hear))
   if(!s)return
   for(const p of s.seats.filter(Boolean)){
     const seat=el('player'+p.id)
     if(!seat)continue
     const talking=p.id===s.me?!!mic:peers.get(p.id)?.active
     seat.classList.toggle('talking',!!talking)
   }
 }
 function play(q){
   q.el.muted=!hear
   if(!hear||!q.el.srcObject)return
   q.el.play().then(()=>{if(q.blocked){q.blocked=false;paint()}}).catch(()=>{q.blocked=true;paint()})
 }
 function drop(q){
   if(peers.get(q.id)!==q)return
   peers.delete(q.id)
   clearTimeout(q.retry)
   q.pc.close()
   q.el.srcObject=null;q.el.remove()
 }
 function setTrack(q){
   if(!q.sender)return
   const track=mic
   q.sender.replaceTrack(track).then(()=>{
     if(mic===track)tell(q,{mic:!!track})
   }).catch(()=>{if(track&&peers.get(q.id)===q)toast('语音暂未接通，可继续出牌')})
 }
 function link(p){
   const pc=new RTCPeerConnection(socket.peer?.options?.config||{iceServers:[{urls:'stun:stun.cloudflare.com:3478'}]})
   const a=document.createElement('audio')
   a.autoplay=true;a.setAttribute('playsinline','');a.muted=!hear
   el('speakers').append(a)
   const q={pc,id:p.id,key:p.voice,el:a,sender:s.me>p.id?pc.addTransceiver('audio',{direction:'sendrecv'}).sender:null,
     inbound:Promise.resolve(),early:[]}
   peers.set(p.id,q)
   pc.ontrack=e=>{a.srcObject=new MediaStream([e.track]);play(q)}
   pc.onicecandidate=e=>{if(e.candidate)tell(q,{ice:e.candidate.toJSON()})}
   pc.onconnectionstatechange=()=>{
     if(pc.connectionState==='connected'){tell(q,{mic:!!mic});clearTimeout(q.retry)}
     if(['disconnected','failed'].includes(pc.connectionState)){
       q.active=false;paint()
       clearTimeout(q.retry)
       if(s?.me>p.id)q.retry=setTimeout(()=>offer(q,true),3000)
     }
   }
   if(mic)setTrack(q)
   if(s.me>p.id)offer(q,false)
 }
 async function offer(q,restart){
   try{
     await q.pc.setLocalDescription(await q.pc.createOffer({iceRestart:restart}))
     tell(q,{desc:q.pc.localDescription.toJSON()})
   }catch(e){console.warn('Voice offer',e.message)}
 }
 function signal(m){
   const q=peers.get(m.from)
   if(!q||q.key!==m.source||s?.seats[s.me]?.voice!==m.target)return
   q.inbound=q.inbound.then(async()=>{
     if(peers.get(q.id)!==q)return
     const data=JSON.parse(atob(m.data)),pc=q.pc
     if(typeof data.mic==='boolean'){q.active=data.mic;paint();return}
     if(data.ice){
       if(pc.remoteDescription)await pc.addIceCandidate(data.ice)
       else if(q.early.length<40)q.early.push(data.ice)
     }else if(data.desc){
       const offer=data.desc.type==='offer'
       if(offer!==(q.id>s.me)||!['offer','answer'].includes(data.desc.type))return
       await pc.setRemoteDescription(data.desc)
       for(const ice of q.early.splice(0))await pc.addIceCandidate(ice)
       if(offer){
         const tr=pc.getTransceivers().find(t=>t.receiver.track.kind==='audio' && t.mid!==null)
         tr.direction='sendrecv'
         q.sender=tr.sender
         if(mic)setTrack(q)
         await pc.setLocalDescription(await pc.createAnswer())
         tell(q,{desc:pc.localDescription.toJSON()})
       }
     }
   }).catch(e=>console.warn('Voice receive',e.message))
 }
 function stop(){
   ticket++;press=null;wanted=''
   if(mic){mic.enabled=false;mic.stop();mic=null;for(const q of peers.values())setTrack(q)}
   paint()
 }
 async function start(mode){
   if(!s||wanted)return
   if(!supported||!s.seats[s.me].voice){
     press=null
     return toast('此页面不支持通话，请用 Safari 或 Chrome 打开新版牌桌')
   }
   wanted=mode;paint()
   const id=++ticket
   try{
     const stream=await navigator.mediaDevices.getUserMedia({video:false,audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})
     if(id!==ticket||document.hidden||!s){
       stream.getTracks().forEach(t=>t.stop())
       if(!wanted&&s&&!document.hidden)toast('麦克风已授权，请再次按住说话')
       return
     }
     mic=stream.getAudioTracks()[0]
     mic.onended=()=>{if(id===ticket)stop()}
     for(const q of peers.values())setTrack(q)
     paint()
     if(!peers.size)toast('暂无其他支持语音的真人玩家')
     else if(![...peers.values()].some(q=>q.pc.connectionState==='connected'))toast('正在连接语音，若无声音可换系统浏览器')
   }catch(e){
     if(id!==ticket)return
     stop()
     toast(e.name==='NotAllowedError'?'请允许麦克风权限，或用系统浏览器打开':'未检测到可用麦克风')
   }
 }
 function reset(){
   stop();owner=''
   for(const q of peers.values())drop(q)
 }
 function sync(){
   const key=s.seats[s.me].voice
   if(owner!==key){reset();owner=key}
   for(const q of peers.values()){
     const p=s.seats[q.id]
     if(!p?.online||p.voice!==q.key)drop(q)
   }
   if(key&&window.RTCPeerConnection)for(const p of s.seats){
     if(p?.voice&&p.online&&!p.bot&&p.id!==s.me&&!peers.has(p.id)){
       try{link(p)}catch(e){console.warn('Voice connect',e.message)}
     }
   }
   paint()
 }
 hold.oncontextmenu=e=>e.preventDefault()
 hold.onpointerdown=e=>{
   if(press!==null||e.button!==0||wanted)return
   e.preventDefault()
   press=e.pointerId
   try{hold.setPointerCapture(press)}catch{}
   start('hold')
 }
 const release=e=>{if(wanted==='hold'&&press===e.pointerId)stop()}
 for(const type of ['pointerup','pointercancel','lostpointercapture'])window.addEventListener(type,release,true)
 hold.onkeydown=e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();if(!e.repeat)start('hold')}}
 hold.onkeyup=e=>{if([' ','Enter'].includes(e.key)&&wanted==='hold')stop()}
 hold.onblur=()=>{if(wanted==='hold')stop()}
 live.onclick=()=>wanted?stop():start('live')
 listen.onclick=()=>{
   if(![...peers.values()].some(q=>q.blocked)&&hear)hear=false
   else hear=true
   for(const q of peers.values())play(q)
   paint()
 }
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()})
 window.addEventListener('blur',()=>{if(wanted==='hold')stop()})
 window.addEventListener('pagehide',reset)
 window.addEventListener('pageshow',e=>{if(e.persisted&&s)location.reload()})
 document.addEventListener('click',()=>{for(const q of peers.values())if(q.blocked)play(q)})
 return {signal,sync,reset,stop,supported}
})()

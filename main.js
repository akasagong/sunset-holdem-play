'use strict'
const $=id=>document.getElementById(id)
const icon=(key,size=21)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[key]||''}</svg>`
const tool=(act,key,text,cls='tool')=>`<button data-do="${act}" class="${cls}" title="${text}" aria-label="${text}">${icon(key)}</button>`
const btn=(act,key,text,cls='gold',disabled=false)=>`<button data-do="${act}" class="btn ${cls}" ${disabled?'disabled':''}>${key?icon(key):''}${text}</button>`
const fmt=n=>n.toLocaleString('en-US')
const face=i=>`<img src="./face${i}.webp" alt="">`
const card=c=>{
 if (!c) return '<div class="card blank"></div>'
 if (c==='?') return '<div class="card back"><span>♠</span></div>'
 const rank=c[0]==='T'?'10':c[0], suit='♠♥♣♦'['shcd'.indexOf(c[1])]
 return `<div data-card="${c}" class="card ${'hd'.includes(c[1])?'red':''}"><b>${rank}<small>${suit}</small></b><strong>${suit}</strong></div>`
}
const phrases=['好牌！','跟了','漂亮！','想一下','再来一手','加油！']
let size=localStorage.tableSize==='8'?8:6,autoDeadline=0,lastCelebrated=''
const messages=new Map()
function setSize(n){
 size=n;localStorage.tableSize=n
 for(const b of $('sizes').children)b.setAttribute('aria-pressed',String((b.dataset.do==='eight'?8:6)===n))
}
let s=null,socket,deadline,toastTimer,mode='',retry=0,intent=null,audio
let sound=localStorage.muted!=='1', avatar=Number(localStorage.avatar)||0
let room=new URL(location.href).searchParams.get('room')
if (!/^\d{6}$/.test(room)) room=''
const session=()=>JSON.parse(sessionStorage.seat||'null')
function toast(t) {
  ($('modal').open?$('modal'):document.body).append($('toast'))
  $('toast').textContent=t
  $('toast').classList.add('shown')
  clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>$('toast').classList.remove('shown'),2600)
}
function chime(notes=[440],duration=.11) {
 if (!sound || !audio) return
 notes.forEach((n,i)=>{
  const a=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+i*.085
  a.type='sine';a.frequency.value=n
  a.connect(g);g.connect(audio.destination)
  g.gain.setValueAtTime(.075,t);g.gain.exponentialRampToValueAtTime(.001,t+duration)
  a.start(t);a.stop(t+duration)
 })
}
function url(code) {return new URL('./',location.href).href+(code?'?room='+code:'')}
function setRoom(code) {
 room=code
 const v=socket?.relay?.remoteMark||socket?.relay?.identity?.mark||new URL(location.href).searchParams.get('v')
 history.replaceState(null,'',url(code)+(code&&v?'&v='+v:''))
}
function showLobby(){
 $('lobby').hidden=false
 $('game').hidden=true
 document.body.classList.remove('playing')
 $('face').innerHTML=face(avatar)
 $('sizes').hidden=!!room
 setSize(size)
 $('choices').innerHTML=room ?
  btn('enter','DoorOpen','加入房间 '+room)+btn('home','ArrowLeft','返回大厅','green') :
  btn('create','Plus','创建房间')+btn('join','Users','加入房间','green')
 header()
}
function header(){
 $('brand').innerHTML=s ? tool('leave','LogOut','离开房间')+`<button class="room" data-do="invite">${s.code} <small id="route">${socket?.route||'同桌'}</small> ${icon('Copy',14)}</button>`:
 '<div class="logo">♠</div>落日牌局'
 $('tools').innerHTML=(s?tool('records','History','牌局记录'):'')+tool('sound',sound?'Volume2':'VolumeX',sound?'关闭音效':'打开音效')+tool('help','BookOpen','玩法规则')
}
function send(cmd,data={}){
 if(['create','join','resume'].includes(cmd))data.voice=!!window.RTCPeerConnection
 const msg=JSON.stringify({cmd,...data})
 if (socket?.readyState===1) socket.send(msg)
 else if (!s && ['create','join'].includes(cmd)){
   intent=msg
   $('connection').hidden=false
 } else toast('连接恢复后请重试')
}
function reset(code='') {
 tableVoice.reset()
 messages.clear()
 $('effects').replaceChildren()
 lastCelebrated=''
 if(socket?.pending)socket.release()
 sessionStorage.removeItem('seat')
 s=null;closeModal();setRoom(code);showLobby()
}
function connect(){
 const ws=socket=new BrowserTable()
 ws.onopen=()=>{
   retry=0
   $('connection').hidden=true
   const seat=session()
   if (seat && seat.code===room) send('resume',seat)
   else if (intent) {ws.send(intent);intent=null}
 }
 ws.onmessage=e=>{
   if(ws!==socket)return
   const m=JSON.parse(e.data)
   if(m.voice)return tableVoice.signal(m)
   if(m.connectionError){
     closeModal()
     modal('retry','暂时进不了房间','<p id="why"></p><p class="notice">微信中可点右上角菜单，用系统浏览器打开。切换时请房主保持在线。</p>'+btn('retry','RotateCcw','重新连接','gold wide')+btn('home','ArrowLeft','回到大厅','green wide'))
     $('why').textContent=m.connectionError
     $('modal').dataset.code=m.code
     return
   }
   if (m.error){if(m.reset)reset(room);toast(m.error);return}
   if (m.left) return reset()
   if (m.key){sessionStorage.seat=JSON.stringify(m);setRoom(m.code);closeModal()}
   if (m.state){
     const prev=s
     s=m.state
     deadline=Date.now()+s.remaining
     autoDeadline=s.nextIn?Date.now()+s.nextIn:0
     if (s.phase==='end'&&prev?.phase!=='end') chime(s.seats[s.me].gain?[523,659,784,1046]:[392,294],.35)
     else if (s.options&&prev?.serial!==s.serial) chime([740,988],.24)
     else if (prev?.board.length!==s.board.length) chime([350,400])
     if (mode==='raise' && (!s.options||prev?.serial!==s.serial)) closeModal()
     if (mode==='records') records()
     table()
     tableVoice.sync()
     if(s.phase==='end')celebrate()
     else $('effects').replaceChildren()
   }
   if (m.emote!=null) {
     const msg={text:m.text||phrases[m.emote]}
     messages.set(m.id,msg)
     const el=$('bubble'+m.id)
     if(el)el.textContent=msg.text
     setTimeout(()=>{if(messages.get(m.id)===msg){messages.delete(m.id);const b=$('bubble'+m.id);if(b)b.textContent=''}},3200)
   }
 }
 ws.onclose=e=>{
  if (socket!==ws) return
  tableVoice.reset()
  if (e.code===4001){reset();toast('已从其他页面恢复座位')}
  $('connection').hidden=false
  $('connection').textContent='连接中断，正在重连…'
  setTimeout(connect,Math.min(4500,500*(++retry)))
 }
 ws.onerror=()=>ws.close()
}
function seat(p,i) {
 const pos=positions[i]
 if (!p) return `<button class="seat p${pos} vacant" data-do="invite">${icon('Plus',25)}<small>邀请</small></button>`
 let me=i===s.me,active=i===s.turn,host=i===s.host
 let hole=p.dealt&&(!p.fold||me)?(p.cards.length?p.cards:['?','?']):[]
 const won=s.phase==='end'&&p.gain>0
 let tag=won?'赢得 '+fmt(p.gain):!p.online?'已离线':p.fold?'弃牌':p.type||(!p.dealt?(s.phase==='play'||s.phase==='run'?'下手入局':host?'房主':p.bot?'陪练':'已入座'):p.label)
 const remove=s.host===s.me&&(!p.online||p.bot)&&['wait','end'].includes(s.phase)
 const showing=p.dealt&&['play','run'].includes(s.phase)
 return `<div id="player${i}" class="seat p${pos} ${me?'mine':''} ${active?'current':''} ${p.fold?'folded':''} ${won?'victor':''}">
 <div class="profile">
 ${won?'<span class="crown" aria-label="赢家">'+icon('Crown',25)+'</span>':''}
 <div class="portrait">${face(p.icon)}${s.dealer===i&&p.dealt?'<b class="dealer">D</b>':''}${remove?tool('remove-'+i,'X','移除'+p.name,'remove'):''}</div>
 <div class="info"><div class="who">${p.bot?icon('Bot',15):''}${p.name}${me?' (我)':''}</div><div class="balance"><i></i>${fmt(p.stack)}</div></div>
 </div>
 <div class="hand">${hole.map(card).join('')}</div>
 <span class="tag ${p.gain?'win':''}">${active?'<time></time>':tag}${showing?`<span class="wager" title="本轮已下注 ${p.bet}，本手累计 ${p.paid}">${s.phase==='run'?'总注':'本轮'} <b>${fmt(s.phase==='run'?p.paid:p.bet)}</b></span>`:''}</span>
 <div class="bubble" id="bubble${i}"></div></div>`
}
function payout(w) {
 const net=Number.isFinite(w.net)?(w.net>0?'净赢 '+fmt(w.net):w.net===0?'持平':'净亏 '+fmt(-w.net)):''
 return ['分得 '+fmt(w.gain),net].filter(Boolean).join(' · ')
}
function outcome(winners) {
 const [first]=winners
 if(!first)return ''
 const single=winners.length===1
 const split=!single && winners.some(w=>String(w.pools)!==String(first.pools))
 const mine=winners.some(w=>w.id===s.me&&s.seats[s.me].gain)
 const names=winners.map(w=>w.id===s.me&&mine?'你':w.name).join('、')
 const title=single?(mine?'你赢了':names+' 获胜'):names+(split?' 分赢主池和边池':' 平分底池')
 const short=names.length>24?(mine?'你和其他 '+(winners.length-1)+' 人':winners.length+' 位玩家')+(split?' 分赢主池和边池':' 平分底池'):title
 const summary=single? (first.type||'其他人弃牌')+' · '+payout(first) :
   (split?'主池和边池':first.type||'平分')+' · 共分得 '+fmt(winners.reduce((sum,w)=>sum+w.gain,0))
 return `<button class="result ${title.length>14?'long':''}" data-do="records" aria-label="${title}，${summary}，查看牌局记录">
   ${icon('Crown',28)}<strong>${short}</strong>${icon('ChevronRight',18)}
 </button>`
}
function resultNote(winners) {
 if(winners.length===1)return (winners[0].type||'其他人弃牌')+' · '+payout(winners[0])
 return '共分得 '+fmt(winners.reduce((n,w)=>n+w.gain,0))+' · 分池明细'
}
let positions=[]
function celebrate(){
 const key=s.code+'-'+s.hand
 const marker='sunset-holdem-celebrated-'+s.code
 if(lastCelebrated===key||sessionStorage.getItem(marker)===String(s.hand)||matchMedia('(prefers-reduced-motion: reduce)').matches)return
 lastCelebrated=key
 sessionStorage.setItem(marker,String(s.hand))
 const layer=$('effects')
 layer.replaceChildren()
 for(const seat of document.querySelectorAll('.victor')){
   const r=seat.querySelector('.portrait').getBoundingClientRect()
   const board=document.querySelector('.board').getBoundingClientRect()
   const x=r.x+r.width/2,y=r.y+r.height/2
   for(let i=0;i<22;i++){
     const chip=i<7,node=document.createElement('i')
     node.className=chip?'coin':'spark'
     const a=i*2.4,d=38+Math.random()*55
     const dx=chip?board.x+board.width/2-x+Math.random()*40-20:Math.cos(a)*d
     const dy=chip?board.y+board.height/2-y:Math.sin(a)*d
     node.style.left=x+'px';node.style.top=y+'px'
     layer.append(node)
     const travel=`translate(${dx}px,${dy}px) rotate(280deg)`
     const frames=chip?[{transform:travel,opacity:0},{opacity:1,offset:.2},{opacity:1,offset:.8},{transform:'scale(.6)',opacity:0}]:
       [{transform:'scale(.1)',opacity:0},{opacity:1,offset:.2},{transform:travel,opacity:0}]
     node.animate(frames,{duration:chip?670:920,delay:chip?i*70:500+i*12,easing:'ease-out'}).onfinish=()=>node.remove()
   }
   seat.querySelector('.crown').animate([{scale:'.5'},{scale:'1.65'},{scale:'1'}],{duration:950,easing:'ease-out'})
 }
}
function table() {
 $('lobby').hidden=true
 $('game').hidden=false
 document.body.classList.add('playing')
 header()
 const ps=s.seats.filter(Boolean),n=ps.filter(p=>p.online).length
 const host=s.host===s.me, wait=s.phase==='wait',end=s.phase==='end',my=s.seats[s.me]
 const count=s.seats.length
 $('game').classList.toggle('eight',count===8)
 const sorted=ps.map(p=>(p.id+count-s.me)%count).sort((a,b)=>a-b)
 const spots=(count===8?[[],[0],[0,4],[0,3,5],[0,2,4,6],[0,1,3,5,7],[0,1,3,4,5,7],[0,1,2,3,5,6,7],[0,1,2,3,4,5,6,7]]:
  [[],[0],[0,3],[0,2,4],[0,1,3,5],[0,1,2,4,5],[0,1,2,3,4,5]])[ps.length]
 const unused=s.seats.map((_,i)=>i).filter(i=>!spots.includes(i))
 positions=s.seats.map((p,i)=>p?spots[sorted.indexOf((i+count-s.me)%count)]:unused.shift())
 $('seats').innerHTML=s.seats.map(seat).join('')
 for(const [id,m] of messages){const b=$('bubble'+id);if(b)b.textContent=m.text}
 $('auto').disabled=!host
 $('auto').setAttribute('aria-pressed',String(!!s.auto))
 $('auto').title=host?'自动下一手，结算后等待 8 秒':'由房主设置'
 const winners=s.lastResult?.hand===s.hand?s.lastResult.winners:ps.filter(p=>p.gain)
 $('center').classList.toggle('settled',end)
 $('center').innerHTML=wait?`<div class="stamp">♠</div><h2>${n===count?'全员入座':'等待好友入座'}</h2><p>${n} / ${count} 人　盲注 5 / 10</p>${btn('invite','UserRoundPlus','邀请好友')}`:
 `${end?outcome(winners):`<div class="pot">底池 <b>${fmt(s.pot)}</b></div>`}
 <div class="board">${Array.from({length:5},(_,i)=>card(s.board[i])).join('')}</div>
 <div class="street">${end?`<button data-do="records" class="payout">${resultNote(winners)} ${icon('ChevronRight',15)}</button>`:`第 ${s.hand} 手　${s.phase==='run'?'全下发牌':s.street}　5 / 10`}</div>`
 let controls
 if (wait||end) {
   controls=host? (ps.length<count?btn('bot','Bot','加陪练','green'):'')+btn('start','Play',wait?'开始游戏':'下一手','gold',n<2):
   `<span class="hint">等待房主${wait?'开局':'发牌'}</span>`+btn('invite','UserRoundPlus','邀请','green')
 } else if (s.options) {
   let o=s.options
   controls=btn('fold','','弃牌','rose')+btn('call','',o.call?(o.call===my.stack?'全下 ':'跟注 ')+fmt(o.call):'过牌','green')+btn('raise','',o.high?'加注':'下注','gold',!o.raise)
 } else {
   controls=`<span class="hint">${!my.dealt?'下一手自动入局':my.fold?'已弃牌　':s.phase==='run'?'正在发公共牌…':''}${s.turn>=0?'等待 '+s.seats[s.turn].name+' 行动':''}</span>`
 }
 $('bar').innerHTML=tool('emote','Smile','快捷消息')+`<div class="controls">${controls}</div>`+tool('invite','UserRoundPlus','邀请好友')
 clock()
}
function clock(){
 if(s){
   const next=autoDeadline?'下一手 '+Math.max(0,Math.ceil((autoDeadline-Date.now())/1000))+'s':s.auto?'自动已开':'自动开局'
   if($('auto').textContent!==next)$('auto').textContent=next
 }
 const timer=document.querySelector('time')
 if(timer)timer.textContent=(s.turn===s.me?'你的回合 ':'行动中 ')+Math.max(0,Math.ceil((deadline-Date.now())/1000))+'s'
}
setInterval(clock,250)
function modal(key,title,body){
 mode=key
 $('dialogBody').innerHTML=`<div class="dialogHead"><h2>${title}</h2>${tool('close','X','关闭','plain')}</div>${body}`
 if (!$('modal').open) $('modal').showModal()
}
function closeModal(){$('modal').close();mode=''}
function records(){
 const r=s.lastResult
 const recap=r?`<section class="recap"><h3>第 ${r.hand} 手赢家</h3>${r.winners.map(w=>`<p><b>${w.name} · ${w.type||'其他人弃牌'}</b><br>${w.pools.map(i=>i?'边池 '+i:'主池').join('、')} · ${payout(w)}</p>`).join('')}</section>`:''
 modal('records','牌局记录',`<div class="history">${recap}${s.history.map(line=>`<p>${line}</p>`).join('')}</div>`)
}
function enter(code){
 const name=$('name').value.trim()
 if (!name) {closeModal();$('name').focus();return toast('请先输入昵称')}
 if (code&&!/^\d{6}$/.test(code))return toast('请输入六位房间号')
 localStorage.pokerName=name
 closeModal()
 send(code?'join':'create',{code,name,icon:avatar,size})
}
async function invite(){
 let link=url(s.code)
 if(socket.local&&!socket.directReady&&!socket.relayReady){
   toast('正在联网，接通后显示邀请链接')
   const owner=socket
   for(let i=0;i<60&&s&&owner===socket&&!owner.directReady&&!owner.relayReady;i++)await new Promise(ok=>setTimeout(ok,200))
   if(!s||owner!==socket)return
   if(!owner.directReady&&!owner.relayReady)return toast('邀请连接还没就绪，请检查网络后再试')
 }
 const mark=socket.relay?.remoteMark||socket.relay?.identity?.mark
 if(mark)link+='&v='+mark
 if(false){
   const config=await fetch('/invite').then(r=>r.json()).catch(()=>({address:''}))
   if(config.address==='')return toast('公网连接中，请稍后重新邀请')
   if(config.address)link=config.address+'/?room='+s.code
 }
 const qr=qrcode(0,'M')
 qr.addData(link);qr.make()
 modal('invite','邀请好友',`<div class="invite"><p id="inviteReady">房主请保持牌桌在前台</p><strong>房间 ${s.code}</strong>${qr.createSvgTag({cellSize:4,margin:12,scalable:true})}<input aria-label="房间链接" readonly id="link" value="${link}"></div><div class="row">${btn('copy','Copy','复制链接')}${navigator.share?btn('share','Share2','分享','green'):''}</div>`)
}
function raise(){
 const {min,max,high}=s.options
 const value=Math.min(max,Math.max(high+20,min))
 const base=high||10
 const extras=[2,3,4].map(m=>[m+' 倍',base*m]).concat([['半池',high+Math.round((s.pot+s.options.call)/2)],['满池',high+s.pot+s.options.call],['全下',max]])
 modal('raise',high?'加注到':'下注',`<p class="notice">${high?'本轮最高注':'大盲'} ${base} · 可选 ${min} – ${max}</p><input type="number" aria-label="目标筹码" id="amount" min="${min}" max="${max}" value="${value}" inputmode="numeric"><input type="range" aria-label="选择注额" id="range" min="${min}" max="${max}" value="${value}"><div class="presets">${extras.map(([n,x])=>{const y=Math.min(max,Math.max(min,x));return btn('amt-'+y,'',n+'<small>'+fmt(y)+'</small>','green small',n.endsWith('倍')&&y!==x)}).join('')}</div>${btn('confirm','','确认','gold wide')}`)
 $('range').oninput=()=>$('amount').value=$('range').value
 $('amount').oninput=()=>$('range').value=$('amount').value
}
const actions={
 six:()=>setSize(6),eight:()=>setSize(8),
 auto:()=>send('auto',{enabled:!s.auto}),
 retry:()=>enter($('modal').dataset.code),
 edit:()=>{$('name').focus();$('name').select()},
 face:()=>{localStorage.avatar=avatar=(avatar+1)%6;$('face').innerHTML=face(avatar)},
 join:()=>{modal('join','加入房间','<input id="code" maxlength="6" aria-label="房间号" inputmode="numeric" placeholder="六位房间号">'+btn('byCode','DoorOpen','确认加入','gold wide'));$('code').focus()},
 byCode:()=>enter($('code').value.trim()||' '),
 create:()=>enter(''),enter:()=>enter(room),home:()=>reset(),
 invite,records,raise,
 copy:async()=>{
   try{await navigator.clipboard.writeText($('link').value)}
   catch{ $('link').select();if(!document.execCommand('copy')){toast('请长按复制链接');return} }
   closeModal();toast('邀请链接已复制')
 },
 share:()=>navigator.share({title:'落日牌局',text:'来一起玩德州扑克',url:$('link').value}).catch(()=>{}),
 leave:()=>modal('leave','确认离桌？','<p>离桌将放弃本桌筹码。房主离桌时，牌局会结束。</p><div class="row">'+btn('close','','留下','green')+btn('quit','LogOut','离桌','rose')+'</div>'),
 quit:()=>{tableVoice.reset();send('leave')},
 bot:()=>send('bot'),start:()=>send('start'),close:closeModal,
 emote:()=>{
   modal('emote','表情与短句','<div class="smiles">'+['😂','😎','👏','🤔','🥳','😅','🤝','😭'].map(e=>'<button data-do="emoji">'+e+'</button>').join('')+'</div><div class="phrases">'+phrases.map((p,i)=>btn('say-'+i,'',p,'green small')).join('')+'</div><div class="row"><input id="custom" maxlength="24" placeholder="自定义表情或短句" aria-label="自定义表情或短句">'+btn('custom','','发送','gold')+'</div>')
   $('custom').value=localStorage.myEmote||''
 },
 custom:()=>{
   const t=$('custom').value.trim()
   if(!t||Array.from(t).length>16)return toast('请填写 1 至 16 个字或表情')
   localStorage.myEmote=t;send('emote',{text:t});closeModal()
 },
 fold:()=>send('act',{move:'fold',serial:s.serial}),call:()=>send('act',{move:'call',serial:s.serial}),
 confirm:()=>{if(!$('amount').value || !$('amount').checkValidity())return toast('请输入 '+s.options.min+' 到 '+s.options.max+' 之间的整数');send('act',{move:'raise',serial:s.serial,amount:Number($('amount').value)});closeModal()},
 sound:()=>{sound=!sound;localStorage.muted=sound?'0':'1';header();if(sound)chime([540,810])},
 help:()=>modal('help','玩法规则',`<div class="rules">
 <h3>无限注德州扑克</h3><p>2 至 8 人，每人 1,000 虚拟筹码。小盲 5，大盲 10。两人对局时庄家下小盲。输光后下一手自动补足。房主可以开启自动下一手，结算后等待 8 秒。</p>
 <h3>同桌语音</h3><p>默认关麦，可按住说话或点常开麦，再点关麦停止。标记显示开麦状态。收听与游戏音效独立。语音需要麦克风权限和 WebRTC 支持，网络受限可继续打牌。</p>
 <p>每人两张底牌，经过翻牌前、翻牌、转牌和河牌四轮下注。用两张底牌与五张公共牌中的任意五张比大小。相同牌力平分，筹码不足时按投入分池。</p>
 <h3>牌型从大到小</h3><p>皇家同花顺 › 同花顺 › 四条 › 葫芦 › 同花 › 顺子 › 三条 › 两对 › 一对 › 高牌</p>
 <h3>同桌约定</h3><p>每次行动限时 30 秒，超时自动过牌或弃牌。中途入座下一手参与，离线保座 2 分钟。陪练由电脑控制。</p>
 <p>仅供娱乐，虚拟筹码不可充值、交易或兑换。</p></div>`)
}
document.addEventListener('click',e=>{
 const el=e.target.closest('[data-do]')
 if (!el)return
 if (!audio&&window.AudioContext) audio=new AudioContext()
 const [a,i]=el.dataset.do.split('-')
 if (a!=='sound')chime([510],.055)
 if(a==='remove')send('remove',{id:Number(i)})
 else if(a==='emoji'){send('emote',{text:el.textContent});closeModal()}
 else if(a==='amt')$('range').value=$('amount').value=i
 else if(a==='say'){send('emote',{n:Number(i)});closeModal()}
 else actions[a]?.()
})
$('modal').addEventListener('cancel',()=>mode='')
document.addEventListener('keydown',e=>{
 if(e.key!=='Enter'||e.isComposing)return
 if(e.target.id==='code')actions.byCode()
 if(e.target.id==='custom')actions.custom()
 if(e.target.id==='amount')actions.confirm()
 if(e.target.id==='name')enter(room)
})
$('pen').innerHTML=icon('Pencil',18)
$('name').value=localStorage.pokerName||('牌手'+Math.floor(1000+Math.random()*9000))
$('aces').insertAdjacentHTML('beforeend',card('As')+card('Ah'))
showLobby()
connect()

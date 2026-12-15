'use strict'
// Optional fallback for networks without working WebRTC data channels.
// Public rendezvous carries ephemeral public keys. Per-seat game traffic uses AES-GCM.
window.TableRelay=(()=>{
 const enc=new TextEncoder(),dec=new TextDecoder(),algo={name:'ECDH',namedCurve:'P-256'}
 const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)))
 const unpack=str=>Uint8Array.from(atob(str),c=>c.charCodeAt(0))
 const nonce=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')
 const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))),n=>n.toString(16).padStart(2,'0')).join('').slice(0,32)
 async function makeKey(){
   const pair=await crypto.subtle.generateKey(algo,true,['deriveKey'])
   const pub=b64(await crypto.subtle.exportKey('raw',pair.publicKey))
   return {pair,pub,key:await crypto.subtle.exportKey('jwk',pair.privateKey),mark:await digest(pub)}
 }
 async function derive(identity,pub) {
   const publicKey=await crypto.subtle.importKey('raw',unpack(pub),algo,false,[])
   return crypto.subtle.deriveKey({name:'ECDH',public:publicKey},identity.pair.privateKey,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
 }
 class Channel {
   constructor(bus,id,key,out){
     this.bus=bus;this.id=id;this.key=key;this.out=out
     this.events={};this.open=true;this.last=Date.now()
     this.sent=this.seen=0
     this.chain=this.read=Promise.resolve()
     this.clock=setInterval(()=>{
       if(Date.now()-this.last>32000)this.close()
       else this.send('ping')
     },8500)
   }
   on(k,fn){this.events[k]=fn}
   send(data){
     if(!this.open)return
     this.chain=this.chain.then(async()=>{
       if(!this.open)return
       const iv=crypto.getRandomValues(new Uint8Array(12))
       const value=JSON.stringify([++this.sent,data])
       const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(this.out)},this.key,enc.encode(value))
       this.bus.publish(this.out,{id:this.id,i:b64(iv),c:b64(encrypted)})
     }).catch(()=>this.close())
   }
   accept(msg) {
     this.read=this.read.then(async()=>{
       if(!this.open)return
       const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:unpack(msg.i),additionalData:enc.encode(this.bus.inbox)},this.key,unpack(msg.c))
       const [n,data]=JSON.parse(dec.decode(plain))
       if(!this.open||n<=this.seen)return
       this.seen=n;this.last=Date.now()
       if(data!=='ping')this.events.data?.(data)
     }).catch(()=>{})
   }
   close(){
     if(!this.open)return
     this.open=false
     clearInterval(this.clock)
     this.bus.links.delete(this.id)
     this.events.close?.()
   }
 }
 return class TableRelay {
   constructor(code,host,accept,status,expected=''){
     this.host=host;this.id=nonce();this.epoch=nonce();this.links=new Map()
     this.accept=accept;this.status=status;this.expected=expected
     this.queue=Promise.resolve()
     this.start(code).catch(()=>status(false))
   }
   async start(code){
     let saved=null
     if(this.host)try{const state=JSON.parse(sessionStorage.relayHost||'null');if(state?.code===code)saved=state}catch{}
     this.identity=saved?await (async()=>{
       const publicKey=await crypto.subtle.importKey('raw',unpack(saved.pub),algo,true,[])
       const privateKey=await crypto.subtle.importKey('jwk',saved.key,algo,false,['deriveKey'])
       return {pair:{publicKey,privateKey},pub:saved.pub,key:saved.key,mark:await digest(saved.pub)}
     })():await makeKey()
     if(this.host)sessionStorage.relayHost=JSON.stringify({code,pub:this.identity.pub,key:this.identity.key})
     this.prefix='sunset-holdem/v2/'+await digest('room-'+code)+'/'
     this.inbox=this.prefix+(this.host?'host':this.id)
     if(this.done)return
     const client=this.client=mqtt.connect('wss://broker.emqx.io:8084/mqtt',{
       clientId:'ss'+this.id.slice(0,20),clean:true,reconnectPeriod:3200,connectTimeout:9500,
       keepalive:24,queueQoSZero:false,resubscribe:false
     })
     client.on('error',()=>this.status(false))
     client.on('close',()=>{clearInterval(this.find);this.status(false)})
     client.on('connect',()=>client.subscribe(this.inbox,{qos:1},(err,granted)=>{
       if(this.done||err||granted?.[0]?.qos===128)return
       this.status(true)
       if(!this.host){
         const hello=()=>this.publish(this.prefix+'host',{id:this.id,pub:this.identity.pub})
         clearInterval(this.find);this.find=setInterval(hello,5000);hello()
       }
     }))
     client.on('message',(topic,payload)=>{
       if(topic!==this.inbox||payload.length>85000)return
       this.queue=this.queue.then(()=>this.route(JSON.parse(payload.toString()))).catch(()=>{})
     })
   }
   publish(topic,value){if(!this.done&&this.client?.connected)this.client.publish(topic,JSON.stringify(value),{qos:1,retain:false})}
   async route(msg){
     if(this.done||!/^[a-f0-9]{32}$/.test(msg.id)||!this.host&&msg.id!==this.id)return
     const link=this.links.get(msg.id)
     if(msg.c)return link?.accept(msg)
     if(typeof msg.pub!=='string'||msg.pub.length!==88)return
     if(!this.host&&this.expected&&this.expected!==await digest(msg.pub))return
     if(this.host&&link)return this.publish(link.out,{id:msg.id,pub:this.identity.pub,epoch:this.epoch})
     if(!this.host&&link){
       if(typeof msg.epoch==='string'&&msg.epoch!==link.epoch)link.close()
       return
     }
     if(this.links.size>=16)return
     const key=await derive(this.identity,msg.pub)
     if(this.done)return
     const ch=new Channel(this,msg.id,key,this.prefix+(this.host?msg.id:'host'))
     if(typeof msg.epoch==='string')ch.epoch=msg.epoch
     this.links.set(msg.id,ch)
     if(this.host)this.publish(ch.out,{id:msg.id,pub:this.identity.pub,epoch:this.epoch})
     else this.remoteMark=await digest(msg.pub)
     if(!this.done)this.accept(ch)
   }
   destroy(){
     this.done=true;clearInterval(this.find)
     this.client?.end(true)
     for(const ch of this.links.values())ch.close()
   }
 }
})()

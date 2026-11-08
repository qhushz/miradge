const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
class LocalChatStore{
 constructor(dir,legacyHistory,legacySession){this.file=path.join(dir,"local-chats.json");this.state=this.load(legacyHistory,legacySession);}
 load(oldPath,oldSessionPath){try{const v=JSON.parse(fs.readFileSync(this.file,"utf8"));if(v&&Array.isArray(v.chats)){const chats=v.chats.filter(c=>c&&typeof c.id==="string"&&Array.isArray(c.messages));return{version:1,chats,activeChatId:chats.some(c=>c.id===v.activeChatId)?v.activeChatId:chats[0]?.id};}}catch{}
 let messages=[],sessionHistory=[];try{const v=JSON.parse(fs.readFileSync(oldPath,"utf8"));if(Array.isArray(v))messages=v.filter(x=>x&&["user","assistant"].includes(x.role)&&typeof x.content==="string");}catch{}try{const v=JSON.parse(fs.readFileSync(oldSessionPath,"utf8"));if(Array.isArray(v))sessionHistory=v;}catch{}
 const id=crypto.randomUUID(),now=new Date().toISOString();return{version:1,activeChatId:id,chats:[{id,title:this.titleFrom(messages),createdAt:now,updatedAt:now,messages,sessionHistory}]};}
 titleFrom(messages){const first=messages.find(m=>m.role==="user")?.content?.trim();return first?first.slice(0,42):"New chat";}
 persist(){fs.mkdirSync(path.dirname(this.file),{recursive:true});const tmp=this.file+".tmp";fs.writeFileSync(tmp,JSON.stringify(this.state,null,2),{mode:0o600});fs.renameSync(tmp,this.file);}
 active(){return this.state.chats.find(c=>c.id===this.state.activeChatId)||null;}
 list(){return this.state.chats.slice().sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(({id,title,createdAt,updatedAt,messages})=>({id,title,createdAt,updatedAt,messageCount:messages.length}));}
 getMessages(){return this.active()?.messages||[];} getSessionHistory(){return this.active()?.sessionHistory||[];}
 setMessages(messages){const c=this.active();if(!c)return;c.messages=messages.slice(-24);if(c.title==="New chat"&&c.messages.some(m=>m.role==="user"))c.title=this.titleFrom(c.messages);c.updatedAt=new Date().toISOString();this.persist();}
 setSessionHistory(history){const c=this.active();if(!c)return;c.sessionHistory=history;c.updatedAt=new Date().toISOString();this.persist();}
 create(){const id=crypto.randomUUID(),now=new Date().toISOString();this.state.chats.push({id,title:"New chat",createdAt:now,updatedAt:now,messages:[],sessionHistory:[]});this.state.activeChatId=id;this.persist();return{chat:this.list().find(c=>c.id===id),messages:[]};}
 select(id){const c=this.state.chats.find(c=>c.id===id);if(!c)throw new Error("That local conversation no longer exists.");this.state.activeChatId=id;this.persist();return{chat:this.list().find(x=>x.id===id),messages:c.messages};}
 rename(id,title){const c=this.state.chats.find(c=>c.id===id),clean=String(title||"").trim().slice(0,60);if(!c||!clean)throw new Error("Enter a chat name up to 60 characters.");c.title=clean;c.updatedAt=new Date().toISOString();this.persist();return this.list();}
 delete(id){this.state.chats=this.state.chats.filter(c=>c.id!==id);if(!this.state.chats.length)return this.create();if(this.state.activeChatId===id)this.state.activeChatId=this.state.chats.slice().sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))[0].id;this.persist();return{chat:this.active(),chats:this.list(),messages:this.getMessages()};}
 clearAll(){this.state.chats=[];return this.create();}
}
module.exports={LocalChatStore};
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {LocalChatStore}=require("./local-chat-store.cjs");
test("local chats create, persist, select, rename, delete and keep histories isolated",()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"miradge-chats-"));
 try{
  const store=new LocalChatStore(dir,path.join(dir,"legacy.json"),path.join(dir,"legacy-session.json"));
  const first=store.active().id;
  store.setMessages([{role:"user",content:"first conversation"}]);
  store.setSessionHistory([{type:"user",text:"first conversation"}]);
  const second=store.create().chat.id;
  store.setMessages([{role:"user",content:"second conversation"}]);
  assert.equal(store.getMessages()[0].content,"second conversation");
  store.select(first);
  assert.equal(store.getMessages()[0].content,"first conversation");
  assert.equal(store.getSessionHistory()[0].text,"first conversation");
  store.rename(first,"Project notes");
  assert.equal(store.list().find(c=>c.id===first).title,"Project notes");
  const deleted=store.delete(first);
  assert.equal(deleted.chat.id,second);
  assert.equal(deleted.messages[0].content,"second conversation");
  const restored=new LocalChatStore(dir,path.join(dir,"legacy.json"),path.join(dir,"legacy-session.json"));
  assert.equal(restored.active().id,second);
  assert.equal(restored.getMessages()[0].content,"second conversation");
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test("legacy single-chat history migrates without losing messages or llama session",()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"miradge-legacy-"));
 try{
  fs.writeFileSync(path.join(dir,"old.json"),JSON.stringify([{role:"user",content:"legacy prompt"}]));
  fs.writeFileSync(path.join(dir,"old-session.json"),JSON.stringify([{type:"user",text:"legacy prompt"}]));
  const store=new LocalChatStore(dir,path.join(dir,"old.json"),path.join(dir,"old-session.json"));
  assert.equal(store.getMessages()[0].content,"legacy prompt");
  assert.equal(store.getSessionHistory()[0].text,"legacy prompt");
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
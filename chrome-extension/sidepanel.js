const el = (id) => document.getElementById(id);
const promptBox = el("prompt");
const feedback = el("feedback");
const list = el("task-list");
const composer = document.querySelector(".composer-wrap");
let busy = false;
let connected = false;
async function config(){return chrome.storage.local.get(["miradgeUrl","agentToken","connectionHealth"]);}
function note(message,error=false){feedback.textContent=message||"";feedback.classList.toggle("error",error);}
async function request(path,options={}){
 const c=await config(); if(!c.agentToken) throw new Error("Connect this extension first. Open Settings to pair it with MIRADGE.");
 const base=(c.miradgeUrl||"https://miradge.in").replace(/\/$/,"");
 const response=await fetch(base+path,{...options,headers:{...(options.headers||{}),"X-MIRADGE-AGENT-TOKEN":c.agentToken},cache:"no-store"});
 const data=await response.json().catch(()=>({})); if(!response.ok) throw new Error(data.error||"MIRADGE request failed ("+response.status+")."); return data;
}
async function connection(message){
 const c=await config();
 const hasToken=Boolean(c.agentToken);
 el("connection-label").textContent=connected?"Connected to MIRADGE":message||(hasToken?"Could not verify MIRADGE connection · Open Settings":"Not connected · Pair with MIRADGE");
 el("connection-dot").className="dot "+(connected?"ok":hasToken?"bad":"");
 composer.hidden=!connected;
 el("send").disabled=!connected;
}
async function refresh(){
 if(busy)return; busy=true;
 try{
  const data=await request("/api/agent/tasks?kind=browser");
  connected=true;
  list.replaceChildren(); const tasks=Array.isArray(data.tasks)?data.tasks:[];
  if(!tasks.length){const empty=document.createElement("div");empty.className="empty";empty.textContent="No browser tasks yet. Describe what you want me to do below.";list.append(empty);}
  const labels={pending:"Queued",planning:"Planning",executing:"Working",awaiting_user_approval:"Needs your approval",completed:"Completed",failed:"Failed",cancelled:"Cancelled"};
  for(const task of tasks.slice(0,12)){
   const card=document.createElement("article");card.className="task";
   const title=document.createElement("div");title.className="task-title";title.textContent=task.title||"Browser task";
   const meta=document.createElement("div");meta.className="task-meta";
   const status=document.createElement("span");status.className="status";status.textContent=labels[task.status]||task.status;
   const time=document.createElement("time");time.textContent=task.created_at?new Date(task.created_at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}):"";
   meta.append(status,time);card.append(title,meta);
   if(task.result?.summary){const summary=document.createElement("div");summary.className="task-meta";summary.textContent=task.result.summary;card.append(summary);}
   if(task.error){const error=document.createElement("div");error.className="task-error";error.textContent=task.error;card.append(error);}
   list.append(card);
  }
 }catch(e){connected=false;list.replaceChildren();note(e.message||"Could not refresh tasks.",true);}
 finally{busy=false;await connection(connected?undefined:"Connect to MIRADGE in Settings to use the chat composer.");}
}
async function activePage(){
 const tabs=await chrome.tabs.query({active:true,lastFocusedWindow:true}),tab=tabs[0];
 if(!tab?.id||!/^https?:\/\//i.test(tab.url||""))return {pageContext:""};
 try{
  const results=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>({url:location.href,title:document.title,text:(document.body?.innerText||"").slice(0,9000),links:[...document.querySelectorAll("a[href]")].slice(0,30).map(a=>({text:(a.innerText||a.getAttribute("aria-label")||"").trim().slice(0,80),href:a.href})),controls:[...document.querySelectorAll("button,input,textarea,select,[role=button]")].slice(0,40).map(e=>({tag:e.tagName,text:(e.innerText||e.getAttribute("aria-label")||e.getAttribute("placeholder")||"").trim().slice(0,80),type:e.getAttribute("type")||"",placeholder:e.getAttribute("placeholder")||"",disabled:Boolean(e.disabled)}))})});
  return {pageContext:JSON.stringify(results?.[0]?.result||{}).slice(0,12000),tabId:tab.id};
 }catch{return {pageContext:"",tabId:tab.id};}
}
async function submit(){
 const goal=promptBox.value.trim();if(!goal){note("Tell me what you want done first.",true);return;}
 const button=el("send");button.disabled=true;note("Inspecting this tab and sending your task…");
 try{
  const page=await activePage();
  await request("/api/agent/tasks",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind:"browser",title:goal.slice(0,200),instructions:{goal,actions:[],pageContext:page.pageContext,tabId:page.tabId}})});
  promptBox.value="";note("Task queued. MIRADGE is starting the browser agent.");
  chrome.runtime.sendMessage({type:"pollNow"},()=>void chrome.runtime.lastError);await refresh();
 }catch(e){if(/unauthorized|expired|revoked|token/i.test(e.message||"")){connected=false;await connection("MIRADGE connection expired · Reconnect in Settings.");}note(e.message||"Could not submit this task.",true);}
 finally{button.disabled=!connected;}
}
el("settings").addEventListener("click",()=>chrome.runtime.openOptionsPage());
el("refresh").addEventListener("click",()=>{note("");void refresh();chrome.runtime.sendMessage({type:"pollNow"},()=>void chrome.runtime.lastError);});
el("send").addEventListener("click",submit);
promptBox.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();submit();}});
void refresh();setInterval(()=>void refresh(),5000);
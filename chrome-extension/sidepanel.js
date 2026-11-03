const el=(id)=>document.getElementById(id);
const promptBox=el("prompt"),feedback=el("feedback"),list=el("task-list"),composer=document.querySelector(".composer-wrap");
let busy=false,connected=false,recognition=null,listening=false,voiceBaseText="",attachments=[];
const DEFAULT_APPEARANCE={accent:"#2dd4bf",chat:"#090f12",surface:"#14201f"};
const PRESETS=["#090f12","#0b1020","#171411","#111315"];
const fileById=(id)=>"agentFile_"+id;
async function config(){return chrome.storage.local.get(["miradgeUrl","agentToken","connectionHealth","appearance"]);}
function note(message,error=false){feedback.textContent=message||"";feedback.classList.toggle("error",error);}
function hexRgb(hex){const value=hex.replace("#","");return [0,2,4].map(i=>parseInt(value.slice(i,i+2),16)).join(",");}
function applyAppearance(value=DEFAULT_APPEARANCE){
 const a={...DEFAULT_APPEARANCE,...value};
 document.documentElement.style.setProperty("--accent",a.accent);
 document.documentElement.style.setProperty("--accent-rgb",hexRgb(a.accent));
 document.documentElement.style.setProperty("--chat-bg",a.chat);
 document.documentElement.style.setProperty("--surface",a.surface);
 document.documentElement.style.setProperty("--surface-2",a.surface);
 document.documentElement.style.setProperty("--user-bg",a.user||a.surface);
 document.documentElement.style.setProperty("--assistant-bg",a.assistant||a.surface);
 el("accent-color").value=a.accent;el("chat-color").value=a.chat;el("surface-color").value=a.surface;
}
async function saveAppearance(patch){
 const c=await config(),next={...DEFAULT_APPEARANCE,...(c.appearance||{}),...patch};
 await chrome.storage.local.set({appearance:next});applyAppearance(next);el("appearance-saved").textContent="Saved on this device";
}
async function initAppearance(){const c=await config();applyAppearance(c.appearance||DEFAULT_APPEARANCE);}
function setListening(active){listening=active;const mic=el("mic");mic.classList.toggle("listening",active);mic.setAttribute("aria-label",active?"Stop voice input":"Start voice input");mic.title=active?"Stop listening":"Speak a browser task";mic.textContent=active?"■":"🎙";}
function toggleVoice(){
 const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!SpeechRecognition){note("Voice input is not supported in this Chrome version. Type your task instead.",true);return;}
 if(listening){recognition?.stop();return;}
 try{
  recognition=new SpeechRecognition();recognition.lang=navigator.language||"en-IN";recognition.continuous=true;recognition.interimResults=true;voiceBaseText=promptBox.value.trim();
  recognition.onstart=()=>{setListening(true);note("Listening… speak your browser task.");};
  recognition.onresult=(event)=>{const spoken=Array.from(event.results).map(r=>r[0]?.transcript||"").join(" ").trim();promptBox.value=[voiceBaseText,spoken].filter(Boolean).join(voiceBaseText?" ":"");};
  recognition.onerror=(event)=>{setListening(false);note(event.error==="not-allowed"?"Microphone permission was blocked. Allow microphone access and try again.":"Voice input stopped: "+event.error,true);};
  recognition.onend=()=>{setListening(false);if(promptBox.value.trim())note("Voice captured. Review the command, then press Run task.");};recognition.start();
 }catch{setListening(false);note("Could not start the microphone. Check Chrome microphone permission.",true);}
}
async function request(path,options={}){
 const c=await config();if(!c.agentToken)throw new Error("Pair this extension first. Open connection settings.");
 const base=(c.miradgeUrl||"https://miradge.in").replace(/\/$/,"");
 const response=await fetch(base+path,{...options,headers:{...(options.headers||{}),"X-MIRADGE-AGENT-TOKEN":c.agentToken},cache:"no-store"});
 const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"MIRADGE request failed ("+response.status+").");return data;
}
async function connection(message){
 const c=await config(),hasToken=Boolean(c.agentToken);el("connection-label").textContent=connected?"Connected to MIRADGE":message||(hasToken?"Could not verify connection · Open settings":"Not connected · Pair this device");
 el("connection-dot").className="dot "+(connected?"ok":hasToken?"bad":"");composer.hidden=!connected;el("send").disabled=!connected||busy;
}
function makeMessage(role,label,text,task){
 const wrap=document.createElement("article");wrap.className="message "+role;
 const head=document.createElement("div");head.className="message-head";
 const mark=document.createElement("span");mark.className="message-mark";mark.textContent=role==="user"?"":"✳";
 const who=document.createElement("span");who.textContent=label;head.append(mark,who);
 const bubble=document.createElement("div");bubble.className="bubble";bubble.textContent=text||"";
 wrap.append(head,bubble);
 if(role==="assistant"&&task){
  const status=document.createElement("div");status.className="task-meta";
  const pill=document.createElement("span");pill.className="status-pill"+(task.status==="failed"?" error":"");
  const labels={pending:"Queued",planning:"Planning",executing:"Working in Chrome",awaiting_user_approval:"Needs approval",completed:"Verified complete",failed:"Stopped with error",cancelled:"Expired / cancelled"};
  pill.textContent=labels[task.status]||task.status||"Updated";
  const time=document.createElement("span");time.textContent=task.updated_at?new Date(task.updated_at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}):"";
  status.append(pill,time);wrap.append(status);
  if(task.status==="awaiting_user_approval"){
   const review=document.createElement("button");review.type="button";review.className="review-button";review.textContent="Review in MIRADGE ↗";
   review.addEventListener("click",async()=>{
    try{const c=await config();const base=(c.miradgeUrl||"https://miradge.in").replace(/\/$/,"");await chrome.tabs.create({url:base+"/agent",active:true});}
    catch(error){note(error.message||"Could not open MIRADGE approval page.",true);}
   });
   wrap.append(review);
  }
  if(task.error){const error=document.createElement("div");error.className="task-error";error.textContent=task.error;wrap.append(error);}
  const observations=Array.isArray(task.result?.observations)?task.result.observations:[];
  if(observations.length){const details=document.createElement("details");details.className="task-details";const summary=document.createElement("summary");summary.textContent="Execution trace · "+observations.length+" observations";const pre=document.createElement("pre");pre.textContent=observations.slice(-4).map(String).join("\n\n");details.append(summary,pre);wrap.append(details);}
 }
 return wrap;
}
function renderTasks(tasks){
 const terminalIds=(tasks||[]).filter(task=>["completed","failed","cancelled"].includes(task.status)).flatMap(task=>Array.isArray(task.instructions?.fileIds)?task.instructions.fileIds:[]).filter(id=>typeof id==="string");
 if(terminalIds.length)void chrome.storage.local.remove(terminalIds.map(fileById));
 const previous=list.scrollTop;list.replaceChildren();
 if(!tasks.length){const empty=document.createElement("div");empty.className="empty";empty.innerHTML='<div class="empty-mark">✳</div><strong>Your next task starts here.</strong><span>Ask MIRADGE to navigate, research, interact with a page or complete a workflow.</span>';list.append(empty);return;}
 for(const task of [...tasks].reverse()){
  const goal=String(task.instructions?.goal||task.title||"Browser task");
  list.append(makeMessage("user","YOU",goal));
  const summary=String(task.result?.summary||(task.status==="failed"?"I couldn't complete this task.":task.status==="completed"?"Task completed and checked.":"I’m working through this task."));
  list.append(makeMessage("assistant","MIRADGE",summary,task));
 }
 list.scrollTop=previous;
}
async function activePage(){
 const tabs=await chrome.tabs.query({active:true,lastFocusedWindow:true}),tab=tabs[0];
 if(!tab?.id){el("active-page").textContent="No active browser tab";return {pageContext:""};}
 const title=String(tab.title||tab.url||"New tab");el("active-page").textContent=title;
 if(!/^https?:\/\//i.test(tab.url||""))return {pageContext:"",tabId:tab.id};
 try{
  const results=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{
   const visible=(e)=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"&&!e.closest("[aria-hidden=true]")};
   const controls=[...document.querySelectorAll("button,input,textarea,select,[role=button],[role=link],[role=combobox],[role=option],[role=menuitem],[contenteditable=true]")].filter(visible).slice(0,120).map(e=>({tag:e.tagName,text:(e.innerText||e.textContent||"").trim().replace(/\s+/g," ").slice(0,100),ariaLabel:e.getAttribute("aria-label")||"",label:(e.labels?[...e.labels].map(x=>x.innerText).join(" "):"")||(e.closest("label")?.innerText||""),placeholder:e.getAttribute("placeholder")||"",type:e.getAttribute("type")||"",value:e instanceof HTMLInputElement&&["password","hidden"].includes(e.type)?"":(("value"in e)?String(e.value||"").slice(0,120):""),disabled:Boolean(e.disabled)}));
   const links=[...document.querySelectorAll("a[href]")].filter(visible).slice(0,100).map(a=>({text:(a.innerText||a.getAttribute("aria-label")||"").trim().replace(/\s+/g," ").slice(0,100),href:a.href}));
   return {url:location.href,title:document.title,text:(document.body?.innerText||"").slice(0,9000),links,controls,scrollY:scrollY,viewport:{width:innerWidth,height:innerHeight}};
  }});
  return {pageContext:JSON.stringify(results?.[0]?.result||{}).slice(0,14000),tabId:tab.id};
 }catch{return {pageContext:"",tabId:tab.id};}
}
async function readFile(file){
 if(file.size>5*1024*1024)throw new Error(file.name+" is larger than the 5 MB per-file limit.");
 return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve({name:file.name,type:file.type||"application/octet-stream",dataUrl:String(reader.result),size:file.size});reader.onerror=()=>reject(new Error("Could not read "+file.name));reader.readAsDataURL(file);});
}
function renderAttachments(){
 const root=el("attachment-list");root.replaceChildren();
 attachments.forEach((file,index)=>{const chip=document.createElement("div");chip.className="attachment-chip";const name=document.createElement("span");name.textContent=file.name;const remove=document.createElement("button");remove.type="button";remove.textContent="×";remove.title="Remove attachment";remove.addEventListener("click",()=>{attachments.splice(index,1);renderAttachments();});chip.append(name,remove);root.append(chip);});
}
async function submit(){
 const goal=promptBox.value.trim();if((!goal&&!attachments.length)||busy)return;
 busy=true;el("send").disabled=true;note("Reading this tab and preparing your task…");
 let fileKeys=[];
 try{
  const files=attachments.slice();const total=files.reduce((n,f)=>n+f.size,0);if(total>5*1024*1024)throw new Error("Attachments must total 5 MB or less so they fit safely in local extension storage.");
  const page=await activePage();
  const fileIds=files.map(()=>crypto.randomUUID());
  const entries={};files.forEach((file,i)=>{const id=fileIds[i];fileKeys.push(fileById(id));entries[fileById(id)]={id,name:file.name,type:file.type,dataUrl:file.dataUrl,size:file.size};});
  if(Object.keys(entries).length)await chrome.storage.local.set(entries);
  const fullGoal=goal||"Use the attached file(s) in the active website.";
  const created=await request("/api/agent/tasks",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind:"browser",title:fullGoal.slice(0,200),instructions:{goal:fullGoal,actions:[],pageContext:page.pageContext,tabId:page.tabId,fileIds,fileAttachments:files.map((file,i)=>({id:fileIds[i],name:file.name,type:file.type,size:file.size}))}})});
  if(!created.task?.id)throw new Error("MIRADGE did not confirm task creation.");
  promptBox.value="";attachments=[];renderAttachments();el("file-input").value="";note("Task queued. MIRADGE is starting the browser agent.");chrome.runtime.sendMessage({type:"pollNow"},()=>void chrome.runtime.lastError);await loadTasks();
 }catch(e){if(fileKeys.length)await chrome.storage.local.remove(fileKeys).catch(()=>{});note(e.message||"Could not submit this task.",true);}
 finally{busy=false;el("send").disabled=!connected;}
}
async function refresh(){
 if(busy)return;busy=true;
 try{
  const data=await request("/api/agent/tasks?kind=browser");connected=true;renderTasks(Array.isArray(data.tasks)?data.tasks.slice(0,15):[]);note("");
 }catch(e){connected=false;list.replaceChildren();note(e.message||"Could not refresh tasks.",true);}
 finally{busy=false;await connection(connected?undefined:"Connect to MIRADGE in settings to use the chat composer.");await activePage().catch(()=>{});}
}
async function loadTasks(){
 try{const data=await request("/api/agent/tasks?kind=browser");connected=true;renderTasks(Array.isArray(data.tasks)?data.tasks.slice(0,15):[]);}
 catch(e){connected=false;note(e.message||"Could not load browser activity.",true);}
}
el("settings").addEventListener("click",()=>chrome.runtime.openOptionsPage());
el("appearance-toggle").addEventListener("click",()=>{el("appearance").hidden=!el("appearance").hidden;});
el("appearance-close").addEventListener("click",()=>{el("appearance").hidden=true;});
el("accent-color").addEventListener("input",e=>void saveAppearance({accent:e.target.value}));
el("chat-color").addEventListener("input",e=>void saveAppearance({chat:e.target.value}));
el("surface-color").addEventListener("input",e=>void saveAppearance({surface:e.target.value}));
el("background-presets").addEventListener("click",e=>{const button=e.target.closest("button[data-chat]");if(button)void saveAppearance({chat:button.dataset.chat,surface:button.dataset.surface});});
el("reset-appearance").addEventListener("click",()=>void saveAppearance(DEFAULT_APPEARANCE));
el("refresh").addEventListener("click",()=>{note("");void refresh();chrome.runtime.sendMessage({type:"pollNow"},()=>void chrome.runtime.lastError);});
el("new-task").addEventListener("click",()=>{promptBox?.focus();promptBox.value="";note("Ready for a new task.");});
el("send").addEventListener("click",submit);
el("mic").addEventListener("click",toggleVoice);
el("attach").addEventListener("click",()=>el("file-input").click());
el("file-input").addEventListener("change",async e=>{try{for(const file of Array.from(e.target.files||[])){attachments.push({...await readFile(file)});}if(attachments.length>6)throw new Error("Attach up to 6 files per task.");renderAttachments();note(attachments.length+" file(s) ready. They stay on this device.");}catch(error){note(error.message,true);attachments=attachments.slice(0,6);renderAttachments();}finally{el("file-input").value="";}});
promptBox.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();submit();}});
chrome.tabs.onActivated.addListener(()=>void activePage());
chrome.tabs.onUpdated.addListener((tabId,info,tab)=>{if(info.status==="complete"&&tab.active)void activePage();});
void initAppearance();void refresh();setInterval(()=>void refresh(),4500);

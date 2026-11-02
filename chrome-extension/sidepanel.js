const el = (id) => document.getElementById(id);
const promptBox = el("prompt");
const feedback = el("feedback");
const list = el("task-list");
const composer = document.querySelector(".composer-wrap");
let busy = false;
let connected = false;
let recognition = null;
let listening = false;
let voiceBaseText = "";

async function config(){return chrome.storage.local.get(["miradgeUrl","agentToken","connectionHealth"]);}
function note(message,error=false){feedback.textContent=message||"";feedback.classList.toggle("error",error);}
function setListening(active){
 listening=active;
 const mic=el("mic");
 mic.classList.toggle("listening",active);
 mic.setAttribute("aria-label",active?"Stop voice input":"Start voice input");
 mic.title=active?"Stop listening":"Speak a browser task";
 mic.textContent=active?"■":"🎙";
}
function toggleVoice(){
 const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!SpeechRecognition){note("Voice input is not supported in this Chrome version. Update Chrome or type your task.",true);return;}
 if(listening){recognition?.stop();return;}
 try{
  recognition=new SpeechRecognition();
  recognition.lang=navigator.language||"en-IN";
  recognition.continuous=true;
  recognition.interimResults=true;
  voiceBaseText=promptBox.value.trim();
  recognition.onstart=()=>{setListening(true);note("Listening… speak your browser task.");};
  recognition.onresult=(event)=>{
   const spoken=Array.from(event.results).map(result=>result[0]?.transcript||"").join(" ").trim();
   promptBox.value=[voiceBaseText,spoken].filter(Boolean).join(voiceBaseText?" ":"");
   promptBox.dispatchEvent(new Event("input",{bubbles:true}));
  };
  recognition.onerror=(event)=>{setListening(false);note(event.error==="not-allowed"?"Microphone permission was blocked. Allow microphone access for the extension and try again.":"Voice input stopped: "+event.error,true);};
  recognition.onend=()=>{setListening(false);if(promptBox.value.trim())note("Voice captured. Review the command, then press Run to execute it.");};
  recognition.start();
 }catch(error){setListening(false);note("Could not start the microphone. Check Chrome microphone permission and try again.",true);}
}
async function request(path,options={}){
 const c=await config();
 if(!c.agentToken) throw new Error("Connect this extension first. Open Settings to pair it with MIRADGE.");
 const base=(c.miradgeUrl||"https://miradge.in").replace(/\/$/,"");
 const response=await fetch(base+path,{...options,headers:{...(options.headers||{}),"X-MIRADGE-AGENT-TOKEN":c.agentToken},cache:"no-store"});
 const data=await response.json().catch(()=>({}));
 if(!response.ok) throw new Error(data.error||"MIRADGE request failed ("+response.status+").");
 return data;
}
async function connection(message){
 const c=await config(),hasToken=Boolean(c.agentToken);
 el("connection-label").textContent=connected?"Connected to MIRADGE":message||(hasToken?"Could not verify connection · Open Settings":"Not connected · Pair with MIRADGE");
 el("connection-dot").className="dot "+(connected?"ok":hasToken?"bad":"");
 composer.hidden=!connected;
 el("send").disabled=!connected||busy;
}
function addMessage(role,label,text,extraClass=""){
 const wrap=document.createElement("article");wrap.className="message "+role+(extraClass?" "+extraClass:"");
 const speaker=document.createElement("div");speaker.className="speaker";speaker.textContent=label;
 const bubble=document.createElement("div");bubble.className="bubble";bubble.textContent=text;
 wrap.append(speaker,bubble);return wrap;
}
function renderTasks(tasks){
 list.replaceChildren();
 if(!tasks.length){const empty=document.createElement("div");empty.className="empty";empty.textContent="Your browser activity will appear here. Type a task below to get started.";list.append(empty);return;}
 const labels={pending:"Queued",planning:"Planning",executing:"Working in Chrome",awaiting_user_approval:"Waiting for your approval",completed:"Completed",failed:"Stopped with an error",cancelled:"Cancelled"};
 for(const task of [...tasks].reverse()){
  const goal=String(task.instructions?.goal||task.title||"Browser task");
  list.append(addMessage("user","YOU",goal));
  const status=labels[task.status]||String(task.status||"Updated");
  const summary=String(task.result?.summary|| (task.status==="failed"?"I couldn't complete this task.":task.status==="completed"?"Task completed.":"I’m working through this task."));
  const response=addMessage("assistant","MIRADGE",summary);
  const meta=document.createElement("div");meta.className="task-status";meta.textContent=status+(task.created_at?" · "+new Date(task.created_at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}):"");
  response.append(meta);
  if(task.error){const error=document.createElement("div");error.className="task-error";error.textContent=task.error;response.append(error);}
  list.append(response);
 }
}
async function refresh(){
 if(busy)return;
 busy=true;
 try{
  const data=await request("/api/agent/tasks?kind=browser");
  connected=true;
  renderTasks(Array.isArray(data.tasks)?data.tasks.slice(0,12):[]);
  note("");
 }catch(e){
  connected=false;list.replaceChildren();note(e.message||"Could not refresh tasks.",true);
 }finally{
  busy=false;
  await connection(connected?undefined:"Connect to MIRADGE in Settings to use the chat composer.");
 }
}
async function activePage(){
 const tabs=await chrome.tabs.query({active:true,lastFocusedWindow:true}),tab=tabs[0];
 if(!tab?.id)return {pageContext:""};
 if(!/^https?:\/\//i.test(tab.url||""))return {pageContext:"",tabId:tab.id};
 try{
  const results=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>({url:location.href,title:document.title,text:(document.body?.innerText||"").slice(0,9000),links:[...document.querySelectorAll("a[href]")].slice(0,30).map(a=>({text:(a.innerText||a.getAttribute("aria-label")||"").trim().slice(0,80),href:a.href})),controls:[...document.querySelectorAll("button,input,textarea,select,[role=button],[role=combobox],[contenteditable=true]")].filter(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"&&!e.closest("[aria-hidden=true]")}).slice(0,60).map(e=>({tag:e.tagName,text:(e.innerText||e.getAttribute("aria-label")||e.getAttribute("placeholder")||"").trim().slice(0,80),label:(e.labels?[...e.labels].map(x=>(x.innerText||"").trim()).filter(Boolean).join(" "):"")||(e.closest("label")?.innerText||"").trim()||(e.previousElementSibling?.textContent||"").trim().slice(0,100),nearbyText:(e.parentElement?.innerText||"").trim().replace(/\s+/g," ").slice(0,140),id:e.id||"",name:e.getAttribute("name")||"",type:e.getAttribute("type")||"",placeholder:e.getAttribute("placeholder")||"",value:("value" in e&&typeof e.value==="string")?e.value.slice(0,120):"",disabled:Boolean(e.disabled)}))})});
  return {pageContext:JSON.stringify(results?.[0]?.result||{}).slice(0,12000),tabId:tab.id};
 }catch{return {pageContext:"",tabId:tab.id};}
}
async function submit(){
 const goal=promptBox.value.trim();if(!goal||busy)return;
 busy=true;el("send").disabled=true;note("Inspecting this tab and sending your task…");
 try{
  const page=await activePage();
  const created=await request("/api/agent/tasks",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind:"browser",title:goal.slice(0,200),instructions:{goal,actions:[],pageContext:page.pageContext,tabId:page.tabId}})});
  if(!created.task?.id)throw new Error("MIRADGE did not confirm that the browser task was created.");
  promptBox.value="";note("Task queued. MIRADGE is starting the browser agent.");
  chrome.runtime.sendMessage({type:"pollNow"},()=>void chrome.runtime.lastError);
  await loadTasks();
 }catch(e){
  if(/unauthorized|expired|revoked|token/i.test(e.message||"")){connected=false;await connection("MIRADGE connection expired · Reconnect in Settings.");}
  note(e.message||"Could not submit this task.",true);
 }finally{busy=false;el("send").disabled=!connected;}
}
async function loadTasks(){
 try{const data=await request("/api/agent/tasks?kind=browser");renderTasks(Array.isArray(data.tasks)?data.tasks.slice(0,12):[]);}
 catch(e){connected=false;note(e.message||"Could not load browser activity.",true);}
}
el("settings").addEventListener("click",()=>chrome.runtime.openOptionsPage());
el("refresh").addEventListener("click",()=>{note("");void refresh();chrome.runtime.sendMessage({type:"pollNow"},()=>void chrome.runtime.lastError);});
el("send").addEventListener("click",submit);
el("mic").addEventListener("click",toggleVoice);
promptBox.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();submit();}});
void refresh();
setInterval(()=>void refresh(),5000);
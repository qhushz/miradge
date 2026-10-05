import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, Cable, CheckCircle2, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/miradge/api";
import { BrandMark } from "@/components/miradge/BrandMark";

type Tool={name:string;title?:string;description?:string};
type Connector={id:string;name:string;endpoint_url:string;auth_type:string;status:string;server_info?:any;tools?:Tool[];last_error?:string|null};

export const Route=createFileRoute("/connectors")({ssr:false,component:Connectors});

function Connectors(){
 const [items,setItems]=useState<Connector[]>([]);
 const [name,setName]=useState(""); const [endpoint,setEndpoint]=useState(""); const [auth,setAuth]=useState<"none"|"bearer">("none"); const [secret,setSecret]=useState("");
 const [busy,setBusy]=useState(false); const [status,setStatus]=useState("");
 async function load(){const r=await apiFetch("/api/mcp"); if(!r.ok){setStatus("Sign in to manage connectors.");return;} const b=await r.json();setItems(b.connectors||[]);}
 useEffect(()=>{void load();},[]);
 async function connect(){
   if(!name.trim()||!endpoint.trim()||busy)return;
   setBusy(true);setStatus("Connecting and discovering tools…");
   try{
     const r=await apiFetch("/api/mcp",{method:"POST",body:JSON.stringify({action:"connect",name:name.trim(),endpointUrl:endpoint.trim(),authType:auth,token:auth==="bearer"?secret:""})});
     const b=await r.json().catch(()=>({}));
     if(!r.ok) throw new Error(b.error||"Could not connect.");
     setItems((v)=>[b.connector,...v]); setName("");setEndpoint("");setSecret("");setStatus((b.connector?.tools?.length||0)+" tools discovered.");
   }catch(e){setStatus(e instanceof Error?e.message:"Could not connect.");}finally{setBusy(false);}
 }
 async function refresh(id:string){
   setStatus("Refreshing tools…");
   const r=await apiFetch("/api/mcp",{method:"POST",body:JSON.stringify({action:"refresh",id})}); const b=await r.json().catch(()=>({}));
   if(!r.ok){setStatus(b.error||"Refresh failed.");return;}
   setItems(v=>v.map(x=>x.id===id?{...x,status:"connected",tools:b.tools,server_info:b.serverInfo,last_error:null}:x)); setStatus("Connector refreshed.");
 }
 async function remove(id:string){
   if(!confirm("Remove this connector?"))return;
   const r=await apiFetch("/api/mcp?id="+encodeURIComponent(id),{method:"DELETE"});
   if(r.ok)setItems(v=>v.filter(x=>x.id!==id));
 }
 return <div className="min-h-screen bg-background text-foreground">
   <header className="border-b border-border"><div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
     <Link to="/" className="flex items-center gap-3"><BrandMark size={34} tile/><span className="text-sm font-bold tracking-[0.25em]">MIRADGE</span></Link>
     <Link to="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="h-4 w-4"/>Chat</Link>
   </div></header>
   <main className="mx-auto max-w-5xl px-5 py-10">
     <div className="max-w-3xl"><div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-primary"><Cable className="h-4 w-4"/>MIRADGE Connectors</div>
       <h1 className="mt-3 text-4xl font-semibold tracking-tight">Bring your tools into MIRADGE.</h1>
       <p className="mt-3 text-sm leading-6 text-muted-foreground">Connect a remote MCP server, discover its tools, and keep authentication secrets encrypted on the server.</p>
     </div>
     <section className="mt-8 rounded-2xl border border-border bg-card p-5">
       <div className="grid gap-3 md:grid-cols-2">
         <input value={name} onChange={e=>setName(e.target.value)} placeholder="Connector name · Higgsfield" className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none"/>
         <input value={endpoint} onChange={e=>setEndpoint(e.target.value)} placeholder="https://server.example/mcp" className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none"/>
         <select value={auth} onChange={e=>setAuth(e.target.value as "none"|"bearer")} className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none"><option value="none">No authentication</option><option value="bearer">Bearer token</option></select>
         {auth==="bearer"&&<input type="password" value={secret} onChange={e=>setSecret(e.target.value)} placeholder="Bearer token" className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none"/>}
       </div>
       <div className="mt-4 flex items-center gap-3"><button type="button" onClick={()=>void connect()} disabled={busy||!name.trim()||!endpoint.trim()} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-40">{busy?<Loader2 className="h-4 w-4 animate-spin"/>:<Cable className="h-4 w-4"/>}Connect MCP</button><span className="text-xs text-muted-foreground">{status}</span></div>
     </section>
     <section className="mt-6 space-y-3">
       {items.map(c=><article key={c.id} className="rounded-2xl border border-border bg-card/60 p-5">
         <div className="flex items-start justify-between gap-4"><div><div className="flex items-center gap-2 text-sm font-semibold">{c.status==="connected"?<CheckCircle2 className="h-4 w-4 text-primary"/>:<Cable className="h-4 w-4 text-destructive"}/>{c.name}</div><div className="mt-1 break-all text-xs text-muted-foreground">{c.endpoint_url}</div></div>
         <div className="flex gap-2"><button type="button" onClick={()=>void refresh(c.id)} className="rounded-lg border border-border p-2 text-muted-foreground hover:bg-secondary" aria-label="Refresh"><RefreshCw className="h-4 w-4"/></button><button type="button" onClick={()=>void remove(c.id)} className="rounded-lg border border-border p-2 text-muted-foreground hover:bg-secondary" aria-label="Remove"><Trash2 className="h-4 w-4"/></button></div></div>
         {c.last_error&&<div className="mt-3 rounded-lg border border-destructive/30 px-3 py-2 text-xs text-destructive">{c.last_error}</div>}
         <div className="mt-4 text-xs font-semibold text-muted-foreground">{c.tools?.length||0} discovered tools</div>
         {c.tools?.length?<div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{c.tools.slice(0,30).map(t=><div key={t.name} className="rounded-xl border border-border/70 bg-background/50 p-3"><div className="text-xs font-semibold">{t.title||t.name}</div>{t.description&&<div className="mt-1 text-[11px] leading-5 text-muted-foreground line-clamp-3">{t.description}</div>}</div>)}</div>:null}
       </article>)}
       {!items.length&&<div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No MCP connectors connected yet.</div>}
     </section>
   </main>
 </div>
}

import { createFileRoute } from "@tanstack/react-router";
import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

function bearer(request: Request): string | null {
  const value=request.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(value.trim())?.[1] ?? null;
}
function hash(value:string){ return createHash("sha256").update(value).digest("hex"); }
async function userId(request:Request){
  const token=bearer(request); if(!token) return null;
  try { const {data}=await supabaseAdmin.auth.getUser(token); return data.user?.id ?? null; } catch { return null; }
}

export const Route=createFileRoute("/api/agent/pair")({
 server:{handlers:{
  POST:async({request})=>{
   const uid=await userId(request);
   if(!uid) return Response.json({error:"Unauthorized"},{status:401});
   const raw=randomBytes(32).toString("base64url");
   const db = supabaseAdmin as any;
   const {data,error}=await db.from("agent_devices").insert({user_id:uid,name:"MIRADGE Agent",token_hash:hash(raw),expires_at:new Date(Date.now()+30*24*60*60*1000).toISOString()}).select("id,name,created_at,expires_at").single();
   if(error||!data) return Response.json({error:"Could not create agent pairing"},{status:500});
   return Response.json({device:data,token:raw});
  },
  DELETE:async({request})=>{
   const uid=await userId(request);
   if(!uid) return Response.json({error:"Unauthorized"},{status:401});
   let body:{deviceId?:string}; try{body=await request.json();}catch{return Response.json({error:"Invalid JSON"},{status:400});}
   if(!body.deviceId) return Response.json({error:"deviceId required"},{status:400});
   const {error}=await supabaseAdmin.from("agent_devices").update({revoked_at:new Date().toISOString()}).eq("id",body.deviceId).eq("user_id",uid);
   if(error) return Response.json({error:"Could not revoke device"},{status:500});
   return Response.json({ok:true});
  }
 }}
});
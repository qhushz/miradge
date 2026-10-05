export const PER_MINUTE = 20;
export type CreditResource = "requests"|"images"|"videos"|"audio_minutes"|"research"|"cowork";
export type CreditBucket = { used:number; limit:number; remaining:number };
export type CreditSnapshot = { plan:"free"|"pro"|"max"; periodStart:string; requests:CreditBucket; images:CreditBucket; videos:CreditBucket; audio_minutes:CreditBucket; research:CreditBucket; cowork:CreditBucket };
export type QuotaResult = { allowed:boolean; reason?:"rate"|"credit_exhausted"|"service_unavailable"|null; used:number; limit:number; remaining?:number; retryAfter?:number; resource?:CreditResource };

function bearer(request:Request){const h=request.headers.get("authorization")||"";return /^Bearer\\s+(.+)$/i.exec(h.trim())?.[1]||null;}
export async function resolveSubject(request:Request){
 const t=bearer(request);
 if(t){try{const {supabaseAdmin}=await import("@/integrations/supabase/client.server");const {data}=await supabaseAdmin.auth.getUser(t);if(data.user)return {subject:"user:"+data.user.id,userId:data.user.id};}catch{}}
 const device=(request.headers.get("x-miradge-device")||"").slice(0,64);
 return {subject:"device:"+(device||"unknown"),userId:null};
}
async function rpc(request:Request,resource:CreditResource,units:number,metadata:Record<string,unknown>={}):Promise<QuotaResult>{
 const {subject,userId}=await resolveSubject(request);
 try{
  const {supabaseAdmin}=await import("@/integrations/supabase/client.server");
  const r=await (supabaseAdmin as any).rpc("consume_credits",{_subject:subject,_user_id:userId,_resource:resource,_units:Math.max(1,Math.ceil(units)),_metadata:metadata});
  if(r.error||!r.data)return {allowed:false,reason:"service_unavailable",used:0,limit:0,remaining:0,resource};
  const d=r.data as any;return {allowed:Boolean(d.allowed),reason:d.reason??null,used:Number(d.used??0),limit:Number(d.limit??0),remaining:Number(d.remaining??0),resource};
 }catch(error){console.error("[MIRADGE credits]",error);return {allowed:false,reason:"service_unavailable",used:0,limit:0,remaining:0,resource};}
}
export function consumeResource(request:Request,resource:CreditResource,units=1,metadata:Record<string,unknown>={}){return rpc(request,resource,units,metadata);}
export async function refundResource(request:Request,resource:CreditResource,units=1,metadata:Record<string,unknown>={}){
 const {subject,userId}=await resolveSubject(request);
 try{const {supabaseAdmin}=await import("@/integrations/supabase/client.server");await (supabaseAdmin as any).rpc("refund_credits",{_subject:subject,_user_id:userId,_resource:resource,_units:Math.max(1,Math.ceil(units)),_metadata:metadata});}catch(error){console.error("[MIRADGE credit refund]",error);}
}
export async function consumeQuota(request:Request){
 const credit=await consumeResource(request,"requests",1,{endpoint:"request"});
 if(!credit.allowed)return credit;
 const {subject}=await resolveSubject(request);
 try{
  const {supabaseAdmin}=await import("@/integrations/supabase/client.server");
  const r=await (supabaseAdmin as any).rpc("consume_quota",{_subject:subject,_per_minute:PER_MINUTE,_free_limit:1000000,_lock_seconds:60});
  if(r.error||!r.data){await refundResource(request,"requests",1,{reason:"rate-service"});return {...credit,allowed:false,reason:"service_unavailable"};}
  if(!Boolean((r.data as any).allowed)){await refundResource(request,"requests",1,{reason:"rate"});return {...credit,allowed:false,reason:"rate",retryAfter:Number((r.data as any).retry_after??1)};}
  return credit;
 }catch{await refundResource(request,"requests",1,{reason:"rate-exception"});return {...credit,allowed:false,reason:"service_unavailable"};}
}
export async function peekCredits(request:Request){
 const {subject,userId}=await resolveSubject(request);
 try{const {supabaseAdmin}=await import("@/integrations/supabase/client.server");const {data}=await (supabaseAdmin as any).rpc("peek_credits",{_subject:subject,_user_id:userId});return data as CreditSnapshot;}catch{return null;}
}
export function quotaResponse(q:QuotaResult){const status=q.reason==="service_unavailable"?503:429;const message=q.reason==="rate"?"MIRADGE is rate-limiting this session. Try again in a moment.":q.reason==="credit_exhausted"?\`Your \${q.resource??"request"} credits are exhausted for this plan period.\`:"MIRADGE could not verify your usage allowance. Please retry shortly.";return Response.json({error:q.reason??"quota_blocked",message,used:q.used,limit:q.limit,remaining:q.remaining??Math.max(0,q.limit-q.used),retryAfter:q.retryAfter??null,resource:q.resource??"requests"},{status});}

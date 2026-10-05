import { createFileRoute } from "@tanstack/react-router";
import { peekCredits } from "@/lib/miradge/quota.server";
export const Route=createFileRoute("/api/usage")({server:{handlers:{GET:async({request})=>{
 const c=await peekCredits(request);if(!c)return Response.json({error:"Usage is temporarily unavailable."},{status:503});
 return Response.json({plan:c.plan,periodStart:c.periodStart,credits:{requests:c.requests,images:c.images,videos:c.videos,audioMinutes:c.audio_minutes,research:c.research,cowork:c.cowork},used:c.requests.used,limit:c.requests.limit,lockedUntil:null,unlimited:false},{headers:{"Cache-Control":"no-store"}});
}}}});

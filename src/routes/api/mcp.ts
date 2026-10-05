import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { callMcpTool, decryptMcpSecret, encryptMcpSecret, inspectMcp } from "@/lib/miradge/mcp.server";
import type { Database } from "@/integrations/supabase/types";

function token(request:Request){const h=request.headers.get("authorization")||"";return /^Bearer\s+(.+)$/i.exec(h.trim())?.[1]||null;}
async function uid(request:Request){
  const access=token(request); if(!access) return null;
  const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_PUBLISHABLE_KEY;
  if(!url||!key) return null;
  const client=createClient<Database>(url,key,{global:{headers:{Authorization:"Bearer "+access}},auth:{persistSession:false,autoRefreshToken:false}});
  try{const {data}=await client.auth.getUser();return data.user?.id||null;}catch{return null;}
}

export const Route=createFileRoute("/api/mcp")({
  server:{handlers:{
    GET:async({request})=>{
      const userId=await uid(request); if(!userId) return Response.json({error:"Unauthorized"},{status:401});
      const db=supabaseAdmin as any;
      const {data,error}=await db.from("mcp_connections").select("id,name,endpoint_url,auth_type,status,server_info,tools,last_error,last_checked_at,created_at,updated_at").eq("user_id",userId).order("updated_at",{ascending:false});
      if(error) return Response.json({error:"Could not load connectors."},{status:500});
      return Response.json({connectors:data||[]},{headers:{"Cache-Control":"no-store"}});
    },
    POST:async({request})=>{
      const userId=await uid(request); if(!userId) return Response.json({error:"Unauthorized"},{status:401});
      let body:any; try{body=await request.json();}catch{return Response.json({error:"Invalid JSON."},{status:400});}
      const action=typeof body.action==="string"?body.action:"connect";
      const db=supabaseAdmin as any;

      if(action==="connect"){
        const name=typeof body.name==="string"?body.name.trim().slice(0,120):"";
        const endpoint=typeof body.endpointUrl==="string"?body.endpointUrl.trim():"";
        const authType=body.authType==="bearer"?"bearer":"none";
        const bearer=typeof body.token==="string"?body.token.trim():"";
        if(!name||!endpoint) return Response.json({error:"Connector name and endpoint are required."},{status:400});
        if(authType==="bearer"&&!bearer) return Response.json({error:"Bearer token required."},{status:400});
        try{
          const inspected=await inspectMcp(endpoint,{type:authType,secret:bearer||undefined});
          const {data,error}=await db.from("mcp_connections").insert({
            user_id:userId,name,endpoint_url:endpoint,auth_type:authType,
            auth_secret_encrypted:bearer?encryptMcpSecret(bearer):null,
            status:"connected",server_info:inspected.serverInfo,tools:inspected.tools,last_error:null,
            last_checked_at:new Date().toISOString(),updated_at:new Date().toISOString()
          }).select("id,name,endpoint_url,auth_type,status,server_info,tools,last_error,last_checked_at,created_at,updated_at").single();
          if(error||!data) return Response.json({error:"Could not save connector."},{status:500});
          return Response.json({connector:data},{status:201});
        }catch(error){
          console.error("[MIRADGE MCP connect]",error);
          return Response.json({error:"MIRADGE could not connect to that MCP server."},{status:502});
        }
      }

      if(action==="refresh"){
        const id=typeof body.id==="string"?body.id:""; if(!id) return Response.json({error:"Connector id required."},{status:400});
        const {data:connector}=await db.from("mcp_connections").select("id,endpoint_url,auth_type,auth_secret_encrypted").eq("id",id).eq("user_id",userId).maybeSingle();
        if(!connector) return Response.json({error:"Connector not found."},{status:404});
        try{
          const inspected=await inspectMcp(connector.endpoint_url,{type:connector.auth_type,secret:connector.auth_secret_encrypted?decryptMcpSecret(connector.auth_secret_encrypted):undefined});
          await db.from("mcp_connections").update({status:"connected",server_info:inspected.serverInfo,tools:inspected.tools,last_error:null,last_checked_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",id).eq("user_id",userId);
          return Response.json({ok:true,tools:inspected.tools,serverInfo:inspected.serverInfo});
        }catch{
          await db.from("mcp_connections").update({status:"error",last_error:"MCP server did not respond.",last_checked_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",id).eq("user_id",userId);
          return Response.json({error:"MCP server did not respond."},{status:502});
        }
      }

      if(action==="call_tool"){
        const id=typeof body.id==="string"?body.id:"";
        const toolName=typeof body.toolName==="string"?body.toolName.trim():"";
        if(!id||!toolName) return Response.json({error:"Connector id and tool name are required."},{status:400});
        const {data:connector}=await db.from("mcp_connections").select("id,endpoint_url,auth_type,auth_secret_encrypted,tools").eq("id",id).eq("user_id",userId).maybeSingle();
        if(!connector) return Response.json({error:"Connector not found."},{status:404});
        const allowed=Array.isArray(connector.tools)&&connector.tools.some((tool:any)=>tool?.name===toolName);
        if(!allowed) return Response.json({error:"Tool is not registered for this connector."},{status:403});
        const args=body.arguments&&typeof body.arguments==="object"&&!Array.isArray(body.arguments)?body.arguments:{};
        try{
          const result=await callMcpTool(connector.endpoint_url,{type:connector.auth_type,secret:connector.auth_secret_encrypted?decryptMcpSecret(connector.auth_secret_encrypted):undefined},toolName,args);
          return Response.json({untrusted:true,connectorId:id,toolName,result});
        }catch(error){
          console.error("[MIRADGE MCP tool]",error);
          return Response.json({error:"MCP tool execution failed."},{status:502});
        }
      }

      return Response.json({error:"Unknown MCP action."},{status:400});
    },
    DELETE:async({request})=>{
      const userId=await uid(request); if(!userId) return Response.json({error:"Unauthorized"},{status:401});
      const id=new URL(request.url).searchParams.get("id")||""; if(!id) return Response.json({error:"Connector id required."},{status:400});
      const db=supabaseAdmin as any;
      const {error}=await db.from("mcp_connections").delete().eq("id",id).eq("user_id",userId);
      if(error) return Response.json({error:"Could not remove connector."},{status:500});
      return Response.json({ok:true});
    }
  }}
});

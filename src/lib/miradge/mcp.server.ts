import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

type Auth = { type: "none" | "bearer"; secret?: string | null };
export type McpTool = { name: string; title?: string; description?: string; inputSchema?: unknown };

function key(): Buffer {
  const value = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!value) throw new Error("server secret unavailable");
  return createHash("sha256").update(value + ":miradge-mcp").digest();
}

export function encryptMcpSecret(value: string): string {
  const iv=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",key(),iv);
  const encrypted=Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);
  return [iv.toString("base64url"),cipher.getAuthTag().toString("base64url"),encrypted.toString("base64url")].join(".");
}

export function decryptMcpSecret(value: string): string {
  const [iv,tag,encrypted]=value.split(".");
  if(!iv||!tag||!encrypted) throw new Error("invalid connector secret");
  const decipher=createDecipheriv("aes-256-gcm",key(),Buffer.from(iv,"base64url"));
  decipher.setAuthTag(Buffer.from(tag,"base64url"));
  return Buffer.concat([decipher.update(Buffer.from(encrypted,"base64url")),decipher.final()]).toString("utf8");
}

export function validateMcpUrl(raw: string): string {
  const url=new URL(raw.trim());
  if(url.protocol!=="https:" && !(process.env.NODE_ENV!=="production" && url.protocol==="http:")) throw new Error("MCP endpoint must use HTTPS.");
  if(url.username||url.password) throw new Error("MCP endpoint must not contain embedded credentials.");
  const host=url.hostname.toLowerCase();
  if(["localhost","localhost.localdomain","metadata.google.internal","instance-data.ec2.internal","host.docker.internal"].includes(host)) throw new Error("Local MCP endpoints are blocked.");
  const ip=host.replace(/^\[|\]$/g,"");
  if(/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)){
    const p=ip.split(".").map(Number);
    if(p[0]===0||p[0]===10||p[0]===127||(p[0]===172&&p[1]>=16&&p[1]<=31)||(p[0]===192&&p[1]===168)||(p[0]===169&&p[1]===254)) throw new Error("Private MCP endpoints are blocked.");
  }
  if(ip.includes(":")&&(ip==="::1"||/^f[cd]/i.test(ip)||/^fe80:/i.test(ip))) throw new Error("Private MCP endpoints are blocked.");
  url.hash="";
  return url.toString();
}

function headers(auth: Auth, session?: string, version?: string) {
  const h=new Headers({"Content-Type":"application/json","Accept":"application/json, text/event-stream"});
  if(auth.type==="bearer"&&auth.secret) h.set("Authorization","Bearer "+auth.secret);
  if(session) h.set("Mcp-Session-Id",session);
  if(version) h.set("Mcp-Protocol-Version",version);
  return h;
}

async function request(endpoint:string,auth:Auth,body:Record<string,unknown>,session?:string,version?:string){
  const response=await fetch(endpoint,{method:"POST",headers:headers(auth,session,version),body:JSON.stringify(body),redirect:"manual"});
  if(!response.ok) throw new Error("MCP HTTP "+response.status);
  const text=await response.text();
  const type=response.headers.get("content-type")||"";
  let payload:any;
  if(type.includes("text/event-stream")){
    const data=text.split(/\r?\n/).filter(line=>line.startsWith("data:")).map(line=>line.slice(5).trim()).filter(Boolean).pop();
    if(!data) throw new Error("MCP empty event stream");
    payload=JSON.parse(data);
  }else payload=JSON.parse(text);
  if(payload.error) throw new Error(payload.error.message||"MCP request failed");
  return {payload,session:response.headers.get("mcp-session-id")||session};
}

export async function inspectMcp(endpointRaw:string,auth:Auth){
  const endpoint=validateMcpUrl(endpointRaw);
  const version="2026-07-28";
  const initialized=await request(endpoint,auth,{jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:version,capabilities:{},clientInfo:{name:"MIRADGE",version:"1.0.0"}}},undefined,version);
  await fetch(endpoint,{method:"POST",headers:headers(auth,initialized.session,version),body:JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized",params:{}})}).catch(()=>{});
  const listed=await request(endpoint,auth,{jsonrpc:"2.0",id:2,method:"tools/list",params:{}},initialized.session,version);
  const tools:Array<McpTool>=Array.isArray(listed.payload?.result?.tools)
    ? listed.payload.result.tools.slice(0,200).map((tool:any)=>({name:String(tool.name||""),title:typeof tool.title==="string"?tool.title:undefined,description:typeof tool.description==="string"?tool.description.slice(0,4000):undefined,inputSchema:tool.inputSchema})).filter((tool:McpTool)=>tool.name)
    : [];
  return {serverInfo:initialized.payload?.result?.serverInfo||{},tools};
}

export async function callMcpTool(endpointRaw:string,auth:Auth,toolName:string,args:Record<string,unknown>){
  if(!/^[A-Za-z0-9._:-]{1,200}$/.test(toolName)) throw new Error("Invalid MCP tool name.");
  const endpoint=validateMcpUrl(endpointRaw);
  const version="2026-07-28";
  const initialized=await request(endpoint,auth,{jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:version,capabilities:{},clientInfo:{name:"MIRADGE",version:"1.0.0"}}},undefined,version);
  await fetch(endpoint,{method:"POST",headers:headers(auth,initialized.session,version),body:JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized",params:{}})});
  const called=await request(endpoint,auth,{jsonrpc:"2.0",id:2,method:"tools/call",params:{name:toolName,arguments:args}},initialized.session,version);
  return called.payload?.result||{};
}

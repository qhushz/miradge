import { supabase } from "@/integrations/supabase/client";
import { getDeviceId } from "./device";

export type Thread = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
};

export type Message = {
  id: string;
  thread_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  created_at: string;
};

export async function listThreads(): Promise<Thread[]> {
  const device = getDeviceId();
  const { data, error } = await supabase
    .from("threads")
    .select("id, title, created_at, updated_at")
    .eq("device_id", device)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Thread[];
}

export async function createThread(title = "New Chat"): Promise<Thread> {
  const device = getDeviceId();
  const { data, error } = await supabase
    .from("threads")
    .insert({ device_id: device, title })
    .select("id, title, created_at, updated_at")
    .single();
  if (error) throw error;
  return data as Thread;
}

export async function renameThread(id: string, title: string) {
  await supabase.from("threads").update({ title, updated_at: new Date().toISOString() }).eq("id", id);
}

export async function touchThread(id: string) {
  await supabase.from("threads").update({ updated_at: new Date().toISOString() }).eq("id", id);
}

export async function deleteThread(id: string) {
  await supabase.from("threads").delete().eq("id", id);
}

export async function listMessages(threadId: string): Promise<Message[]> {
  const { data, error } = await supabase
    .from("messages")
    .select("id, thread_id, role, content, created_at")
    .eq("thread_id", threadId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as Message[];
}

export async function saveMessage(
  threadId: string,
  role: Message["role"],
  content: string,
): Promise<Message> {
  const device = getDeviceId();
  const { data, error } = await supabase
    .from("messages")
    .insert({ thread_id: threadId, device_id: device, role, content })
    .select("id, thread_id, role, content, created_at")
    .single();
  if (error) throw error;
  return data as Message;
}

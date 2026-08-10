import { supabase } from "@/integrations/supabase/client";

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

async function uid(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error("not signed in");
  return data.user.id;
}

export async function listThreads(): Promise<Thread[]> {
  const user_id = await uid();
  const { data, error } = await supabase
    .from("threads")
    .select("id, title, created_at, updated_at")
    .eq("user_id", user_id)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Thread[];
}

export async function createThread(title = "New Chat"): Promise<Thread> {
  const user_id = await uid();
  const { data, error } = await supabase
    .from("threads")
    .insert({ user_id, title })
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
  const user_id = await uid();
  const { data, error } = await supabase
    .from("messages")
    .insert({ thread_id: threadId, user_id, role, content })
    .select("id, thread_id, role, content, created_at")
    .single();
  if (error) throw error;
  return data as Message;
}

export async function deleteMessage(id: string) {
  await supabase.from("messages").delete().eq("id", id);
}

/** Deletes the given message and everything created after it in the thread. */
export async function deleteMessagesFrom(threadId: string, createdAt: string) {
  await supabase.from("messages").delete().eq("thread_id", threadId).gte("created_at", createdAt);
}

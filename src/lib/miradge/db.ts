import { supabase } from "@/integrations/supabase/client";

export type Project = {
  id: string;
  name: string;
  description: string;
  instructions: string;
  created_at: string;
  updated_at: string;
};

export type Thread = {
  id: string;
  title: string;
  project_id: string | null;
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
  // getSession reads the SDK-managed session without a network round trip on
  // every chat save/touch. Supabase RLS remains the authorization boundary for
  // all queries and mutations; this user_id is only a query convenience.
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.user) throw new Error("Your session expired. Sign in again.");
  return data.session.user.id;
}

export async function listProjects(): Promise<Project[]> {
  const user_id = await uid();
  const { data, error } = await supabase
    .from("projects")
    .select("id, name, description, instructions, created_at, updated_at")
    .eq("user_id", user_id)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Project[];
}

export async function createProject(
  name: string,
  description = "",
  instructions = "",
): Promise<Project> {
  const user_id = await uid();
  const { data, error } = await supabase
    .from("projects")
    .insert({ user_id, name: name.trim(), description, instructions })
    .select("id, name, description, instructions, created_at, updated_at")
    .single();
  if (error) throw error;
  return data as Project;
}

export async function updateProject(
  id: string,
  patch: Partial<Pick<Project, "name" | "description" | "instructions">>,
): Promise<void> {
  const { error } = await supabase
    .from("projects")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export async function deleteProject(id: string): Promise<void> {
  const user_id = await uid();
  const { error } = await supabase
    .from("projects")
    .delete()
    .eq("id", id)
    .eq("user_id", user_id);
  if (error) throw error;
}

export async function listThreads(projectId?: string | null): Promise<Thread[]> {
  const user_id = await uid();
  let query = supabase
    .from("threads")
    .select("id, title, project_id, created_at, updated_at")
    .eq("user_id", user_id)
    .order("updated_at", { ascending: false });
  if (projectId) query = query.eq("project_id", projectId);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Thread[];
}

export async function getThread(id: string): Promise<Thread | null> {
  const user_id = await uid();
  const { data, error } = await supabase
    .from("threads")
    .select("id, title, project_id, created_at, updated_at")
    .eq("id", id)
    .eq("user_id", user_id)
    .maybeSingle();
  if (error) throw error;
  return (data as Thread | null) ?? null;
}

export async function createThread(
  title = "New Chat",
  projectId?: string | null,
): Promise<Thread> {
  const user_id = await uid();
  const { data, error } = await supabase
    .from("threads")
    .insert({ user_id, title, project_id: projectId ?? null })
    .select("id, title, project_id, created_at, updated_at")
    .single();
  if (error) throw error;
  return data as Thread;
}

export async function renameThread(id: string, title: string) {
  const user_id = await uid();
  const { error } = await supabase
    .from("threads")
    .update({ title, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user_id);
  if (error) throw error;
}

export async function touchThread(id: string) {
  const user_id = await uid();
  const { error } = await supabase
    .from("threads")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user_id);
  if (error) throw error;
}

export async function deleteThread(id: string) {
  const user_id = await uid();
  const { error } = await supabase
    .from("threads")
    .delete()
    .eq("id", id)
    .eq("user_id", user_id);
  if (error) throw error;
}

export async function listMessages(threadId: string): Promise<Message[]> {
  const user_id = await uid();
  const { data, error } = await supabase
    .from("messages")
    .select("id, thread_id, role, content, created_at")
    .eq("thread_id", threadId)
    .eq("user_id", user_id)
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
  const { data: thread, error: threadError } = await supabase
    .from("threads")
    .select("id")
    .eq("id", threadId)
    .eq("user_id", user_id)
    .maybeSingle();
  if (threadError) throw threadError;
  if (!thread) throw new Error("Conversation not found or access denied.");

  const { data, error } = await supabase
    .from("messages")
    .insert({ thread_id: threadId, user_id, role, content })
    .select("id, thread_id, role, content, created_at")
    .single();
  if (error) throw error;
  return data as Message;
}

export async function updateMessageContent(id: string, content: string): Promise<void> {
  const user_id = await uid();
  const { error } = await supabase
    .from("messages")
    .update({ content })
    .eq("id", id)
    .eq("user_id", user_id);
  if (error) throw error;
}

export async function deleteMessage(id: string) {
  const user_id = await uid();
  const { data: message, error: lookupError } = await supabase
    .from("messages")
    .select("thread_id")
    .eq("id", id)
    .eq("user_id", user_id)
    .maybeSingle();
  if (lookupError) throw lookupError;
  const { error } = await supabase
    .from("messages")
    .delete()
    .eq("id", id)
    .eq("user_id", user_id);
  if (error) throw error;
  if (message?.thread_id) await touchThread(message.thread_id);
}

export async function deleteMessagesFrom(threadId: string, createdAt: string) {
  const user_id = await uid();
  const { error } = await supabase
    .from("messages")
    .delete()
    .eq("thread_id", threadId)
    .eq("user_id", user_id)
    .gte("created_at", createdAt);
  if (error) throw error;
  await touchThread(threadId);
}

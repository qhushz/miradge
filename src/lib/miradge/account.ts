import { supabase } from "@/integrations/supabase/client";

async function token(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (!data.session?.access_token) throw new Error("Sign in required.");
  return data.session.access_token;
}

export async function exportAccountData() {
  const response = await fetch("/api/account", { headers: { Authorization: `Bearer ${await token()}` } });
  if (!response.ok) throw new Error("This feature is temporarily unavailable. Please try again shortly.");
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "miradge-data.json";
  link.click();
  URL.revokeObjectURL(url);
}

export async function deleteAccount() {
  const response = await fetch("/api/account", {
    method: "DELETE",
    headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ confirmation: "DELETE" }),
  });
  if (!response.ok) throw new Error("This feature is temporarily unavailable. Please try again shortly.");
}
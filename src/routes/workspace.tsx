import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, ArrowUpRight, Bot, CalendarClock, Database, FileText, FolderKanban, HardDrive, Brain, Loader2, Mail, MapPinned, Plus, Search, Sparkles, Trash2, Wand2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { apiFetch } from "@/lib/miradge/api";
import { useAuth } from "@/lib/miradge/auth";
import { BrandMark } from "@/components/miradge/BrandMark";
import { downloadContentAsPdf, Markdown } from "@/lib/miradge/markdown";
import { extractDocumentText, isSupportedDocumentFile } from "@/lib/miradge/file-intelligence";
import { resolveOpenUrlCommand } from "@/lib/miradge/open-url";
import { NotificationCenter } from "@/components/miradge/NotificationCenter";

type Tab = "overview" | "projects" | "research" | "files" | "data" | "artifacts" | "agent" | "apps" | "memory" | "reminders" | "schedules" | "activity";
type Project = { id: string; name: string; description: string; instructions: string; updated_at: string };
type FileRow = { id: string; project_id: string | null; name: string; mime_type: string; size_bytes: number; content: string; updated_at: string };
type Artifact = {
  id: string;
  project_id: string | null;
  title: string;
  kind: string;
  content: string;
  artifact_key: string | null;
  file_path: string | null;
  mime_type: string;
  metadata: Record<string, unknown>;
  current_version: number;
  created_at: string;
  updated_at: string;
};
type ArtifactVersion = {
  id: string;
  version_number: number;
  title: string;
  kind: string;
  artifact_key: string | null;
  file_path: string | null;
  mime_type: string;
  metadata: Record<string, unknown>;
  content?: string;
  content_sha256: string;
  change_summary: string;
  source: string;
  author_user_id: string | null;
  created_at: string;
};
type Memory = { id: string; project_id: string | null; scope: string; content: string; tags: string[]; updated_at: string };
type Schedule = {
  id: string;
  name: string;
  goal: string;
  task_kind: "schedule" | "reminder";
  schedule_type: string;
  schedule_time: string;
  schedule_timezone: string;
  schedule_day: number | null;
  enabled: boolean;
  last_run_at: string | null;
  last_run_status: string;
  last_run_error: string | null;
  next_run_at: string;
};
const WEEKDAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const SCHEDULE_SUGGESTIONS = [
  { title: "Daily research brief", summary: "A source-linked briefing on a topic.", name: "Daily research brief", goal: "Research the latest developments in [topic] using current sources. Cite the sources, summarize what changed, and explain why it matters." },
  { title: "Weekly planning", summary: "Turn priorities into a realistic weekly plan.", name: "Weekly plan", goal: "Create a realistic weekly plan from these priorities: [add priorities]. Break it into days and identify the most important next action." },
  { title: "Study session", summary: "Prepare a focused learning session.", name: "Study session", goal: "Create a 25-minute study session for [topic], with a brief explanation, three practice questions, and answers at the end." },
  { title: "Writing practice", summary: "One useful writing exercise each day.", name: "Daily writing practice", goal: "Generate one daily writing exercise about [subject], including a clear objective and a 10-minute practice prompt." },
  { title: "Industry watch", summary: "Summarize recent developments with sources.", name: "Industry briefing", goal: "Research recent developments in [industry] and summarize notable changes with source links and dates." },
  { title: "Project checkpoint", summary: "Review milestones, risks, and next actions.", name: "Project checkpoint", goal: "Create a project checkpoint for [project]. List milestones, risks to review, blockers to ask about, and three next actions." },
  { title: "Career briefing", summary: "Track role requirements and recurring skills.", name: "Career briefing", goal: "Research recent roles in [industry/location], identify recurring skills, and provide source links and a checklist for this week's applications." },
  { title: "Weekly review", summary: "Reflect on progress and upcoming priorities.", name: "Weekly review", goal: "Create a weekly review template that helps me assess progress, commitments, blockers, and priorities for the next week." },
];

function dateKeyForTimeZone(value: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(value);
  const part = (name: string) => parts.find((x) => x.type === name)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}

function dateTimeInTimeZone(value: string, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(value));
  const part = (name: string) => parts.find((x) => x.type === name)?.value ?? "";
  return {
    date: part("year") + "-" + part("month") + "-" + part("day"),
    time: part("hour") + ":" + part("minute"),
  };
}
type Task = { id: string; kind: string; status: string; title: string; error?: string | null; updated_at: string; result?: { summary?: string; observations?: string[]; pendingActions?: unknown[]; stepCount?: number } | null };
type AutonomousTask = {
  id: string;
  title: string;
  task_type: "ai_task" | "deep_research" | string;
  status: "queued" | "awaiting_approval" | "executing" | "retrying" | "completed" | "failed" | "cancelled" | string;
  trigger_time: string;
  run_after: string;
  payload: { goal?: string; outputKind?: string } & Record<string, unknown>;
  result: {
    artifactId?: string;
    artifactVersion?: number;
    artifactTitle?: string;
    outputPreview?: string;
    attemptCount?: number;
  } | null;
  attempt_count: number;
  max_retries: number;
  requires_approval: boolean;
  approved_at: string | null;
  last_error: string | null;
  completed_at: string | null;
  created_at: string;
};
type AutonomousTaskStep = {
  id: string;
  attempt_number: number;
  step_index: number;
  action_type: string;
  status: string;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
};
type AutonomousTaskEvent = {
  id: number;
  event_type: string;
  message: string;
  data: Record<string, unknown>;
  created_at: string;
};
type ActivityRow = { id: string; category: string; action: string; summary: string; created_at: string };
type DatasetFile = { name: string; content: string };

const TABS: Array<{ id: Tab; label: string; icon: typeof Sparkles }> = [
  { id: "overview", label: "Overview", icon: Sparkles },
  { id: "projects", label: "Projects", icon: FolderKanban },
  { id: "research", label: "Deep Research", icon: Search },
  { id: "files", label: "Files", icon: FileText },
  { id: "data", label: "Data Analysis", icon: Database },
  { id: "artifacts", label: "Artifacts", icon: Wand2 },
  { id: "agent", label: "Agent Tasks", icon: Bot },

  { id: "apps", label: "Connected Apps", icon: Mail },
  { id: "memory", label: "Memory", icon: Brain },
  { id: "reminders", label: "Reminders", icon: CalendarClock },
  { id: "schedules", label: "Scheduled", icon: CalendarClock },
  { id: "activity", label: "Activity", icon: Activity },
];

export const Route = createFileRoute("/workspace")({ component: WorkspacePage });

function WorkspacePage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window === "undefined") return "overview";
    const value = localStorage.getItem("miradge-workspace-tab") as Tab | null;
    return TABS.some((item) => item.id === value) ? value! : "overview";
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [files, setFiles] = useState<FileRow[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [reminders, setReminders] = useState<Schedule[]>([]);
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [autonomousTasks, setAutonomousTasks] = useState<AutonomousTask[]>([]);
  const [autonomousTaskTitle, setAutonomousTaskTitle] = useState("");
  const [autonomousTaskGoal, setAutonomousTaskGoal] = useState("");
  const [autonomousTaskType, setAutonomousTaskType] = useState<"ai_task" | "deep_research">("ai_task");
  const [autonomousTaskTrigger, setAutonomousTaskTrigger] = useState("");
  const [autonomousTaskNeedsApproval, setAutonomousTaskNeedsApproval] = useState(false);
  const [creatingAutonomousTask, setCreatingAutonomousTask] = useState(false);
  const [autonomousTaskDetail, setAutonomousTaskDetail] = useState<{ taskId: string; steps: AutonomousTaskStep[]; events: AutonomousTaskEvent[] } | null>(null);
  const [projectName, setProjectName] = useState("");
  const [researchQuery, setResearchQuery] = useState("");
  const [research, setResearch] = useState("");
  const [researching, setResearching] = useState(false);
  const [researchStatus, setResearchStatus] = useState("");
  const [dataLanguage, setDataLanguage] = useState("python");
  const [dataCode, setDataCode] = useState("print('MIRADGE Data Analysis is ready')");
  const [dataOutput, setDataOutput] = useState("");
  const [runningData, setRunningData] = useState(false);
  const [datasetFile, setDatasetFile] = useState<DatasetFile | null>(null);
  const datasetInputRef = useRef<HTMLInputElement>(null);
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [artifactVersions, setArtifactVersions] = useState<ArtifactVersion[]>([]);
  const [selectedArtifactVersion, setSelectedArtifactVersion] = useState<ArtifactVersion | null>(null);
  const [artifactConflictVersion, setArtifactConflictVersion] = useState<number | null>(null);
  const [memoryText, setMemoryText] = useState("");
  const [scheduleName, setScheduleName] = useState("");
  const [scheduleGoal, setScheduleGoal] = useState("");
  const [scheduleType, setScheduleType] = useState("daily");
  const [scheduleTime, setScheduleTime] = useState("09:00");
  const [scheduleTimezone, setScheduleTimezone] = useState("UTC");
  const [scheduleDay, setScheduleDay] = useState("1");
  const [scheduleDate, setScheduleDate] = useState("");
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [agentGoal, setAgentGoal] = useState("");
  const [agentStatus, setAgentStatus] = useState("");
  const [google, setGoogle] = useState<{ connected: boolean; email?: string | null }>({ connected: false });
  const [googleResource, setGoogleResource] = useState("gmail");
  const [googleResult, setGoogleResult] = useState<unknown>(null);
  const [googleLoading, setGoogleLoading] = useState(false);

  const token = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? "";
  }, []);

  // Every Workspace button should end in either a successful state or a
  // visible error. A rejected promise must never look like a dead button.
  const safeAction = useCallback(async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
    } catch (err) {
      console.error("[MIRADGE workspace action]", err);
      setError(err instanceof Error ? err.message : "MIRADGE couldn't complete that action. Please retry.");
    }
  }, []);

  const loadTab = useCallback(async (nextTab: Tab) => {
    if (!user || nextTab === "overview" || nextTab === "research" || nextTab === "data" || nextTab === "agent" || nextTab === "apps") return;
    setLoading(true); setError(null);
    try {
      const t = await token();
      const res = await fetch("/api/workspace?tab=" + encodeURIComponent(nextTab), { headers: { Authorization: "Bearer " + t } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Workspace request failed");
      if (nextTab === "projects") setProjects(body.projects ?? []);
      if (nextTab === "files") setFiles(body.files ?? []);
      if (nextTab === "artifacts") setArtifacts(body.artifacts ?? []);
      if (nextTab === "memory") setMemories(body.memories ?? []);
      if (nextTab === "schedules") setSchedules(body.schedules ?? []);
      if (nextTab === "reminders") setReminders(body.reminders ?? []);
      if (nextTab === "activity") setActivity(body.activity ?? []);
    } catch (e) { setError(e instanceof Error ? e.message : "Workspace request failed"); }
    finally { setLoading(false); }
  }, [token, user]);

  useEffect(() => {
    const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    setScheduleTimezone(browserTimezone);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    setScheduleDate(dateKeyForTimeZone(tomorrow, browserTimezone));
  }, []);

  useEffect(() => { localStorage.setItem("miradge-workspace-tab", tab); void loadTab(tab); }, [loadTab, tab]);

  async function createProject() {
    if (!projectName.trim()) return;
    try {
      const t = await token();
      const res = await fetch("/api/workspace", { method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify({ action: "create_project", name: projectName }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not create project");
      setProjects((prev) => [body.project, ...prev]); setProjectName("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create project"); }
  }

  async function runResearch() {
    const query = researchQuery.trim();
    if (!query || researching) return;

    setResearching(true);
    setResearch("");
    setResearchStatus("Starting investigation…");
    setError(null);

    try {
      const startResponse = await apiFetch("/api/research", {
        method: "POST",
        body: JSON.stringify({ action: "start", query }),
      });
      const startBody = await startResponse.json().catch(() => ({})) as {
        status?: string;
        interactionId?: string;
        report?: string;
        sourcesFound?: number;
        error?: string;
      };

      if (!startResponse.ok) {
        throw new Error(startBody.error ?? "MIRADGE could not start Deep Research.");
      }

      // Some deployments can finish synchronously; keep that path working.
      if (typeof startBody.report === "string" && startBody.report.trim()) {
        setResearch(startBody.report);
        setResearchStatus((startBody.sourcesFound ?? 0) + " sources synthesized");
        return;
      }

      const interactionId = startBody.interactionId;
      if (!interactionId) {
        throw new Error("MIRADGE started no research job. Check the server's Gemini research configuration.");
      }

      for (let attempt = 0; attempt < 120; attempt += 1) {
        setResearchStatus(
          attempt < 2 ? "Searching live sources…" :
          attempt < 8 ? "Cross-checking evidence…" :
          "Synthesizing the cited report…",
        );
        await new Promise((resolve) => window.setTimeout(resolve, 5000));

        const response = await apiFetch("/api/research", {
          method: "POST",
          body: JSON.stringify({ action: "status", interactionId }),
        });
        const body = await response.json().catch(() => ({})) as {
          status?: string;
          report?: string;
          sourcesFound?: number;
          error?: string;
        };

        if (!response.ok) {
          throw new Error(body.error ?? "MIRADGE could not retrieve the research report.");
        }

        if (body.status === "completed" && typeof body.report === "string" && body.report.trim()) {
          setResearch(body.report);
          setResearchStatus((body.sourcesFound ?? 0) + " sources synthesized");
          return;
        }

        if (body.status === "failed" || body.status === "cancelled" || body.status === "incomplete") {
          throw new Error("MIRADGE's research service ended with status: " + body.status + ".");
        }
      }

      throw new Error("Deep Research is still running after 10 minutes. Open the Research page to retry or check the status.");
    } catch (e) {
      setResearchStatus("");
      setError(e instanceof Error ? e.message : "Research failed.");
    } finally {
      setResearching(false);
    }
  }

  async function selectDataset(file: File | null) {
    if (!file) return;
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!["csv", "tsv", "json", "txt"].includes(extension)) {
      setError("Data Analysis accepts CSV, TSV, JSON and TXT datasets.");
      return;
    }
    if (file.size > 1_000_000) {
      setError("Datasets are limited to 1 MB of readable text in local analysis.");
      return;
    }
    try {
      const content = await file.text();
      const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
      setDatasetFile({ name: safeName, content });
      setError(null);
      if (dataLanguage === "python" && dataCode.trim() === "print('MIRADGE Data Analysis is ready')") {
        if (extension === "csv" || extension === "tsv") {
          const delimiter = extension === "tsv" ? "\t" : ",";
          setDataCode(
            "import csv\n\nwith open(" + JSON.stringify(safeName) + ", newline='', encoding='utf-8') as file:\n    rows = list(csv.DictReader(file, delimiter=" + JSON.stringify(delimiter) + "))\n\nprint('Rows:', len(rows))\nprint('Columns:', list(rows[0].keys()) if rows else [])\nprint('First 5 rows:')\nprint(rows[:5])",
          );
        } else if (extension === "json") {
          setDataCode(
            "import json\n\nwith open(" + JSON.stringify(safeName) + ", encoding='utf-8') as file:\n    data = json.load(file)\n\nprint('Type:', type(data).__name__)\nif isinstance(data, dict):\n    print('Keys:', list(data.keys())[:20])\n    print(data)\nelif isinstance(data, list):\n    print(data[:10])\nelse:\n    print(data)",
          );
        } else {
          setDataCode(
            "from pathlib import Path\n\ntext = Path(" + JSON.stringify(safeName) + ").read_text(encoding='utf-8')\nprint('Characters:', len(text))\nprint(text[:4000])",
          );
        }
      }
    } catch {
      setError("MIRADGE could not read that dataset as text.");
    }
  }

  async function runData() {
    if (!dataCode.trim() || runningData) return;
    setRunningData(true);
    setDataOutput(dataLanguage === "python"
      ? "Starting the local Python runtime. The first run downloads the browser runtime; no paid code-execution API is used."
      : "Running locally in an isolated worker…");
    setError(null);
    try {
      const { runLocalCode } = await import("@/lib/miradge/local-code-runner");
      const files = datasetFile ? [datasetFile] : [];
      const result = await runLocalCode(dataLanguage, dataCode, files);
      setDataOutput(result.output + "\n\nCompleted in " + (result.durationMs / 1000).toFixed(2) + "s · local execution");
    } catch (e) {
      setDataOutput("");
      setError(e instanceof Error ? e.message : "Local code execution failed.");
    } finally {
      setRunningData(false);
    }
  }

  async function uploadFile(file: File) {
    if (!isSupportedDocumentFile(file)) {
      throw new Error("Supported files include text/code, PDF, Word (.docx), and Excel/ODS spreadsheets.");
    }
    // Extract supported formats in the browser so no paid file-analysis API is
    // required. Keep it under the existing server content cap for reliable save.
    const content = await extractDocumentText(file, { maxChars: 23_000 });
    if (!content.trim()) throw new Error("No readable text was found in that file.");
    const t = await token();
    const res = await fetch("/api/workspace", { method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify({ action: "upload_file", name: file.name, mimeType: file.type || "text/plain", content }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? "Could not save file");
    setFiles((prev) => [body.file, ...prev]);
  }

  function downloadArtifact(format: "md" | "html" | "pdf" = "md") {
    if (!artifact) return;
    const baseName = (artifact.title.trim() || "miradge-artifact")
      .replace(/[^a-z0-9-_]+/gi, "-")
      .toLowerCase()
      .replace(/^-+|-+$/g, "") || "miradge-artifact";

    if (format === "pdf") {
      downloadContentAsPdf(artifact.content, baseName + ".pdf");
      return;
    }

    if (format === "html") {
      // Export as a self-contained, safe HTML document. Keep the generated
      // markdown literal instead of injecting model/user HTML into the page.
      const escapeHtml = (value: string) => value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
      const html = "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>" +
        escapeHtml(artifact.title) +
        "</title><style>body{font:16px/1.65 system-ui,-apple-system,sans-serif;max-width:900px;margin:40px auto;padding:0 24px;color:#202124}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}</style></head><body><h1>" +
        escapeHtml(artifact.title) +
        "</h1><pre>" + escapeHtml(artifact.content) + "</pre></body></html>";
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = baseName + ".html";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return;
    }

    const blob = new Blob([artifact.content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = baseName + ".md";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  async function openArtifact(id: string) {
    const res = await apiFetch("/api/workspace?tab=artifacts&artifactId=" + encodeURIComponent(id));
    const body = await res.json().catch(() => ({})) as { artifact?: Artifact; versions?: ArtifactVersion[]; error?: string };
    if (!res.ok || !body.artifact) throw new Error(body.error ?? "Could not open artifact history.");
    setArtifact(body.artifact);
    setArtifactVersions(body.versions ?? []);
    setSelectedArtifactVersion(null);
    setArtifactConflictVersion(null);
  }

  async function loadArtifactVersion(versionNumber: number) {
    if (!artifact) return;
    const res = await apiFetch("/api/workspace?tab=artifacts&artifactId=" + encodeURIComponent(artifact.id) + "&versionNumber=" + encodeURIComponent(String(versionNumber)));
    const body = await res.json().catch(() => ({})) as { selectedVersion?: ArtifactVersion; error?: string };
    if (!res.ok || !body.selectedVersion) throw new Error(body.error ?? "Could not load that artifact version.");
    setSelectedArtifactVersion(body.selectedVersion);
  }

  async function saveArtifact() {
    if (!artifact) return;
    const t = await token();
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "save_artifact",
        id: artifact.id,
        expectedVersion: artifact.current_version,
        title: artifact.title,
        kind: artifact.kind,
        content: artifact.content,
        projectId: artifact.project_id,
        artifactKey: artifact.artifact_key,
        filePath: artifact.file_path,
        mimeType: artifact.mime_type,
        metadata: artifact.metadata,
      }),
    });
    const body = await res.json().catch(() => ({})) as { artifact?: Artifact; error?: string; code?: string; currentVersion?: number };
    if (res.status === 409 && body.code === "ARTIFACT_VERSION_CONFLICT") {
      setArtifactConflictVersion(body.currentVersion ?? null);
      throw new Error(body.error ?? "This artifact changed in another edit. Your draft was not saved.");
    }
    if (!res.ok || !body.artifact) throw new Error(body.error ?? "Could not save artifact.");
    setArtifact(body.artifact);
    setArtifacts((prev) => prev.map((a) => a.id === body.artifact!.id ? body.artifact! : a));
    setArtifactConflictVersion(null);
    await openArtifact(body.artifact.id);
  }

  async function restoreArtifactVersion(versionNumber: number) {
    if (!artifact) return;
    const t = await token();
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "restore_artifact_version",
        id: artifact.id,
        versionNumber,
        expectedVersion: artifact.current_version,
      }),
    });
    const body = await res.json().catch(() => ({})) as {
      artifact?: Artifact;
      versions?: ArtifactVersion[];
      error?: string;
      code?: string;
      currentVersion?: number;
    };
    if (res.status === 409 && body.code === "ARTIFACT_VERSION_CONFLICT") {
      setArtifactConflictVersion(body.currentVersion ?? null);
      throw new Error(body.error ?? "This artifact changed before restore.");
    }
    if (!res.ok || !body.artifact) throw new Error(body.error ?? "Could not restore artifact version.");
    setArtifact(body.artifact);
    setArtifacts((prev) => prev.map((a) => a.id === body.artifact!.id ? body.artifact! : a));
    setArtifactVersions(body.versions ?? []);
    setSelectedArtifactVersion(null);
    setArtifactConflictVersion(null);
  }

  async function saveArtifactDraftAsCopy() {
    if (!artifact) return;
    const t = await token();
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "save_artifact",
        title: (artifact.title + " (draft copy)").slice(0, 200),
        kind: artifact.kind,
        content: artifact.content,
        projectId: artifact.project_id,
        mimeType: artifact.mime_type,
        metadata: artifact.metadata,
      }),
    });
    const body = await res.json().catch(() => ({})) as { artifact?: Artifact; error?: string };
    if (!res.ok || !body.artifact) throw new Error(body.error ?? "Could not save this draft as a separate artifact.");
    setArtifacts((prev) => [body.artifact!, ...prev]);
    await openArtifact(body.artifact.id);
  }

  async function createArtifact() {
    const t = await token();
    const res = await fetch("/api/workspace", { method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify({ action: "save_artifact", title: "Untitled artifact", kind: "document", content: "Start building here." }) });
    const body = await res.json().catch(() => ({})) as { artifact?: Artifact; error?: string };
    if (!res.ok || !body.artifact) throw new Error(body.error ?? "Could not create artifact");
    setArtifacts((prev) => [body.artifact!, ...prev]);
    await openArtifact(body.artifact.id);
  }

  async function addMemory() {
    if (!memoryText.trim()) return;
    const t = await token();
    const res = await fetch("/api/workspace", { method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify({ action: "remember", content: memoryText }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? "Could not save memory");
    setMemories((prev) => [body.memory, ...prev]); setMemoryText("");
  }

  async function remove(kind: string, id: string) {
    const t = await token();
    const res = await fetch("/api/workspace?action=" + encodeURIComponent(kind) + "&id=" + encodeURIComponent(id), { method: "DELETE", headers: { Authorization: "Bearer " + t } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? "Could not delete workspace item.");
    if (kind === "memory") setMemories((p) => p.filter((x) => x.id !== id));
    if (kind === "artifact") {
      setArtifacts((p) => p.filter((x) => x.id !== id));
      if (artifact?.id === id) {
        setArtifact(null);
        setArtifactVersions([]);
        setSelectedArtifactVersion(null);
        setArtifactConflictVersion(null);
      }
    }
    if (kind === "file") setFiles((p) => p.filter((x) => x.id !== id));
    if (kind === "schedule") setSchedules((p) => p.filter((x) => x.id !== id));
    if (kind === "reminder") setReminders((p) => p.filter((x) => x.id !== id));
  }

  async function saveScheduledItem(taskKind: "schedule" | "reminder") {
    if (!scheduleName.trim() || !scheduleGoal.trim()) return;
    const t = await token();
    const editing = Boolean(editingScheduleId);
    const res = await fetch("/api/workspace", {
      method: editing ? "PATCH" : "POST",
      headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" },
      body: JSON.stringify({
        action: editing ? "update_schedule" : "schedule",
        ...(editing ? { id: editingScheduleId } : {}),
        taskKind,
        name: scheduleName,
        goal: scheduleGoal,
        scheduleType,
        scheduleDate: scheduleType === "once" ? scheduleDate : null,
        scheduleTime,
        scheduleTimezone,
        scheduleDay: Number(scheduleDay),
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? "Could not save scheduled item.");
    const saved = body.schedule as Schedule;
    if (taskKind === "reminder") {
      setReminders((prev) => editing ? prev.map((item) => item.id === saved.id ? saved : item) : [saved, ...prev]);
    } else {
      setSchedules((prev) => editing ? prev.map((item) => item.id === saved.id ? saved : item) : [saved, ...prev]);
    }
    setScheduleName("");
    setScheduleGoal("");
    setEditingScheduleId(null);
  }

  function editScheduledItem(item: Schedule) {
    setEditingScheduleId(item.id);
    setScheduleName(item.name);
    setScheduleGoal(item.goal);
    setScheduleType(item.schedule_type);
    const zone = item.schedule_timezone || "UTC";
    setScheduleTimezone(zone);
    setScheduleDay(String(item.schedule_day ?? 1));
    if (item.schedule_type === "once") {
      const scheduledAt = new Date(item.next_run_at).getTime() > Date.now() + 30_000
        ? item.next_run_at
        : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const parts = dateTimeInTimeZone(scheduledAt, zone);
      setScheduleDate(parts.date);
      setScheduleTime(parts.time);
    } else {
      setScheduleTime(item.schedule_time || "09:00");
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function cancelScheduleEdit() {
    setEditingScheduleId(null);
    setScheduleName("");
    setScheduleGoal("");
  }

  async function toggleSchedule(id: string) {
    const t = await token();
    const res = await fetch("/api/workspace", { method: "PATCH", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle_schedule", id }) });
    const body = await res.json(); if (!res.ok) throw new Error(body.error ?? "Could not update schedule");
    setSchedules((prev) => prev.map((s) => s.id === id ? body.schedule : s));
    setReminders((prev) => prev.map((s) => s.id === id ? body.schedule : s));
  }

  async function loadAgent() { const t = await token(); const res = await fetch("/api/agent/tasks", { headers: { Authorization: "Bearer " + t } }); const body = await res.json(); if (res.ok) setTasks(body.tasks ?? []); }
  async function approveTask(taskId: string) {
    const t = await token();
    const res = await fetch("/api/agent/tasks", { method: "PATCH", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify({ taskId, status: "pending" }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? "Could not approve task");
    setAgentStatus("Approved. Local agent can continue.");
    await loadAgent();
  }

  async function rejectTask(taskId: string) {
    const t = await token();
    const res = await fetch("/api/agent/tasks", { method: "PATCH", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify({ taskId, status: "cancelled" }) });
    const body = await res.json().catch(() => ({})); if (!res.ok) throw new Error(body.error ?? "Could not cancel task");
    setAgentStatus("Action rejected. Task cancelled.");
    await loadAgent();
  }

  async function planAgent() {
    const goal = agentGoal.trim();
    if (!goal) return;

    // Simple website navigation/search should work without a paired extension or
    // desktop runtime. Open it directly from the user's click instead of
    // creating a browser task that can remain pending forever without an executor.
    const directUrl = resolveOpenUrlCommand(goal);
    if (directUrl) {
      const opened = window.open(directUrl, "_blank");
      if (!opened) {
        setAgentStatus("Browser blocked the new tab. Allow pop-ups for miradge.in and retry.");
        return;
      }
      opened.opener = null;
      setAgentStatus("Opened directly in a new tab. No agent runtime needed.");
      setAgentGoal("");
      return;
    }

    const t = await token();
    setAgentStatus("Planning…");
    const res = await fetch("/api/agent/plan", { method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify({ goal }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? "Agent planning failed");
    setAgentStatus("Task created: " + (body.task?.title ?? "ready"));
    setAgentGoal("");
    await loadAgent();
  }

  async function loadAutonomousTasks() {
    const res = await apiFetch("/api/autonomous-tasks");
    const body = await res.json().catch(() => ({})) as { tasks?: AutonomousTask[]; error?: string };
    if (!res.ok) throw new Error(body.error ?? "Could not load autonomous tasks.");
    setAutonomousTasks(body.tasks ?? []);
  }

  async function createAutonomousTask() {
    const title = autonomousTaskTitle.trim();
    const goal = autonomousTaskGoal.trim();
    if (!title || !goal || creatingAutonomousTask) return;

    let triggerTime: string | undefined;
    if (autonomousTaskTrigger) {
      const parsed = new Date(autonomousTaskTrigger);
      if (!Number.isFinite(parsed.getTime()) || parsed.getTime() < Date.now() - 30_000) {
        throw new Error("Choose a future run time, or leave it empty to run as soon as possible.");
      }
      triggerTime = parsed.toISOString();
    }

    setCreatingAutonomousTask(true);
    try {
      const res = await apiFetch("/api/autonomous-tasks", {
        method: "POST",
        body: JSON.stringify({
          title,
          goal,
          taskType: autonomousTaskType,
          ...(triggerTime ? { triggerTime } : {}),
          requiresApproval: autonomousTaskNeedsApproval,
          maxRetries: 3,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const body = await res.json().catch(() => ({})) as { task?: AutonomousTask; error?: string };
      if (!res.ok || !body.task) throw new Error(body.error ?? "Could not queue the task.");
      await loadAutonomousTasks();
      setAutonomousTaskTitle("");
      setAutonomousTaskGoal("");
      setAutonomousTaskTrigger("");
      setAutonomousTaskNeedsApproval(false);
      setAgentStatus(body.task.status === "awaiting_approval"
        ? "Task saved and waiting for your approval."
        : "Task queued. MIRADGE will report its actual result.");
    } finally {
      setCreatingAutonomousTask(false);
    }
  }

  async function changeAutonomousTask(taskId: string, action: "approve" | "cancel" | "retry") {
    const res = await apiFetch("/api/autonomous-tasks", {
      method: "PATCH",
      body: JSON.stringify({ taskId, action }),
    });
    const body = await res.json().catch(() => ({})) as { task?: AutonomousTask; error?: string };
    if (!res.ok || !body.task) throw new Error(body.error ?? "Could not update the autonomous task.");
    setAutonomousTasks((previous) => previous.map((task) => task.id === body.task!.id ? body.task! : task));
    await loadAutonomousTasks();
    if (autonomousTaskDetail?.taskId === taskId) await loadAutonomousTaskDetail(taskId);
  }

  async function loadAutonomousTaskDetail(taskId: string) {
    const res = await apiFetch("/api/autonomous-tasks?id=" + encodeURIComponent(taskId));
    const body = await res.json().catch(() => ({})) as {
      task?: AutonomousTask;
      steps?: AutonomousTaskStep[];
      events?: AutonomousTaskEvent[];
      error?: string;
    };
    if (!res.ok || !body.task) throw new Error(body.error ?? "Could not load task progress.");
    setAutonomousTaskDetail({ taskId, steps: body.steps ?? [], events: body.events ?? [] });
  }

  async function loadGoogle() { const t = await token(); const res = await fetch("/api/integrations/google", { headers: { Authorization: "Bearer " + t } }); if (res.ok) setGoogle(await res.json()); }
  async function connectGoogle() { const t = await token(); const res = await fetch("/api/integrations/google", { method: "POST", headers: { Authorization: "Bearer " + t } }); const body = await res.json(); if (body.url) window.location.assign(body.url); else setError(body.error ?? "Google connection unavailable"); }
  async function disconnectGoogle() { const t = await token(); await fetch("/api/integrations/google", { method: "DELETE", headers: { Authorization: "Bearer " + t } }); setGoogle({ connected: false }); setGoogleResult(null); }
  async function runGoogleResource() {
    if (!google.connected) { setError("Connect Google first."); return; }
    setGoogleLoading(true); setError(null);
    try {
      const t = await token();
      const res = await fetch("/api/integrations/google?resource=" + googleResource, { headers: { Authorization: "Bearer " + t } });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Google request failed");
      setGoogleResult(body);
    } catch (e) { setError(e instanceof Error ? e.message : "Google request failed"); }
    finally { setGoogleLoading(false); }
  }
  useEffect(() => {
    if (user && tab === "agent") void safeAction(loadAgent);
    if (user && tab === "agent") void safeAction(loadAutonomousTasks);
    if (user && tab === "apps") void safeAction(loadGoogle);
  }, [safeAction, tab, user]);

  const autonomousDetailTaskId = autonomousTaskDetail?.taskId ?? null;

  // Keep task cards synchronized with the server while the Computer Agent tab
  // is open. Without this refresh, a task could finish in the background while
  // the UI kept showing its old "pending" status until the user revisited the tab.
  useEffect(() => {
    if (!user || tab !== "agent") return;
    let active = true;
    const refreshTasks = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const accessToken = data.session?.access_token;
        if (!accessToken) return;
        const headers = { Authorization: "Bearer " + accessToken };
        const requests: Promise<Response>[] = [
          fetch("/api/agent/tasks", { headers }),
          fetch("/api/autonomous-tasks", { headers }),
        ];
        if (autonomousDetailTaskId) {
          requests.push(fetch("/api/autonomous-tasks?id=" + encodeURIComponent(autonomousDetailTaskId), { headers }));
        }
        const [agentResponse, autonomousResponse, detailResponse] = await Promise.all(requests);
        if (agentResponse.ok) {
          const body = await agentResponse.json();
          if (active) setTasks(body.tasks ?? []);
        }
        if (autonomousResponse.ok) {
          const body = await autonomousResponse.json();
          if (active) setAutonomousTasks(body.tasks ?? []);
        }
        if (detailResponse?.ok && autonomousDetailTaskId) {
          const body = await detailResponse.json();
          if (active && body.task?.id === autonomousDetailTaskId) {
            setAutonomousTaskDetail({
              taskId: autonomousDetailTaskId,
              steps: body.steps ?? [],
              events: body.events ?? [],
            });
          }
        }
        if (!agentResponse.ok || !autonomousResponse.ok || (detailResponse && !detailResponse.ok)) {
          console.warn("[MIRADGE task refresh]", {
            agentStatus: agentResponse.status,
            autonomousStatus: autonomousResponse.status,
            detailsStatus: detailResponse?.status,
          });
        }
      } catch (err) {
        console.error("[MIRADGE task refresh]", err);
      }
    };
    const timer = window.setInterval(() => void refreshTasks(), 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [autonomousDetailTaskId, tab, user]);

  const header = useMemo(() => TABS.find((x) => x.id === tab) ?? TABS[0], [tab]);

  if (!user) return <div className="min-h-dvh bg-background text-foreground"><header className="border-b border-border/70 bg-background/70 px-5 py-4 backdrop-blur-xl"><Link to="/" className="flex items-center gap-2 text-sm font-semibold"><BrandMark size={30} tile />MIRADGE</Link></header><main className="mx-auto max-w-5xl px-5 py-12"><div className="rounded-3xl border border-border bg-card/60 p-8 shadow-2xl backdrop-blur-xl"><div className="flex items-center gap-3"><BrandMark size={40} tile /><div><div className="text-xs uppercase tracking-[0.2em] text-primary">MIRADGE Workspace</div><h1 className="mt-1 text-2xl font-semibold">One operating layer for your work.</h1></div></div><p className="mt-4 max-w-2xl text-sm text-muted-foreground">Sign in to persist projects, files, artifacts, memory, connected apps and scheduled agents. Guest chat remains available.</p><Link to="/auth" className="mt-6 inline-flex rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground">Sign in to open Workspace</Link></div></main></div>;

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <NotificationCenter enabled={!!user} />
      <header className="border-b border-border/70 bg-background/70 backdrop-blur-xl"><div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-4"><Link to="/" className="flex items-center gap-2 text-sm font-semibold"><BrandMark size={30} tile />MIRADGE</Link><div className="flex items-center gap-2"><Link to="/code" className="hidden rounded-full border border-border px-3 py-1.5 text-xs sm:inline">Code</Link><Link to="/research" className="hidden rounded-full border border-border px-3 py-1.5 text-xs sm:inline">Research</Link><Link to="/maps" className="rounded-full border border-border px-3 py-1.5 text-xs"><MapPinned className="mr-1 inline h-3.5 w-3.5" />Maps</Link><Link to="/" className="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">Chat</Link></div></div></header>
      <div className="mx-auto flex max-w-7xl gap-5 px-4 py-5 sm:px-6">
        <aside className="hidden w-56 shrink-0 md:block"><div className="sticky top-5 rounded-3xl border border-border bg-card/55 p-2 shadow-xl backdrop-blur-xl">{TABS.map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => setTab(id)} className={"mb-1 flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-xs font-medium transition " + (tab === id ? "bg-foreground text-background" : "text-muted-foreground hover:bg-secondary hover:text-foreground")}><Icon className="h-4 w-4" />{label}</button>)}</div></aside>
        <main className="min-w-0 flex-1">
          <div className="mb-4 overflow-x-auto md:hidden"><div className="flex min-w-max gap-2">{TABS.map(({ id, label }) => <button key={id} type="button" onClick={() => setTab(id)} className={"rounded-full border px-3 py-2 text-xs " + (tab === id ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground")}>{label}</button>)}</div></div>
          <div className="mb-6 flex items-end justify-between gap-4"><div><div className="text-xs uppercase tracking-[0.2em] text-primary">MIRADGE Workspace</div><h1 className="mt-1 text-3xl font-semibold tracking-tight">{header.label}</h1></div>{loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}</div>
          {error && <div className="mb-4 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm">{error}</div>}
          {tab === "overview" && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{TABS.filter((x) => x.id !== "overview" && x.id !== "activity").map(({ id, label, icon: Icon }) => <button key={id} onClick={() => setTab(id)} className="rounded-3xl border border-border bg-card/55 p-5 text-left transition hover:bg-secondary/50"><Icon className="h-5 w-5 text-primary" /><div className="mt-4 font-semibold">{label}</div><div className="mt-1 text-xs leading-5 text-muted-foreground">Open the MIRADGE system for {label.toLowerCase()}.</div></button>)}</div>}
          {tab === "projects" && <Section title="Projects" description="Persistent context for chats, files, artifacts and long-running work."><div className="flex gap-2"><input value={projectName} onChange={(e) => setProjectName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void safeAction(createProject); }} placeholder="New project name" className="min-w-0 flex-1 rounded-2xl border border-border bg-background/55 px-4 py-3 text-sm outline-none" /><button onClick={() => void safeAction(createProject)} className="rounded-2xl bg-primary px-4 text-primary-foreground"><Plus className="h-4 w-4" /></button></div><div className="mt-4 grid gap-3 sm:grid-cols-2">{projects.map((p) => <div key={p.id} className="rounded-2xl border border-border bg-card/55 p-4"><div className="font-semibold">{p.name}</div><div className="mt-1 text-xs text-muted-foreground">{p.description || "Add project instructions later."}</div></div>)}</div>{projects.length === 0 && <Empty text="Create your first project." />}</Section>}
          {tab === "research" && <Section title="Deep Research" description="Multi-pass live research and source synthesis."><div className="flex gap-2 rounded-3xl border border-border bg-card/55 p-2"><input value={researchQuery} onChange={(e) => setResearchQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void safeAction(runResearch); }} placeholder="What should MIRADGE investigate?" className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm outline-none" /><button onClick={() => void safeAction(runResearch)} disabled={researching} className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">{researching ? "Researching…" : "Research"}</button></div>{researching && <p className="mt-3 text-xs text-muted-foreground">{researchStatus}</p>}{research && <div className="mt-4 rounded-3xl border border-border bg-card/55 p-5"><Markdown text={research} /></div>}{research && !researching && researchStatus && <p className="mt-2 text-xs text-muted-foreground">{researchStatus}</p>}</Section>}
          {tab === "files" && <Section title="File Intelligence" description="Persistent readable knowledge attached to your workspace."><label className="flex cursor-pointer items-center justify-center rounded-3xl border border-dashed border-border bg-card/45 p-10 text-sm text-muted-foreground hover:bg-secondary/50"><input type="file" className="hidden" multiple onChange={async (e) => { for (const f of Array.from(e.target.files ?? [])) { try { await uploadFile(f); } catch (err) { setError(err instanceof Error ? err.message : "Upload failed"); } } e.currentTarget.value = ""; }} /><FileText className="mr-2 h-4 w-4" />Import text, PDF, Word or spreadsheet files</label><div className="mt-4 space-y-2">{files.map((f) => <div key={f.id} className="flex items-center gap-3 rounded-2xl border border-border bg-card/55 p-4"><FileText className="h-4 w-4 text-primary" /><div className="min-w-0 flex-1"><div className="truncate text-sm">{f.name}</div><div className="text-[11px] text-muted-foreground">{f.mime_type} · {Math.round(f.size_bytes / 1024)} KB</div></div><button onClick={() => void safeAction(() => remove("file", f.id))} className="rounded-full p-2 hover:bg-secondary"><Trash2 className="h-4 w-4" /></button></div>)}</div>{files.length === 0 && <Empty text="Import notes, CSV, JSON, code or other readable text." />}</Section>}
          {tab === "data" && <Section title="Data Analysis" description="Run code locally and inspect real output."><input ref={datasetInputRef} type="file" accept=".csv,.tsv,.json,.txt" className="hidden" onChange={(e) => { void selectDataset(e.currentTarget.files?.[0] ?? null); e.currentTarget.value = ""; }} /><div className="flex flex-wrap items-center gap-2"><select value={dataLanguage} onChange={(e) => setDataLanguage(e.target.value)} className="rounded-2xl border border-border bg-background px-3 py-2 text-sm"><option>python</option><option>javascript</option><option>typescript</option></select><button type="button" onClick={() => datasetInputRef.current?.click()} className="rounded-full border border-border px-4 py-2 text-xs font-medium hover:bg-secondary">{datasetFile ? "Replace dataset" : "Attach dataset"}</button><button onClick={() => void safeAction(runData)} disabled={runningData} className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">{runningData ? "Running…" : "Run"}</button>{datasetFile && <button type="button" onClick={() => setDatasetFile(null)} className="max-w-full truncate rounded-full border border-border px-3 py-2 text-xs text-muted-foreground hover:text-foreground" title="Remove dataset">{datasetFile.name} ×</button>}</div><textarea value={dataCode} onChange={(e) => setDataCode(e.target.value)} className="mt-3 min-h-72 w-full rounded-3xl border border-border bg-background p-4 font-mono text-sm text-foreground outline-none" spellCheck={false} />{dataOutput && <pre className="mt-3 overflow-auto rounded-3xl border border-border bg-card p-4 text-xs leading-6">{dataOutput}</pre>}</Section>}
          {tab === "artifacts" && <Section title="Artifacts" description="Editable work products with immutable version history and safe restore.">
            <button onClick={() => void safeAction(createArtifact)} className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"><Plus className="mr-1 inline h-3.5 w-3.5" />New artifact</button>
            {artifact && <div className="mt-4 rounded-3xl border border-border bg-card/55 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <input aria-label="Artifact title" value={artifact.title} onChange={(e) => setArtifact({ ...artifact, title: e.target.value })} className="w-full bg-transparent text-xl font-semibold outline-none" />
                  <p className="mt-1 text-[11px] text-muted-foreground">Version {artifact.current_version} · {artifact.kind} · {artifact.mime_type || "text/markdown"}{artifact.file_path ? " · " + artifact.file_path : ""}</p>
                </div>
                <button type="button" onClick={() => void safeAction(() => openArtifact(artifact.id))} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary">Reload latest</button>
              </div>
              <textarea aria-label="Artifact content" value={artifact.content} onChange={(e) => setArtifact({ ...artifact, content: e.target.value })} className="mt-3 min-h-80 w-full rounded-2xl border border-border bg-background/60 p-4 text-sm leading-6 outline-none" />
              {artifactConflictVersion !== null && <div role="alert" className="mt-3 rounded-2xl border border-destructive/30 bg-destructive/10 p-3">
                <p className="text-sm font-medium">Your save was blocked because this artifact changed elsewhere.</p>
                <p className="mt-1 text-xs text-muted-foreground">Latest saved version: {artifactConflictVersion}. Your current draft is still in this editor. Reloading replaces this draft; you can also save it separately.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button onClick={() => void safeAction(() => openArtifact(artifact.id))} className="rounded-full border border-border px-3 py-1.5 text-xs">Reload latest (discard draft)</button>
                  <button onClick={() => void safeAction(saveArtifactDraftAsCopy)} className="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">Save draft as new artifact</button>
                </div>
              </div>}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button onClick={() => void safeAction(saveArtifact)} className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">Save changes</button>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => downloadArtifact("md")} className="rounded-full border border-border px-4 py-2 text-xs hover:bg-secondary">Export .md</button>
                  <button type="button" onClick={() => downloadArtifact("pdf")} className="rounded-full border border-border px-4 py-2 text-xs hover:bg-secondary">Export PDF</button>
                  <button type="button" onClick={() => downloadArtifact("html")} className="rounded-full border border-border px-4 py-2 text-xs hover:bg-secondary">Export HTML</button>
                </div>
              </div>

              <div className="mt-5 border-t border-border pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Version history</h3>
                  <span className="text-[10px] text-muted-foreground">{artifactVersions.length} saved versions</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">Every saved content change is retained. Restoring a version creates a new version rather than deleting later history.</p>
                <div className="mt-3 grid gap-2">
                  {artifactVersions.map((v) => <button
                    key={v.id}
                    type="button"
                    onClick={() => void safeAction(() => loadArtifactVersion(v.version_number))}
                    className={"rounded-2xl border p-3 text-left transition " + (selectedArtifactVersion?.version_number === v.version_number ? "border-primary/50 bg-primary/5" : "border-border bg-background/35 hover:bg-secondary/35")}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">Version {v.version_number}</span>
                      {v.version_number === artifact.current_version && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary">Current</span>}
                      <span className="ml-auto text-[10px] text-muted-foreground">{new Date(v.created_at).toLocaleString()}</span>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">{v.change_summary} · {v.source.replace(/_/g, " ")}</div>
                    <div className="mt-1 truncate font-mono text-[10px] text-muted-foreground">SHA-256: {v.content_sha256}</div>
                  </button>)}
                </div>
                {artifactVersions.length === 0 && <Empty text="No saved version history was returned for this artifact." />}
              </div>

              {selectedArtifactVersion && <div className="mt-4 rounded-2xl border border-border bg-background/45 p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold">Version {selectedArtifactVersion.version_number} preview</h3>
                    <p className="mt-1 text-xs text-muted-foreground">{selectedArtifactVersion.title} · {new Date(selectedArtifactVersion.created_at).toLocaleString()} · {selectedArtifactVersion.source.replace(/_/g, " ")}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void safeAction(() => restoreArtifactVersion(selectedArtifactVersion.version_number))}
                    disabled={selectedArtifactVersion.version_number === artifact.current_version}
                    className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-40"
                  >{selectedArtifactVersion.version_number === artifact.current_version ? "Already current" : "Restore this version"}</button>
                </div>
                <pre className="mt-3 max-h-[32rem] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-background p-3 font-mono text-xs leading-5">{selectedArtifactVersion.content ?? ""}</pre>
              </div>}
            </div>}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {artifacts.map((a) => <div key={a.id} className={"rounded-2xl border p-4 " + (artifact?.id === a.id ? "border-primary/40 bg-primary/5" : "border-border bg-card/55")}>
                <button type="button" onClick={() => void safeAction(() => openArtifact(a.id))} className="w-full text-left">
                  <div className="font-semibold">{a.title}</div>
                  <div className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground">{a.kind} · v{a.current_version}</div>
                  <div className="mt-2 line-clamp-3 text-xs text-muted-foreground">{a.content}</div>
                </button>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-[10px] text-muted-foreground">Updated {new Date(a.updated_at).toLocaleString()}</span>
                  <button onClick={() => void safeAction(() => remove("artifact", a.id))} aria-label={"Delete artifact " + a.title} className="rounded-full p-2 hover:bg-secondary"><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>)}
            </div>
          </Section>}
          {tab === "agent" && <Section title="Agent Tasks" description="Queue server-run AI jobs, inspect their progress, and review local-agent actions separately.">
            <div className="rounded-3xl border border-border/80 bg-card/45 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold">Autonomous Task Queue</h2>
                  <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">Queue a one-time AI task or deep-research run. MIRADGE executes it on the server, saves a result Artifact, and records the actual status. This worker does not yet execute browser, desktop, Gmail, or purchase actions.</p>
                </div>
                <button type="button" onClick={() => void safeAction(loadAutonomousTasks)} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary">Refresh</button>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-medium text-muted-foreground">Task title
                  <input value={autonomousTaskTitle} onChange={(e) => setAutonomousTaskTitle(e.target.value)} maxLength={200} placeholder="e.g. Weekly competitor research" className="mt-1.5 w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary/60" />
                </label>
                <label className="block text-xs font-medium text-muted-foreground">Execution type
                  <select value={autonomousTaskType} onChange={(e) => setAutonomousTaskType(e.target.value as "ai_task" | "deep_research")} className="mt-1.5 w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground">
                    <option value="ai_task">AI task</option>
                    <option value="deep_research">Deep research</option>
                  </select>
                </label>
              </div>
              <label className="mt-3 block text-xs font-medium text-muted-foreground">Instructions
                <textarea value={autonomousTaskGoal} onChange={(e) => setAutonomousTaskGoal(e.target.value)} maxLength={16000} rows={4} placeholder="Describe the outcome. For example: research the latest developments in a topic, cite sources, explain what changed, and save the report." className="mt-1.5 w-full resize-y rounded-xl border border-border bg-background px-3 py-3 text-sm leading-6 text-foreground outline-none focus:border-primary/60" />
              </label>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-medium text-muted-foreground">Run time (optional)
                  <input type="datetime-local" value={autonomousTaskTrigger} onChange={(e) => setAutonomousTaskTrigger(e.target.value)} min={new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0,16)} className="mt-1.5 w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary/60" />
                  <span className="mt-1 block text-[10px] font-normal">Leave empty to run as soon as the worker polls the queue.</span>
                </label>
                <div className="flex flex-col justify-center rounded-xl border border-border bg-background/40 p-3">
                  <label className="flex items-start gap-2 text-xs text-foreground">
                    <input type="checkbox" checked={autonomousTaskNeedsApproval} onChange={(e) => setAutonomousTaskNeedsApproval(e.target.checked)} className="mt-0.5" />
                    <span><span className="font-medium">Require approval before running</span><span className="mt-1 block text-[10px] leading-4 text-muted-foreground">The task remains queued until you approve it in this workspace.</span></span>
                  </label>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] text-muted-foreground">{autonomousTaskGoal.length.toLocaleString()} / 16,000 characters · worker polls about once per minute</span>
                <button type="button" onClick={() => void safeAction(createAutonomousTask)} disabled={creatingAutonomousTask || !autonomousTaskTitle.trim() || !autonomousTaskGoal.trim()} className="rounded-full bg-primary px-5 py-2.5 text-xs font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-40">{creatingAutonomousTask ? "Queueing…" : "Queue task"}</button>
              </div>
            </div>

            <div className="mt-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">Your autonomous tasks</h2>
                <span className="text-[10px] text-muted-foreground">{autonomousTasks.length} recent tasks</span>
              </div>
              <div className="space-y-2">
                {autonomousTasks.map((task) => {
                  const canCancel = ["queued", "retrying", "awaiting_approval"].includes(task.status);
                  const canRetry = task.status === "failed";
                  const isExpanded = autonomousTaskDetail?.taskId === task.id;
                  const statusTone = task.status === "failed" ? "border-destructive/30 text-destructive" : task.status === "completed" ? "border-primary/30 text-primary" : "border-border text-muted-foreground";
                  return <div key={task.id} className="rounded-2xl border border-border bg-card/35 p-4">
                    <div className="flex flex-wrap items-start gap-3">
                      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-secondary/70 text-primary"><Bot className="h-4 w-4" /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold">{task.title}</h3>
                          <span className={"rounded-full border px-2 py-0.5 text-[10px] " + statusTone}>{task.status.replace(/_/g, " ")}</span>
                          <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] text-muted-foreground">{task.task_type.replace(/_/g, " ")}</span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">{task.payload?.goal ?? ""}</p>
                        <p className="mt-2 text-[10px] text-muted-foreground">{task.status === "queued" || task.status === "retrying" ? "Run after " + new Date(task.run_after).toLocaleString() : "Triggered " + new Date(task.trigger_time).toLocaleString()} · attempt {task.attempt_count} / {task.max_retries + 1}</p>
                        {task.requires_approval && <p className="mt-1 text-[10px] text-muted-foreground">{task.approved_at ? "Approved " + new Date(task.approved_at).toLocaleString() : "Waiting for your approval"}</p>}
                        {task.last_error && <p className="mt-2 break-words text-xs text-destructive">{task.last_error}</p>}
                        {task.result?.artifactTitle && <button type="button" onClick={() => setTab("artifacts")} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Open saved Artifact: {task.result.artifactTitle} <ArrowUpRight className="ml-1 h-3 w-3" /></button>}
                        {task.result?.outputPreview && <p className="mt-2 line-clamp-3 whitespace-pre-wrap break-words rounded-xl border border-border bg-background/45 p-2 text-xs text-muted-foreground">{task.result.outputPreview}</p>}
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap justify-end gap-2">
                      <button type="button" onClick={() => void safeAction(async () => { if (isExpanded) setAutonomousTaskDetail(null); else await loadAutonomousTaskDetail(task.id); })} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary">{isExpanded ? "Hide progress" : "View progress"}</button>
                      {task.status === "awaiting_approval" && <button type="button" onClick={() => void safeAction(() => changeAutonomousTask(task.id, "approve"))} className="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">Approve</button>}
                      {canRetry && <button type="button" onClick={() => void safeAction(() => changeAutonomousTask(task.id, "retry"))} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary">Retry</button>}
                      {canCancel && <button type="button" onClick={() => void safeAction(() => changeAutonomousTask(task.id, "cancel"))} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary">Cancel</button>}
                    </div>
                    {isExpanded && autonomousTaskDetail && <div className="mt-4 border-t border-border pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-xs font-semibold">Execution progress</h4><span className="text-[10px] text-muted-foreground">{autonomousTaskDetail.steps.length} steps · {autonomousTaskDetail.events.length} events</span></div>
                      <div className="mt-3 space-y-2">
                        {autonomousTaskDetail.steps.map((step) => <div key={step.id} className="rounded-xl border border-border bg-background/35 p-3">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-medium"><span>Attempt {step.attempt_number} · Step {step.step_index + 1}</span><span className="text-muted-foreground">{step.action_type.replace(/_/g, " ")} · {step.status}</span></div>
                          {step.error_message && <p className="mt-1 break-words text-xs text-destructive">{step.error_message}</p>}
                          {step.output && <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-[10px] text-muted-foreground">{JSON.stringify(step.output, null, 2)}</pre>}
                        </div>)}
                      </div>
                      <div className="mt-3 space-y-2">
                        {autonomousTaskDetail.events.slice(-30).reverse().map((event) => <div key={event.id} className="flex items-start gap-2 text-xs">
                          <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                          <div className="min-w-0 flex-1"><div>{event.message}</div><div className="mt-0.5 text-[10px] text-muted-foreground">{event.event_type.replace(/_/g, " ")} · {new Date(event.created_at).toLocaleString()}</div></div>
                        </div>)}
                        {autonomousTaskDetail.events.length === 0 && <p className="text-xs text-muted-foreground">No progress events have been recorded yet.</p>}
                      </div>
                    </div>}
                  </div>;
                })}
              </div>
              {autonomousTasks.length === 0 && <Empty text="No autonomous tasks yet. Queue a task above and MIRADGE will save the result and progress history here." />}
            </div>

            <div className="mt-6 border-t border-border pt-5">
              <h2 className="text-base font-semibold">Paired local agent</h2>
              <p className="mt-1 text-xs text-muted-foreground">Browser and desktop tasks below require the local agent or Chrome extension. Tasks waiting on an executor remain visibly pending; they are not marked complete automatically.</p>
              <div className="mt-3 rounded-3xl border border-border bg-card/55 p-4">
                <textarea value={agentGoal} onChange={(e) => setAgentGoal(e.target.value)} placeholder="Example: Open YouTube and search for the latest AI news." className="min-h-28 w-full resize-none bg-transparent text-sm outline-none" />
                <div className="mt-3 flex items-center justify-between gap-3"><button onClick={() => void safeAction(planAgent)} className="rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground">Plan local task</button><span className="text-xs text-muted-foreground">{agentStatus}</span></div>
              </div>
              <div className="mt-4 space-y-2">
                {tasks.map((t) => <div key={t.id} className="rounded-2xl border border-border bg-card/55 p-4">
                  <div className="flex items-center gap-3"><Bot className="h-4 w-4 shrink-0 text-primary" /><div className="min-w-0 flex-1"><div className="text-sm">{t.title}</div><div className="text-[11px] text-muted-foreground">{t.kind} · {t.status}{t.error ? " · " + t.error : ""}</div>{typeof (t.result as Record<string, unknown> | null)?.summary === "string" && <div className="mt-1 text-xs text-muted-foreground">{String((t.result as Record<string, unknown>).summary)}</div>}</div></div>
                  {t.status === "awaiting_user_approval" && <div className="mt-3 rounded-xl border border-primary/30 bg-background/40 p-3"><div className="text-xs font-semibold text-foreground">Review the exact action before MIRADGE continues</div>{Array.isArray(t.result?.pendingActions) && t.result.pendingActions.length > 0 ? <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-[11px] text-muted-foreground">{JSON.stringify(t.result.pendingActions, null, 2)}</pre> : <p className="mt-2 text-xs text-muted-foreground">No action details were saved. Do not approve until the task is inspected.</p>}<div className="mt-3 flex flex-wrap gap-2"><button onClick={() => void safeAction(() => approveTask(t.id))} className="rounded-full bg-primary px-3 py-1.5 text-[10px] font-semibold text-primary-foreground">Approve exact action</button><button onClick={() => void safeAction(() => rejectTask(t.id))} className="rounded-full border border-border px-3 py-1.5 text-[10px] font-semibold text-foreground">Reject / cancel</button></div></div>}
                </div>)}
              </div>
            </div>
          </Section>}
          {tab === "apps" && <Section title="Connected Apps" description="Secure Google connection for Gmail, Drive and Calendar."><div className="rounded-3xl border border-border bg-card/55 p-5"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10"><Mail className="h-5 w-5 text-primary" /></div><div className="min-w-0 flex-1"><div className="font-semibold">Google Workspace</div><div className="text-xs text-muted-foreground">{google.connected ? google.email ?? "Connected" : "Gmail · Drive · Calendar"}</div></div>{google.connected ? <button onClick={() => void safeAction(disconnectGoogle)} className="rounded-full border border-border px-4 py-2 text-xs">Disconnect</button> : <button onClick={() => void safeAction(connectGoogle)} className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">Connect Google</button>}</div><div className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto]"><select value={googleResource} onChange={(e) => setGoogleResource(e.target.value)} className="rounded-2xl border border-border bg-background px-3 py-2 text-sm"><option value="gmail">Gmail · latest messages</option><option value="drive">Drive · recent files</option><option value="calendar">Calendar · upcoming events</option></select><button onClick={() => void safeAction(runGoogleResource)} disabled={googleLoading || !google.connected} className="rounded-2xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-40">{googleLoading ? "Loading…" : "Load"}</button></div>{googleResult !== null && googleResult !== undefined && <pre className="mt-3 max-h-80 overflow-auto rounded-2xl border border-border bg-background/70 p-4 text-xs leading-5">{JSON.stringify(googleResult, null, 2) ?? ""}</pre>}<div className="mt-4 grid grid-cols-3 gap-2"><div className="rounded-2xl border border-border p-4 text-center"><Mail className="mx-auto h-4 w-4" /><div className="mt-2 text-xs">Gmail</div></div><div className="rounded-2xl border border-border p-4 text-center"><HardDrive className="mx-auto h-4 w-4" /><div className="mt-2 text-xs">Drive</div></div><div className="rounded-2xl border border-border p-4 text-center"><CalendarClock className="mx-auto h-4 w-4" /><div className="mt-2 text-xs">Calendar</div></div></div></div></Section>}
          {tab === "memory" && <Section title="Memory" description="Explicit long-term context that you control."><div className="flex gap-2 rounded-3xl border border-border bg-card/55 p-2"><input value={memoryText} onChange={(e) => setMemoryText(e.target.value)} placeholder="Remember that I prefer..." className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm outline-none" /><button onClick={() => void safeAction(addMemory)} className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">Remember</button></div><div className="mt-4 space-y-2">{memories.map((m) => <div key={m.id} className="flex items-start gap-3 rounded-2xl border border-border bg-card/55 p-4"><Brain className="mt-1 h-4 w-4 text-primary" /><div className="min-w-0 flex-1 text-sm leading-6">{m.content}</div><button onClick={() => void safeAction(() => remove("memory", m.id))} className="rounded-full p-2 hover:bg-secondary"><Trash2 className="h-4 w-4" /></button></div>)}</div>{memories.length === 0 && <Empty text="No explicit memories yet." />}</Section>}
          {(tab === "reminders" || tab === "schedules") && <div className="space-y-5">
            <section className="rounded-3xl border border-border/70 bg-card/35 p-5 shadow-xl backdrop-blur-xl sm:p-7">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">{tab === "reminders" ? "Create a reminder" : "Schedule a task"}</h2>
                  <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{tab === "reminders" ? "Get a notification at a time you choose, even when MIRADGE isn't open." : "Tell MIRADGE what to work on. Scheduled research or AI jobs run on the server, save a result, and record failures."}</p>
                </div>
                <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
                  {(tab === "reminders" ? reminders : schedules).filter((item) => item.enabled).length} active
                </span>
              </div>
              <div className="mt-5 space-y-3">
                <input value={scheduleName} onChange={(e) => setScheduleName(e.target.value)} placeholder={tab === "reminders" ? "Reminder title" : "Task name"} className="w-full rounded-2xl border border-border bg-background/60 px-4 py-3 text-sm outline-none focus:border-primary/60" />
                <textarea value={scheduleGoal} onChange={(e) => setScheduleGoal(e.target.value)} placeholder={tab === "reminders" ? "What should MIRADGE remind you about?" : "What should MIRADGE do each time it runs?"} rows={3} className="w-full resize-y rounded-2xl border border-border bg-background/60 px-4 py-3 text-sm leading-6 outline-none focus:border-primary/60" />
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <select value={scheduleType} onChange={(e) => setScheduleType(e.target.value)} aria-label="Frequency" className="rounded-2xl border border-border bg-background px-3 py-3 text-sm">
                    <option value="once">Once</option>
                    <option value="hourly">Every hour</option>
                    <option value="daily">Every day</option>
                    <option value="weekly">Every week</option>
                  </select>
                  {scheduleType === "once" && <input type="date" value={scheduleDate} min={dateKeyForTimeZone(new Date(), scheduleTimezone || "UTC")} onChange={(e) => setScheduleDate(e.target.value)} aria-label="Scheduled date" className="rounded-2xl border border-border bg-background px-3 py-3 text-sm" />}
                  <input type="time" value={scheduleTime} onChange={(e) => setScheduleTime(e.target.value)} aria-label="Time" className="rounded-2xl border border-border bg-background px-3 py-3 text-sm outline-none" />
                  {scheduleType === "weekly" && <select value={scheduleDay} onChange={(e) => setScheduleDay(e.target.value)} aria-label="Day of week" className="rounded-2xl border border-border bg-background px-3 py-3 text-sm">{WEEKDAY_LABELS.map((day, index) => <option key={day} value={String(index)}>{day}</option>)}</select>}
                  <input value={scheduleTimezone} onChange={(e) => setScheduleTimezone(e.target.value)} placeholder="Timezone, e.g. Asia/Kolkata" aria-label="Timezone" className="min-w-0 rounded-2xl border border-border bg-background/60 px-3 py-3 text-sm outline-none focus:border-primary/60" />
                </div>
                <p className="text-xs text-muted-foreground">
                  {scheduleType === "once" ? "Runs once at the selected date and time." : scheduleType === "hourly" ? "Runs at the selected minute of every hour." : scheduleType === "weekly" ? "Runs every " + WEEKDAY_LABELS[Number(scheduleDay)] + " at " + scheduleTime : "Runs every day at " + scheduleTime}
                  {" · timezone: " + scheduleTimezone}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button onClick={() => void safeAction(() => saveScheduledItem(tab === "reminders" ? "reminder" : "schedule"))} disabled={!scheduleName.trim() || !scheduleGoal.trim() || (scheduleType === "once" && !scheduleDate)} className="rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-40">
                    {editingScheduleId ? "Save changes" : tab === "reminders" ? "Set reminder" : "Schedule task"}
                  </button>
                  {editingScheduleId && <button onClick={cancelScheduleEdit} className="rounded-full border border-border px-4 py-2.5 text-sm text-muted-foreground hover:bg-secondary">Cancel edit</button>}
                </div>
              </div>
            </section>

            {tab === "schedules" && <section className="rounded-3xl border border-border/70 bg-card/25 p-5 sm:p-7">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold">Recommended</h2>
                  <p className="mt-1 text-xs text-muted-foreground">Choose an idea to prefill the composer, then set when it should run.</p>
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {SCHEDULE_SUGGESTIONS.map((suggestion) => <button key={suggestion.title} type="button" onClick={() => { setScheduleName(suggestion.name); setScheduleGoal(suggestion.goal); setEditingScheduleId(null); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="group flex items-start gap-3 rounded-2xl border border-border/80 bg-background/35 p-3.5 text-left transition hover:border-primary/50 hover:bg-secondary/35">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-secondary/70 text-primary"><CalendarClock className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{suggestion.title}</span><span className="mt-1 block text-xs leading-5 text-muted-foreground">{suggestion.summary}</span></span>
                  <Plus className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition group-hover:text-foreground" />
                </button>)}
              </div>
            </section>}

            <section className="rounded-3xl border border-border/70 bg-card/25 p-5 sm:p-7">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold">{tab === "reminders" ? "Your reminders" : "Your scheduled tasks"}</h2>
                  <p className="mt-1 text-xs text-muted-foreground">{tab === "reminders" ? "Notifications scheduled for your account." : "Next run, last result, and controls for each task."}</p>
                </div>
                {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              </div>
              <div className="space-y-2">
                {(tab === "reminders" ? reminders : schedules).map((item) => {
                  const zone = item.schedule_timezone || "UTC";
                  const cadence = item.schedule_type === "once" ? "Once" : item.schedule_type === "hourly" ? "Hourly · at :" + (item.schedule_time || "00:00").split(":")[1] : (item.schedule_type === "weekly" ? "Weekly · " + WEEKDAY_LABELS[item.schedule_day ?? 1] + " · " : "Daily · ") + (item.schedule_time || "00:00");
                  const oneTimeFinished = item.schedule_type === "once" && ["completed", "failed", "skipped"].includes(item.last_run_status);
                  const status = item.last_run_status === "running" ? "Running" : item.last_run_status === "failed" ? "Failed" : item.last_run_status === "skipped" ? "Skipped" : item.schedule_type === "once" && item.last_run_status === "completed" ? "Completed" : item.enabled ? "Active" : "Paused";
                  return <div key={item.id} className="rounded-2xl border border-border/80 bg-background/30 p-4">
                    <div className="flex flex-wrap items-start gap-3">
                      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-secondary/70 text-primary"><CalendarClock className="h-4 w-4" /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold">{item.name}</h3><span className={"rounded-full px-2 py-0.5 text-[10px] " + (status === "Failed" ? "bg-destructive/10 text-destructive" : "bg-secondary text-muted-foreground")}>{status}</span></div>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-muted-foreground">{item.goal}</p>
                        <p className="mt-2 text-[11px] text-muted-foreground">{cadence} · {zone} · {item.schedule_type === "once" ? "scheduled for " : "next run "}{new Date(item.next_run_at).toLocaleString(undefined, { timeZone: zone })}</p>
                        <p className="mt-1 text-[11px] text-muted-foreground">Last run: {item.last_run_at ? new Date(item.last_run_at).toLocaleString(undefined, { timeZone: zone }) : "Not run yet"} · result: {item.last_run_status || "never"}</p>
                        {item.last_run_error && <p className="mt-2 break-words text-xs text-destructive">{item.last_run_error}</p>}
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap justify-end gap-2">
                      <button onClick={() => editScheduledItem(item)} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary">Edit</button>
                      <button onClick={() => void safeAction(() => toggleSchedule(item.id))} disabled={oneTimeFinished} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40">{item.enabled ? "Pause" : oneTimeFinished ? "Finished" : "Resume"}</button>
                      <button onClick={() => void safeAction(() => remove(tab === "reminders" ? "reminder" : "schedule", item.id))} aria-label={"Delete " + (tab === "reminders" ? "reminder " : "scheduled task ") + item.name} className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:border-destructive/40 hover:text-destructive">Delete</button>
                    </div>
                  </div>;
                })}
              </div>
              {(tab === "reminders" ? reminders : schedules).length === 0 && !loading && <Empty text={tab === "reminders" ? "No reminders yet. Create one above and MIRADGE will notify you at the chosen time." : "Nothing scheduled yet. Pick a recommendation or write your own task above."} />}
            </section>
          </div>}
          
          {tab === "activity" && <Section title="Activity Log" description="A visible audit trail for major MIRADGE workspace actions."><div className="space-y-2">{activity.map((a) => <div key={a.id} className="rounded-2xl border border-border bg-card/55 p-4"><div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-primary"><span>{a.category} · {a.action}</span><span className="text-muted-foreground">{new Date(a.created_at).toLocaleString()}</span></div><div className="mt-2 text-sm">{a.summary}</div></div>)}</div>{activity.length === 0 && <Empty text="Workspace activity will appear here." />}</Section>}
        </main>
      </div>
    </div>
  );
}

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) { return <section className="rounded-[2rem] border border-border/70 bg-card/35 p-5 shadow-xl backdrop-blur-xl sm:p-7"><h2 className="text-lg font-semibold">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{description}</p><div className="mt-5">{children}</div></section>; }
function Empty({ text }: { text: string }) { return <div className="rounded-3xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{text}</div>; }
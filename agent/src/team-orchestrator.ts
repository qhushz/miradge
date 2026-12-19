export type TeamSubtask = {
  id: string;
  role: string;
  goal: string;
  dependsOn?: string[];
  requiresApproval?: boolean;
};

export type TeamEvent = {
  type: "started" | "completed" | "failed" | "awaiting_approval";
  taskId: string;
  role: string;
  message?: string;
};

export type TeamResult = {
  status: "completed" | "failed" | "awaiting_approval";
  results: Array<{ id: string; role: string; status: string; output?: unknown; error?: string }>;
};

/** Validate a bounded DAG before any specialist agent is allowed to run. */
export function validateTeamPlan(tasks: TeamSubtask[], maxTasks = 8): TeamSubtask[] {
  if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > maxTasks) {
    throw new Error("A team plan must contain between 1 and " + maxTasks + " subtasks.");
  }
  const ids = new Set<string>();
  for (const task of tasks) {
    if (!task || !/^[a-z][a-z0-9_-]{1,39}$/i.test(task.id) || ids.has(task.id)) throw new Error("Team task IDs must be unique and valid.");
    if (typeof task.role !== "string" || !task.role.trim() || task.role.length > 60) throw new Error("Every team task needs a short specialist role.");
    if (typeof task.goal !== "string" || !task.goal.trim() || task.goal.length > 2000) throw new Error("Every team task needs a bounded goal.");
    if (task.dependsOn !== undefined && (!Array.isArray(task.dependsOn) || task.dependsOn.length > maxTasks)) throw new Error("Invalid team dependencies.");
    ids.add(task.id);
  }
  for (const task of tasks) {
    for (const dependency of task.dependsOn || []) {
      if (!ids.has(dependency) || dependency === task.id) throw new Error("Team dependency refers to a missing task or itself.");
    }
  }
  const visiting = new Set<string>(), visited = new Set<string>();
  const byId = new Map(tasks.map(task => [task.id, task]));
  const visit = (id: string) => {
    if (visiting.has(id)) throw new Error("Team plan contains a dependency cycle.");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dep of byId.get(id)?.dependsOn || []) visit(dep);
    visiting.delete(id); visited.add(id);
  };
  for (const id of ids) visit(id);
  return tasks.map(task => ({ ...task, dependsOn: [...(task.dependsOn || [])] }));
}

/**
 * Run independent specialists concurrently, respecting dependencies and approval
 * gates. A failed dependency blocks downstream work. Mutating specialists are
 * not called until the injected approval callback returns true.
 */
export async function runAgentTeam<T>(
  plan: TeamSubtask[],
  worker: (task: TeamSubtask, dependencyOutputs: Record<string, T>, signal?: AbortSignal) => Promise<T>,
  options: {
    maxConcurrency?: number;
    signal?: AbortSignal;
    approve?: (task: TeamSubtask) => Promise<boolean>;
    onEvent?: (event: TeamEvent) => void;
  } = {},
): Promise<TeamResult> {
  const tasks = validateTeamPlan(plan);
  const limit = Math.max(1, Math.min(4, Math.floor(options.maxConcurrency ?? 3)));
  const states = new Map(tasks.map(task => [task.id, { status: "pending", output: undefined as T | undefined, error: undefined as string | undefined }]));
  const byId = new Map(tasks.map(task => [task.id, task]));
  let active = 0;
  let changed = false;

  return new Promise(resolve => {
    const emit = (event: TeamEvent) => { try { options.onEvent?.(event); } catch {} };
    const settle = () => {
      const values = [...states.values()];
      if (values.some(value => value.status === "pending" || value.status === "running")) return false;
      const results = tasks.map(task => {
        const value = states.get(task.id)!;
        return { id: task.id, role: task.role, status: value.status, ...(value.output !== undefined ? { output: value.output } : {}), ...(value.error ? { error: value.error } : {}) };
      });
      const status = values.some(value => value.status === "awaiting_approval") ? "awaiting_approval"
        : values.some(value => value.status === "failed" || value.status === "blocked") ? "failed" : "completed";
      resolve({ status, results });
      return true;
    };
    const pump = () => {
      if (options.signal?.aborted) {
        for (const value of states.values()) if (value.status === "pending") value.status = "cancelled";
        settle(); return;
      }
      let progressed = false;
      for (const task of tasks) {
        if (active >= limit) break;
        const state = states.get(task.id)!;
        if (state.status !== "pending") continue;
        const dependencies = (task.dependsOn || []).map(id => states.get(id)!);
        if (dependencies.some(value => value.status === "failed" || value.status === "blocked" || value.status === "cancelled" || value.status === "awaiting_approval")) {
          state.status = "blocked"; state.error = "A dependency did not complete."; progressed = true; continue;
        }
        if (dependencies.some(value => value.status !== "completed")) continue;
        state.status = "running"; active++; progressed = true;
        void (async () => {
          try {
            if (task.requiresApproval) {
              emit({ type: "awaiting_approval", taskId: task.id, role: task.role });
              if (!options.approve || !(await options.approve(task))) {
                state.status = "awaiting_approval";
                return;
              }
            }
            emit({ type: "started", taskId: task.id, role: task.role });
            const dependencyOutputs: Record<string, T> = {};
            for (const id of task.dependsOn || []) dependencyOutputs[id] = states.get(id)!.output as T;
            state.output = await worker(task, dependencyOutputs, options.signal);
            state.status = "completed";
            emit({ type: "completed", taskId: task.id, role: task.role });
          } catch (error) {
            state.status = "failed";
            state.error = String(error instanceof Error ? error.message : error).slice(0, 500);
            emit({ type: "failed", taskId: task.id, role: task.role, message: state.error });
          } finally {
            active--;
            changed = true;
            pump();
          }
        })();
      }
      if (!progressed || active === 0) {
        if (settle()) return;
        if (changed) { changed = false; queueMicrotask(pump); }
      }
    };
    options.signal?.addEventListener("abort", pump, { once: true });
    pump();
  });
}

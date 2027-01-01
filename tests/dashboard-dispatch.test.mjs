import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Exercise the real hook and host catalog in Node, with no T3 runtime, credentials or network.
const adapter = new URL("../dashboard/useDispatch.ts", import.meta.url).href;
const helpers = new URL("../dashboard/dispatch-utils.ts", import.meta.url).href;
const catalog = new URL("../dashboard/data.ts", import.meta.url).href;
const command = new URL("../dashboard/command.ts", import.meta.url).href;
let sim;
let serial = 0;
const id = () => "ab000000-0000-4000-8000-" + String(++serial).padStart(12, "0");
const success = (value) => ({ _tag: "Success", value });
const failure = (kind) => ({ _tag: "Failure", kind, cause: "private transport diagnostics" });
const selection = (options = []) => ({ instanceId: "codex", model: "gpt-6.3-astra", options });
const original = "첫 줄\n--option unsafe=true\n<plain text> ${literal}";
const native = {
  managerInstructions: "Synthetic manager instruction",
  AuthOrchestrationOperateScope: "operate",
  CommandId: { make: (value) => value },
  DEFAULT_INTERACTION_MODE: "default",
  ORCHESTRATION_V2_WS_METHODS: { getThreadProjection: "projection" },
  connectionAtomRuntime: {},
  createEnvironmentRpcCommand: (_, opts) => opts.tag,
  isAtomCommandInterrupted: (result) => result.kind === "interrupted",
  isAtomCommandOutcomeUnknown: (result) => result.kind === "unknown",
  threadEnvironment: { startTurn: "startTurn" },
  newMessageId: id,
  newThreadId: id,
  scopeThreadRef: (environmentId, threadId) => ({ environmentId, threadId }),
  scopeProjectRef: (environmentId, projectId) => ({ environmentId, projectId }),
  scopedThreadKey: (ref) => ref.environmentId + ":" + ref.threadId,
  scopedProjectKey: (ref) => ref.environmentId + ":" + ref.projectId,
  readProject: ({ environmentId, projectId }) =>
    environmentId === sim.project?.environmentId && projectId === sim.project?.id
      ? sim.project
      : null,
  readProjects: () => [sim.project],
  readThreadShells: () => (sim.thread ? [sim.thread] : []),
  readVisibleThreadShells: () => (sim.thread && !sim.hidden ? [sim.thread] : []),
  readUnloadedThreadCount: ([project], loaded) => {
    assert.equal(project.id, sim.project.id);
    assert.equal(project.environmentId, sim.project.environmentId);
    assert.deepEqual(loaded, []);
    return sim.unloaded ?? 0;
  },
  readEnvironment: (env) => (env === "local" ? sim.environment : null),
  readEnvironmentProviders: (env) => (env === "local" ? sim.providers : undefined),
  readEnvironmentScope: (env, scope) => env === "local" && scope === "operate" && sim.authorized,
  appAtomRegistry: { get: (key) => (key === "local" ? sim.shellStatus : null) },
  environmentShell: { statusAtom: (env) => env },
  resolveThreadListStatus: (thread) => thread.listStatus ?? "ready",
  resolveProvidersForCwd: (providers, cwd) => {
    sim.cwd = cwd;
    return sim.workspaceProviders ?? providers;
  },
  resolveReportedProviderEnabled: (settings, projectId, provider) => {
    const id = provider.instanceId;
    return (
      settings.projectSettingsOverrides?.[projectId]?.providerInstances?.[id]?.enabled ??
      settings.providerInstances[id]?.enabled ??
      provider.enabled
    );
  },
  isManagedDriverAllowed: (policy, driver) =>
    policy?.limits?.providers?.allowedDrivers?.includes(driver) ?? true,
  isProviderSnapshotPickerReady: (provider) =>
    provider.status === "ready" ||
    (provider.status === "warning" &&
      !provider.subProviders &&
      provider.auth.status === "authenticated" &&
      provider.models.length > 0),
  T3_PROJECT_FILE_NAME: "t3.json",
  PROJECT_FILE_BACKED_SETTINGS: { defaultThreadEnvMode: { builtIn: "local" } },
  getProjectFileQueryAtom: (environmentId, cwd, relativePath) => ({
    environmentId,
    cwd,
    relativePath,
  }),
  executeAtomQuery: async (registry, query, options) => {
    assert.equal(registry, native.appAtomRegistry);
    assert.equal(options.refresh, true);
    assert.ok(options.signal instanceof AbortSignal);
    sim.files.push(query);
    return sim.query ? sim.query(sim.files.length) : success(sim.file);
  },
  resolveProjectFileQueryData: (environmentId, cwd, relativePath, disk) => {
    assert.deepEqual({ environmentId, cwd, relativePath }, sim.files.at(-1));
    return sim.unsaved ?? disk;
  },
  parseT3ProjectFile: (contents) => {
    try {
      return JSON.parse(contents);
    } catch {
      return null;
    }
  },
  resolveProjectSettings: (settings, projectId, project, file) => {
    const overrides = settings.projectSettingsOverrides?.[projectId] ?? {};
    const resolved = { ...settings, ...overrides };
    let source = overrides.defaultThreadEnvMode !== undefined ? "project" : "environment";
    if (file !== undefined && resolved.defaultThreadEnvMode === null) {
      resolved.defaultThreadEnvMode = file?.defaultThreadEnvMode ?? "local";
      if (file?.defaultThreadEnvMode) source = "t3.json";
    }
    return { settings: resolved, sources: { defaultThreadEnvMode: source } };
  },
  resolveNewThreadEnvMode: ({
    projectSettings,
    workspaceRoot,
    newProjectsRoot,
    projectHasThreads,
  }) => {
    const first =
      !projectHasThreads &&
      projectSettings.sources.defaultThreadEnvMode === "environment" &&
      newProjectsRoot === workspaceRoot.slice(0, workspaceRoot.lastIndexOf("/"));
    return first ? "local" : projectSettings.settings.defaultThreadEnvMode;
  },
  latestUnheldRun: (runs) =>
    runs.filter((r) => !r.queueHeld).toSorted((a, b) => b.ordinal - a.ordinal)[0] ?? null,
  orchestrationV2WorktreePending: (path, runs) =>
    path === null &&
    runs.some((run) => run.workspacePreparation?.type === "worktree" && !run.startedAt),
  latestProviderTurnForAttempt: (turns, attempt) =>
    turns.filter((t) => t.runAttemptId === attempt).toSorted((a, b) => b.ordinal - a.ordinal)[0],
  managedRuntimeModeDenial: (policy, mode) => (policy?.denied === mode ? "denied" : undefined),
  modelSelectionsEqual: (left, right) =>
    left.instanceId === right.instanceId &&
    left.model === right.model &&
    JSON.stringify(left.options ?? []) === JSON.stringify(right.options ?? []),
  exhaustedUsageWindow: (p, now, model) => p.usageLimits?.windows.find(
    w => !w.overageAllowed && w.usedPercent >= 100 && (!w.modelIds || w.modelIds.includes(model)) &&
         (!w.resetsAt || Date.parse(w.resetsAt)>now)
  ),
  remainingPercent: () => {
    throw Error("Dispatch must not infer capacity.");
  },
  useAtomCommand: (tag) => {
    assert.equal(tag, "projection");
    return async (target, options) => {
      sim.reads.push(target);
      assert.ok(options.signal instanceof AbortSignal);
      const latest = sim.writes.findLast(
        (entry) =>
          entry.environmentId === target.environmentId &&
          entry.input.threadId === target.input.threadId,
      );
      const projection = projectState(latest?.input);
      return sim.inspect ? sim.inspect(projection, sim.reads.length) : success(projection);
    };
  },
  useOrchestrationCommand: (tag) => {
    assert.equal(tag, "startTurn");
    return async (target) => {
      sim.writes.push(target);
      if (!sim.noSubmit) target.input.onSent?.();
      if (sim.start) return sim.start(target.input);
      return target.input.bootstrap
        ? success({
            threadId: target.input.threadId,
            projection: projectState(target.input),
            resumed: false,
          })
        : success({ sequence: 42 });
    };
  },
};

// Only imports owned by the dashboard are intercepted. Unknown named imports fail closed.
const key = Symbol.for("t3-dashboard.synthetic-dispatch");
globalThis[key] = native;
const mockModule =
  "data:text/javascript," +
  encodeURIComponent(
    "export const {" +
      Object.keys(native).join(",") +
      '} = globalThis[Symbol.for("t3-dashboard.synthetic-dispatch")];',
  );
const mocks = registerHooks({
  resolve(specifier, context, next) {
    if (![adapter, helpers, catalog, command].includes(context.parentURL))
      return next(specifier, context);
    if (specifier === "./dispatch-utils") return { shortCircuit: true, url: helpers };
    if (specifier === "~/components/t3-dashboard/data" || specifier === "./data") {
      return { shortCircuit: true, url: catalog };
    }
    return { shortCircuit: true, url: mockModule };
  },
});
let useDispatch, previewTarget;
let prepareOrder;
try {
  ({ useDispatch, previewTarget } = await import(adapter));
  ({ prepareOrder } = await import(command));
} finally {
  mocks.deregister();
  delete globalThis[key];
}

function fixture() {
  return {
    project: { id: "project", environmentId: "local", workspaceRoot: "/example", title: "Example" },
    thread: {
      id: "thread:one",
      projectId: "project",
      environmentId: "local",
      title: "Topic",
      branch: "topic",
      worktreePath: "/example-worktree",
      runtimeMode: "approval-required",
      interactionMode: "plan",
      modelSelection: selection([{ id: "fastMode", value: false }]),
      providerInstanceId: "codex",
      archivedAt: null,
      deletedAt: null,
      lineage: {},
      source: {
        status: "completed",
        activeRunId: null,
        latestRunId: "previous",
        pendingRuntimeRequest: null,
      },
      pendingBackgroundTasks: [],
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      latestRun: { runId: "previous", status: "completed" },
    },
    environment: {
      label: "Example environment",
      connection: { phase: "connected" },
      serverConfig: {
        environment: { environmentId: "local" },
        settings: {
          providerInstances: {},
          defaultThreadEnvMode: null,
          defaultRuntimeMode: "full-access",
          projectSettingsOverrides: { project: { defaultRuntimeMode: "approval-required" } },
        },
      },
    },
    providers: [
      {
        instanceId: "codex",
        driver: "codex",
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        models: [
          {
            slug: "gpt-6.3-astra",
            name: "Test model",
            capabilities: {
              optionDescriptors: [
                { id: "reasoningEffort", type: "select", options: [{ id: "persistent" }] },
              ],
            },
          },
        ],
      },
    ],
    shellStatus: "live",
    authorized: true,
    writes: [],
    reads: [],
    files: [],
    file: { relativePath: "t3.json", contents: "", exists: false, truncated: false },
    delivery: "running",
  };
}

function projectState(input) {
  const thread = input?.bootstrap
    ? {
        ...input.bootstrap.createThread,
        id: input.threadId,
        providerInstanceId: input.modelSelection.instanceId,
        archivedAt: null,
        deletedAt: null,
      }
    : structuredClone(sim.thread);
  if (!input) {
    const { latestRunId, activeRunId, status } = thread.source;
    const runs =
      latestRunId === null ? [] : [{ id: latestRunId, threadId: thread.id, ordinal: 2, status }];
    if (activeRunId && activeRunId !== latestRunId)
      runs.push({ id: activeRunId, threadId: thread.id, ordinal: 1, status: "running" });
    return { thread, runs, runtimeRequests: [], attempts: [], providerTurns: [] };
  }
  const started = !["preparing", "starting", "queued"].includes(sim.delivery);
  const run = {
    id: "received",
    ordinal: 3,
    threadId: input.threadId,
    userMessageId: input.message.messageId,
    providerInstanceId: input.modelSelection.instanceId,
    modelSelection: structuredClone(input.modelSelection),
    activeAttemptId: "attempt",
    providerThreadId: "provider-thread",
    status: sim.delivery,
    startedAt: started ? "now" : null,
  };
  const attempt = {
    id: "attempt",
    runId: run.id,
    providerInstanceId: run.providerInstanceId,
    providerThreadId: "provider-thread",
    startedAt: run.startedAt,
    status: started ? "running" : "pending",
    ...(started
      ? { startedModes: { runtimeMode: input.runtimeMode, interactionMode: input.interactionMode } }
      : {}),
  };
  const turn = {
    runAttemptId: attempt.id,
    providerThreadId: attempt.providerThreadId,
    ordinal: 1,
    model: input.modelSelection.model,
  };
  return {
    thread,
    runs: [run],
    runtimeRequests: [],
    attempts: [attempt],
    providerTurns: started ? [turn] : [],
  };
}

function order(mode = "new") {
  return {
    mode,
    requestId: id(),
    message: original,
    project: structuredClone(sim.project),
    ...(mode === "reply"
      ? { thread: structuredClone(sim.thread) }
      : {
          title: "Example task",
          model: {
            provider: "codex",
            model: "gpt-6.3-astra",
            options: mode === "manager" ? { reasoningEffort: "persistent" } : {},
          },
        }),
  };
}

async function send(task) {
  const approval = await previewTarget(task);
  return useDispatch()(task, approval.key);
}

test.beforeEach(() => {
  sim = fixture();
});

test("new thread uses project runtime defaults, plain text and one native bootstrap", async () => {
  const task = order();
  const result = await send(task);
  assert.equal(result.state, "started");
  assert.equal(sim.writes.length, 1);
  assert.equal(sim.reads.length, 0);
  const { environmentId, input } = sim.writes[0];
  assert.equal(environmentId, "local");
  assert.equal(result.threadId, "local:" + input.threadId);
  assert.equal(sim.cwd, sim.project.workspaceRoot);
  assert.equal(input.commandId, "t3-dashboard:" + task.requestId);
  assert.equal(input.runtimeMode, "approval-required");
  assert.equal(input.interactionMode, "default");
  assert.equal(input.resendAfterSocketLoss, false);
  assert.deepEqual(input.modelSelection, { instanceId: "codex", model: "gpt-6.3-astra" });
  assert.deepEqual(input.message, {
    messageId: input.message.messageId,
    role: "user",
    text: original,
    attachments: [],
  });
  assert.deepEqual(input.bootstrap, {
    createThread: {
      projectId: "project",
      title: task.title,
      runtimeMode: input.runtimeMode,
      interactionMode: "default",
      modelSelection: input.modelSelection,
      branch: null,
      worktreePath: null,
      createdAt: input.createdAt,
    },
  });
  assert.ok(!("titleSeed" in input));
  assert.ok(!("freshContext" in input));
});

test("manager preserves host instructions and limit verbatim, requires persistent and keeps its title", async () => {
  const task = order("manager");
  task.message = "Synthetic instruction\n최대 2개\n\n## 사용자가 요청한 업무\n" + original;
  task.title = "[총괄] 검토";
  const result = await send(task);
  assert.equal(result.state, "started");
  const { input } = sim.writes[0];
  assert.equal(input.bootstrap.createThread.title, "[총괄] 검토");
  assert.equal(input.message.text, task.message);
  assert.equal(input.titleSeed, undefined);
  assert.deepEqual(
    input.modelSelection,
    selection([{ id: "reasoningEffort", value: "persistent" }]),
  );
  assert.equal(input.bootstrap.createThread.modelSelection, input.modelSelection);
  const fallback = order("manager");
  delete fallback.title;
  await send(fallback);
  assert.equal(sim.writes[1].input.bootstrap.createThread.title, "[총괄] 새 작업");
});

test("reply preserves existing model, options, runtime and plan mode and reads back by message ID", async () => {
  const task = order("reply");
  const result = await send(task);
  assert.equal(result.state, "sent");
  assert.equal(result.threadId, "local:thread:one");
  assert.equal(sim.writes.length, 1);
  assert.equal(sim.cwd, sim.thread.worktreePath);
  assert.equal(sim.reads.length, 2);
  for (const [index, { environmentId, input }] of sim.reads.entries()) {
    assert.equal(environmentId, "local");
    assert.equal(input.threadId, sim.thread.id);
    assert.deepEqual(
      input.fields,
      index === 0 ? ["runs", "runtimeRequests"] : ["runs", "attempts", "providerTurns"],
    );
  }
  const { input } = sim.writes[0];
  assert.equal(input.threadId, task.thread.id);
  assert.deepEqual(input.modelSelection, task.thread.modelSelection);
  assert.equal(input.runtimeMode, task.thread.runtimeMode);
  assert.equal(input.interactionMode, "plan");
  assert.equal(input.dispatchMode, "queue");
  assert.equal(input.resendAfterSocketLoss, false);
  assert.equal(input.bootstrap, undefined);
  assert.equal(input.freshContext, undefined);
  assert.equal(input.titleSeed, undefined);
});

test("queue only, even across an idle/active race; result follows the matching committed run", async () => {
  for (const [before, after, state] of [
    ["running", "queued", "queued"],
    ["running", "completed", "sent"],
    ["completed", "queued", "queued"],
  ]) {
    sim = fixture();
    sim.thread.source.status = before;
    sim.thread.source.activeRunId = before === "running" ? sim.thread.source.latestRunId : null;
    sim.delivery = after;
    sim.inspect = (view, index) => {
      if (index === 2)
        view.runs.push({
          ...view.runs[0],
          id: "other-run",
          ordinal: 4,
          userMessageId: "other",
          status: "running",
        });
      return success(view);
    };
    assert.equal((await send(order("reply"))).state, state);
    assert.equal(sim.writes[0].input.dispatchMode, "queue");
    assert.equal(sim.writes.length, 1);
  }
});

test("invalid requests, control commands, unsupported options and cross-target inputs never write", async () => {
  const cases = [
    { freshContext: true },
    { runtimeMode: "full-access" },
    { dispatchMode: "restart" },
    { mode: "open" },
    { mode: "interrupt" },
    { mode: "reply" },
    { requestId: "bad" },
    { message: " \n " },
    { message: "\0" },
    { message: "/logout" },
    { message: " /goal stop" },
    { message: "/compact" },
    { message: "/clear" },
    { thread: sim.thread },
    { model: undefined },
    { model: { ...order().model, provider: "other" } },
    { model: { ...order().model, model: "unlisted" } },
    { model: { ...order().model, options: { arbitrary: true } } },
    { model: { ...order().model, options: { reasoningEffort: "high" } } },
    { mode: "manager" },
    { project: { ...sim.project, environmentId: "remote" } },
    { project: { ...sim.project, id: "other" } },
    { project: { ...sim.project, workspaceRoot: "/other" } },
  ];
  for (const changes of cases) {
    await assert.rejects(send({ ...order(), ...changes }));
  }
  for (const changes of [{ model: order().model }, { title: "rename" }, { thread: undefined }]) {
    await assert.rejects(send({ ...order("reply"), ...changes }));
  }
  assert.equal(sim.writes.length, 0);
  assert.equal(sim.reads.length, 0);
});

test("disabled, legacy, inaccessible or unavailable models are rejected without fallback or escalation", async () => {
  for (const change of [
    (s) => {
      s.providers[0].enabled = false;
    },
    (s) => {
      s.providers[0].installed = false;
    },
    (s) => {
      s.providers[0].status = "error";
    },
    (s) => {
      s.providers[0].auth.status = "unauthenticated";
    },
    (s) => {
      s.providers[0].availability = "unavailable";
    },
    (s) => {
      s.providers[0].models[0].isLegacy = true;
    },
    (s) => {
      s.providers[0].models[0].capabilities = null;
    },
    (s) => {
      s.workspaceProviders = [];
    },
    (s) => {
      s.providers[0].supportedRuntimeModes = ["full-access"];
    },
    (s) => {
      s.environment.serverConfig.managedPolicy = { denied: "approval-required" };
    },
    (s) => {
      s.environment.connection.phase = "reconnecting";
    },
    (s) => {
      s.shellStatus = "synchronizing";
    },
    (s) => {
      s.project.archivedAt = "archived";
    },
    (s) => {
      s.project.isScratch = true;
    },
    (s) => {
      s.authorized = false;
    },
    (s) => {
      s.environment.serverConfig = null;
    },
    (s) => {
      s.environment.serverConfig.environment.environmentId = "elsewhere";
    },
  ]) {
    sim = fixture();
    const task = order("manager");
    change(sim);
    await assert.rejects(send(task));
    assert.equal(sim.writes.length, 0);
  }
});

test("archived, moved, delegated, approval and input-waiting threads are protected", async () => {
  for (const changes of [
    { runtimeMode: undefined },
    { interactionMode: undefined },
    { archivedAt: "archived" },
    { deletedAt: "deleted" },
    { handoff: { state: "departed" } },
    { handoff: { state: "pending" } },
    { lineage: { relationshipToParent: "subagent" } },
    { lineage: { sideChat: true } },
    { lineage: { workflowStep: true } },
    { delegatedFrom: {} },
    { workflowRun: {} },
    { hasPendingApprovals: true },
    { hasPendingUserInput: true },
    { pendingSubagentRequest: "approval" },
    { pendingGuestMessageCount: 1 },
    { listStatus: "offline" },
    { listStatus: "reconnecting" },
    { listStatus: "connecting" },
    { hasActionableProposedPlan: true },
    { listStatus: "approval" },
    { source: { ...sim.thread.source, pendingRuntimeRequest: {} } },
    { source: { ...sim.thread.source, latestRunStopRequested: true } },
    { projectId: "other" },
    { environmentId: "remote" },
    { providerInstanceId: "wrong" },
  ]) {
    sim = fixture();
    Object.assign(sim.thread, changes);
    await assert.rejects(send(order("reply")));
    assert.equal(sim.writes.length, 0);
    assert.equal(sim.reads.length, 0);
  }
});

test("authoritative preflight catches a newly held queue, pending approval, or target mismatch", async () => {
  for (const change of [
    (view) =>
      view.runs.push({
        id: "held",
        ordinal: 3,
        threadId: sim.thread.id,
        status: "queued",
        queueHeld: true,
      }),
    (view) => view.runtimeRequests.push({ status: "pending" }),
    (view) => {
      view.thread.projectId = "other";
    },
    (view) => {
      view.thread.id = "other";
    },
    (view) => {
      view.thread.modelSelection = selection();
    },
    (view) => {
      view.thread.runtimeMode = "full-access";
    },
    (view) => {
      view.thread.archivedAt = "archived";
    },
    (view) => {
      view.thread.handoff = { state: "departing" };
    },
  ]) {
    sim = fixture();
    sim.inspect = (view) => {
      change(view);
      return success(view);
    };
    await assert.rejects(send(order("reply")));
    assert.equal(sim.writes.length, 0);
    assert.equal(sim.reads.length, 1);
  }
});

test("a changed target, status, model or permission during preflight prevents the write", async () => {
  for (const change of [
    (s) => {
      s.thread = null;
    },
    (s) => {
      s.project = null;
    },
    (s) => {
      s.authorized = false;
    },
    (s) => {
      s.thread.hasPendingApprovals = true;
    },
    (s) => {
      s.thread.source.activeRunId = "new";
    },
    (s) => {
      s.thread.source.status = "running";
    },
    (s) => {
      s.thread.source.latestRunId = "new";
    },
    (s) => {
      s.thread.runtimeMode = "full-access";
    },
    (s) => {
      s.thread.interactionMode = "default";
    },
    (s) => {
      s.thread.worktreePath = "/other";
    },
    (s) => {
      s.thread.branch = "elsewhere";
    },
    (s) => {
      s.thread.modelSelection.options = [];
    },
    (s) => {
      s.providers[0].enabled = false;
    },
    (s) => {
      s.environment.connection.phase = "offline";
    },
  ]) {
    sim = fixture();
    sim.inspect = (view) => {
      change(sim);
      return success(view);
    };
    await assert.rejects(send(order("reply")));
    assert.equal(sim.writes.length, 0);
  }
});

test("a repeated request is rejected even while in flight or after the owner remounts", async () => {
  const task = order();
  const pending = Promise.withResolvers();
  sim.start = () => pending.promise;
  const first = send(task);
  await assert.rejects(send({ ...task, requestId: task.requestId.toUpperCase() }), /이미/);
  pending.resolve(failure("unknown"));
  assert.equal((await first).state, "unknown");
  await assert.rejects(send(task), /이미/);
  assert.equal(sim.writes.length, 1);
});

test("transport loss, interrupted commands and post-commit launch failures stay unknown without retries", async () => {
  for (const start of [
    () => failure("unknown"),
    () => failure("interrupted"),
    () => failure("launch-error"),
    () => {
      throw Error("private transport diagnostics");
    },
    () => success({ threadId: "wrong", projection: {} }),
    (input) =>
      success({ threadId: input.threadId, projection: { ...projectState(input), runs: [] } }),
  ]) {
    sim = fixture();
    sim.start = start;
    const task = order();
    const result = await send(task);
    assert.equal(result.state, "unknown");
    assert.match(result.message, /대상 대화/);
    assert.doesNotMatch(JSON.stringify(result), /private transport/);
    await assert.rejects(send(task), /이미/);
    assert.equal(sim.writes.length, 1);
  }
});

test("reply receipt alone cannot prove which message ran or whether it queued", async () => {
  for (const change of [
    (view) => {
      view.runs = [];
    },
    (view) => {
      view.thread.projectId = "wrong";
    },
    (view) => {
      view.runs[0].userMessageId = "other";
    },
    (view) => {
      view.runs[0].threadId = "other";
    },
    (view) => {
      view.runs[0].modelSelection = selection();
    },
    () => {
      throw Error("private diagnostics");
    },
  ]) {
    sim = fixture();
    sim.inspect = (view, index) => {
      if (index === 2) change(view);
      return success(view);
    };
    assert.equal((await send(order("reply"))).state, "unknown");
    assert.equal(sim.writes.length, 1);
  }
  for (const reply of [
    failure("unknown"),
    failure("interrupted"),
    success({}),
    success({ sequence: -1 }),
  ]) {
    sim = fixture();
    sim.start = () => reply;
    assert.equal((await send(order("reply"))).state, "unknown");
    assert.equal(sim.writes.length, 1);
  }
});

test("definitive rejection and unreadable preflight return sanitized errors and stop", async () => {
  sim.inspect = () => {
    throw Error("private diagnostics");
  };
  await assert.rejects(send(order("reply")), /원본 대화/);
  assert.equal(sim.writes.length, 0);
  sim = fixture();
  sim.noSubmit = true;
  sim.start = () => failure("denied");
  await assert.rejects(send(order()), /거부/);
  assert.equal(sim.writes.length, 1);
  sim = fixture();
  sim.start = () => failure("denied");
  await assert.rejects(send(order("reply")), /거부/);
  assert.equal(sim.writes.length, 1);
});

test("a late native reply times out locally and cannot cause replay", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = Promise.withResolvers();
  const task = order("manager");
  const approval = await previewTarget(task);
  const submitted = Promise.withResolvers();
  sim.start = () => {
    submitted.resolve();
    return pending.promise;
  };
  const answer = useDispatch()(task, approval.key);
  await submitted.promise;
  t.mock.timers.tick(65_001);
  const result = await answer;
  assert.equal(result.state, "unknown");
  assert.match(result.message, /대상 대화/);
  const input = sim.writes[0].input;
  pending.resolve(success({ threadId: input.threadId, projection: projectState(input) }));
  await assert.rejects(send(task), /이미/);
  assert.equal(sim.writes.length, 1);
});

test("explicit failure, paused delivery and unrecognized run states are not reported as running", async () => {
  sim.delivery = "failed";
  const failed = await send(order());
  assert.equal(failed.state, "sent");
  assert.match(failed.message, /실패/);
  sim.delivery = "queued";
  sim.inspect = (view, index) => {
    if (index === 2) view.runs[0].queueHeld = true;
    return success(view);
  };
  const held = await send(order("reply"));
  assert.equal(held.state, "queued");
  assert.match(held.message, /일시 정지/);
  sim.delivery = "unrecognized";
  assert.equal((await send(order())).state, "unknown");
});

test("a caller cannot replace the confirmed message while the projection read is pending", async () => {
  const task = order("reply");
  sim.inspect = (view, index) => {
    if (index === 1) task.message = "different text";
    return success(view);
  };
  assert.equal((await send(task)).state, "sent");
  assert.equal(sim.writes[0].input.message.text, original);
});

test("the host's prepared manager, direct and reply orders pass unchanged to native turns", async () => {
  const common = { projectId: "local:project", message: original };
  for (const limit of [1, 2, 3]) {
    const review = prepareOrder({
      ...common,
      mode: "manager",
      requestId: id(),
      workerLimit: limit,
    });
    const result = await send(review.order);
    assert.equal(result.state, "started");
    const sent = sim.writes.at(-1).input;
    assert.equal(sent.message.text, review.order.message);
    assert.ok(sent.message.text.startsWith(native.managerInstructions));
    assert.ok(sent.message.text.includes("최대 " + limit + "개"));
    assert.ok(sent.message.text.endsWith(original));
    assert.equal(sent.bootstrap.createThread.title, review.target);
  }
  const direct = prepareOrder({
    ...common,
    mode: "new",
    requestId: id(),
    modelId: JSON.stringify(["codex", "gpt-6.3-astra"]),
  });
  await send(direct.order);
  assert.equal(sim.writes.at(-1).input.message.text, original);
  const reply = prepareOrder({
    ...common,
    mode: "reply",
    requestId: id(),
    threadId: "local:thread:one",
  });
  await send(reply.order);
  assert.equal(sim.writes.at(-1).input.message.text, original);
  assert.equal(sim.writes.at(-1).input.threadId, sim.thread.id);
  assert.equal(sim.writes.length, 5);
});

test("incomplete or inconsistent state cannot authorize a reply", async () => {
  for (const damage of [
    (view) => {
      delete view.thread;
    },
    (view) => {
      delete view.runs;
    },
    (view) => {
      delete view.runtimeRequests;
    },
    (view) => {
      view.runs.push({ threadId: "foreign", status: "running" });
    },
    (view) => {
      view.runtimeRequests.push({ status: "unrecognized" });
    },
  ]) {
    sim = fixture();
    sim.inspect = (view) => {
      damage(view);
      return success(view);
    };
    await assert.rejects(send(order("reply")), /원본 대화/);
    assert.equal(sim.writes.length, 0);
  }
  sim = fixture();
  sim.inspect = (view, i) => {
    if (i === 1) {
      view.runtimeRequests.push({ status: "resolved" });
      view.runs.push({ id: "older", ordinal: 1, threadId: sim.thread.id, status: "completed" });
    }
    return success(view);
  };
  sim.delivery = "queued";
  assert.equal((await send(order("reply"))).state, "queued");
  assert.equal(sim.writes.length, 1);
});

test("approval binds runtime, workspace, branch, exact text and request to the final lookup", async () => {
  for (const [mode, mutate] of [
    [
      "new",
      () => {
        sim.environment.serverConfig.settings.projectSettingsOverrides.project.defaultRuntimeMode =
          "full-access";
      },
    ],
    [
      "new",
      (task) => {
        task.message = "different";
      },
    ],
    [
      "manager",
      (task) => {
        task.title = "other";
      },
    ],
    [
      "reply",
      (task) => {
        task.requestId = id();
      },
    ],
    [
      "reply",
      (task) => {
        task.thread.branch = sim.thread.branch = "different";
      },
    ],
    [
      "reply",
      (task) => {
        task.thread.worktreePath = sim.thread.worktreePath = "/other";
      },
    ],
    [
      "reply",
      (task) => {
        task.thread.modelSelection.options = sim.thread.modelSelection.options = [];
      },
    ],
    [
      "reply",
      (task) => {
        task.thread.interactionMode = sim.thread.interactionMode = "default";
      },
    ],
  ]) {
    sim = fixture();
    const task = order(mode);
    const before = await previewTarget(task);
    assert.equal(before.runtimeMode, "approval-required");
    mutate(task);
    assert.notEqual((await previewTarget(task)).key, before.key);
    await assert.rejects(useDispatch()(task, before.key), /바뀌었습니다/);
    assert.equal(sim.writes.length, 0);
  }
  await assert.rejects(useDispatch()(order()), /바뀌었습니다/);
  assert.equal(sim.writes.length, 0);
});

const projectFile = (mode) => ({
  relativePath: "t3.json",
  contents: JSON.stringify({ defaultThreadEnvMode: mode }),
  truncated: false,
});

test("project file is read in the selected environment before approval and again before root launch", async () => {
  const task = order("manager");
  sim.file = projectFile("local");
  const approved = await previewTarget(task);
  assert.equal(approved.workingDirectory, "/example");
  assert.equal(sim.files.length, 1);
  sim.file = projectFile("worktree");
  await assert.rejects(useDispatch()(task, approved.key), /브랜치/);
  assert.deepEqual(
    sim.files,
    Array(2).fill({ environmentId: "local", cwd: "/example", relativePath: "t3.json" }),
  );
  assert.equal(sim.writes.length, 0);
  await assert.rejects(previewTarget(order()), /브랜치/);
  assert.equal(sim.files.length, 3);
  assert.equal((await send(order("reply"))).state, "sent");
  assert.equal(sim.files.length, 3, "an existing worktree does not inherit new-thread policy");
});

test("missing file permits T3 defaults, failed, truncated, invalid or conflicting reads never do", async () => {
  for (const change of [
    () => {
      sim.query = () => failure("not-authorized");
    },
    () => {
      sim.query = () => {
        throw Error("private diagnostics");
      };
    },
    () => {
      sim.file = { ...projectFile("worktree"), truncated: true };
    },
    () => {
      sim.file = { ...projectFile("local"), relativePath: "unrelated" };
    },
    () => {
      sim.file = { ...projectFile("local"), contents: "{" };
    },
    () => {
      sim.file = projectFile("worktree");
      sim.unsaved = projectFile("local");
    },
    () => {
      sim.unsaved = projectFile("worktree");
    },
  ]) {
    sim = fixture();
    const task = order();
    const approved = await previewTarget(task);
    change();
    await assert.rejects(useDispatch()(task, approved.key), /t3\.json/);
    assert.equal(sim.writes.length, 0);
  }
  sim = fixture();
  const sent = await send(order());
  assert.equal(sent.state, "started");
  assert.equal(sim.files.length, 2);
});

test("unrelated unsaved project metadata does not block the same resolved checkout", async () => {
  sim.file = projectFile("local");
  sim.unsaved = {
    ...sim.file,
    contents: JSON.stringify({ defaultThreadEnvMode: "local", iconPath: "new-icon.svg" }),
  };
  assert.equal((await send(order())).state, "started");
  assert.equal(sim.writes.length, 1);
});

test("explicit defaults and the native first-project exception honor hidden and unloaded threads", async () => {
  sim.file = projectFile("worktree");
  const settings = sim.environment.serverConfig.settings;
  settings.defaultThreadEnvMode = "worktree";
  settings.projectSettingsOverrides.project.defaultThreadEnvMode = "local";
  assert.equal((await send(order())).state, "started");
  assert.equal(sim.files.length, 0);
  delete settings.projectSettingsOverrides.project.defaultThreadEnvMode;
  sim.environment.serverConfig.newProjectsRoot = "/projects";
  sim.project.workspaceRoot = "/projects/example";
  sim.hidden = true;
  await assert.rejects(previewTarget(order()), /브랜치/);
  sim.thread = null;
  sim.unloaded = 1;
  await assert.rejects(previewTarget(order()), /브랜치/);
  sim.unloaded = 0;
  assert.equal((await previewTarget(order())).workingDirectory, "/projects/example");
  settings.defaultThreadEnvMode = null;
  await assert.rejects(previewTarget(order()), /브랜치/);
  assert.equal(sim.writes.length, 1);
});

test("a last-moment permission change during the second file read invalidates approval", async () => {
  const task = order();
  const approved = await previewTarget(task);
  sim.query = () => {
    sim.environment.serverConfig.settings.projectSettingsOverrides.project.defaultRuntimeMode =
      "full-access";
    return success(sim.file);
  };
  await assert.rejects(useDispatch()(task, approved.key), /바뀌었습니다/);
  assert.equal(sim.files.length, 2);
  assert.equal(sim.writes.length, 0);
});

test("project-specific provider, model and visibility rules are enforced again after asynchronous reads", async () => {
  for (const mode of ["new", "manager", "reply"]) {
    for (const change of [
      () => {
        sim.environment.serverConfig.settings.projectSettingsOverrides.project.providerInstances = {
          codex: { enabled: false },
        };
      },
      () => {
        sim.environment.serverConfig.settings.providerModelPreferences = {
          codex: { hiddenModels: ["gpt-6.3-astra"] },
        };
      },
      () => {
        sim.environment.serverConfig.managedPolicy = {
          limits: { providers: { allowedDrivers: ["other"] } },
        };
      },
      () => {
        sim.providers[0].status = "warning";
        sim.providers[0].subProviders = [];
      },
      () => {
        sim.workspaceProviders = [];
      },
      ...(mode === "reply"
        ? [
            () => {
              sim.hidden = true;
            },
          ]
        : []),
    ]) {
      sim = fixture();
      const task = order(mode);
      const approved = await previewTarget(task);
      sim.query = () => {
        change();
        return success(sim.file);
      };
      sim.inspect = (view) => {
        change();
        return success(view);
      };
      await assert.rejects(useDispatch()(task, approved.key));
      assert.equal(sim.writes.length, 0);
    }
  }
});

test("a newer projected run, stale active ID or changed status cannot slip through a stale shell", async () => {
  for (const change of [
    (view) => {
      view.runs.push({ id: "newer", ordinal: 3, status: "completed", threadId: sim.thread.id });
    },
    (view) => {
      view.runs.push({ id: "newer", ordinal: 3, status: "running", threadId: sim.thread.id });
    },
    (view) => {
      view.runs.push({
        id: "older-active",
        ordinal: 1,
        status: "starting",
        threadId: sim.thread.id,
      });
    },
    (view) => {
      view.runs.push({
        id: "held",
        ordinal: 3,
        status: "queued",
        queueHeld: true,
        threadId: sim.thread.id,
      });
    },
    (view) => {
      view.runs[0].status = "failed";
    },
    (view) => {
      view.runs[0].id = "different";
    },
    (view) => {
      view.runs[0].ordinal = 0;
    },
    (view) => {
      view.runs.push({ ...view.runs[0], id: "same-ordinal" });
    },
    (view) => {
      view.runs = [];
    },
  ]) {
    sim = fixture();
    sim.inspect = (view) => {
      change(view);
      return success(view);
    };
    await assert.rejects(send(order("reply")), /원본 대화/);
    assert.equal(sim.writes.length, 0);
  }
  sim = fixture();
  sim.thread.source = {
    ...sim.thread.source,
    status: "queued",
    activeRunId: "active",
    activityRunStatus: "running",
  };
  sim.inspect = (view, index) => {
    if (index === 1) view.runs.reverse();
    return success(view);
  };
  sim.delivery = "queued";
  const queued = await send(order("reply"));
  assert.equal(queued.state, "queued");
  assert.match(queued.message, /시작할 때.*권한.*대화 모드/);
  assert.equal(sim.writes.length, 1);
});

test("a pending worktree setup and a changed active attempt behind a queued latest turn block a reply", async () => {
  sim.thread.worktreePath = null;
  sim.thread.source.status = "failed";
  sim.inspect = (view) => {
    Object.assign(view.runs[0], { workspacePreparation: { type: "worktree" }, startedAt: null });
    return success(view);
  };
  await assert.rejects(send(order("reply")), /원본 대화/);
  assert.equal(sim.writes.length, 0);
  sim = fixture();
  sim.thread.source = { ...sim.thread.source, status: "queued", activeRunId: "active" };
  sim.inspect = (view) => {
    view.runs[1].id = "next-active";
    return success(view);
  };
  await assert.rejects(send(order("reply")), /진행 중/);
  assert.equal(sim.writes.length, 0);
});

test("only the matching attempt and its latest provider turn can verify the actual execution", async () => {
  for (const [change, match] of [
    [
      (view) => {
        view.thread.runtimeMode = "full-access";
        view.thread.interactionMode = "default";
      },
      /변경/,
    ],
    [
      (view) => {
        view.attempts[0].startedModes.runtimeMode = "full-access";
      },
      /full-access/,
    ],
    [
      (view) => {
        const modes = view.attempts[0].startedModes;
        modes.interactionMode = modes.interactionMode === "plan" ? "default" : "plan";
      },
      /대화 모드/,
    ],
    [
      (view) => {
        delete view.attempts[0].startedModes;
        view.providerTurns[0].model = "silent-fallback";
      },
      /silent-fallback/,
    ],
    [
      (view) => {
        delete view.providerTurns[0].model;
        view.attempts[0].startedModes.runtimeMode = "full-access";
      },
      /full-access/,
    ],
    [
      (view) => {
        delete view.attempts[0].startedModes;
        view.thread.runtimeMode = "full-access";
      },
      /변경/,
    ],
    [
      (view) => {
        view.attempts.push({ ...view.attempts[0] });
      },
      /확인할 수 없/,
    ],
    [
      (view) => {
        view.attempts[0].runId = "other";
      },
      /확인할 수 없/,
    ],
    [
      (view) => {
        view.attempts[0].id = "other";
      },
      /확인할 수 없/,
    ],
    [
      (view) => {
        view.attempts[0].providerInstanceId = "other";
      },
      /확인할 수 없/,
    ],
    [
      (view) => {
        delete view.attempts;
      },
      /확인할 수 없/,
    ],
    [
      (view) => {
        view.providerTurns[0].model = "different-provider-model";
      },
      /different-provider-model/,
    ],
    [
      (view) => {
        view.providerTurns[0].promptDropped = true;
      },
      /실제로 사용한 모델/,
    ],
    [
      (view) => {
        view.providerTurns[0].providerThreadId = "other";
      },
      /실제로 사용한 모델/,
    ],
    [
      (view) => {
        view.providerTurns.unshift({ ...view.providerTurns[0], ordinal: 2, model: "fallback" });
      },
      /fallback/,
    ],
    [
      (view) => {
        view.runs[0].providerInstanceId = "other";
      },
      /제공자/,
    ],
    [
      (view) => {
        view.thread.modelSelection = selection([{ id: "test", value: false }]);
      },
      /모델 설정/,
    ],
    [
      (view) => {
        view.thread.worktreePath = "/different";
      },
      /작업 위치/,
    ],
  ]) {
    for (const mode of ["manager", "reply"]) {
      sim = fixture();
      if (mode === "reply")
        sim.inspect = (view, index) => {
          if (index === 2) change(view);
          return success(view);
        };
      else
        sim.start = (input) => {
          const projection = projectState(input);
          change(projection);
          return success({ threadId: input.threadId, projection });
        };
      const task = order(mode);
      const result = await send(task);
      assert.equal(result.state, "unknown");
      assert.match(result.message, match);
      assert.match(result.message, /기록.*다시 보내지/);
      await assert.rejects(send(task), /이미/);
      assert.equal(sim.writes.length, 1);
      assert.equal(sim.writes[0].input.resendAfterSocketLoss, false);
    }
  }
});

test("a stale attempt and another provider turn cannot override a valid matching receipt", async () => {
  sim.inspect = (view, index) => {
    if (index === 2) {
      view.attempts.unshift({
        ...view.attempts[0],
        id: "old",
        startedModes: { runtimeMode: "full-access", interactionMode: "default" },
      });
      view.providerTurns.unshift({
        ...view.providerTurns[0],
        runAttemptId: "old",
        ordinal: 5,
        model: "unrelated",
      });
      view.providerTurns.push({ ...view.providerTurns.at(-1), ordinal: 0, model: "earlier" });
    }
    return success(view);
  };
  const result = await send(order("reply"));
  assert.equal(result.state, "sent");
  assert.equal(sim.writes.length, 1);
});

test("missing or duplicated receipt identities stay ambiguous even with a valid model", async () => {
  for (const change of [
    (view) => {
      view.runs.push({ ...view.runs[0], id: "another", ordinal: 4 });
    },
    (view) => {
      view.runs.push({ ...view.runs[0], userMessageId: "another", ordinal: 4 });
    },
    (view) => {
      view.runs.push({ ...view.runs[0], id: "elsewhere", threadId: "elsewhere" });
    },
    (view) => {
      delete view.runs[0].id;
    },
    (view) => {
      view.runs[0].activeAttemptId = null;
    },
    (view) => {
      view.runs[0].providerThreadId = "different";
    },
  ]) {
    sim = fixture();
    sim.inspect = (view, index) => {
      if (index === 2) change(view);
      return success(view);
    };
    assert.equal((await send(order("reply"))).state, "unknown");
    assert.equal(sim.writes.length, 1);
  }
});

test("only confirmed delivery with pending execution evidence is recorded, never guessed or resent", async () => {
  for (const [status, change, missing] of [
    [
      "preparing",
      (view) => {
        view.runs[0].activeAttemptId = null;
        view.attempts = [];
      },
      /권한.*모델/,
    ],
    ["starting", () => {}, /권한.*모델/],
    [
      "running",
      (view) => {
        view.attempts = [];
      },
      /권한/,
    ],
    [
      "running",
      (view) => {
        delete view.attempts[0].startedModes;
      },
      /권한/,
    ],
    [
      "running",
      (view) => {
        delete view.providerTurns[0].model;
      },
      /실행 모델/,
    ],
    [
      "running",
      (view) => {
        view.providerTurns = [];
      },
      /실행 모델/,
    ],
    [
      "running",
      (view) => {
        view.providerTurns[0].runAttemptId = "other";
        view.providerTurns[0].model = "unrelated";
      },
      /실행 모델/,
    ],
  ]) {
    for (const mode of ["new", "reply"]) {
      sim = fixture();
      sim.delivery = status;
      if (mode === "reply")
        sim.inspect = (view, index) => {
          if (index === 2) change(view);
          return success(view);
        };
      else
        sim.start = (input) => {
          const projection = projectState(input);
          change(projection);
          return success({ threadId: input.threadId, projection });
        };
      const task = order(mode);
      const result = await send(task);
      assert.equal(result.state, "recorded");
      assert.match(result.message, /지시 접수.*아직/);
      assert.match(result.message, missing);
      assert.equal(result.threadId, "local:" + sim.writes[0].input.threadId);
      await assert.rejects(send(task), /이미/);
      assert.equal(sim.writes.length, 1);
    }
  }
});

test("missing execution evidence on a completed or waiting run cannot be marked recorded", async () => {
  for (const status of ["completed", "waiting", "interrupted"]) {
    sim = fixture();
    sim.delivery = status;
    sim.inspect = (view, index) => {
      if (index === 2) view.providerTurns = [];
      return success(view);
    };
    const result = await send(order("reply"));
    assert.equal(result.state, "unknown");
    assert.match(result.message, /모델.*확인할 수 없/);
    assert.equal(sim.writes.length, 1);
  }
});

test("mutating a shared model or checkout object after submission cannot change the reviewed receipt", async () => {
  for (const change of [
    () => {
      sim.thread.worktreePath = "/other";
    },
    () => {
      sim.thread.modelSelection.options = [];
    },
  ]) {
    sim = fixture();
    sim.start = () => {
      change();
      return success({ sequence: 42 });
    };
    const result = await send(order("reply"));
    assert.equal(result.state, "unknown");
    assert.equal(sim.writes.length, 1);
  }
});

test("a queue receipt cannot hide inconsistent permission, provider or start evidence", async () => {
  for (const change of [
    (view) => {
      view.attempts[0].startedModes = { runtimeMode: "full-access", interactionMode: "default" };
    },
    (view) => {
      view.attempts[0].providerInstanceId = "other";
    },
    (view) => {
      view.runs[0].startedAt = "already-started";
    },
    (view) => {
      view.thread.interactionMode = "default";
    },
  ]) {
    sim = fixture();
    sim.delivery = "queued";
    sim.inspect = (view, index) => {
      if (index === 2) change(view);
      return success(view);
    };
    const result = await send(order("reply"));
    assert.equal(result.state, "unknown");
    assert.match(result.message, /다시 보내지/);
    assert.equal(sim.writes.length, 1);
  }
});

test("a matching idle or waiting thread needs no interruptible active run", async () => {
  for (const status of ["idle", "waiting"]) {
    sim = fixture();
    Object.assign(sim.thread.source, {
      latestRunId: status === "idle" ? null : "last",
      status,
      activeRunId: null,
      activityRunStatus: status === "waiting" ? "waiting" : null,
    });
    sim.thread.latestRun = status === "idle" ? null : { runId: "last", status };
    assert.equal((await send(order("reply"))).state, "sent");
    assert.equal(sim.writes.length, 1);
  }
});

test("a depleted pool or new overage after the user's click stops the last synchronous dispatch",async()=>{
  for (const mode of ["manager","new","reply"]) for(const overageAllowed of [true,false]) {
    sim=fixture();
    const window={id:"monthly",label:"월간 한도",usedPercent:90,overageAllowed};
    sim.providers[0].usageLimits={checkedAt:new Date().toISOString(),windows:[window]};
    const task=order(mode);
    const approved=await previewTarget(task);
    let changed=false;
    const deplete=()=>{window.usedPercent=100;changed=true;};
    if(mode==="reply") sim.inspect=view=>{deplete();return success(view);};
    else sim.query=()=>{deplete();return success(sim.file);};
    await assert.rejects(useDispatch()(task,approved.key),/사용 한도|설정이 바뀌/);
    assert.equal(changed,true);
    assert.equal(sim.writes.length,0);
  }
});

test("an unrelated exhausted model cannot block the selected subscription",async()=>{
  const w={id:"other",modelIds:["other-model"],usedPercent:100,overageAllowed:false};
  sim.providers[0].usageLimits={checkedAt:new Date().toISOString(),windows:[w]};
  const task=order("manager");
  assert.equal((await send(task)).state,"started");
  assert.equal(sim.writes.length,1);
});

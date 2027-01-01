import { managedRuntimeModeDenial } from "@t3tools/client-runtime/contract-labels";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import {
  createEnvironmentRpcCommand,
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { CommandId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type { T3ProjectFile } from "@t3tools/contracts/t3ProjectFile";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { resolveNewThreadEnvMode, resolveProjectSettings } from "@t3tools/shared/projectSettings";
import {
  MANAGER_ID,
  approvalQuota,
  modelsFor,
  projectProviders,
  publicThread,
  type Model,
} from "~/components/t3-dashboard/data";
import { checkProjectedRuns, executionNotice, readWorkspaceFile } from "./dispatch-utils";
import { connectionAtomRuntime } from "~/connection/runtime";
import { newMessageId, newThreadId } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readProject, readThreadShells, readVisibleThreadShells } from "~/state/entities";
import { readEnvironment } from "~/state/environments";
import { readUnloadedThreadCount } from "~/state/olderSettledShelf";
import { readEnvironmentScope } from "~/state/session";
import { environmentShell } from "~/state/shell";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "~/types";

export type DispatchInput = {
  readonly mode: "new" | "manager" | "reply";
  readonly requestId: string;
  readonly message: string;
  readonly title?: string;
  readonly project: EnvironmentProject;
  readonly thread?: EnvironmentThreadShell;
  readonly model?: Pick<Model, "provider" | "model" | "options">;
};

export type DispatchResult = {
  threadId: string;
  link: string | null;
  state: "started" | "sent" | "queued" | "recorded" | "unknown";
  message: string;
};

// Read just the run receipts and outstanding decisions, never the conversation or tool output.
const readDispatchState = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "dashboard:dispatch-state",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
});

// The frame and its React owner can both remount during a send. Retain only request IDs.
const claimed = new Set<string>();
const endedWithoutCompletion = new Map([
  ["failed", "실패했습니다"],
  ["interrupted", "중단되었습니다"],
  ["cancelled", "취소되었습니다"],
  ["rolled_back", "되돌려졌습니다"],
]);
const changed = "실행 대상이나 설정이 바뀌었습니다. 사용 한도와 권한을 다시 확인하세요.";
const blocked = "이 대화는 지금 전송할 수 없습니다. T3에서 원본 대화를 확인하세요.";
const unavailable = "선택한 모델이나 권한 설정을 사용할 수 없습니다. T3에서 설정을 확인하세요.";

function claim(order: DispatchInput) {
  const { mode, requestId, message, model, thread, title } = order;
  if (
    Object.keys(order).some(
      (key) =>
        !["mode", "requestId", "message", "title", "project", "thread", "model"].includes(key),
    ) ||
    !order.project ||
    typeof requestId !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestId) ||
    typeof message !== "string" ||
    !message.trim() ||
    message.includes("\0") ||
    (title !== undefined && typeof title !== "string") ||
    !["new", "manager", "reply"].includes(mode) ||
    (mode === "reply"
      ? !thread || model !== undefined || title !== undefined
      : !model || thread !== undefined)
  ) {
    throw new Error("실행 방식과 요청 내용을 확인하세요.");
  }
  // Native maintenance and goal controls have effects beyond starting a normal text turn.
  if (/^\/(?:compact|logout|goal|clear)(?:\s|$)/i.test(message.trim())) {
    throw new Error("대화 제어 명령은 T3 원본 대화에서 실행하세요.");
  }
  const key = requestId.toLowerCase();
  if (claimed.has(key)) throw new Error("이미 처리한 요청입니다. 대상 대화를 확인하세요.");
  claimed.add(key);
  return CommandId.make("t3-dashboard:" + key);
}

function checkThread(
  expected: EnvironmentThreadShell,
  current: EnvironmentThreadShell | OrchestrationV2ThreadProjection["thread"],
  project: EnvironmentProject,
) {
  if (
    current.id !== expected.id ||
    current.projectId !== project.id ||
    expected.projectId !== project.id ||
    expected.environmentId !== project.environmentId ||
    !current.runtimeMode ||
    !current.interactionMode ||
    !current.lineage ||
    !current.modelSelection ||
    current.title !== expected.title ||
    current.worktreePath !== expected.worktreePath ||
    current.branch !== expected.branch ||
    current.runtimeMode !== expected.runtimeMode ||
    current.interactionMode !== expected.interactionMode ||
    current.providerInstanceId !== expected.providerInstanceId ||
    current.providerInstanceId !== current.modelSelection.instanceId ||
    !modelSelectionsEqual(current.modelSelection, expected.modelSelection)
  )
    throw new Error(changed);
  if (
    current.archivedAt !== null ||
    current.deletedAt !== null ||
    current.lineage.relationshipToParent === "subagent" ||
    current.lineage.sideChat ||
    current.lineage.workflowStep ||
    current.workflowRun ||
    current.delegatedFrom ||
    (current.handoff && current.handoff.state !== "failed")
  )
    throw new Error(blocked);
}

function liveTarget(order: DispatchInput) {
  const { project: expected, thread: selected } = order;
  const { environmentId, id } = expected;
  const environment = readEnvironment(environmentId);
  const config = environment?.serverConfig;
  if (
    environment?.connection.phase !== "connected" ||
    !config ||
    config.environment.environmentId !== environmentId ||
    appAtomRegistry.get(environmentShell.statusAtom(environmentId)) !== "live" ||
    !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
  )
    throw new Error("T3 연결과 이 프로젝트의 실행 권한을 확인하세요.");
  const project = readProject(scopeProjectRef(environmentId, id));
  if (
    !project ||
    project.id !== id ||
    project.environmentId !== environmentId ||
    project.workspaceRoot !== expected.workspaceRoot ||
    project.title !== expected.title ||
    project.isScratch ||
    project.archivedAt != null ||
    expected.archivedAt != null
  )
    throw new Error(changed);

  const thread = selected
    ? readVisibleThreadShells().find(
        (item) => item.environmentId === environmentId && item.id === selected.id,
      )
    : null;
  if (selected) {
    if (!thread || thread.environmentId !== environmentId) throw new Error(changed);
    checkThread(selected, thread, project);
    const row = publicThread(thread);
    if (
      row.readOnly ||
      row.waitingForInput ||
      ["offline", "connecting", "reconnecting"].includes(row.status) ||
      thread.hasPendingApprovals ||
      thread.hasPendingUserInput ||
      thread.source.pendingRuntimeRequest ||
      thread.source.latestRunStopRequested ||
      thread.pendingSubagentRequest ||
      (thread.pendingGuestMessageCount ?? 0) > 0
    )
      throw new Error(blocked);
    if (
      selected.source.activeRunId !== thread.source.activeRunId ||
      selected.source.latestRunId !== thread.source.latestRunId ||
      selected.source.status !== thread.source.status
    )
      throw new Error(changed);
  }

  const providers = projectProviders(project, thread?.worktreePath ?? project.workspaceRoot);
  const requested = order.model;
  const providerId = thread?.modelSelection.instanceId ?? requested?.provider;
  const model = thread?.modelSelection.model ?? requested?.model;
  const provider = providers.find((p) => p.instanceId === providerId);
  if (!provider) throw new Error(unavailable);
  const choices = modelsFor([provider]).filter((item) => item.model === model);
  const settings = resolveProjectSettings(config.settings, project.id, project).settings;
  const runtimeMode = thread ? thread.runtimeMode : settings.defaultRuntimeMode;
  const supported = provider.supportedRuntimeModes;
  if (
    !choices.length ||
    !runtimeMode ||
    managedRuntimeModeDenial(config.managedPolicy, runtimeMode) ||
    (supported?.length && !supported.includes(runtimeMode))
  )
    throw new Error(unavailable);
  let modelSelection: ModelSelection;
  if (thread) {
    modelSelection = thread.modelSelection;
  } else {
    if (
      !requested ||
      !requested.options ||
      typeof requested.options !== "object" ||
      Array.isArray(requested.options)
    )
      throw new Error(unavailable);
    const choice = choices.find(
      (item) =>
        (order.mode !== "manager" || item.id === MANAGER_ID) &&
        Object.keys(item.options).length === Object.keys(requested.options).length &&
        Object.entries(item.options).every(
          ([key, value]) =>
            Object.hasOwn(requested.options, key) && requested.options[key] === value,
        ),
    );
    if (!choice) throw new Error(unavailable);
    const options = Object.entries(choice.options).map(([id, value]) => ({ id, value }));
    modelSelection = {
      instanceId: provider.instanceId,
      model: choice.model,
      ...(options.length ? { options } : {}),
    };
  }
  const needsProjectFile = !thread && settings.defaultThreadEnvMode === null;
  return { project, thread, runtimeMode, modelSelection, config, needsProjectFile, provider };
}

function describeTarget(
  order: DispatchInput,
  target: ReturnType<typeof liveTarget>,
  file?: T3ProjectFile | null,
) {
  const { project, thread, runtimeMode, modelSelection, config, needsProjectFile } = target;
  if (!thread) {
    if (needsProjectFile && file === undefined) throw new Error(changed);
    const projectSettings = resolveProjectSettings(
      config.settings,
      project.id,
      project,
      file ?? null,
    );
    // Match useHandleNewThread, including hidden and unloaded threads for the
    // first-thread exception under newProjectsRoot. Do not expose those rows.
    const envMode = resolveNewThreadEnvMode({
      projectSettings,
      workspaceRoot: project.workspaceRoot,
      newProjectsRoot: config.newProjectsRoot,
      projectHasThreads:
        readThreadShells().some(
          (item) => item.environmentId === project.environmentId && item.projectId === project.id,
        ) || readUnloadedThreadCount([project], []) > 0,
    });
    if (envMode !== "local")
      throw new Error(
        "이 프로젝트는 별도 작업 트리가 기본입니다. T3의 새 대화에서 기준 브랜치를 선택하세요.",
      );
  }
  const quota = approvalQuota(target.provider, modelSelection.model);
  const workingDirectory = thread?.worktreePath ?? project.workspaceRoot;
  const interactionMode = thread?.interactionMode ?? DEFAULT_INTERACTION_MODE;
  const branch = thread?.branch ?? null;
  return {
    runtimeMode,
    workingDirectory,
    interactionMode,
    branch,
    key: JSON.stringify([
      order.requestId,
      quota,
      order.mode,
      order.title,
      order.message,
      project.environmentId,
      project.id,
      project.title,
      project.workspaceRoot,
      project.defaultThreadEnvMode,
      workingDirectory,
      branch,
      runtimeMode,
      interactionMode,
      modelSelection,
      thread?.id,
      thread?.title,
      thread?.source.activeRunId,
      thread?.source.latestRunId,
      thread?.source.status,
      thread?.source.activityRunStatus,
    ]),
  };
}

// The key stays inside the React host. It binds the reviewed text and the
// resolved target to the final synchronous check immediately before startTurn.
export async function previewTarget(order: DispatchInput) {
  const target = liveTarget(order);
  if (!target.needsProjectFile) return describeTarget(order, target);
  const file = await readWorkspaceFile(target.project);
  return describeTarget(order, liveTarget(order), file);
}

function launchTitle(order: DispatchInput) {
  const title =
    order.title?.trim() ||
    (order.mode === "manager"
      ? "새 작업"
      : order.message
          .trim()
          .split(/[\r\n]/, 1)[0]
          ?.slice(0, 92));
  const plain = title?.replace(/^\[총괄\]\s*/u, "").trim() || "새 작업";
  return order.mode === "manager" ? "[총괄] " + plain : plain;
}

// Native replies stop waiting after 60 s, but launches have no equivalent deadline.
// Stop waiting locally without cancelling, replaying or interrupting the submitted turn.
async function waitForReceipt<T>(send: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      send,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 65_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function useDispatch() {
  const inspect = useAtomCommand(readDispatchState, { reportFailure: false });
  const start = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });

  return async (request: DispatchInput, approvedKey: string): Promise<DispatchResult> => {
    const order = { ...request };
    const commandId = claim(order);
    if (!approvedKey) throw new Error(changed);
    const { environmentId } = order.project;
    const read = async (threadId: ThreadId, beforeSend: boolean) => {
      const result = await inspect(
        {
          environmentId,
          input: {
            threadId,
            fields: beforeSend
              ? ["runs", "runtimeRequests"]
              : ["runs", "attempts", "providerTurns"],
            acceptPrunedOffWindowMessages: true,
          },
        },
        { signal: AbortSignal.timeout(10_000) },
      ).catch(() => null);
      if (
        result?._tag !== "Success" ||
        !result.value?.thread ||
        !Array.isArray(result.value.runs) ||
        (beforeSend && !Array.isArray(result.value.runtimeRequests))
      )
        throw new Error(blocked);
      return result.value;
    };
    const initial = liveTarget(order);
    let file: T3ProjectFile | null | undefined;
    if (initial.thread) {
      // A user send can resume held work. The shell alone cannot tell us that the queue was paused.
      const before = await read(initial.thread.id, true);
      checkThread(initial.thread, before.thread, initial.project);
      checkProjectedRuns(initial.thread, before);
    } else if (initial.needsProjectFile) {
      file = await readWorkspaceFile(initial.project);
    }

    // Nothing asynchronous between this final target check and native submission.
    const targetNow = liveTarget(order);
    const approved = describeTarget(order, targetNow, file);
    if (approved.key !== approvedKey) throw new Error(changed);
    const { project, thread, modelSelection, runtimeMode } = targetNow;
    const threadId = thread?.id ?? newThreadId();
    const messageId = newMessageId();
    const createdAt = new Date().toISOString();
    const { interactionMode } = approved;
    const projectId = project.id;
    const expected = {
      modelSelection: structuredClone(modelSelection),
      runtimeMode,
      interactionMode,
      branch: approved.branch,
      worktreePath: thread?.worktreePath ?? null,
    };
    let submitted = false;
    const input: StartThreadTurnInput = {
      commandId,
      threadId,
      createdAt,
      runtimeMode,
      interactionMode,
      modelSelection,
      message: { messageId, role: "user", text: order.message, attachments: [] },
      resendAfterSocketLoss: false,
      onSent: () => {
        submitted = true;
      },
      ...(thread
        ? // This maps to queue_after_active without a delivery intent, even if a run just started.
          { dispatchMode: "queue" as const }
        : // Supplying titleSeed asks T3 to regenerate the title and can erase the manager prefix.
          {
            bootstrap: {
              createThread: {
                projectId,
                title: launchTitle(order),
                modelSelection,
                runtimeMode,
                interactionMode,
                branch: null,
                worktreePath: null,
                createdAt,
              },
            },
          }),
    };
    const target = {
      threadId: scopedThreadKey(scopeThreadRef(environmentId, threadId)),
      link: null,
    };
    const unknown: DispatchResult = {
      ...target,
      state: "unknown",
      message: "전송 결과를 확인할 수 없습니다. 다시 보내지 말고 대상 대화와 대기열을 확인하세요.",
    };
    let receipt: Awaited<ReturnType<typeof start>> | null;
    try {
      receipt = await waitForReceipt(start({ environmentId, input }));
    } catch {
      return unknown;
    }
    if (!receipt) return unknown;
    if (receipt._tag === "Failure") {
      // Native launch errors can wrap a failed projection read after a successful commit.
      if (
        (!thread && submitted) ||
        isAtomCommandInterrupted(receipt) ||
        isAtomCommandOutcomeUnknown(receipt)
      )
        return unknown;
      throw new Error("T3에서 요청을 거부했습니다. 대상 대화와 실행 설정을 확인하세요.");
    }
    try {
      if (receipt._tag !== "Success") return unknown;
      const value = receipt.value;
      // A reply receipt contains only a sequence. Never infer delivery from the pre-send status.
      if (thread) {
        if (
          "projection" in value ||
          !Number.isSafeInteger(value.sequence) ||
          value.sequence === undefined ||
          value.sequence < 0
        )
          return unknown;
      } else if (!("projection" in value) || value.threadId !== threadId) return unknown;
      const after = "projection" in value ? value.projection : await read(threadId, false);
      if (after.thread.id !== threadId || after.thread.projectId !== projectId) return unknown;
      const matches = after.runs.filter((item) => item.userMessageId === messageId);
      const run = matches[0];
      if (
        !run?.id ||
        matches.length !== 1 ||
        run.threadId !== threadId ||
        after.runs.some((item) => item !== run && item.id === run.id)
      )
        return unknown;
      const notice = executionNotice(after, run, expected, !!thread);
      if (notice) return { ...target, ...notice };
      if (run.status === "queued") {
        const message = run.queueHeld
          ? "대기열에 추가됐지만 일시 정지 상태입니다."
          : "대기열에 추가했습니다.";
        return {
          ...target,
          state: "queued",
          message: message + " 실행을 시작할 때 대화에 설정된 권한과 대화 모드가 적용됩니다.",
        };
      }
      const reason = endedWithoutCompletion.get(run.status);
      if (reason) {
        return {
          ...target,
          state: "sent",
          message: "메시지는 기록됐지만 실행이 " + reason + ". 원본 대화를 확인하세요.",
        };
      }
      if (!["preparing", "starting", "running", "waiting", "completed"].includes(run.status))
        return unknown;
      return thread
        ? { ...target, state: "sent", message: "대화에 메시지를 보냈습니다." }
        : { ...target, state: "started", message: "새 대화를 시작했습니다." };
    } catch {
      return unknown;
    }
  };
}

import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  latestProviderTurnForAttempt,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type { ProjectReadFileResult } from "@t3tools/contracts/project";
import {
  PROJECT_FILE_BACKED_SETTINGS,
  T3_PROJECT_FILE_NAME,
  type T3ProjectFile,
} from "@t3tools/contracts/t3ProjectFile";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import {
  latestUnheldRun,
  orchestrationV2WorktreePending,
} from "@t3tools/shared/orchestrationV2ThreadError";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";
import {
  getProjectFileQueryAtom,
  resolveProjectFileQueryData,
} from "~/components/files/projectFilesQueryState";
import { appAtomRegistry } from "~/rpc/atomRegistry";

// Use the same project-file query and parser as readT3ProjectFile. A launch needs
// a fresh answer: the draft helper can fall back to an old file on a failed read.
export async function readWorkspaceFile(
  project: EnvironmentProject,
): Promise<T3ProjectFile | null> {
  const { environmentId, workspaceRoot } = project;
  const name = T3_PROJECT_FILE_NAME;
  const unavailable =
    "t3.json에서 작업 위치를 확인할 수 없습니다. T3에서 프로젝트 설정을 확인하세요.";
  try {
    const result = await executeAtomQuery(
      appAtomRegistry,
      getProjectFileQueryAtom(environmentId, workspaceRoot, name),
      {
        refresh: true,
        reportDefect: false,
        reportFailure: false,
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (result._tag !== "Success") throw new Error(unavailable);
    const parse = (value: ProjectReadFileResult | null) => {
      if (!value || value.relativePath !== name || value.truncated) throw new Error(unavailable);
      if (value.exists === false) return null;
      const parsed = parseT3ProjectFile(value.contents);
      if (!parsed) throw new Error(unavailable);
      return parsed;
    };
    const disk = result.value;
    const current = resolveProjectFileQueryData(environmentId, workspaceRoot, name, disk);
    const saved = parse(disk);
    if (current === disk) return saved;
    // An unsaved edit must not conceal a different checkout on the host.
    // Other edits to the file, such as project scripts, do not change this decision.
    const draft = parse(current);
    const fallback = PROJECT_FILE_BACKED_SETTINGS.defaultThreadEnvMode.builtIn;
    if ((saved?.defaultThreadEnvMode ?? fallback) !== (draft?.defaultThreadEnvMode ?? fallback))
      throw new Error(unavailable);
    return draft;
  } catch {
    throw new Error(unavailable);
  }
}

// Match the server's shell semantics. A queued run can be newer than the active
// one, and waiting is activity but not an interruptible run. Fail closed for
// hidden activity that cannot be reconciled without reading conversation bodies.
export function checkProjectedRuns(
  thread: EnvironmentThreadShell,
  { runs, runtimeRequests }: OrchestrationV2ThreadProjection,
) {
  const blocked = "이 대화는 지금 전송할 수 없습니다. T3에서 원본 대화를 확인하세요.";
  if (
    runtimeRequests.some(
      (request) => !request || !["resolved", "expired", "cancelled"].includes(request.status),
    )
  )
    throw new Error(blocked);
  let active: OrchestrationV2Run | undefined;
  let activity: OrchestrationV2Run | undefined;
  const ids = new Set<string>();
  const ordinals = new Set<number>();
  for (const run of runs) {
    if (
      !run ||
      !run.id ||
      run.threadId !== thread.id ||
      !Number.isSafeInteger(run.ordinal) ||
      run.ordinal <= 0 ||
      ids.has(run.id) ||
      ordinals.has(run.ordinal) ||
      (run.status === "queued" && run.queueHeld)
    )
      throw new Error(blocked);
    ids.add(run.id);
    ordinals.add(run.ordinal);
    const interruptible = ["preparing", "starting", "running"].includes(run.status);
    if (interruptible && (!active || run.ordinal > active.ordinal)) active = run;
    if (
      (interruptible || run.status === "waiting") &&
      (!activity || run.ordinal > activity.ordinal)
    )
      activity = run;
  }
  if (orchestrationV2WorktreePending(thread.worktreePath, runs)) throw new Error(blocked);
  const latest = latestUnheldRun(runs);
  const { source } = thread;
  if (
    (latest?.id ?? null) !== source.latestRunId ||
    (latest?.status ?? "idle") !== source.status ||
    (active?.id ?? null) !== source.activeRunId ||
    (source.activityRunStatus !== undefined &&
      (activity?.status ?? null) !== source.activityRunStatus)
  )
    throw new Error(
      "서버의 최근 실행 또는 진행 중인 작업이 목록과 다릅니다. 원본 대화를 확인하세요.",
    );
}

type Expected = Pick<
  EnvironmentThreadShell,
  "runtimeMode" | "interactionMode" | "modelSelection" | "worktreePath" | "branch"
>;

const uncertain = (detail: string) => ({
  state: "unknown" as const,
  message: "메시지가 기록됐습니다. " + detail + " 다시 보내지 말고 원본 대화를 확인하세요.",
});

// message.dispatch does not bind modes atomically. Verify the actual attempt,
// not the thread's current defaults or another attempt for the same run.
export function executionNotice(
  projection: OrchestrationV2ThreadProjection,
  run: OrchestrationV2Run,
  expected: Expected,
  existing: boolean,
) {
  const { thread, attempts, providerTurns } = projection;
  const { modelSelection, runtimeMode, interactionMode, worktreePath, branch } = expected;
  if (thread.worktreePath !== worktreePath || (existing && thread.branch !== branch))
    return uncertain("작업 위치 또는 브랜치가 확인한 내용과 다릅니다.");
  if (
    thread.providerInstanceId !== modelSelection.instanceId ||
    run.providerInstanceId !== modelSelection.instanceId ||
    !thread.modelSelection ||
    !run.modelSelection ||
    !modelSelectionsEqual(thread.modelSelection, modelSelection) ||
    !modelSelectionsEqual(run.modelSelection, modelSelection)
  )
    return uncertain("기록된 제공자 또는 모델 설정이 확인한 내용과 다릅니다.");

  const matches = attempts?.filter((item) => item.id === run.activeAttemptId) ?? [];
  const attempt = matches[0];
  const modes = attempt?.runId === run.id ? attempt.startedModes : undefined;
  const turn = latestProviderTurnForAttempt(providerTurns ?? [], run.activeAttemptId);

  // A known mismatch always takes precedence over a field not yet reported.
  if (modes && (modes.runtimeMode !== runtimeMode || modes.interactionMode !== interactionMode))
    return uncertain(
      "실행 시작 시 적용된 권한 또는 대화 모드가 다릅니다 (" +
        modes.runtimeMode +
        " / " +
        modes.interactionMode +
        ").",
    );
  if (turn?.model && turn.model !== modelSelection.model)
    return uncertain("제공자가 보고한 실제 모델이 다릅니다 (" + turn.model.slice(0, 100) + ").");
  if (thread.runtimeMode !== runtimeMode || thread.interactionMode !== interactionMode)
    return uncertain("대화의 실행 권한 또는 대화 모드가 변경됐습니다.");
  if (
    !Array.isArray(attempts) ||
    !Array.isArray(providerTurns) ||
    matches.length > 1 ||
    (attempt &&
      (attempt.runId !== run.id ||
        attempt.providerInstanceId !== modelSelection.instanceId ||
        (run.providerThreadId != null && attempt.providerThreadId !== run.providerThreadId))) ||
    (!attempt && attempts.some((item) => item.runId === run.id))
  )
    return uncertain("실행을 시작한 시도와 제공자를 확인할 수 없습니다.");
  if (
    turn &&
    (turn.promptDropped ||
      (attempt && turn.providerThreadId !== attempt.providerThreadId) ||
      (run.providerThreadId != null && turn.providerThreadId !== run.providerThreadId))
  )
    return uncertain("제공자가 실제로 사용한 모델과 실행 기록을 대조할 수 없습니다.");
  if (run.status === "queued") {
    if (modes || turn || run.startedAt != null)
      return uncertain("대기 상태와 실행 시작 기록이 일치하지 않습니다.");
    return null;
  }
  if (
    ["failed", "interrupted", "cancelled", "rolled_back"].includes(run.status) &&
    run.startedAt === null &&
    attempt?.startedAt == null &&
    !modes
  )
    return null;
  if (modes && turn?.model) return null;

  // A launch often returns while it is preparing. Some drivers report their
  // executed model only on completion, after the message has been committed.
  const missing =
    !modes && !turn?.model
      ? "실행 시작 시 적용된 권한과 대화 모드, 실제 모델"
      : !modes
        ? "실행 시작 시 적용된 권한과 대화 모드"
        : "실제 실행 모델";
  if (["preparing", "starting", "running"].includes(run.status))
    return {
      state: "recorded" as const,
      message: "지시 접수. " + missing + " 정보가 아직 없습니다. 원본 대화에서 확인하세요.",
    };
  return uncertain(missing + " 정보를 확인할 수 없습니다.");
}

import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { ArrowUpIcon, Maximize2Icon, Minimize2Icon } from "lucide-react";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
  type ComposerPromptEditorProps,
} from "~/components/ComposerPromptEditorTiptap";
import { ComposerSurface } from "~/components/chat/ComposerSurface";
import "./native-composer.css";

export type NativeComposerProps = {
  draftKey: string;
  mode: "manager" | "new" | "reply";
  value: string;
  disabled: boolean;
  busy: boolean;
  canSend: boolean;
  placeholder: string;
  hint: string;
  error: boolean;
  hold: boolean;
  expanded: boolean;
  modelLabel: string;
  onChange: (text: string) => void;
  onSend: () => void;
  onDismiss: () => void;
  onReconcile: () => void;
  onExpandedChange: (next: boolean) => void;
  focusTicket: number;
};

const labels = {
  manager: { group: "총괄 지시", input: "총괄 지시 내용" },
  new: { group: "새 작업 지시", input: "새 작업 지시 내용" },
  reply: { group: "후속 지시", input: "후속 지시 내용" },
};
const copy = {
  collapse: "입력창 접기",
  expand: "입력창 펼치기",
  send: "보내기",
  shortcuts: "Enter로 확인 · Shift+Enter로 줄바꿈",
  release: "보류 해제",
  releaseHelp: "원본 대화에서 결과를 확인한 뒤 보류를 해제하세요.",
  textOnly: "이 입력창에는 텍스트만 넣을 수 있습니다.",
  changed: "마지막 입력을 반영했습니다. 내용을 확인하고 다시 시도해 주세요.",
};
const contextRecords: ComposerPromptEditorProps["contextRecords"] = new Map();
const skills: ComposerPromptEditorProps["skills"] = [];

export function NativeComposer({
  draftKey,
  mode,
  value,
  disabled,
  busy,
  canSend,
  placeholder,
  hint,
  error,
  hold,
  expanded,
  modelLabel,
  onChange,
  onSend,
  onDismiss,
  onReconcile,
  onExpandedChange,
  focusTicket,
}: NativeComposerProps) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const composing = useRef(false);
  const focusedTicket = useRef(0);
  const [selection, setSelection] = useState({ value, cursor: value.length });
  const [notice, setNotice] = useState("");
  const hintId = useId();
  const editorId = useId();
  const readOnly = disabled || busy;
  const ready = !readOnly && !hold && canSend && value.trim().length > 0;
  const expandLabel = expanded ? copy.collapse : copy.expand;
  const ExpandIcon = expanded ? Minimize2Icon : Maximize2Icon;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies each focus request to the mounted ProseMirror selection once
  useEffect(() => {
    if (focusTicket <= 0) {
      focusedTicket.current = 0;
      return;
    }
    if (readOnly || focusTicket === focusedTicket.current || !editorRef.current) return;
    focusedTicket.current = focusTicket;
    editorRef.current.focusAtEnd();
  }, [focusTicket, readOnly]);

  // The parent owns the draft. Never open a review for a stale echo of the editor.
  function draftMatches() {
    const snapshot = editorRef.current?.readSnapshot();
    if (!snapshot) return false;
    if (snapshot.value === value) return true;
    setSelection({ value: snapshot.value, cursor: snapshot.cursor });
    onChange(snapshot.value);
    setNotice(copy.changed);
    return false;
  }

  function requestReview() {
    if (composing.current || !ready || !draftMatches()) return;
    setNotice("");
    onSend();
  }

  function dismiss() {
    if (busy || composing.current) return;
    if (expanded) onExpandedChange(false);
    else if (draftMatches()) onDismiss();
  }

  const onCommandKeyDown: ComposerPromptEditorProps["onCommandKeyDown"] = (key, event) => {
    if (composing.current || event.isComposing || event.keyCode === 229) return false;
    if (event.defaultPrevented || event.altKey || event.shiftKey) return false;
    if (key === "Enter") {
      if (!event.repeat) requestReview();
      return true;
    }
    if (key === "Escape" && !event.ctrlKey && !event.metaKey) {
      if (!event.repeat) dismiss();
      return true;
    }
    return false;
  };

  // Slotted events reach the dashboard's shadow root before React's delegated bubble handler.
  // Contain them after ProseMirror has handled the key, leaving browser defaults and Tab intact.
  const containKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Tab") return;
    event.stopPropagation();
    if (event.key === "Escape" && onCommandKeyDown(event.key, event)) event.preventDefault();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds the native slot listener before dashboard shortcuts receive bubbling keys
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const onKeyDown = (event: KeyboardEvent) => containKey(event);
    surface.addEventListener("keydown", onKeyDown);
    return () => surface.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div
      ref={surfaceRef}
      className="td-native-compose"
      lang="ko"
      role="group"
      aria-label={labels[mode].group}
      aria-describedby={hintId}
      data-keybinding-capture=""
      data-expanded={expanded}
      onCompositionStartCapture={() => {
        composing.current = true;
      }}
      onCompositionEndCapture={() => {
        composing.current = false;
      }}
      onKeyDownCapture={(event) => {
        // Let the IME commit/cancel without handing the same key to the editor or dashboard.
        if (
          (event.key === "Enter" || event.key === "Escape") &&
          (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)
        ) {
          if (event.key === "Escape") event.preventDefault();
          event.stopPropagation();
        }
      }}
      onPaste={(event) => event.stopPropagation()}
      onDragOverCapture={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = "none";
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDropCapture={(event) => {
        if (event.dataTransfer.files.length || !event.dataTransfer.getData("text/plain")) {
          event.preventDefault();
          event.stopPropagation();
          setNotice(copy.textOnly);
        }
      }}
    >
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <div className="td-native-compose__body" id={editorId}>
            <ComposerPromptEditorTiptap
              editorRef={editorRef}
              draftKey={`t3desk:${draftKey}`}
              ariaLabel={labels[mode].input}
              placeholder={placeholder}
              value={value}
              cursor={selection.value === value ? selection.cursor : value.length}
              disabled={readOnly}
              literalText
              richTextEnabled={false}
              skills={skills}
              contextRecords={contextRecords}
              className="td-native-compose__input"
              onChange={(text, cursor, _expandedCursor, _adjacent, _ids, textChanged) => {
                setSelection({ value: text, cursor });
                if (textChanged === false) return;
                setNotice("");
                onChange(text);
              }}
              onCommandKeyDown={onCommandKeyDown}
              onPaste={(event, readClipboard) => {
                // Capture plain text for Tiptap, preserving its selection and undo history.
                if (event.clipboardData.files.length || !readClipboard(true).text) {
                  event.preventDefault();
                  event.stopPropagation();
                  setNotice(copy.textOnly);
                }
              }}
            />
          </div>
          <div className="td-native-compose__footer">
            <div className="td-native-compose__info">
              {modelLabel && <span className="td-native-compose__model">{modelLabel}</span>}
              <span id={hintId} role="status" aria-atomic="true" data-error={error || !!notice}>
                {notice && <span>{notice} </span>}
                {hint || (!notice && copy.shortcuts)}
              </span>
            </div>
            {ready && hint && !error && !notice && (
              <span className="td-native-compose__keys" aria-hidden="true">
                {copy.shortcuts}
              </span>
            )}
            {hold && (
              <button
                type="button"
                className="td-native-compose__release"
                disabled={readOnly}
                onClick={onReconcile}
                aria-description={copy.releaseHelp}
              >
                {copy.release}
              </button>
            )}
            <button
              type="button"
              className="td-native-compose__toggle"
              aria-controls={editorId}
              aria-expanded={expanded}
              aria-label={expandLabel}
              onClick={() => onExpandedChange(!expanded)}
            >
              <ExpandIcon size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="td-native-compose__send"
              aria-label={copy.send}
              aria-haspopup="dialog"
              aria-describedby={hintId}
              aria-keyshortcuts="Enter Meta+Enter Control+Enter"
              aria-busy={busy}
              aria-description={copy.shortcuts}
              disabled={!ready}
              onClick={requestReview}
            >
              <ArrowUpIcon size={16} strokeWidth={2.5} aria-hidden="true" />
            </button>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </div>
  );
}

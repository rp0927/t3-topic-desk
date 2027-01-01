import type { TopicRef } from "./topic-index.js";
export type Filter = "all" | "open" | "settled";
export type Section = "pinned" | "working" | "active" | "snoozed" | "settled";
export interface ViewRow {
  id: string;
  title: string;
  current: boolean;
  needs: boolean;
  busy: boolean;
  updatedAt: string;
  section: Section;
  hint?: string | null;
  nativeGroup?: (TopicRef & {readonly icon?: {readonly name?:string; readonly color?:string} | null}) | null;
}
export interface Bucket {
  key: string;
  label: string;
  type: "pinned" | "loose" | "native" | "automatic";
  items: ViewRow[];
  current: boolean;
  needs: boolean;
  running: boolean;
  autoOpen: boolean;
  icon: { readonly name?: string; readonly color?: string } | null;
}
export function topicView(
  rows: ReadonlyArray<ViewRow>, managed: ReadonlyArray<TopicRef>, filter?:Filter, query?:string,
): {groups: Bucket[]; counts: Record<Filter,number>; matches:number};
export function createTopicView(): typeof topicView;

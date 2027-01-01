export type TopicRef = { readonly id: string; readonly name: string };
export type TopicInput = {
  readonly id: string;
  readonly title: string;
  readonly history?: string;
  readonly hint?: string | null;
  readonly nativeGroup?: TopicRef | null;
};
export type Topic = {
  readonly key: string;
  readonly label: string;
  readonly ids: readonly string[];
  readonly terms: readonly string[];
};
export function topicHint(request: string): string | null;
export function groupConversations(
  rows: readonly TopicInput[], managed?: readonly TopicRef[],
): { topics: readonly Topic[]; unassigned: readonly string[] };

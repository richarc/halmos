// The site's topics, as the Publish dialog offers them. The list always
// comes from the portal: names, groups and order can change without a release.
import type { TopicGroup } from '../../bindings/hermes/models'

/** The contract's limit for one article. */
export const TOPICS_MAX = 3

/** The groups with the topics that match every word typed; empty groups go. */
export function filterTopics(groups: TopicGroup[], query: string): TopicGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return groups
  return groups
    .map((g) => ({
      ...g,
      topics: (g.topics ?? []).filter((t) => {
        const text = `${g.name} ${t.name} ${t.description}`.toLowerCase()
        return words.every((w) => text.includes(w))
      }),
    }))
    .filter((g) => g.topics.length > 0)
}

/** A topic's name, or its id if the list does not hold it. */
export function topicName(groups: TopicGroup[], id: string): string {
  for (const g of groups) {
    const t = g.topics?.find((x) => x.id === id)
    if (t) return t.name
  }
  return id
}

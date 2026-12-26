<script lang="ts">
  // The Topics row of the Publish dialog: what is chosen, and the site's
  // list to choose from.
  import type { TopicGroup } from '../bindings/hermes/models'
  import { filterTopics, topicName, TOPICS_MAX } from './lib/topics'

  interface Props {
    groups: TopicGroup[]
    chosen: string[]
    disabled: boolean
    onchange: (chosen: string[]) => void
    /** Opens the page for suggesting a topic; absent when there is none. */
    onsuggest?: () => void
  }

  const { groups, chosen, disabled, onchange, onsuggest }: Props = $props()

  let query = $state('')
  let list: HTMLDivElement | undefined = $state()
  const shown = $derived(filterTopics(groups, query))
  const full = $derived(chosen.length >= TOPICS_MAX)

  function toggle(id: string, on: boolean) {
    onchange(on ? [...chosen, id] : chosen.filter((c) => c !== id))
  }
</script>

<!-- Cleared from here too: a search can hide the topics already chosen. -->
{#if chosen.length > 0}
  <ul class="publish-topics-chosen">
    {#each chosen as id (id)}
      {@const name = topicName(groups, id)}
      <li>
        <span>{name}</span>
        <button class="link-button publish-source publish-action" aria-label={`Remove ${name}`} {disabled} onclick={() => toggle(id, false)}
          >Remove</button
        >
      </li>
    {/each}
  </ul>
{:else}
  <div class="publish-topics-chosen">None</div>
{/if}
<span class="dialog-hint" role="status">
  {full ? `${TOPICS_MAX} topics chosen. Remove one to choose another.` : 'Halmos Pub lists the article on the page of each topic.'}
</span>
<details class="publish-topics">
  <summary>Choose up to {TOPICS_MAX} topics</summary>
  <input type="search" placeholder="Find a topic" aria-label="Find a topic" bind:value={query} {disabled}
    oninput={() => list && (list.scrollTop = 0)}
  />
  <div class="publish-topics-list" bind:this={list}>
    {#each shown as g (g.name)}
      <fieldset>
        <legend>{g.name}</legend>
        {#each g.topics ?? [] as t (t.id)}
          <label class="publish-topic">
            <input
              type="checkbox"
              value={t.id}
              checked={chosen.includes(t.id)}
              disabled={disabled || (full && !chosen.includes(t.id))}
              onchange={(e) => toggle(t.id, e.currentTarget.checked)}
            />
            <span>{t.name}<span class="dialog-hint">{t.description}</span></span>
          </label>
        {/each}
      </fieldset>
    {:else}
      <p class="dialog-hint">No topic matches.</p>
    {/each}
  </div>
  {#if onsuggest}
    <button class="link-button publish-source publish-action" onclick={onsuggest}>Suggest a topic…</button>
  {/if}
</details>

<script lang="ts">
  import Dialog from './Dialog.svelte'
  import { PROVIDERS, insertNames, keyMessage, type AIProvider } from './lib/aiKey'

  interface Props {
    /** The provider of the stored key. */
    provider: AIProvider
    /** The builders that have AI help: 'chart', 'table'. */
    builders: string[]
    isDefault: boolean
    /** A code for what went wrong, if anything did. */
    problem?: string
    ondefault: (on: boolean) => void
    /** Replace the stored key with one from this provider. */
    onreplace: (provider: AIProvider) => void
    onremove: () => void
    onclose: () => void
  }

  const { provider, builders, isDefault, problem = '', ondefault, onreplace, onremove, onclose }: Props = $props()

  const names = $derived(insertNames(builders))
  const error = $derived(keyMessage(problem, provider))

  // Both controls only ask: each goes back to what the props say, and moves
  // when they do.
  function changeProvider(e: Event & { currentTarget: HTMLSelectElement }) {
    const picked = e.currentTarget.value as AIProvider
    e.currentTarget.value = provider
    onreplace(picked)
  }

  function changeDefault(e: Event & { currentTarget: HTMLInputElement }) {
    const on = e.currentTarget.checked
    e.currentTarget.checked = isDefault
    ondefault(on)
  }
</script>

<Dialog open label="AI mode" title="AI mode" {onclose}>
  <div class="ai-field">
    <label for="ai-mode-provider">Provider</label>
    <select id="ai-mode-provider" value={provider} onchange={changeProvider}>
      {#each PROVIDERS as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
    </select>
  </div>
  <div class="ai-field" role="group" aria-labelledby="ai-mode-key">
    <span id="ai-mode-key" class="ai-label">API key</span>
    <div class="ai-saved">
      <span>Saved in the Keychain</span>
      <button type="button" onclick={() => onreplace(provider)}>Replace</button>
    </div>
  </div>
  {#if names}
    <label class="ai-check">
      <input type="checkbox" checked={isDefault} onchange={changeDefault} />
      <span>Open {names} in AI mode</span>
    </label>
  {/if}
  {#if error}<p class="field-error ai-problem" role="alert">{error}</p>{/if}
  {#snippet footer()}
    <button type="button" class="dialog-alt" onclick={onremove}>Remove Key</button>
    <button type="button" class="primary" onclick={onclose}>Done</button>
  {/snippet}
</Dialog>

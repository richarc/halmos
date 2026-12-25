<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte'
  import Dialog from './Dialog.svelte'
  import { AIKeyService } from '../bindings/hermes'
  import { PROVIDERS, keyMessage, providerName, type AIProvider } from './lib/aiKey'

  interface Props {
    title: string
    /** The provider selected on opening. */
    provider: AIProvider
    /** A code for what is wrong with the stored key, if anything is. */
    problem?: string
    /** What the key is for, which decides what the dialog says is sent. */
    sends: 'builder' | 'equation'
    /** The provider whose key was saved. */
    onsaved: (provider: AIProvider) => void
    oncancel: () => void
  }

  // Mounted only while open, so all but the callbacks are read once: the
  // parent's title follows whether a key is stored, which changes as this closes.
  const { title, provider, problem = '', sends, onsaved, oncancel }: Props = $props()
  const heading = untrack(() => title)

  let chosen = $state(untrack(() => provider))
  // The typed key stays here: never logged, nor put in an attribute or a message.
  let key = $state('')
  // From the start of a check until it fails, or the parent closes the dialog.
  let checking = $state(false)
  // The key is stored: there is nothing left to cancel.
  let saved = $state(false)
  let error = $state(untrack(() => (problem === 'keychain_read' ? '' : keyMessage(problem, provider))))
  // Not an error in what was typed, so it goes above the fields.
  const note = untrack(() => (problem === 'keychain_read' ? keyMessage(problem, provider) : ''))
  const name = $derived(providerName(chosen))

  let field: HTMLInputElement | undefined = $state()
  // Set on leaving, so an answer that arrives afterwards is ignored.
  let gone = false

  // After a tick: the dialog's own opening moves the focus, and a disabled
  // field cannot take it.
  async function focusField() {
    await tick()
    field?.focus()
  }
  onMount(() => void focusField())

  function leave() {
    if (gone) return
    gone = true
    key = ''
  }

  function cancel() {
    if (saved) return
    leave()
    void AIKeyService.CancelCheck()
    oncancel()
  }

  // The parent can close the dialog itself, as Discard does over a builder.
  onDestroy(() => {
    if (gone) return
    if (checking) void AIKeyService.CancelCheck()
    leave()
  })

  async function check() {
    if (checking || key.trim() === '') return
    checking = true
    error = ''
    let code: string
    try {
      code = await AIKeyService.CheckAndSaveKey(chosen, key)
    } catch {
      code = 'busy'
    }
    if (gone) return
    if (code === '') {
      saved = true
      leave()
      onsaved(chosen)
      return
    }
    checking = false
    error = keyMessage(code, chosen)
    void focusField()
  }

  function changeProvider() {
    key = ''
    error = ''
  }

  // Return checks the key, and goes no further: a builder is behind.
  function onFieldKeydown(e: KeyboardEvent) {
    if (e.key !== 'Enter' || e.isComposing) return
    e.preventDefault()
    e.stopPropagation()
    void check()
  }
</script>

<Dialog open label={heading} title={heading} onclose={cancel}>
  <p>AI mode uses your own API key. The provider bills you for what you use.</p>
  {#if note}<p id="ai-key-note">{note}</p>{/if}
  <div class="ai-field">
    <label for="ai-provider">Provider</label>
    <select id="ai-provider" bind:value={chosen} onchange={changeProvider} disabled={checking}>
      {#each PROVIDERS as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
    </select>
  </div>
  <div class="ai-field">
    <label for="ai-key">API key</label>
    <input
      id="ai-key"
      type="password"
      autocomplete="off"
      spellcheck="false"
      bind:this={field}
      bind:value={key}
      disabled={checking}
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? 'ai-key-error' : note ? 'ai-key-note' : undefined}
      onkeydown={onFieldKeydown} />
    {#if error}<p id="ai-key-error" class="field-error" role="alert">{error}</p>{/if}
    <button type="button" class="link-button ai-link" onclick={() => void AIKeyService.OpenKeyPage(chosen)}>
      Get a key from {name}
    </button>
  </div>
  <p class="dialog-hint">
    The key is kept in the Keychain on this Mac and sent only to {name}.
    {#if sends === 'equation'}
      When you ask for an equation, your description is sent to {name}, and the preceding paragraph if you choose it.
    {:else}
      When you use AI mode, your request and the data in the builder are sent to {name}.
    {/if}
  </p>
  {#snippet footer()}
    <button type="button" disabled={saved} onclick={cancel}>Cancel</button>
    <button type="button" class="primary" disabled={checking || key.trim() === ''} onclick={() => void check()}>
      {checking ? 'Checking…' : 'Check and Save'}
    </button>
  {/snippet}
</Dialog>

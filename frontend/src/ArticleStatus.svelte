<script lang="ts">
  // File → Article Status…: the published article's address, its versions,
  // and what Halmos Pub says of a takedown. App reads both sources; the
  // record shows at once and the portal's answer fills in the rest.
  import { Browser } from '@wailsio/runtime'
  import { PortalService } from '../bindings/hermes'
  import type { ArticleState, PortalError, PublishedRecord } from '../bindings/hermes/models'
  import Dialog from './Dialog.svelte'
  import { longDate, takedownText, versionRows } from './lib/articleStatus'
  import { publishMessage } from './lib/publishMessages'

  interface Props {
    open: boolean
    /** '' when the document carries no id. */
    articleID: string
    record: PublishedRecord
    /** The portal's answer; null before it, or without one. */
    article: ArticleState | null
    error: PortalError | null
    checking: boolean
    /** Whether the text differs from this Mac's version; null when unknown. */
    edited: boolean | null
    onpublish: () => void
    onconnect: () => void
    onclose: () => void
  }

  const { open, articleID, record, article, error, checking, edited, onpublish, onconnect, onclose }: Props = $props()

  let copied = $state(false)
  $effect(() => {
    if (open) copied = false
  })

  const known = $derived(articleID !== '' && (record.known || article !== null))
  const url = $derived(article?.url || record.url)
  const status = $derived(article?.status ?? record.status)
  const version = $derived(article?.version ?? record.version)
  const newer = $derived(record.known && article !== null && article.version > record.version)
  const rows = $derived(article ? versionRows(article) : [])
  const takedown = $derived(article?.takedown ?? null)
  const offer = $derived(error ? publishMessage(error).offer : null)

  const problem = $derived.by(() => {
    if (!error) return ''
    if (offer === 'connect') return 'Connect to Halmos to see what Halmos Pub says about this article.'
    if (error.code === 'not_found' || error.code === 'network') return publishMessage(error).text
    return 'Halmos Pub could not be read. Try again later.'
  })

  // The address comes from the portal; only a web page is opened.
  function openArticle() {
    if (url.startsWith('https://')) void Browser.OpenURL(url)
  }

  async function copyLink() {
    await navigator.clipboard?.writeText(url)
    copied = true
  }
</script>

<Dialog {open} label="Article Status" title="Article Status" {onclose} class="article-status-dialog">
  {#if articleID === ''}
    <p>This document is not published.</p>
  {:else}
    {#if known}
      {#if url}<p class="publish-address">{url}</p>{/if}
      {#if takedown}
        <p class="publish-message">{takedownText(takedown)}</p>
      {:else if status === 'taken_down'}
        <p class="publish-message">Halmos Pub took this article down.</p>
      {/if}
      {#if status === 'unpublished'}
        <p>Unpublished. Its address says "Removed by its author". Publishing again restores it.</p>
      {:else if status !== 'taken_down'}
        {#if record.originalPath}
          <p>This document is a copy of {record.originalPath}, which is published.</p>
        {:else if newer}
          <p>Version {version} was published from another Mac. This Mac last published version {record.version}.</p>
        {:else if rows.length === 0}
          <p>Version {version} is published{longDate(record.updatedAt) ? `, ${longDate(record.updatedAt)}` : ''}.</p>
        {/if}
        {#if edited === true}
          <p>The text has been edited since version {record.version} was published.</p>
        {:else if edited === false}
          <p>
            The text is the same as version {record.version}.
            <span class="dialog-hint">Changes to images and the bibliography are not checked.</span>
          </p>
        {/if}
      {/if}
      {#if rows.length > 0}
        <h3 class="publish-heading">Versions</h3>
        <ul class="article-versions">
          {#each rows as r (r.version)}
            <li>
              <span>Version {r.version}</span>
              <span class="publish-muted">{r.date}</span>
              {#if r.mark}<span class:article-down={r.mark === 'Taken down'}>{r.mark}</span>{/if}
              {#if r.note}<span class="article-note">{r.note}</span>{/if}
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
    {#if checking}
      <p class="dialog-hint" role="status">Checking Halmos Pub…</p>
    {:else if problem}
      <p class="dialog-hint" role="status">{problem}</p>
    {/if}
  {/if}

  {#snippet footer()}
    {#if known && url}
      <button class="dialog-alt" onclick={() => void copyLink()}>{copied ? 'Copied' : 'Copy Link'}</button>
      <button onclick={openArticle}>Open in Browser</button>
    {/if}
    {#if takedown?.noticeURL}
      <button onclick={() => void PortalService.OpenPortalURL(takedown.noticeURL)}>View the Notice</button>
    {/if}
    {#if offer === 'connect'}
      <button onclick={onconnect}>Connect…</button>
    {/if}
    {#if status !== 'taken_down' || !known}
      <button onclick={onpublish}>{known && !record.originalPath ? 'Publish New Version…' : 'Publish…'}</button>
    {/if}
    <button class="primary" onclick={onclose}>Close</button>
  {/snippet}
</Dialog>

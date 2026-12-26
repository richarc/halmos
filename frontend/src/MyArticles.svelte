<script lang="ts">
  // Account…'s list of the account's articles. Mounted when the dialog
  // opens, so each opening reads it afresh.
  import { onMount } from 'svelte'
  import { Browser } from '@wailsio/runtime'
  import { PortalService } from '../bindings/hermes'
  import type { ArticleList, LocalArticle } from '../bindings/hermes/models'
  import { documentRow, standing, type OpenArticleDoc } from './lib/myArticles'

  interface Props {
    openDoc: OpenArticleDoc | null
    onopen: (path: string) => void
  }

  const { openDoc, onopen }: Props = $props()

  const NO_LOCAL: LocalArticle = {
    record: { known: false, version: 0, url: '', status: '', updatedAt: '', fingerprint: '', originalPath: '' },
    path: '',
    found: false,
    content: '',
  }

  /** null while it is being read. */
  let list = $state.raw<ArticleList | null>(null)
  let failed = $state(false)
  let locals = $state.raw<Record<string, LocalArticle>>({})
  let gone = false

  async function load() {
    list = null
    failed = false
    const answer = await PortalService.Articles().catch(() => null)
    if (gone) return
    if (!answer || answer.error) {
      failed = true
      return
    }
    const found = await Promise.all(
      (answer.articles ?? []).map(async (a) => [a.id, await PortalService.LocalArticle(a.id).catch(() => NO_LOCAL)] as const),
    )
    if (gone) return
    locals = Object.fromEntries(found)
    list = answer
  }

  onMount(() => {
    void load()
    return () => {
      gone = true
    }
  })

  // The addresses come from the portal; only a web page is opened.
  function openPage(url: string) {
    if (url.startsWith('https://')) void Browser.OpenURL(url)
  }
</script>

{#if failed || !list || list.available}
  <section class="my-articles-section" aria-label="My articles">
    <div class="my-articles-head">
      <h3 class="publish-heading">My articles</h3>
      {#if list?.profileURL}
        <button class="link-button" onclick={() => openPage(list!.profileURL)}>View Profile</button>
      {/if}
    </div>
    {#if failed}
      <p class="dialog-hint" role="status">
        Your articles could not be read. <button class="link-button" onclick={() => void load()}>Try Again</button>
      </p>
    {:else if !list}
      <p class="dialog-hint" role="status">Reading your articles…</p>
    {:else if !list.articles?.length}
      <p class="dialog-hint">Nothing published yet.</p>
    {:else}
      <ul class="article-versions my-articles">
        {#each list.articles as a (a.id)}
          {@const doc = documentRow(a, locals[a.id] ?? NO_LOCAL, openDoc)}
          {@const address = a.url.replace(/^https:\/\//, '')}
          <li>
            <span class="my-article-title">{a.title || 'Title no longer kept'}</span>
            {#if a.status === 'published'}
              <button class="link-button" onclick={() => openPage(a.url)}>{address}</button>
            {:else}
              <span class="publish-muted">{address}</span>
            {/if}
            <span class:article-down={a.status === 'taken_down'}>
              {standing(a)}
              {#if a.takedown?.noticeURL}
                <button class="link-button" onclick={() => void PortalService.OpenPortalURL(a.takedown!.noticeURL)}>View the Notice</button>
              {/if}
            </span>
            <span class="publish-muted" title={doc.path || undefined}>
              {doc.text}
              {#if doc.path}
                <button class="link-button" aria-label={`Open Document: ${a.title || address}`} onclick={() => onopen(doc.path)}>Open Document</button>
              {/if}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

import { computed, reactive, ref, watch } from 'vue'
import { createBlock, createPortfolio, createWork, isPortfolio, isSafeLink, useHistory, type Block, type Theme } from '../model'
import { useDraft } from '../drafts'

export function useDocument(owner: string, id: string) {
  const sample = createPortfolio()
  const draft = useDraft(owner, id, sample, isPortfolio)
  const { doc } = draft
  const history = useHistory(doc)
  const selected = ref(sample.blocks[0]!.id)
  const index = computed(() => doc.value.blocks.findIndex(b => b.id === selected.value))
  const block = computed(() => doc.value.blocks[index.value])
  // 不完整的地址仅存在输入缓冲区，不能进入访客链接或替换上次可恢复的草稿。
  const invalidLinks = reactive(new Map<string, string>())
  watch(doc, value => {
    if (index.value === -1) selected.value = value.blocks[0]?.id || ''
    for (const id of invalidLinks.keys()) {
      if (!value.blocks.some(b => b.id === id)) invalidLinks.delete(id)
    }
  }, { flush: 'sync' })

  function changeLink(link: string) {
    if (!isSafeLink(link)) {
      invalidLinks.set(selected.value, link)
      return
    }
    invalidLinks.delete(selected.value)
    if (block.value?.link !== link) patch({ link }, 'link')
  }

  function patch(fields: Partial<Block>, key?: string) {
    if (!block.value) return
    const blocks = doc.value.blocks.slice()
    blocks[index.value] = { ...block.value, ...fields }
    history.change({ ...doc.value, blocks }, key && selected.value + ':' + key)
  }

  function add(kind: Block['kind']) {
    if (doc.value.blocks.length >= 16) return
    const next = createBlock(kind)
    if (kind === 'hero') next.image = 'hero'
    if (kind === 'works') next.items = [createWork()]
    const blocks = doc.value.blocks.slice()
    blocks.splice(index.value + 1, 0, next)
    history.change({ ...doc.value, blocks })
    selected.value = next.id
  }

  function move(by: number) {
    const target = index.value + by
    if (!block.value || target < 0 || target >= doc.value.blocks.length) return
    const blocks = doc.value.blocks.slice()
    blocks.splice(index.value, 1)
    blocks.splice(target, 0, block.value)
    history.change({ ...doc.value, blocks })
  }

  function remove() {
    if (!block.value) return
    const pos = index.value
    const blocks = doc.value.blocks.filter(b => b.id !== selected.value)
    history.change({ ...doc.value, blocks })
    selected.value = blocks[Math.min(pos, blocks.length - 1)]?.id || ''
  }

  function theme(theme: Theme) {
    if (doc.value.theme !== theme) history.change({ ...doc.value, theme })
  }

  function rename(title: string) {
    history.change({ ...doc.value, title }, 'site-name')
  }

  const state = computed(() => draft.status.value === 'saved' && doc.value === sample ? 'sample' : draft.status.value)
  return { ...draft, ...history, state, selected, block, index, patch, move, remove, add, theme, rename, invalidLinks, changeLink }
}

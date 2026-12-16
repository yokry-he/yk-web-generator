<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { gallery, type GalleryItem } from '../data/profileContent'

const selected = ref<GalleryItem>()
const dialog = ref<HTMLDialogElement>()
let trigger: HTMLElement | null = null
async function open(item: GalleryItem, event: MouseEvent) {
  trigger = event.currentTarget as HTMLElement
  selected.value = item
  await nextTick()
  dialog.value?.showModal()
}
function closed() {
  selected.value = undefined
  trigger?.focus()
}
</script>

<template>
  <section class="page-hero gallery-hero" aria-labelledby="gallery-title">
    <h1 id="gallery-title">视觉手记</h1><p class="hero-intro">一组关于界面、排版与信息结构的设计练习。选择作品可查看大图。</p>
  </section>
  <section class="gallery-wall" aria-label="作品集">
    <article v-for="item in gallery" :key="item.id" class="gallery-card" :class="['tone-' + item.tone, 'span-' + item.span]">
      <button type="button" class="gallery-open" :aria-label="'查看' + item.title" @click="open(item, $event)">
        <img :src="item.image" alt="" loading="lazy" />
      </button>
      <div><p>{{ item.location }}</p><h2>{{ item.title }}</h2><span>{{ item.caption }}</span></div>
    </article>
  </section>
  <dialog ref="dialog" class="gallery-detail" aria-labelledby="gallery-detail-title" @close="closed">
    <template v-if="selected">
      <header><h2 id="gallery-detail-title">{{ selected.title }}</h2><button autofocus @click="dialog?.close()">关闭</button></header>
      <img :src="selected.image" :alt="selected.title" /><p>{{ selected.caption }}</p>
    </template>
  </dialog>
</template>

<style scoped>
.gallery-open { display:block; padding:0; width:100%; border:0; background:transparent; cursor:zoom-in; }
.gallery-open img { display:block; width:100%; height:clamp(11rem,22vw,18rem); object-fit:cover; border-radius:.5rem; }
.gallery-detail { width:min(90vw,52rem); max-height:90dvh; overflow:auto; border:0; border-radius:.8rem; background:var(--surface,white); color:inherit; }
.gallery-detail::backdrop { background:rgb(14 24 22 / 65%); }
.gallery-detail header { display:flex; align-items:center; justify-content:space-between; }
.gallery-detail img { display:block; width:100%; max-height:65dvh; object-fit:contain; }
</style>

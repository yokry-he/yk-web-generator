<script setup lang="ts">
import { computed } from 'vue'
import type { Portfolio } from '../model'
import { isSafeLink } from '../model'
import { imageUrl } from './images'
import './site.css'

const props = defineProps<{ doc: Portfolio; editing?: boolean; selected?: string; embedded?: Record<string, string> }>()
const emit = defineEmits<{ select: [id: string]; jump: [id: string] }>()
const visible = computed(() => props.doc.blocks.filter(b => b.kind !== 'works' || b.items.length))
const navigation = computed(() => visible.value.filter(b => b.kind !== 'hero' && b.title.trim()))
const image = (key: string) => props.embedded?.[key] ?? imageUrl(key)
</script>

<template>
  <article class="folio" :data-tone="doc.theme" :data-editing="editing || undefined">
    <header class="folio-nav">
      <strong class="folio-brand">{{ doc.title }}</strong>
      <nav class="folio-links" v-if="navigation.length">
        <a v-for="link in navigation" :key="link.id" class="folio-link" :href="'#' + link.id"
          @click.prevent="emit('jump', link.id)">{{ link.title }}</a>
      </nav>
    </header>
    <section v-for="(block, index) in visible" :key="block.id" :id="block.id"
      class="folio-block" :class="['folio-' + block.kind, { 'folio-center': block.align === 'center' }]"
      :data-picked="(editing && selected === block.id) || undefined"
      @click="editing && emit('select', block.id)">
      <img v-if="block.image" class="folio-scene" alt="" :src="image(block.image)" :fetchpriority="index === 0 ? 'high' : 'auto'" />
      <div class="folio-copy" :class="{ 'folio-long': block.title.length > 16 || block.body.length > 32 || block.body.includes('\n') }">
        <component :is="index ? 'h2' : 'h1'" class="folio-heading">{{ block.title }}</component>
        <p v-if="block.body" class="folio-description">{{ block.body }}</p>
        <a v-if="block.link && isSafeLink(block.link)" class="folio-contact-link" :href="block.link"
          @click="editing && $event.preventDefault()">{{ block.link.replace(/^mailto:/i, '') }} <span aria-hidden="true">&#8599;</span></a>
      </div>
      <div v-if="block.kind === 'works'" class="folio-grid">
        <figure v-for="item in block.items" :key="item.id" class="folio-entry">
          <img v-if="item.image" class="folio-photo" :src="image(item.image)" :alt="item.title" loading="lazy" />
          <figcaption class="folio-caption"><strong class="folio-work-name">{{ item.title }}</strong>{{ item.caption }}</figcaption>
        </figure>
      </div>
      <a v-if="block.kind === 'hero' && visible[index+1] && !editing" class="folio-next"
        :aria-label="visible[index+1].title" :href="'#' + visible[index+1].id"
        @click.prevent="emit('jump', visible[index+1].id)">&#8595;</a>
    </section>
  </article>
</template>

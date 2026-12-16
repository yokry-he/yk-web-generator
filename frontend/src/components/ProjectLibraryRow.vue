<script setup lang="ts">
import { useId } from 'vue'
import IconCode from '@arco-design/web-vue/es/icon/icon-code'
import IconLayout from '@arco-design/web-vue/es/icon/icon-layout'
import IconRight from '@arco-design/web-vue/es/icon/icon-right'

defineProps<{name:string; subtitle:string; field:string; date:string; dateLabel:string; action:string; href:string; source?:boolean; draft?:boolean; selected?:boolean}>()
defineEmits<{open:[event:MouseEvent]}>()
const id = useId()
</script>

<template>
  <article class="studio-project-row" :data-selected="selected || undefined">
    <a class="library-entry" :href="href" :aria-label="action + ' · ' + name"
      :aria-current="selected ? 'true' : undefined" :aria-describedby="`${id}-sub ${id}-field ${id}-date`"
      @click.left.exact.prevent="$emit('open', $event)">
      <span class="library-mark" :class="{'library-mark--code':source}" aria-hidden="true">
        <component :is="source ? IconCode : IconLayout" class="library-icon" />
      </span>
      <div class="library-identity"><h3 class="library-entry-title">{{ name }}</h3><p :id="`${id}-sub`" class="library-entry-subtitle">{{ subtitle }}</p></div>
      <span :id="`${id}-field`" class="library-field" :class="{'library-field--version':!source && !draft}">{{ field }}</span>
      <time :id="`${id}-date`" class="library-date" :datetime="date">{{ dateLabel }}</time>
      <span class="library-entry-action" aria-hidden="true"><span class="library-entry-verb">{{ action }}</span><IconRight class="library-icon" /></span>
    </a>
  </article>
</template>

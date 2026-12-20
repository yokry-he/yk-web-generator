<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { NModal, NButton, NInput, NSpin } from 'naive-ui'
import IconFolder from '@arco-design/web-vue/es/icon/icon-folder'
import IconSearch from '@arco-design/web-vue/es/icon/icon-search'
import IconPlus from '@arco-design/web-vue/es/icon/icon-plus'
import { listDrafts } from '../drafts'
import { label } from './ui'

const props = defineProps<{ owner: string; id: string; busy: boolean }>()
const emit = defineEmits<{ close: []; create: [title: string]; open: [id: string] }>()
const drafts = ref<Awaited<ReturnType<typeof listDrafts>>>([])
const loading = ref(true)
const failed = ref(false)
const name = ref('')
const query = ref('')
const matches = computed(() => drafts.value.filter(d => d.title.toLowerCase().includes(query.value.trim().toLowerCase())))
onMounted(async () => {
  try { drafts.value = await listDrafts(props.owner) }
  catch { failed.value = true }
  finally { loading.value = false }
})
</script>

<template>
  <NModal :show="true" preset="card" :title="label('projects')" class="v2-projects" :style="{ width: 'min(460px, 94vw)' }"
    :mask-closable="!busy" :closable="!busy" :close-on-esc="!busy" @update:show="emit('close')">
    <div class="v2-field">
      <form class="v2-inline" @submit.prevent="name.trim() && !busy && emit('create', name.trim())">
        <NInput v-model:value="name" :input-props="{ 'aria-label': label('new') }" :maxlength="60" :placeholder="label('new')" />
        <NButton type="primary" attr-type="submit" :disabled="!name.trim()" :loading="busy">
          <template #icon><IconPlus class="v2-icon" /></template>{{ label('create') }}
        </NButton>
      </form>
      <h3 class="v2-heading v2-recent">{{ label('recent') }}</h3>
      <NInput v-model:value="query" :input-props="{ 'aria-label': label('search') }" :placeholder="label('search')" clearable>
        <template #prefix><IconSearch class="v2-icon" /></template>
      </NInput>
      <NSpin v-if="loading" />
      <p v-else-if="failed" class="v2-error">{{ label('offline') }}</p>
      <p v-else-if="!matches.length" class="v2-empty">{{ label('empty') }}</p>
      <div v-else class="v2-recents">
        <NButton v-for="draft in matches" :key="draft.id" class="v2-section" quaternary
          :aria-current="draft.id === id ? 'true' : undefined" @click="emit('open', draft.id)">
          <template #icon><IconFolder class="v2-icon" /></template>
          <span class="v2-truncate">{{ draft.title || label('untitled') }}</span>
        </NButton>
      </div>
    </div>
  </NModal>
</template>

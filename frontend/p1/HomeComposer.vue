<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NButton, useDialog } from 'naive-ui'
import { IconPlus, IconApps, IconFile, IconRobot } from '@arco-design/web-vue/es/icon'
import { canEdit, draft, session, localConflict, saving } from './studio'
import { briefAccept, goalLimit, newDraft, readBrief } from './creation/draft'
import { IconButton, PromptComposer } from './ui'

const { t } = useI18n()
const router = useRouter()
const dialog = useDialog()
const prompt = ref('')
const picker = ref<HTMLInputElement>()
const error = ref(false)
const loading = ref(false)
const disabled = computed(() => !canEdit.value || localConflict.value || saving.value)

async function importText() {
  const file = picker.value?.files?.[0]
  if (!file || !picker.value) return
  picker.value.value = ''
  error.value = false
  loading.value = true
  try {
    const text = [prompt.value.trim(), await readBrief(file)].filter(Boolean).join('\n')
    if (text.length > goalLimit) throw new Error('briefError')
    prompt.value = text
  } catch {
    error.value = true
  } finally {
    loading.value = false
  }
}
function begin(goal: string, blank = false) {
  if (disabled.value || loading.value) return
  const space = session.value.space
  const previous = draft.value
  const start = () => {
    if (disabled.value || session.value.space !== space || draft.value !== previous) return
    const title = Array.from(goal.split('\n')[0]).slice(0, 22).join('')
    session.value.drafts[space] = newDraft(blank ? 'blank' : 'describe', title, goal)
    void router.push('/create')
  }
  if (previous && !goal && !blank) return void router.push('/create')
  if (!previous) return start()
  dialog.warning({
    title: t('startNew'),
    content: t('promptReplace'),
    positiveText: t('startNew'),
    negativeText: t('cancel'),
    onPositiveClick: start,
  })
}
</script>
<template>
  <section class="studio-intro" aria-labelledby="creation-title">
    <h1 id="creation-title" class="intro-title">{{ $t('heroTitle') }}</h1>
    <PromptComposer
      v-model="prompt"
      class="intro-input"
      :loading="loading"
      :disabled="disabled"
      :placeholder="$t('promptPlaceholder')"
      :max-length="goalLimit"
      :submit-label="$t(draft && !prompt.trim() ? 'continue' : 'create')"
      @submit="begin"
    >
      <template #tools>
        <input ref="picker" type="file" hidden :accept="briefAccept" @change="importText" />
        <IconButton
          :label="$t('addBrief')"
          class="brief-open"
          :disabled="disabled || loading"
          @click="picker?.click()"
          ><IconPlus
        /></IconButton>
        <span class="intro-mode"><IconRobot />{{ $t('aiCreate') }}</span>
      </template>
    </PromptComposer>
    <p v-if="error" class="brief-error" role="alert">{{ $t('briefError') }}</p>
    <div class="intro-shortcuts">
      <NButton quaternary @click="router.push('/resources')">
        <template #icon><IconApps /></template>{{ $t('fromTemplate') }}
      </NButton>
      <span class="intro-separator" />
      <NButton quaternary :disabled="disabled || loading" @click="begin('', true)">
        <template #icon><IconFile /></template>{{ $t('blank') }}
      </NButton>
    </div>
  </section>
</template>
<style scoped>
.studio-intro {
  position: relative;
  isolation: isolate;
  display: grid;
  justify-items: center;
  margin-inline: calc(-1 * var(--page-inset));
  padding: clamp(4px, 1vw, 18px) var(--page-inset) 0;
  margin-bottom: 1.65rem;
  gap: 1.35rem;
}
:root[data-visual-style='vibrant'] .studio-intro::before {
  content: '';
  z-index: -1;
  position: absolute;
  inset: -22px 0 0;
  pointer-events: none;
  background: var(--primary);
  /* 把白底素材按亮度反向遮罩，换肤时沿用同一张丝带。 */
  mask-image: linear-gradient(black, black), url('./assets/hero-wave.webp');
  mask-size: 100% 100%;
  mask-mode: alpha, luminance;
  mask-composite: subtract;
}
.intro-title {
  font-size: clamp(2.15rem, 3.35cqw, 3.65rem);
  line-height: 1.22;
  font-weight: 720;
  letter-spacing: -0.035em;
  text-align: center;
  text-wrap: balance;
}
.intro-input {
  width: min(100%, 64rem);
  min-width: 0;
}
.intro-shortcuts,
.intro-mode {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}
.intro-mode {
  white-space: nowrap;
  font-size: 1.025rem;
  font-weight: 550;
  padding-left: 1rem;
  border-left: 1px solid var(--line);
}
.intro-shortcuts {
  flex-wrap: wrap;
  row-gap: 0;
}
.intro-separator {
  height: 16px;
  width: 1px;
  background: var(--line);
}
.brief-error {
  margin: 0;
  color: var(--error-color, #ba3624);
}
.brief-open.n-button {
  border: 1px solid var(--line);
}
@container workspace (max-width: 520px) {
  .studio-intro {
    gap: 1rem;
    margin-block: 10px 16px;
  }
  .intro-mode {
    padding-left: 6px;
    gap: 4px;
    font-size: 0.95rem;
  }
  .intro-shortcuts {
    gap: 1px;
  }
  .intro-title {
    font-size: clamp(1.7rem, 7cqw, 2.15rem);
  }
}
</style>

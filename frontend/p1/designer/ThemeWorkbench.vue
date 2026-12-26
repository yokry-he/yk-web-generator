<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import {
  NAlert, NButton, NDrawer, NDrawerContent, NInputNumber, NRadioButton, NRadioGroup,
  NSelect, NSlider, NSwitch, useMessage,
} from 'naive-ui'
import { IconCheck, IconMoon, IconRefresh, IconSun } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import InspectorColor from './InspectorColor.vue'
import ProposalPreview from './ProposalPreview.vue'
import type { DesignDoc, Device } from './model'
import { useAssets } from './assets'
import { deviceForWidth } from './responsive'
import { initialTheme, planProjectTheme } from './projectTheme'
import { palettes, resolvePalette } from './workbenchPalette'
import { defaults, type Presentation } from './presentation'
import PresentationControls from './PresentationControls.vue'
import ProjectNavigation from './ProjectNavigation.vue'
import TranslationEditor from './TranslationEditor.vue'
import { fontOptions } from './inspector'
import { fonts } from './richText'

const props = defineProps<{
  doc: DesignDoc
  pageId: string
  device?: Device
  assets?: Record<string, string>
  creating?: boolean
  submit: (plan: ReturnType<typeof planProjectTheme>) => Promise<boolean>
}>()
const emit = defineEmits<{ close: [] }>()
const message = useMessage()
const builtins = props.assets ? undefined : useAssets()
const initialDevice = deviceForWidth(window.innerWidth, props.doc.breakpoints)
const compact = useMediaQuery('(max-width: 820px)')
const show = ref(true)
const saving = ref(false)
const page = ref(props.pageId)
const activePage = computed(() => props.doc.pages.find((p) => p.id === page.value) ?? props.doc.pages[0])
const pages = computed(() => props.doc.pages.map((p) => ({ value: p.id, label: p.name })))
const settings = ref(initialTheme(props.doc))
const tab = ref('主题')
const panel = ref<HTMLElement>()
const presentation = ref<Presentation>({ ...(props.doc.presentation ?? defaults) })
const replay = ref(0)
const useColors = ref(!!props.creating)
const hasTheme = computed(() => props.doc.styleTokens?.some((token) => token.id === 'yk-theme-bg'))
watch(settings, () => { useColors.value = true }, { deep: true, flush: 'sync' })
watch(tab, () => { if (panel.value) panel.value.scrollTop = 0 })
function change(patch: Partial<Presentation>) {
  presentation.value = { ...presentation.value, ...patch }
  for (const key of ['brandText', 'footerText', 'groups', 'translations'] as const) {
    if (presentation.value[key] === undefined) delete presentation.value[key]
  }
  if ('motion' in patch || 'easing' in patch) replay.value++
}
const groups = [...new Set(palettes.map((item) => item.group))]
const selected = computed(() => palettes.find((item) => item.id === settings.value.id)!)
const group = ref(selected.value.group)
const choices = palettes.map((item) => ({ ...item, tones: resolvePalette(item.id, item.dark) }))
const filtered = computed(() => choices.filter((item) => item.group === group.value))
const controls = [
  { key: 'radius', name: '控件圆角', min: 0, max: 24 },
  { key: 'fontSize', name: '正文字号', min: 12, max: 20 },
  { key: 'gap', name: '模块间距', min: 0, max: 40 },
] as const
const density = [
  { title: '紧凑', gap: 10, fontSize: 14, radius: 4 },
  { title: '标准', gap: 16, fontSize: 16, radius: 6 },
  { title: '舒展', gap: 24, fontSize: 18, radius: 8 },
]
const scale = computed(() => density.find((d) => controls.every(({ key }) => d[key] === settings.value[key])))
function choose(item: typeof palettes[number]) {
  settings.value = { ...settings.value, id: item.id, dark: item.dark, accent: item.accent }
}
function reset() {
  settings.value = initialTheme(props.doc)
  group.value = selected.value.group
  presentation.value = { ...(props.doc.presentation ?? defaults) }
  useColors.value = !!props.creating
}
const result = computed(() => {
  try {
    return { plan: planProjectTheme(props.doc, useColors.value ? settings.value : undefined, presentation.value) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : '主题预览失败' }
  }
})
const plan = computed(() => result.value.plan)
const primary = computed(() => plan.value?.edit.tokens.find((token) => token.id === 'yk-theme-primary')?.value)
async function apply() {
  const preview = plan.value
  if (saving.value || !preview || (!props.creating && preview.draft === props.doc)) return
  saving.value = true
  try {
    if (await props.submit(preview)) show.value = false
  } catch {
    message.error('项目主题未能保存，请检查项目状态后重试')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <NDrawer v-model:show="show" :width="compact ? '100%' : '94%'" placement="right"
    :mask-closable="!saving" :close-on-esc="!saving" @after-leave="emit('close')">
    <NDrawerContent title="项目主题" :closable="!saving" :body-content-style="{ padding: '0', height: '100%' }">
      <div class="theme-workbench" data-canvas-key-scope>
        <ProposalPreview mode="theme" :original="doc" :draft="plan?.draft ?? doc" :device="device ?? initialDevice"
          :page-id="page" :ids="[]" :assets="assets ?? builtins ?? {}" :replay="replay">
          <template #pages>
            <NSelect v-model:value="page" class="theme-pages" size="small" aria-label="预览页面" :options="pages" />
          </template>
        </ProposalPreview>
        <section ref="panel" class="theme-settings" aria-label="主题设置" :inert="saving">
          <div class="theme-line theme-mode">
            <NRadioGroup v-model:value="tab" aria-label="项目外观分类" size="small">
              <NRadioButton v-for="name in ['主题','布局','动效','语言']" :key="name" :value="name">{{ name }}</NRadioButton>
            </NRadioGroup>
            <Tool label="重置本次调整" @click="reset"><IconRefresh /></Tool>
          </div>
          <template v-if="tab !== '主题'">
            <PresentationControls :tab="tab" :value="presentation" @change="change" @replay="replay++" />
            <ProjectNavigation v-if="tab === '布局'" :pages="doc.pages" :value="presentation" @change="change" />
            <TranslationEditor v-if="tab === '语言'" :page="activePage" :value="presentation" @change="change" />
          </template>
          <template v-else>
          <div class="theme-line">
            <strong class="theme-title">主题预设 <small class="theme-muted">{{ palettes.length }}</small></strong>
            <NSwitch v-model:value="useColors" aria-label="应用主题配色与样式" title="应用主题配色与样式" />
          </div>
          <NRadioGroup v-model:value="group" size="small" aria-label="主题分类">
            <NRadioButton v-for="name in groups" :key="name" :value="name">{{ name }}</NRadioButton>
          </NRadioGroup>
          <div class="theme-choices">
            <NButton v-for="item in filtered" :key="item.id" class="theme-choice"
              :type="useColors && selected.id === item.id ? 'primary' : 'default'" secondary
              :aria-pressed="useColors && selected.id === item.id" @click="choose(item)">
              <span class="theme-option">
                <span class="theme-sample" :style="{ background: item.tones.bg, color: item.tones.text }" aria-hidden="true">
                  <span class="theme-letters">Aa</span>
                  <span class="theme-chip" :style="{ background: item.tones.primary, color: item.tones.on }">
                    <IconCheck v-if="useColors && selected.id === item.id" />
                  </span>
                </span>
                {{ item.name }}
              </span>
            </NButton>
          </div>
          <div class="theme-line theme-divider">
            <strong class="theme-title">{{ useColors || hasTheme ? selected.name : '原有配色' }}</strong>
            <NRadioGroup :value="settings.dark ? 'dark' : 'light'" size="small" aria-label="配色模式"
              @update:value="settings.dark = $event === 'dark'">
              <NRadioButton value="light"><IconSun /> 浅色</NRadioButton>
              <NRadioButton value="dark"><IconMoon /> 深色</NRadioButton>
            </NRadioGroup>
          </div>
          <div class="theme-control">
            品牌色
            <div class="theme-color">
              <InspectorColor label="品牌色" placeholder="默认" :value="settings.accent"
                @change="settings.accent = $event || selected.accent" />
            </div>
          </div>
          <div v-if="typeof primary === 'string'" class="theme-control">
            控件主色
            <span class="theme-result"><span class="theme-chip" :style="{ backgroundColor: primary }" />{{ primary }}</span>
          </div>
          <div class="theme-line theme-divider">
            <strong class="theme-title">排版与间距</strong>
            <NRadioGroup :value="scale?.title ?? null" size="small" aria-label="界面密度"
              @update:value="(title) => {
                const preset = density.find((d) => d.title === title)
                if (preset) for (const { key } of controls) settings[key] = preset[key]
              }">
              <NRadioButton v-for="item in density" :key="item.title" :value="item.title">{{ item.title }}</NRadioButton>
            </NRadioGroup>
          </div>
          <div class="theme-line">
            <span class="theme-font" :style="{ fontFamily: settings.fontFamily && fonts[settings.fontFamily] }">山野 Aa 12</span>
            <NSelect v-model:value="settings.fontFamily" style="width: 52%" aria-label="项目字体"
              placeholder="保留原字体" :options="fontOptions" />
          </div>
          <div v-for="item in controls" :key="item.key" class="theme-control">
            {{ item.name }}
            <NSlider v-model:value="settings[item.key]" :min="item.min" :max="item.max" :aria-label="item.name" />
            <NInputNumber size="small" :show-button="false" :value="settings[item.key]" :min="item.min"
              :max="item.max" :precision="0" :input-props="{ 'aria-label': item.name }"
              @update:value="settings[item.key] = $event ?? settings[item.key]">
              <template #suffix>px</template>
            </NInputNumber>
          </div>
          </template>
          <NAlert v-if="result.error" type="warning" role="alert">{{ result.error }}</NAlert>
          <div v-else-if="plan" class="theme-summary" role="status">
            <template v-if="plan.draft === doc">{{ creating ? '使用蓝图原有设置' : '当前项目已使用此配置' }}</template>
            <template v-else>
              全部 {{ doc.pages.length }} 个页面 · {{ useColors ? plan.count + ' 个图层更新' : '保留项目原有配色' }}
              <template v-if="plan.protectedCount"> · {{ plan.protectedCount }} 个图层保留</template>
              <div v-if="plan.rebound">将替换 {{ plan.rebound }} 处样式绑定，原令牌保留。</div>
            </template>
          </div>
        </section>
      </div>
      <template #footer>
        <div class="theme-actions">
          <NButton :disabled="saving" @click="show = false">取消</NButton>
          <NButton type="primary" :disabled="!plan || (!creating && plan.draft === doc)" :loading="saving" @click="apply">
            <template #icon><IconCheck /></template>{{ creating ? '应用并创建项目' : '应用到项目' }}
          </NButton>
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>

<style scoped>
.theme-workbench {
  height: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(360px, 30%, 460px);
  grid-template-rows: minmax(0, 1fr);
  color: var(--body);
  background: var(--subtle);
}
.theme-preview { padding: 18px 22px; }
.theme-pages { flex: 1; min-width: 0; max-width: 320px; }
.theme-settings {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 20px;
  gap: 16px;
  background: var(--surface);
  border-left: 1px solid var(--line);
}
.theme-line, .theme-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  justify-content: space-between;
}
.theme-title { color: var(--ink); font-size: 15px; }
.theme-mode { position: sticky; top: -1px; background: var(--surface); z-index: 3; padding-block: 4px; }
.theme-settings > .theme-mode { flex-shrink: 0; }
.theme-font { font-size: 18px; color: var(--ink); }
.theme-muted { color: var(--muted); font-weight: 400; }
.theme-choices {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.theme-choice {
  height: 82px;
  padding: 0;
  font-size: 13px;
}
.theme-choice[aria-pressed='true'] { box-shadow: inset 0 0 0 2px var(--accent); }
.theme-option { display: grid; justify-items: center; gap: 9px; }
.theme-sample {
  display: flex;
  width: 78px;
  height: 39px;
  border-radius: 5px;
  box-shadow: inset 0 0 0 1px rgb(120 130 150 / 20%);
  align-items: center;
  justify-content: space-evenly;
}
.theme-letters { font-size: 17px; font-weight: 600; }
.theme-chip {
  width: 21px;
  height: 21px;
  display: grid;
  place-items: center;
  border-radius: 5px;
}
.theme-divider { padding-top: 18px; border-top: 1px solid var(--line); }
.theme-control {
  display: grid;
  align-items: center;
  gap: 12px;
  grid-template-columns: 68px minmax(0, 1fr) 78px;
  font-size: 13px;
}
.theme-color { grid-column: 2 / -1; min-width: 0; }
.theme-result {
  grid-column: 2 / -1;
  display: flex;
  align-items: center;
  gap: 10px;
  padding-left: 4px;
  font-variant-numeric: tabular-nums;
}
.theme-summary {
  font-size: 13px;
  line-height: 1.7;
  color: var(--muted);
  border-top: 1px solid var(--line);
  padding-top: 14px;
}
@media (max-width: 820px) {
  .theme-workbench {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: clamp(206px, 40%, 400px) minmax(0, 1fr);
    min-height: 420px;
  }
  .theme-preview { padding: 10px 14px; gap: 6px; }
  .theme-settings { border: 0; border-top: 1px solid var(--line); padding: 12px 14px; gap: 12px; }
}
</style>

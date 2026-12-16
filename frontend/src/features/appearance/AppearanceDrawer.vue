<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import IconClose from '@arco-design/web-vue/es/icon/icon-close'
import { NButton, NConfigProvider, NDrawer, NDrawerContent, NRadio, NRadioButton, NRadioGroup } from 'naive-ui'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import AppearanceThumbnail from './AppearanceThumbnail.vue'
import { workbenchTheme } from './naiveTheme'
import { appearanceOptions, type Appearance } from './useAppearance'

const props = defineProps<{ show: boolean; value: Appearance }>()
const emit = defineEmits<{ update: [partial: Partial<Appearance>]; cancel: []; apply: []; reset: [] }>()
const { t } = useI18n({ useScope: 'global' })
const id = useId()
const narrow = useMediaQuery('(max-width: 600px)')
const illustratedGroups = ['style', 'layout'] as const
const theme = computed(() => workbenchTheme(props.value.style, props.value.density))
const selectionTokens = computed(() => ({
  '--appearance-accent': theme.value.common?.primaryColor,
  '--appearance-border': theme.value.common?.dividerColor,
  '--appearance-selected': theme.value.common?.pressedColor,
}))
const drawerTheme = {
  headerPadding: '18px 20px', bodyPadding: '22px 20px', footerPadding: '12px 20px max(12px, env(safe-area-inset-bottom))',
  titleFontSize: '17px', titleFontWeight: '600',
}
</script>

<template>
  <NConfigProvider
    abstract preflight-style-disabled :theme-overrides="theme"
    :namespace="show && !narrow ? 'appearance-preview-scrim' : undefined"
  >
    <NDrawer
      :show="show" :width="narrow ? '100%' : 380" placement="right" :aria-label="t('appearance.title')"
      :theme-overrides="drawerTheme" :show-mask="narrow ? true : 'transparent'" @update:show="!$event && emit('cancel')"
    >
      <NDrawerContent>
        <template #header>
          <div class="appearance-heading">
            <span>{{ t('appearance.title') }}</span>
            <NButton quaternary circle :aria-label="t('appearance.close')" :title="t('appearance.close')" @click="emit('cancel')">
              <template #icon><IconClose aria-hidden="true" /></template>
            </NButton>
          </div>
        </template>
        <div class="appearance-groups" :style="selectionTokens">
          <section v-for="field in illustratedGroups" :key="field">
            <h2 :id="`${id}-${field}`" class="appearance-label">{{ t(`appearance.${field}`) }}</h2>
            <NRadioGroup
              class="appearance-grid" :class="`appearance-grid--${field}`" role="radiogroup" :aria-labelledby="`${id}-${field}`" :name="`${id}-${field}`"
              :value="value[field]" @update:value="emit('update', { [field]: $event })"
            >
              <NRadio
                v-for="option in appearanceOptions[field]" :key="option" :value="option" size="small"
                class="appearance-choice" :class="[`appearance-choice--${field}`, { 'appearance-choice--selected': value[field] === option }]"
              >
                <AppearanceThumbnail :option="option" :current-style="value.style" class="appearance-choice-thumb" />
                <span class="appearance-choice-name">
                  {{ t(`appearance.${field}.${option}`) }}
                </span>
              </NRadio>
            </NRadioGroup>
          </section>
          <section>
            <h2 :id="`${id}-density`" class="appearance-label">{{ t('appearance.density') }}</h2>
            <NRadioGroup
              role="radiogroup" :aria-labelledby="`${id}-density`" :name="`${id}-density`"
              :value="value.density" @update:value="emit('update', { density: $event })"
            >
              <NRadioButton v-for="option in appearanceOptions.density" :key="option" :value="option">
                {{ t(`appearance.density.${option}`) }}
              </NRadioButton>
            </NRadioGroup>
          </section>
        </div>
        <template #footer>
          <div class="appearance-actions">
            <NButton quaternary class="appearance-reset" @click="emit('reset')">{{ t('appearance.reset') }}</NButton>
            <NButton @click="emit('cancel')">{{ t('appearance.cancel') }}</NButton>
            <NButton type="primary" @click="emit('apply')">{{ t('appearance.apply') }}</NButton>
          </div>
        </template>
      </NDrawerContent>
    </NDrawer>
  </NConfigProvider>
</template>

<style scoped>
/* namespace 跟随浮层传送到 body；透明的原生遮罩仍负责拦截点击和约束焦点。 */
:global(.appearance-preview-scrim) { background-color: rgb(0 0 0 / 10%); }
.appearance-heading, .appearance-actions { display: flex; align-items: center; gap: 8px; width: 100%; }
.appearance-heading { justify-content: space-between; }
.appearance-groups {
  display: grid;
  gap: 22px;
}
.appearance-label { margin: 0 0 10px; font-size: 14px; font-weight: 600; line-height: 1.5; }
.appearance-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; }
.appearance-grid--style { grid-template-columns: minmax(0, 1fr); }
.appearance-choice {
  position: relative;
  display: flex;
  align-items: center;
  box-sizing: border-box;
  min-width: 0;
  margin: 0;
  border: 1px solid var(--appearance-border);
  border-radius: 6px;
}
.appearance-choice--style { min-height: 75px; padding: 7px 10px 7px 128px; }
.appearance-choice--layout { min-height: 94px; padding: 59px 6px 7px; }
.appearance-choice-thumb { position: absolute; }
.appearance-choice--style .appearance-choice-thumb { inset: 4px auto 4px 4px; width: 112px; }
.appearance-choice--layout .appearance-choice-thumb { inset: 4px 4px auto; height: 48px; }
.appearance-choice-name { white-space: normal; overflow-wrap: anywhere; line-height: 1.4; }
.appearance-choice:hover { border-color: var(--appearance-accent); }
.appearance-choice--selected {
  border-color: var(--appearance-accent);
  background: var(--appearance-selected);
  box-shadow: inset 0 0 0 1px var(--appearance-accent);
}
.appearance-choice:focus-within { outline: 2px solid var(--appearance-accent); outline-offset: 2px; }
.appearance-actions { justify-content: flex-end; flex-wrap: wrap; }
.appearance-reset { margin-inline-end: auto; }
@media (max-width: 350px) {
  .appearance-grid--layout { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>

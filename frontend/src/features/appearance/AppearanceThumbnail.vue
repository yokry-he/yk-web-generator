<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { workbenchTheme } from './naiveTheme'
import type { Appearance } from './useAppearance'

const props = defineProps<{ option: Appearance['style'] | Appearance['layout']; currentStyle: Appearance['style'] }>()
const { t } = useI18n({ useScope: 'global' })
const projects = ['site', 'portfolio', 'shop'] as const
const layout = computed(() => ['sidebar', 'top', 'rail'].includes(props.option))
const tokens = computed(() => {
  const option = props.option
  const style = option === 'paper' || option === 'mint' || option === 'precision' ? option : props.currentStyle
  const p = workbenchTheme(style, 'comfortable').common!
  return {
    '--thumb-canvas': p.bodyColor, '--thumb-paper': p.cardColor, '--thumb-ink': p.textColor1,
    '--thumb-rule': p.dividerColor, '--thumb-accent': p.primaryColor, '--thumb-head': p.tableHeaderColor,
    '--thumb-selected': p.pressedColor, '--thumb-status': p.successColor,
    '--thumb-nav': { paper: '#fcfcfd', mint: '#e0f1e9', precision: '#252d39' }[style],
    '--thumb-link': style === 'precision' ? '#c0cbd8' : p.textColor3,
  }
})
</script>

<template>
  <div aria-hidden="true" class="appearance-thumb" :class="`appearance-thumb--${option}`" :style="tokens">
    <div v-if="!layout" class="appearance-project-list">
      <strong class="appearance-project-title">{{ t('appearance.preview.projects') }}</strong>
      <div v-for="item in projects" :key="item" class="appearance-project-row">
        <span class="appearance-project-mark" />
        <span class="appearance-project-name">{{ t(`appearance.preview.${item}`) }}</span>
        <span class="appearance-project-status" />
      </div>
    </div>
    <div v-else class="appearance-wireframe">
      <span class="appearance-wire-nav">
        <i v-for="n in 3" :key="n" class="appearance-wire-link" />
      </span>
      <span class="appearance-wire-body">
        <i class="appearance-wire-title" />
        <i v-for="n in 3" :key="n" class="appearance-wire-row" />
      </span>
    </div>
  </div>
</template>

<style scoped>
.appearance-thumb {
  box-sizing: border-box;
  padding: 4px;
  overflow: hidden;
  border-radius: 3px;
  color: var(--thumb-ink);
  background: var(--thumb-canvas);
}
.appearance-project-list {
  position: relative;
  display: grid;
  grid-template-rows: 13px repeat(3, minmax(0, 1fr));
  height: 100%;
  box-sizing: border-box;
  padding-inline-start: 10px;
  border: 1px solid var(--thumb-rule);
  background: var(--thumb-paper);
}
.appearance-project-list::before {
  content: '';
  position: absolute;
  inset: 0 auto 0 0;
  width: 8px;
  background: var(--thumb-nav);
  border-inline-end: 1px solid var(--thumb-rule);
}
.appearance-project-title {
  padding-inline: 3px;
  background-color: var(--thumb-head);
  color: var(--thumb-accent);
  font: 700 9px/13px system-ui, sans-serif;
}
.appearance-thumb--precision .appearance-project-title { font-family: ui-monospace, monospace; }
.appearance-project-row {
  display: grid;
  grid-template-columns: 4px minmax(0, 1fr) 8px;
  align-items: center;
  gap: 4px;
  padding-inline: 3px;
  border-bottom: 1px solid var(--thumb-rule);
  background: var(--thumb-paper);
  font: 500 8px/1.3 system-ui, sans-serif;
}
.appearance-thumb--mint .appearance-project-row { border-radius: 4px; }
.appearance-thumb--precision .appearance-project-row { border: 1px solid var(--thumb-rule); font-family: ui-monospace, monospace; }
.appearance-project-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.appearance-project-mark { width: 4px; height: 4px; background: var(--thumb-accent); }
.appearance-project-status { height: 3px; border-radius: 2px; background: var(--thumb-status); }
.appearance-project-row:first-of-type { background: var(--thumb-selected); }
.appearance-wireframe {
  display: grid;
  grid-template-columns: 28% 1fr;
  height: 100%;
  overflow: hidden;
  box-sizing: border-box;
  border: 1px solid var(--thumb-rule);
  border-radius: 3px;
  background: var(--thumb-paper);
}
.appearance-wire-nav { display: flex; flex-direction: column; align-items: stretch; gap: 4px; padding: 5px 3px; background: var(--thumb-nav); border: 1px solid var(--thumb-rule); }
.appearance-wire-link { height: 3px; background: var(--thumb-link); }
.appearance-wire-body { display: grid; grid-template-rows: 3px repeat(3, minmax(0, 1fr)); gap: 2px; padding: 3px 4px; }
.appearance-wire-title { width: 55%; background: var(--thumb-accent); }
.appearance-wire-row { border-bottom: 1px solid var(--thumb-rule); background: var(--thumb-head); }
.appearance-thumb--rail .appearance-wireframe { grid-template-columns: 11px 1fr; }
.appearance-thumb--rail .appearance-wire-link { height: 5px; }
.appearance-thumb--top .appearance-wireframe { grid-template: 12px 1fr / 1fr; }
.appearance-thumb--top .appearance-wire-nav { flex-direction: row; align-items: center; padding: 0 4px; }
.appearance-thumb--top .appearance-wire-link { width: 12%; }
</style>

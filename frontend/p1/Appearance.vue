<script setup lang="ts">
import { NButton, NDrawer, NDrawerContent, NRadioGroup, NRadioButton } from 'naive-ui'
import { IconCheck } from '@arco-design/web-vue/es/icon'
import { defaults, palettes, pending, session } from './studio'
const layouts = ['sidebar', 'rail', 'top'] as const
function apply() {
  if (pending.value) session.value.look = { ...pending.value }
  pending.value = null
}
</script>
<template>
  <NDrawer
    :show="!!pending"
    width="min(390px, 100vw)"
    placement="right"
    :mask-style="{ background: 'rgba(15,23,42,.13)' }"
    @update:show="pending = null"
  >
    <NDrawerContent :title="$t('look')" closable>
      <div v-if="pending" class="form-stack">
        <div>
          <h3 class="form-heading">{{ $t('nav') }}</h3>
          <div class="layout-options">
            <NButton
              v-for="layout in layouts"
              :key="layout"
              class="layout-choice"
              :aria-pressed="pending.layout === layout"
              :type="pending.layout === layout ? 'primary' : 'default'"
              ghost
              @click="pending.layout = layout"
            >
              <span class="layout-label">
                <span aria-hidden="true" class="wire" :class="'wire-' + layout"><span class="wire-body" /></span>
                {{ $t(layout) }}
              </span>
            </NButton>
          </div>
        </div>
        <div>
          <h3 class="form-heading">{{ $t('style') }}</h3>
          <div class="palette-options">
            <NButton
              v-for="(color, key) in palettes"
              :key="key"
              class="palette-choice"
              :aria-pressed="pending.style === key"
              :type="pending.style === key ? 'primary' : 'default'"
              ghost
              @click="pending.style = key"
            >
              <span class="palette-dot" :style="{ background: color }"
                ><IconCheck v-if="pending.style === key"
              /></span>
              {{ $t(key) }}
            </NButton>
          </div>
        </div>
        <div>
          <h3 class="form-heading">{{ $t('density') }}</h3>
          <NRadioGroup v-model:value="pending.density" :aria-label="$t('density')">
            <NRadioButton v-for="s in ['comfortable', 'compact']" :key="s" :value="s">{{ $t(s) }}</NRadioButton>
          </NRadioGroup>
        </div>
        <div>
          <h3 class="form-heading">{{ $t('motion') }}</h3>
          <NRadioGroup v-model:value="pending.motion" :aria-label="$t('motion')">
            <NRadioButton v-for="s in ['auto', 'reduce']" :key="s" :value="s">{{ $t(s) }}</NRadioButton>
          </NRadioGroup>
        </div>
      </div>
      <template #footer>
        <div class="drawer-actions">
          <NButton quaternary @click="pending = { ...defaults }">{{ $t('reset') }}</NButton>
          <span class="spacer" />
          <NButton @click="pending = null">{{ $t('cancel') }}</NButton>
          <NButton type="primary" @click="apply">{{ $t('apply') }}</NButton>
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>

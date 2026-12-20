<script setup lang="ts">
import { NDynamicTags, NInput, NButton } from 'naive-ui'
import { IconPlus } from '@arco-design/web-vue/es/icon'
import type { Project } from './studio'
const plan = defineModel<Project>({ required: true })
const fields = ['pages', 'roles', 'data'] as const
function tags(values: unknown[]) {
  return [...new Set(values.map((s) => String(s).trim()).filter(Boolean))]
}
</script>
<template>
  <label class="field"
    >{{ $t('goal') }}
    <NInput
      v-model:value="plan.goal"
      type="textarea"
      :autosize="{ minRows: 2, maxRows: 5 }"
      maxlength="600"
      :placeholder="$t('exampleGoal')"
    />
  </label>
  <div v-for="field in fields" :key="field" class="field">
    {{ $t(field) }}
    <NDynamicTags
      :max="field === 'pages' ? 40 : undefined"
      :value="plan[field]"
      :input-props="{ maxlength: 16, placeholder: $t('addTag') }"
      @update:value="plan[field] = tags($event)"
    >
      <template #trigger="{ activate }">
        <NButton size="small" dashed :aria-label="$t('add') + $t(field)" @click="activate()">
          <template #icon><IconPlus /></template>{{ $t('add') }}
        </NButton>
      </template>
    </NDynamicTags>
    <span v-if="field === 'pages' && !plan.pages.length" class="error" role="alert">{{ $t('needPage') }}</span>
  </div>
  <label class="field"
    >{{ $t('rules') }}
    <NInput
      v-model:value="plan.rules"
      type="textarea"
      :autosize="{ minRows: 2, maxRows: 6 }"
      maxlength="600"
      :placeholder="$t('emptyField')"
    />
  </label>
</template>

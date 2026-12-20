<script setup lang="ts">
import { NButton, NInput, NPopconfirm } from 'naive-ui'
import IconArrowUp from '@arco-design/web-vue/es/icon/icon-arrow-up'
import IconArrowDown from '@arco-design/web-vue/es/icon/icon-arrow-down'
import IconDelete from '@arco-design/web-vue/es/icon/icon-delete'
import IconAlignLeft from '@arco-design/web-vue/es/icon/icon-align-left'
import IconAlignCenter from '@arco-design/web-vue/es/icon/icon-align-center'
import IconPlus from '@arco-design/web-vue/es/icon/icon-plus'
import { createWork, type Block, type Work } from '../model'
import { icons, label } from './ui'
import Picture from './Picture.vue'
import ToolButton from './ToolButton.vue'

const props = defineProps<{ block: Block; index: number; count: number; invalidLink?: string }>()
const emit = defineEmits<{ patch: [fields: Partial<Block>, key?: string]; link: [value: string]; move: [by: number]; remove: [] }>()
function changeWork(id: string, fields: Partial<Work>) {
  emit('patch', { items: props.block.items.map(item => item.id === id ? { ...item, ...fields } : item) },
    fields.image ? undefined : id + ':' + Object.keys(fields)[0])
}
</script>

<template>
  <section class="v2-inspector" :aria-label="label(block.kind)">
    <div class="v2-row v2-inspector-head">
      <h2 class="v2-heading v2-inline"><component :is="icons[block.kind]" class="v2-icon" />{{ label(block.kind) }}</h2>
      <div class="v2-tools">
        <ToolButton :name="label('up')" :disabled="index <= 0" @click="emit('move', -1)"><IconArrowUp class="v2-icon" /></ToolButton>
        <ToolButton :name="label('down')" :disabled="index >= count - 1" @click="emit('move', 1)"><IconArrowDown class="v2-icon" /></ToolButton>
        <NPopconfirm :positive-text="label('remove')" :negative-text="label('cancel')" @positive-click="emit('remove')">
          <template #trigger><NButton class="v2-tool" quaternary :aria-label="label('remove')" :title="label('remove')"><IconDelete class="v2-icon" /></NButton></template>
          {{ label('deleteBlock') }}
        </NPopconfirm>
      </div>
    </div>
    <div class="v2-group v2-fields">
      <div class="v2-field">
        <label for="block-title">{{ label('title') }}</label>
        <NInput :input-props="{ id: 'block-title' }" :value="block.title" :maxlength="100" :placeholder="label('title')"
          :status="block.title.trim() ? undefined : 'error'" @update:value="emit('patch', { title: $event }, 'title')" />
      </div>
      <div class="v2-field">
        <label for="block-body">{{ label(block.kind === 'hero' ? 'subtitle' : 'body') }}</label>
        <NInput type="textarea" :input-props="{ id: 'block-body' }" :value="block.body" :maxlength="1200" placeholder=""
          :autosize="{ minRows: 3, maxRows: 8 }" @update:value="emit('patch', { body: $event }, 'body')" />
      </div>
      <div v-if="block.kind === 'hero'" class="v2-field">
        {{ label('cover') }}
        <Picture :image="block.image" @change="emit('patch', { image: $event })" />
      </div>
      <div v-if="block.kind === 'contact'" class="v2-field">
        <label for="block-link">{{ label('link') }}</label>
        <NInput :input-props="{ id: 'block-link', 'aria-invalid': !!invalidLink }" :value="invalidLink ?? block.link" :maxlength="300"
          placeholder="mailto:hello@example.com" :status="invalidLink ? 'error' : undefined" @update:value="emit('link', $event)" />
        <span v-if="invalidLink" role="alert" class="v2-error">{{ label('badLink') }}</span>
      </div>
    </div>
    <div class="v2-group">
      <div class="v2-row">
        <span class="v2-heading">{{ label('align') }}</span>
        <div class="v2-segment">
          <ToolButton v-for="(icon, align) in { left: IconAlignLeft, center: IconAlignCenter }" :key="align"
            :active="block.align === align" :name="label(align)" @click="block.align !== align && emit('patch', { align })">
            <component :is="icon" class="v2-icon" />
          </ToolButton>
        </div>
      </div>
    </div>
    <div v-if="block.kind === 'works'" class="v2-group">
      <div class="v2-row">
        <h3 class="v2-heading">{{ label('gallery') }}</h3>
        <NButton size="small" secondary type="primary" :disabled="block.items.length >= 12"
          @click="emit('patch', { items: [...block.items, createWork()] })">
          <template #icon><IconPlus class="v2-icon" /></template>{{ label('addWork') }}
        </NButton>
      </div>
      <div v-for="(item, i) in block.items" :key="item.id" class="v2-work">
        <div class="v2-row">
          <label :for="'work-' + item.id">{{ label('workTitle') }} {{ i + 1 }}</label>
          <NPopconfirm :positive-text="label('remove')" :negative-text="label('cancel')"
            @positive-click="emit('patch', { items: block.items.filter(entry => entry.id !== item.id) })">
            <template #trigger>
              <NButton class="v2-tool" quaternary :aria-label="label('remove') + ' ' + item.title" :title="label('remove')"><IconDelete class="v2-icon" /></NButton>
            </template>
            {{ label('deleteWork') }}
          </NPopconfirm>
        </div>
        <NInput :value="item.title" :input-props="{ id: 'work-' + item.id }" :maxlength="100" :placeholder="label('workTitle')"
          :status="item.title.trim() ? undefined : 'error'" @update:value="changeWork(item.id, { title: $event })" />
        <NInput :value="item.caption" :input-props="{ 'aria-label': label('caption') + ' ' + (i + 1) }"
          :maxlength="100" :placeholder="label('caption')" @update:value="changeWork(item.id, { caption: $event })" />
        <Picture :image="item.image" @change="changeWork(item.id, { image: $event })" />
      </div>
    </div>
  </section>
</template>

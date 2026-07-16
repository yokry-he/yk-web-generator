<script setup lang="ts">
import { ref, toRaw } from 'vue'
import { NButton, NInput } from 'naive-ui'

import {
  assertPublicBuilderCommandShape,
  executeBuilderCommand,
  type PublicBuilderCommand,
} from '../core/commands'
import type { ComponentRegistry } from '../core/registry'
import type { BuilderDocument, BuilderPage } from '../core/types'

type PageCommand = Extract<
  PublicBuilderCommand,
  { type: 'AddPage' | 'UpdatePage' | 'MovePage' | 'RemovePage' }
>

const props = defineProps<{
  document: BuilderDocument
  registry: ComponentRegistry
  selectedPageId: string
  createPage: (sortOrder: number) => BuilderPage
}>()

const emit = defineEmits<{
  dispatch: [command: PageCommand]
  select: [pageId: string]
}>()

const errorMessage = ref('')

function validateAndDispatch(command: PageCommand): void {
  try {
    assertPublicBuilderCommandShape(command)
    executeBuilderCommand(props.document, toRaw(props.registry), command)
    errorMessage.value = ''
    emit('dispatch', command)
  } catch {
    errorMessage.value = '无法应用页面操作。请检查页面名称、路由和顺序。'
  }
}

function addPage(): void {
  try {
    const page = props.createPage(props.document.pages.length)
    validateAndDispatch({ type: 'AddPage', page })
  } catch {
    errorMessage.value = '无法应用页面操作。请检查页面名称、路由和顺序。'
  }
}

function updatePage(
  page: BuilderPage,
  field: 'title' | 'routePath',
  value: string,
): void {
  if (value === page[field]) return
  validateAndDispatch({
    type: 'UpdatePage',
    pageId: page.id,
    patch: { [field]: value },
  })
}

function removePage(page: BuilderPage): void {
  if (page.routePath === '/') return
  validateAndDispatch({ type: 'RemovePage', pageId: page.id })
}

function movePage(page: BuilderPage, index: number): void {
  if (index < 0 || index >= props.document.pages.length) return
  validateAndDispatch({ type: 'MovePage', pageId: page.id, index })
}

function handlePageKeydown(event: KeyboardEvent, page: BuilderPage): void {
  if (event.target !== event.currentTarget) return
  const currentIndex = props.document.pages.findIndex(
    (candidate) => candidate.id === page.id,
  )
  if (currentIndex < 0) return
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    movePage(page, currentIndex - 1)
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    movePage(page, currentIndex + 1)
  }
}
</script>

<template>
  <section class="builder-pages" aria-labelledby="builder-pages-title">
    <div class="builder-pages__header">
      <h2 id="builder-pages-title" class="builder-pages__title">页面</h2>
      <NButton size="small" type="primary" @click="addPage">添加页面</NButton>
    </div>

    <p class="builder-pages__hint">聚焦页面后使用上下方向键调整顺序。</p>
    <p v-if="errorMessage" class="builder-pages__error" role="alert">
      {{ errorMessage }}
    </p>

    <div v-if="document.pages.length === 0" class="builder-pages__empty" role="status">
      暂无页面
    </div>
    <ol v-else class="builder-pages__list">
      <li
        v-for="page in document.pages"
        :key="page.id"
        class="builder-pages__item"
        :class="{ 'builder-pages__item--selected': selectedPageId === page.id }"
        :data-page-id="page.id"
        tabindex="0"
        @focus="emit('select', page.id)"
        @keydown="handlePageKeydown($event, page)"
      >
        <NInput
          size="small"
          :value="page.title"
          :input-props="{ 'aria-label': `页面名称 ${page.title}` }"
          @change="updatePage(page, 'title', $event)"
        />
        <NInput
          class="builder-pages__route-input"
          size="small"
          :value="page.routePath"
          :disabled="page.routePath === '/'"
          :input-props="{ 'aria-label': `页面路由 ${page.title}` }"
          @change="updatePage(page, 'routePath', $event)"
        />
        <NButton
          size="small"
          secondary
          type="error"
          :disabled="page.routePath === '/'"
          :aria-label="`删除页面 ${page.title}`"
          @click="removePage(page)"
        >
          删除
        </NButton>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.builder-pages {
  min-width: 0;
  color: var(--builder-panel-text, #29313d);
}

.builder-pages__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.builder-pages__title {
  margin: 0;
  font-size: 1rem;
}

.builder-pages__hint {
  margin: 0.5rem 0;
  color: var(--builder-muted-text, #5c6675);
  font-size: 0.75rem;
}

.builder-pages__error {
  margin: 0.5rem 0;
  color: var(--builder-error-text, #8f2630);
  font-size: 0.8125rem;
}

.builder-pages__empty {
  padding: 1rem 0;
  color: var(--builder-muted-text, #5c6675);
}

.builder-pages__list {
  display: grid;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.builder-pages__item {
  display: grid;
  grid-template-columns: minmax(7rem, 1fr) minmax(6rem, 0.8fr) auto;
  gap: 0.5rem;
  align-items: center;
  padding: 0.5rem;
  border: 1px solid var(--builder-muted-border, #c6ccd5);
  border-radius: 0.5rem;
  outline: none;
}

.builder-pages__item--selected {
  border-color: var(--builder-selection, #246bfd);
}

.builder-pages__item:focus-visible {
  box-shadow: 0 0 0 2px var(--builder-focus, #246bfd);
}

@media (max-width: 48rem) {
  .builder-pages__item {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .builder-pages__route-input {
    grid-column: 1 / -1;
    grid-row: 2;
  }
}
</style>

<script setup lang="ts">
import { ref, toRaw } from 'vue'
import { NButton, NInput } from 'naive-ui'

import {
  assertPublicBuilderCommandShape,
  executeBuilderCommand,
  type PublicBuilderCommand,
} from '../core/commands'
import { builderT } from '../builderI18n'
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
  createPage: (sortOrder: number, mode: 'blank' | 'copy') => BuilderPage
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
    errorMessage.value = builderT('builder.pages.actionError')
  }
}

function addPage(mode: 'blank' | 'copy'): void {
  try {
    const page = props.createPage(props.document.pages.length, mode)
    validateAndDispatch({ type: 'AddPage', page })
  } catch {
    errorMessage.value = builderT('builder.pages.actionError')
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
      <h2 id="builder-pages-title" class="builder-pages__title">{{ builderT('builder.panels.pages') }}</h2>
    </div>
    <div class="builder-pages__actions">
      <NButton data-add-blank-page size="small" type="primary" @click="addPage('blank')">{{ builderT('builder.pages.blank') }}</NButton>
      <NButton size="small" @click="addPage('copy')">{{ builderT('builder.pages.copy') }}</NButton>
    </div>

    <p class="builder-pages__hint">{{ builderT('builder.pages.keyboardHint') }}</p>
    <p v-if="errorMessage" class="builder-pages__error" role="alert">
      {{ errorMessage }}
    </p>

    <div v-if="document.pages.length === 0" class="builder-pages__empty" role="status">
      {{ builderT('builder.pages.empty') }}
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
          :input-props="{ 'aria-label': builderT('builder.pages.name', { page: page.title }) }"
          @change="updatePage(page, 'title', $event)"
        />
        <NInput
          class="builder-pages__route-input"
          size="small"
          :value="page.routePath"
          :disabled="page.routePath === '/'"
          :input-props="{ 'aria-label': builderT('builder.pages.route', { page: page.title }) }"
          @change="updatePage(page, 'routePath', $event)"
        />
        <NButton
          size="small"
          secondary
          type="error"
          :disabled="page.routePath === '/'"
          :aria-label="builderT('builder.pages.delete', { page: page.title })"
          @click="removePage(page)"
        >
          {{ builderT('builder.layers.menu.remove') }}
        </NButton>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.builder-pages {
  container-type: inline-size;
  min-width: 0;
  color: var(--builder-panel-text, #29313d);
}

.builder-pages__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.builder-pages__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-block: 0.5rem;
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

@container (max-width: 21rem) {
  .builder-pages__item {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .builder-pages__route-input {
    grid-column: 1 / -1;
    grid-row: 2;
  }
}
</style>

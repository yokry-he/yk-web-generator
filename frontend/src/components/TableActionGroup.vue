<script setup lang="ts">
import { computed } from "vue";
import { NButton, NPopconfirm, NPopover } from "naive-ui";

export interface TableActionItem {
  key: string;
  label: string;
  type?: "default" | "primary" | "info" | "success" | "warning" | "error";
  disabled?: boolean;
  confirm?: string;
}

const props = withDefaults(
  defineProps<{
    actions: TableActionItem[];
    visibleCount?: number;
    negativeText?: string;
  }>(),
  {
    visibleCount: 2,
    negativeText: "Cancel",
  }
);

const emit = defineEmits<{
  action: [key: string];
}>();

const visibleActions = computed(() =>
  props.actions.slice(0, props.visibleCount)
);
const moreActions = computed(() => props.actions.slice(props.visibleCount));
const enabledMoreActions = computed(() =>
  moreActions.value.filter((action) => !action.disabled)
);
const shouldShowMore = computed(() => enabledMoreActions.value.length > 0);

function triggerAction(action: TableActionItem) {
  if (action.disabled) return;
  emit("action", action.key);
}
</script>

<template>
  <div class="table-action-group">
    <NButton
      v-for="action in visibleActions"
      :key="action.key"
      size="small"
      secondary
      :type="action.type"
      :disabled="action.disabled"
      @click="triggerAction(action)"
    >
      {{ action.label }}
    </NButton>

    <NPopover
      v-if="shouldShowMore"
      trigger="click"
      placement="bottom-end"
      :show-arrow="false"
    >
      <template #trigger>
        <NButton size="small" secondary class="table-action-group__more"
          >...</NButton
        >
      </template>
      <div class="table-action-group__menu">
        <div
          v-for="action in moreActions"
          :key="action.key"
          class="table-action-group__action"
        >
          <NPopconfirm
            v-if="action.confirm"
            :positive-text="action.label"
            :negative-text="negativeText"
            :disabled="action.disabled"
            @positive-click="triggerAction(action)"
          >
            <template #trigger>
              <NButton
                size="small"
                text
                :type="action.type"
                :disabled="action.disabled"
              >
                {{ action.label }}
              </NButton>
            </template>
            {{ action.confirm }}
          </NPopconfirm>
          <NButton
            v-else
            size="small"
            text
            :type="action.type"
            :disabled="action.disabled"
            @click="triggerAction(action)"
          >
            {{ action.label }}
          </NButton>
        </div>
      </div>
    </NPopover>
  </div>
</template>

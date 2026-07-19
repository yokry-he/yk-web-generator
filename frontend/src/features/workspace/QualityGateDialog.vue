<script setup lang="ts">
import { computed } from "vue";
import { NButton, NCard, NModal, NSpace, NTag } from "naive-ui";
import { useWorkspaceContext } from "./workspaceContext";

const {
  confirmQualityGateRetry,
  dismissQualityGate,
  isLoading,
  lc,
  pendingQualityGate,
  t,
} = useWorkspaceContext();

const show = computed(() => pendingQualityGate.value !== null);

function checkLabel(check: { id?: string; label?: string }) {
  return check.id ? lc(`quality.${check.id}.label`, check.label ?? check.id) : (check.label ?? "");
}

function checkStatusLabel(status: string | undefined) {
  return lc(`qualityStatus.${status ?? "fail"}`, status ?? "fail");
}
</script>

<template>
  <NModal
    :show="show"
    :auto-focus="true"
    :trap-focus="true"
    :mask-closable="false"
    :close-on-esc="true"
    @update:show="(value: boolean) => { if (!value) dismissQualityGate() }"
  >
    <NCard
      class="quality-gate-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quality-gate-dialog-title"
      :closable="true"
      @close="dismissQualityGate"
    >
      <template #header>
        <span id="quality-gate-dialog-title">{{ t("qualityGate.title") }}</span>
      </template>

      <p class="quality-gate-dialog__description">{{ t("qualityGate.description") }}</p>

      <ul v-if="pendingQualityGate?.checks.length" class="quality-gate-dialog__checks">
        <li
          v-for="(check, index) in pendingQualityGate.checks"
          :key="check.id ?? index"
          class="quality-gate-dialog__check"
        >
          <NTag size="small" round :type="check.status === 'fail' ? 'error' : 'warning'">
            {{ checkStatusLabel(check.status) }}
          </NTag>
          <strong>{{ checkLabel(check) }}</strong>
          <span v-if="check.detail" class="quality-gate-dialog__check-detail">{{ check.detail }}</span>
        </li>
      </ul>

      <NSpace class="quality-gate-dialog__actions" justify="end" wrap>
        <NButton attr-type="button" :disabled="isLoading" @click="dismissQualityGate">
          {{ t("qualityGate.cancel") }}
        </NButton>
        <NButton
          attr-type="button"
          type="warning"
          :loading="isLoading"
          :disabled="isLoading"
          @click="confirmQualityGateRetry"
        >
          {{ t("qualityGate.confirm") }}
        </NButton>
      </NSpace>
    </NCard>
  </NModal>
</template>

<style scoped>
.quality-gate-dialog {
  max-width: 520px;
}

.quality-gate-dialog__description {
  margin: 0 0 12px;
  color: var(--naive-text-color-2, #555);
}

.quality-gate-dialog__checks {
  margin: 0 0 16px;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 320px;
  overflow: auto;
}

.quality-gate-dialog__check {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.quality-gate-dialog__check-detail {
  color: var(--naive-text-color-3, #888);
  font-size: 12px;
}

.quality-gate-dialog__actions {
  margin-top: 8px;
}
</style>

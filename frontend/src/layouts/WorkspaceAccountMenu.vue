<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import { NButton, NPopover } from "naive-ui";
import IconUser from "@arco-design/web-vue/es/icon/icon-user";
import IconExport from "@arco-design/web-vue/es/icon/icon-export";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";

const { platformSession, isSigningOut, logoutPlatform, route, t } = useWorkspaceContext();
const displayName = computed(() => platformSession.value?.user.displayName.trim() || platformSession.value?.user.id);
const open = ref(false);
const trigger = ref<InstanceType<typeof NButton> | null>(null);
const detailsId = useId();

function closeOnEscape(event: KeyboardEvent) {
  if (!open.value) return;
  event.stopPropagation();
  open.value = false;
  trigger.value?.$el.focus({ preventScroll: true });
}

function onFocusOut(event: FocusEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) open.value = false;
}

watch(() => route.fullPath, () => { open.value = false; });
</script>

<template>
  <div v-if="platformSession" class="workbench-account" @keydown.esc="closeOnEscape" @focusout="onFocusOut">
    <NPopover v-model:show="open" trigger="click" placement="bottom-end" :to="false" :animated="false" :show-arrow="false">
      <template #trigger>
        <NButton ref="trigger" quaternary class="account-launcher"
          :aria-label="`${t('studio.account')} · ${displayName}`" :aria-expanded="open"
          :aria-controls="open ? detailsId : undefined">
          <IconUser class="account-icon" aria-hidden="true" />
          <span class="account-name">{{ displayName }}</span>
        </NButton>
      </template>
      <section :id="detailsId" class="account-details" :aria-label="t('studio.account')">
        <strong>{{ displayName }}</strong>
        <span class="account-role">{{ t("currentRole") }} · {{ platformSession.role.name }}</span>
        <NButton class="account-logout" secondary :loading="isSigningOut" :disabled="isSigningOut" @click="logoutPlatform">
          <template #icon><IconExport aria-hidden="true" /></template>
          {{ t("logout") }}
        </NButton>
      </section>
    </NPopover>
  </div>
</template>

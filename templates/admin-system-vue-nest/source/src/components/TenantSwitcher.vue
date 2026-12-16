<script setup lang="ts">
import { computed, h, ref } from "vue";
import type { DropdownOption } from "naive-ui";
import { NButton, NDropdown } from "naive-ui";
import { switchTenant } from "../services/adminApiService";
import {
  getStoredAuthSession,
  setAuthSession,
} from "../services/authSession";
import type { AuthPayload, AuthUser } from "../types/admin";
import { switchTenantSession } from "./tenantSwitcherState";

const props = withDefaults(
  defineProps<{
    user: AuthUser | null;
    compact?: boolean;
  }>(),
  {
    compact: false,
  }
);

const emit = defineEmits<{
  switched: [payload: AuthPayload];
}>();

const switching = ref(false);
const errorMessage = ref("");

const activeTenant = computed(() => props.user?.activeTenant ?? null);
const availableTenants = computed(() => props.user?.availableTenants ?? []);
const canSwitchTenant = computed(() => availableTenants.value.length > 1);
const triggerLabel = computed(() =>
  activeTenant.value?.name || "当前租户"
);
const triggerMeta = computed(() =>
  activeTenant.value?.planCode ? activeTenant.value.planCode.toUpperCase() : "未绑定"
);
const tenantOptions = computed<DropdownOption[]>(() =>
  availableTenants.value.map((tenant) => {
    const label = `${tenant.name} · ${tenant.planCode.toUpperCase()}`;
    return {
      key: tenant.id,
      label: () => h("span", { "data-testid": `tenant-option-${tenant.id}` }, label),
      disabled: tenant.id === activeTenant.value?.id,
    };
  })
);

async function handleTenantSelect(key: string | number) {
  const tenantId = String(key);
  const currentSession = getStoredAuthSession();
  if (!currentSession || switching.value || tenantId === activeTenant.value?.id) return;

  switching.value = true;
  errorMessage.value = "";
  const result = await switchTenantSession(currentSession, tenantId, switchTenant);
  switching.value = false;

  if (result.error) {
    errorMessage.value = result.error;
    return;
  }

  setAuthSession(result.session);
  emit("switched", result.session);
}
</script>

<template>
  <div
    class="tenant-switcher"
    :class="{ 'tenant-switcher--compact': compact }"
  >
    <NDropdown
      trigger="click"
      :options="tenantOptions"
      :disabled="switching || !canSwitchTenant"
      @select="handleTenantSelect"
    >
      <NButton
        class="tenant-switcher__trigger"
        data-testid="tenant-switcher-trigger"
        secondary
        :loading="switching"
        :disabled="!activeTenant"
      >
        <span class="tenant-switcher__content">
          <span class="tenant-switcher__name">{{ triggerLabel }}</span>
          <span class="tenant-switcher__meta">{{ triggerMeta }}</span>
        </span>
      </NButton>
    </NDropdown>
    <p v-if="errorMessage" class="tenant-switcher__error">
      {{ errorMessage }}
    </p>
  </div>
</template>

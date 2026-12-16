<script setup lang="ts">
import type { OrderStatus } from "../types/admin";

const props = defineProps<{
  status: OrderStatus;
}>();

const statusMeta: Record<OrderStatus, { label: string; tone: string }> = {
  completed: { label: "已完成", tone: "success" },
  review: { label: "待审核", tone: "warning" },
  processing: { label: "处理中", tone: "info" },
};
</script>

<template>
  <span class="status-pill" :data-tone="statusMeta[props.status].tone">
    {{ statusMeta[props.status].label }}
  </span>
</template>

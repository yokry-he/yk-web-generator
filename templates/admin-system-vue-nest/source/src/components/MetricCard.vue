<script setup lang="ts">
import MetricChart from "./MetricChart.vue";
import type { MetricCard } from "../types/admin";

defineProps<{
  metric: MetricCard;
}>();
</script>

<template>
  <article class="metric-card" :data-tone="metric.tone">
    <div class="metric-card__copy">
      <span>{{ metric.label }}</span>
      <strong>{{ metric.value }}</strong>
      <small>{{ metric.delta }}</small>
    </div>
    <MetricChart
      :type="metric.chartType"
      :tone="metric.tone"
      :value="metric.chartValue"
      :series="metric.series"
    />
  </article>
</template>

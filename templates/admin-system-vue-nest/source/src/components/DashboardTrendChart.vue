<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { BarSeriesOption, LineSeriesOption } from "echarts/charts";
import type {
  GridComponentOption,
  TooltipComponentOption,
} from "echarts/components";
import type { ComposeOption, ECharts, SetOptionOpts } from "echarts/core";
import type { TrendPoint } from "../types/admin";

type TrendChartOption = ComposeOption<
  BarSeriesOption | GridComponentOption | LineSeriesOption | TooltipComponentOption
>;

const props = defineProps<{
  points: TrendPoint[];
}>();

const chartRef = ref<HTMLDivElement | null>(null);
let chart: ECharts | null = null;
let resizeObserver: ResizeObserver | null = null;
let chartModulesReady: Promise<typeof import("echarts/core")> | null = null;
let echartsCore: typeof import("echarts/core") | null = null;

function loadECharts() {
  if (echartsCore) return Promise.resolve(echartsCore);

  chartModulesReady ??= import("./metricChartRuntime").then((runtime) => {
    echartsCore = runtime.getMetricChartCore();
    return echartsCore;
  });

  return chartModulesReady;
}

const option = computed<TrendChartOption>(() => ({
  color: ["#42c88f", "#7bbcff", "#f2c765"],
  grid: { left: 42, right: 42, top: 18, bottom: 28 },
  tooltip: {
    trigger: "axis",
    backgroundColor: "rgba(255, 255, 255, 0.96)",
    borderColor: "#dbece5",
    borderWidth: 1,
    textStyle: { color: "#22312b", fontSize: 12 },
    valueFormatter: (value) => String(value),
  },
  xAxis: {
    type: "category",
    boundaryGap: true,
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: "#728880", fontSize: 11 },
    data: props.points.map((point) => point.label),
  },
  yAxis: [
    {
      type: "value",
      min: 0,
      axisLabel: { color: "#728880", fontSize: 11 },
      splitLine: { lineStyle: { color: "#edf4f0" } },
    },
    {
      type: "value",
      min: 0,
      max: 4,
      axisLabel: {
        color: "#b77712",
        fontSize: 11,
        formatter: "{value}%",
      },
      splitLine: { show: false },
    },
  ],
  series: [
    {
      name: "收入",
      type: "bar",
      barWidth: 14,
      data: props.points.map((point) => point.revenue),
      itemStyle: {
        borderRadius: [10, 10, 4, 4],
        color: "rgba(123, 188, 255, 0.42)",
      },
    },
    {
      name: "订单",
      type: "line",
      smooth: true,
      symbol: "circle",
      symbolSize: 7,
      lineStyle: { width: 3, color: "#42c88f" },
      itemStyle: { color: "#42c88f", borderColor: "#ffffff", borderWidth: 2 },
      areaStyle: { color: "rgba(66, 200, 143, 0.18)" },
      data: props.points.map((point) => point.orders),
    },
    {
      name: "异常率",
      type: "line",
      yAxisIndex: 1,
      smooth: true,
      symbol: "circle",
      symbolSize: 6,
      lineStyle: { width: 2, color: "#f2c765" },
      itemStyle: { color: "#f2c765", borderColor: "#ffffff", borderWidth: 2 },
      data: props.points.map((point) => point.exceptionRate),
    },
  ],
}));

async function renderChart() {
  if (!chartRef.value) return;
  const core = await loadECharts();
  if (!chartRef.value) return;

  if (!chart) {
    chart = core.init(chartRef.value, undefined, { renderer: "canvas" });
  }

  const setOptionOptions: SetOptionOpts = { notMerge: true, lazyUpdate: true };
  chart.setOption(option.value, setOptionOptions);
}

onMounted(async () => {
  await nextTick();
  await renderChart();

  if (chartRef.value) {
    resizeObserver = new ResizeObserver(() => chart?.resize());
    resizeObserver.observe(chartRef.value);
  }
});

watch(option, () => {
  void renderChart();
}, { deep: true });

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  chart?.dispose();
  chart = null;
});
</script>

<template>
  <div class="trend-chart-wrap">
    <div class="trend-legend" aria-label="业务趋势图例">
      <span data-tone="mint">订单趋势</span>
      <span data-tone="sky">收入规模</span>
      <span data-tone="butter">异常率</span>
    </div>
    <div ref="chartRef" class="trend-chart" aria-label="最近 7 天业务趋势图"></div>
  </div>
</template>

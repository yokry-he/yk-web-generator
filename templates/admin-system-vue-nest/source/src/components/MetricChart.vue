<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { ComposeOption, ECharts, SetOptionOpts } from "echarts/core";
import type {
  BarSeriesOption,
  GaugeSeriesOption,
  LineSeriesOption,
  PieSeriesOption,
} from "echarts/charts";
import type {
  GridComponentOption,
  GraphicComponentOption,
  TooltipComponentOption,
} from "echarts/components";

type MetricChartType = "area" | "donut" | "progress" | "gauge";
type MetricTone = "mint" | "sky" | "butter" | "rose";

type ChartOption = ComposeOption<
  | BarSeriesOption
  | GaugeSeriesOption
  | GridComponentOption
  | GraphicComponentOption
  | LineSeriesOption
  | PieSeriesOption
  | TooltipComponentOption
>;

const props = defineProps<{
  type: MetricChartType;
  tone: MetricTone;
  value?: number;
  series: number[];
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

const palette = computed(() => {
  const colors = {
    mint: {
      primary: "#42c88f",
      soft: "rgba(66, 200, 143, 0.16)",
      area: "rgba(66, 200, 143, 0.28)",
      text: "#15965f",
    },
    sky: {
      primary: "#7bbcff",
      soft: "rgba(123, 188, 255, 0.18)",
      area: "rgba(123, 188, 255, 0.28)",
      text: "#3f7bd9",
    },
    butter: {
      primary: "#f2c765",
      soft: "rgba(242, 199, 101, 0.2)",
      area: "rgba(242, 199, 101, 0.3)",
      text: "#b77712",
    },
    rose: {
      primary: "#f5a5bc",
      soft: "rgba(245, 165, 188, 0.18)",
      area: "rgba(245, 165, 188, 0.26)",
      text: "#bf4b6d",
    },
  };

  return colors[props.tone];
});

const option = computed<ChartOption>(() => {
  const color = palette.value;
  const value = props.value ?? props.series[0] ?? 0;
  const maxSeriesValue = Math.max(...props.series, value, 1);
  const areaMax = Math.ceil(maxSeriesValue * 1.16);

  if (props.type === "donut") {
    return {
      color: [color.primary, color.soft],
      series: [
        {
          type: "pie",
          radius: ["68%", "88%"],
          center: ["50%", "50%"],
          silent: true,
          label: { show: false },
          data: [
            { value, name: "当前" },
            { value: Math.max(0, 100 - value), name: "剩余" },
          ],
        },
      ],
      graphic: {
        type: "text",
        left: "center",
        top: "middle",
        style: {
          text: `${Math.round(value)}%`,
          fill: color.text,
          fontSize: 14,
          fontWeight: 800,
        },
      },
    };
  }

  if (props.type === "progress") {
    return {
      grid: { left: 4, right: 4, top: 8, bottom: 8, containLabel: false },
      xAxis: { show: false, max: Math.max(...props.series, 20) },
      yAxis: { show: false, type: "category", data: ["高", "中", "低"] },
      series: [
        {
          type: "bar",
          barWidth: 8,
          data: props.series,
          itemStyle: {
            borderRadius: 999,
            color: color.primary,
          },
          backgroundStyle: {
            color: color.soft,
            borderRadius: 999,
          },
          showBackground: true,
        },
      ],
    };
  }

  if (props.type === "gauge") {
    return {
      series: [
        {
          type: "gauge",
          startAngle: 210,
          endAngle: -30,
          min: 0,
          max: 100,
          radius: "98%",
          center: ["50%", "58%"],
          progress: {
            show: true,
            roundCap: true,
            width: 8,
            itemStyle: { color: color.primary },
          },
          axisLine: {
            roundCap: true,
            lineStyle: { width: 8, color: [[1, color.soft]] },
          },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: { show: false },
          pointer: { show: false },
          detail: {
            valueAnimation: false,
            offsetCenter: [0, "16%"],
            formatter: "{value}%",
            color: color.text,
            fontSize: 12,
            fontWeight: 800,
          },
          data: [{ value }],
        },
      ],
    };
  }

  return {
    grid: { left: 4, right: 4, top: 8, bottom: 8, containLabel: false },
    xAxis: {
      type: "category",
      show: false,
      boundaryGap: false,
      data: props.series.map((_, index) => String(index + 1)),
    },
    yAxis: { type: "value", show: false, min: 0, max: areaMax },
    series: [
      {
        type: "line",
        smooth: true,
        symbol: "none",
        lineStyle: { width: 3, color: color.primary },
        areaStyle: { color: color.area },
        data: props.series,
      },
    ],
  };
});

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
  <div
    ref="chartRef"
    class="metric-chart"
    :data-chart-type="type"
    aria-hidden="true"
  />
</template>

import * as echarts from "echarts/core";
import { install as installBarChart } from "echarts/lib/chart/bar/install.js";
import { install as installGaugeChart } from "echarts/lib/chart/gauge/install.js";
import { install as installLineChart } from "echarts/lib/chart/line/install.js";
import { install as installPieChart } from "echarts/lib/chart/pie/install.js";
import { install as installGridComponent } from "echarts/lib/component/grid/install.js";
import { install as installGraphicComponent } from "echarts/lib/component/graphic/install.js";
import { install as installTooltipComponent } from "echarts/lib/component/tooltip/install.js";
import { install as installCanvasRenderer } from "echarts/lib/renderer/installCanvasRenderer.js";

let registered = false;

export function getMetricChartCore() {
  if (!registered) {
    echarts.use([
      installBarChart,
      installGaugeChart,
      installGridComponent,
      installGraphicComponent,
      installLineChart,
      installPieChart,
      installTooltipComponent,
      installCanvasRenderer,
    ]);
    registered = true;
  }

  return echarts;
}

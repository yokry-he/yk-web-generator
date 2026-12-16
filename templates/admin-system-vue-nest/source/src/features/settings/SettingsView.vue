<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import {
  NAlert,
  NButton,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NSelect,
  NSpace,
  NSwitch,
  NTag,
  useMessage,
} from "naive-ui";
import MetricCard from "../../components/MetricCard.vue";
import { useAuthPermissions } from "../../composables/useAuthPermissions";
import { getSettings, resetSettings, saveSettings as saveSettingsRequest } from "../../services/adminApiService";
import type { AdminSettings, IntegrationStatus, MetricCard as MetricCardData } from "../../types/admin";

const message = useMessage();
const { can } = useAuthPermissions();
const settings = reactive<AdminSettings>({
  pageSize: 20,
  auditRetention: 180,
  notifyEmail: "ops@example.com",
  riskMode: "balanced",
  autoSync: true,
  requireReview: true,
});
const integrations = ref<IntegrationStatus[]>([]);
const loading = ref(true);
const error = ref("");
const canManageSettings = computed(() => can("设置"));

const defaultSettings = {
  pageSize: 20,
  auditRetention: 180,
  notifyEmail: "ops@example.com",
  riskMode: "balanced",
  autoSync: true,
  requireReview: true,
};

const riskModeOptions = [
  { label: "稳健模式", value: "balanced" },
  { label: "严格模式", value: "strict" },
  { label: "宽松模式", value: "relaxed" },
];

const integrationTagType = {
  success: "success",
  warning: "warning",
  info: "info",
} as const;

const settingsTopMetrics = computed<MetricCardData[]>(() => {
  const stableAutomationCount = settings.autoSync ? 10 : 0;
  const automationTotal = 12;
  const automationPercent = Math.round((stableAutomationCount / automationTotal) * 100);
  const availableIntegrations = integrations.value.filter((integration) =>
    ["success", "info"].includes(integration.tone)
  ).length;
  const integrationPercent = integrations.value.length
    ? Math.round((availableIntegrations / integrations.value.length) * 100)
    : 0;
  const reviewPercent = settings.requireReview ? 100 : 0;

  return [
    {
      key: "automation",
      label: "自动化任务",
      value: `${stableAutomationCount}/${automationTotal}`,
      delta: settings.autoSync ? "自动同步已启用" : "自动同步已暂停",
      tone: "mint",
      chartType: "donut",
      chartValue: automationPercent,
      series: [automationPercent, 100 - automationPercent],
    },
    {
      key: "audit-retention",
      label: "审计保留",
      value: `${settings.auditRetention} 天`,
      delta: "满足运营追踪",
      tone: "sky",
      chartType: "area",
      chartValue: settings.auditRetention,
      series: [30, 60, 90, 120, 150, settings.auditRetention, settings.auditRetention],
    },
    {
      key: "integration-health",
      label: "集成健康",
      value: `${availableIntegrations}/${integrations.value.length}`,
      delta: "可用集成占比",
      tone: "butter",
      chartType: "donut",
      chartValue: integrationPercent,
      series: [integrationPercent, 100 - integrationPercent],
    },
    {
      key: "risk-mode",
      label: "高风险复核",
      value: `${reviewPercent}%`,
      delta: `策略：${settings.riskMode === "strict" ? "严格" : settings.riskMode === "relaxed" ? "宽松" : "稳健"}`,
      tone: "rose",
      chartType: "gauge",
      chartValue: reviewPercent,
      series: [reviewPercent],
    },
  ];
});

function applySettingsPayload(payload: { settings: AdminSettings; integrations: IntegrationStatus[] }) {
  Object.assign(settings, payload.settings);
  integrations.value = payload.integrations;
}

async function loadSettings() {
  loading.value = true;
  error.value = "";
  try {
    applySettingsPayload(await getSettings());
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : "系统设置加载失败";
  } finally {
    loading.value = false;
  }
}

async function saveSettings() {
  if (!canManageSettings.value) {
    message.warning("当前账号没有保存系统设置权限");
    return;
  }

  try {
    applySettingsPayload(await saveSettingsRequest({ ...settings }));
    message.success("系统设置已保存，并写入审计记录");
  } catch (requestError) {
    message.error(requestError instanceof Error ? requestError.message : "系统设置保存失败");
  }
}

async function restoreDefaults() {
  if (!canManageSettings.value) {
    message.warning("当前账号没有恢复默认设置权限");
    return;
  }

  try {
    applySettingsPayload(await resetSettings());
    message.success("已恢复默认配置");
  } catch (requestError) {
    Object.assign(settings, defaultSettings);
    message.error(requestError instanceof Error ? requestError.message : "恢复默认失败");
  }
}

onMounted(loadSettings);
</script>

<template>
  <section class="page-stack">
    <NAlert v-if="error" type="error" :show-icon="false">
      {{ error }}
    </NAlert>

    <div class="metric-grid">
      <MetricCard
        v-for="metric in settingsTopMetrics"
        :key="metric.key"
        :metric="metric"
      />
    </div>

    <div class="settings-grid">
      <article class="panel-card">
        <header class="section-header">
          <div>
            <h2>系统偏好</h2>
            <p>用于展示表单、配置分组、开关和保存状态。</p>
          </div>
        </header>
        <NForm class="settings-form" :model="settings" label-placement="top">
          <div class="form-grid">
            <NFormItem label="默认每页数量">
              <NInputNumber
                v-model:value="settings.pageSize"
                :min="10"
                :max="100"
                :disabled="!canManageSettings"
              />
            </NFormItem>
            <NFormItem label="审计保留周期">
              <NInputNumber
                v-model:value="settings.auditRetention"
                :min="30"
                :max="365"
                :disabled="!canManageSettings"
              />
            </NFormItem>
            <NFormItem label="通知邮箱">
              <NInput v-model:value="settings.notifyEmail" :disabled="!canManageSettings" />
            </NFormItem>
            <NFormItem label="风控策略">
              <NSelect
                v-model:value="settings.riskMode"
                :options="riskModeOptions"
                :disabled="!canManageSettings"
              />
            </NFormItem>
          </div>

          <div class="setting-switches">
            <label>
              <span>
                <strong>自动同步业务数据</strong>
                <small>每 15 分钟同步订单、客户与健康分。</small>
              </span>
              <NSwitch
                v-model:value="settings.autoSync"
                :loading="loading"
                :disabled="!canManageSettings"
              />
            </label>
            <label>
              <span>
                <strong>高风险订单强制复核</strong>
                <small>超过阈值的订单进入主管审核队列。</small>
              </span>
              <NSwitch
                v-model:value="settings.requireReview"
                :loading="loading"
                :disabled="!canManageSettings"
              />
            </label>
          </div>

          <NSpace>
            <NButton
              type="primary"
              :loading="loading"
              :disabled="!canManageSettings"
              @click="saveSettings"
            >
              保存设置
            </NButton>
            <NButton secondary :disabled="loading || !canManageSettings" @click="restoreDefaults">
              恢复默认
            </NButton>
          </NSpace>
        </NForm>
      </article>

      <article class="panel-card">
        <header class="section-header">
          <h2>集成状态</h2>
        </header>
        <div class="integration-list">
          <div
            v-for="integration in integrations"
            :key="integration.name"
            class="integration-item"
          >
            <span>
              <strong>{{ integration.name }}</strong>
              <small>{{ integration.detail }}</small>
            </span>
            <NTag
              size="small"
              round
              :type="integrationTagType[integration.tone as keyof typeof integrationTagType]"
            >
              {{ integration.status }}
            </NTag>
          </div>
        </div>
      </article>
    </div>
  </section>
</template>

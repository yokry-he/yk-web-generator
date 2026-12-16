<script setup lang="ts">
import { watch } from "vue";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";

const {
  assetSchema,
  deploySelectedProject,
  deployTargets,
  deploymentLogs,
  deploymentMessage,
  deploymentRun,
  error,
  isDeploying,
  isMigrating,
  lc,
  migrationMessage,
  projectRecords,
  platformSession,
  refreshDeploymentLogs,
  route,
  runPrivateMigration,
  selectedDeployProjectId,
  selectedDeployTargetId,
  statusLabel,
  stopDeployment,
  t,
} = useWorkspaceContext();
watch([() => route.query.project, projectRecords], ([id, items]) => {
  if (typeof id === "string" && items.some(item => item.id === id)) selectedDeployProjectId.value = id;
}, { immediate: true });
</script>

<template>

<div class="management-view">
  <section
    class="panel management-panel"
    aria-labelledby="deployment-title"
  >
    <header class="studio-page-head"><div><h1 id="deployment-title">{{ t('studio.deploy') }}</h1><p>{{ t('studio.deployHint') }}</p></div></header>
    <div v-if="!projectRecords.length" class="studio-empty"><h3>{{ t('noProjects') }}</h3><RouterLink class="primary-action" to="/generator">{{ t('studio.toGenerator') }}</RouterLink></div>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <p v-if="deploymentMessage" class="status-note" role="status">
      {{ deploymentMessage }}
    </p>

    <div class="deploy-workbench">
      <div v-if="projectRecords.length" class="deploy-controls">
        <label class="field">
          <span>{{ t("deployProject") }}</span>
          <select v-model="selectedDeployProjectId">
            <option value="">{{ t("noneSelected") }}</option>
            <option
              v-for="project in projectRecords"
              :key="project.id"
              :value="project.id"
            >
              {{ project.name }} · {{ project.templateLabel }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>{{ t("deployTarget") }}</span>
          <select v-model="selectedDeployTargetId">
            <option
              v-for="target in deployTargets.filter(item => item.status === 'active')"
              :key="target.id"
              :value="target.id"
            >
              {{ target.name }} · {{ statusLabel(target.status) }}
            </option>
          </select>
        </label>
        <button
          class="primary-action"
          type="button"
          :disabled="isDeploying || !selectedDeployProjectId || !deployTargets.some(item => item.id === selectedDeployTargetId && item.status === 'active')"
          @click="deploySelectedProject"
        >
          {{ isDeploying ? t("generating") : t("runDeployment") }}
        </button>
      </div>

      <details v-if="deployTargets.length" class="studio-disclosure"><summary>{{ t('deployTarget') }}</summary>      <div class="asset-grid">
        <article
          v-for="target in deployTargets"
          :key="target.id"
          class="asset-card"
        >
          <header class="asset-card-header">
            <div>
              <p class="eyebrow">
                {{
                  lc(`deployTarget.${target.type}.label`, target.type)
                }}
              </p>
              <h3>{{ target.name }}</h3>
            </div>
            <span class="status-badge" :data-status="target.status">{{
              statusLabel(target.status)
            }}</span>
          </header>
          <p>{{ target.description }}</p>
          <div class="template-compat">
            <span>{{ t("host") }}</span>
            <strong>{{ target.host }}</strong>
          </div>
          <div class="chip-row">
            <code v-for="(value, key) in target.settings" :key="key"
              >{{ key }}={{ value }}</code
            >
          </div>
        </article>
      </div>

      </details>
      <section
        v-if="deploymentRun"
        class="result-section preview-session-panel"
        aria-labelledby="deployment-run-title"
      >
        <div class="section-heading compact">
          <div>
            <p class="eyebrow">{{ deploymentRun.id }}</p>
            <h3 id="deployment-run-title">
              {{ t("deploymentRun") }}
            </h3>
          </div>
          <div class="toolbar-actions">
            <span
              class="status-badge"
              :data-status="deploymentRun.status"
              >{{ statusLabel(deploymentRun.status) }}</span
            >
            <button
              v-if="deploymentRun.status === 'running'"
              class="secondary-action"
              type="button"
              @click="stopDeployment"
            >
              {{ t("stopDeployment") }}
            </button>
          </div>
        </div>
        <div class="stats-grid">
          <article>
            <span>{{ t("deploymentUrl") }}</span>
            <strong
              ><a
                :href="deploymentRun.url"
                target="_blank"
                rel="noreferrer"
                >{{ deploymentRun.url }}</a
              ></strong
            >
          </article>
          <article>
            <span>{{ t("deployTarget") }}</span>
            <strong>{{ deploymentRun.targetName }}</strong>
          </article>
          <article>
            <span>{{ t("previewRuntime") }}</span>
            <strong>{{ deploymentRun.runtime }}</strong>
          </article>
          <article>
            <span>{{ t("previewPort") }}</span>
            <strong>{{ deploymentRun.port }}</strong>
          </article>
          <article>
            <span>{{ t("previewPid") }}</span>
            <strong>{{ deploymentRun.pid }}</strong>
          </article>
          <article>
            <span>{{ t("files") }}</span>
            <strong>{{ deploymentRun.fileCount }}</strong>
          </article>
        </div>
        <div class="template-compat">
          <span>{{ t("previewCommand") }}</span>
          <strong>{{ deploymentRun.command.join(" ") }}</strong>
        </div>
        <div class="template-compat">
          <span>{{ t("artifactPath") }}</span>
          <strong>{{ deploymentRun.artifactPath }}</strong>
        </div>
        <iframe
          v-if="deploymentRun.status === 'running'"
          class="preview-frame"
          :src="deploymentRun.url"
          :title="t('deploymentRun')"
        />
        <div class="section-heading compact">
          <div>
            <p class="eyebrow">{{ t("jobLogs") }}</p>
            <h3>{{ t("deploymentLogs") }}</h3>
          </div>
          <button
            class="secondary-action"
            type="button"
            @click="refreshDeploymentLogs"
          >
            {{ t("refresh") }}
          </button>
        </div>
        <pre class="log-output">{{ deploymentLogs }}</pre>
      </section>
    </div>

    <details class="studio-disclosure"><summary>{{ t('studio.database') }}</summary>
      <div class="toolbar-actions">
        <span
          >{{ assetSchema?.engine ?? "mysql" }} · v{{
            assetSchema?.version ?? "001"
          }}</span
        >
        <button
          class="secondary-action"
          type="button"
          v-if="platformSession?.permissions.some(p => p.code === 'settings.manage')"
          :disabled="isMigrating"
          @click="runPrivateMigration"
        >
          {{ isMigrating ? t("generating") : t("runMigration") }}
        </button>
      </div>
    <p v-if="migrationMessage" class="status-note" role="status">
      {{ migrationMessage }}
    </p>
    <div class="stats-grid">
      <article>
        <span>{{ t("tableCount") }}</span>
        <strong>{{ assetSchema?.tables.length ?? 0 }}</strong>
      </article>
      <article>
        <span>{{ t("migrationPath") }}</span>
        <strong>{{ assetSchema?.migrationPath ?? "-" }}</strong>
      </article>
    </div>

    <div class="asset-grid">
      <article
        v-for="table in assetSchema?.tables ?? []"
        :key="table.name"
        class="asset-card"
      >
        <header class="asset-card-header">
          <div>
            <p class="eyebrow">{{ t("mysqlSchema") }}</p>
            <h3>{{ table.name }}</h3>
          </div>
          <span class="status-badge"
            >{{ table.columns.length }} {{ t("columns") }}</span
          >
        </header>
        <p>{{ table.purpose }}</p>
        <div class="chip-row">
          <code v-for="column in table.columns" :key="column">{{
            column
          }}</code>
        </div>
        <div class="template-compat">
          <span>{{ t("indexes") }}</span>
          <strong>{{
            table.indexes.length
              ? table.indexes.join(" / ")
              : t("noneSelected")
          }}</strong>
        </div>
      </article>
    </div>
    </details>
  </section>
</div>
</template>

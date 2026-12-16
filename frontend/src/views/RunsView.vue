<script setup lang="ts">
import { useWorkspaceContext } from "../features/workspace/workspaceContext";

const {
  formatRecordDate,
  generationRecords,
  modeLabel,
  refreshGenerationRecords,
  statusLabel,
  t,
} = useWorkspaceContext();
</script>

<template>

<div class="management-view">
  <section
    class="panel management-panel"
    aria-labelledby="runs-title"
  >
    <div class="panel-heading">
      <div>

        <h1 id="runs-title">{{ t("studio.activity") }}</h1>
      </div>
      <button
        class="secondary-action"
        type="button"
        @click="refreshGenerationRecords"
      >
        {{ t("refresh") }}
      </button>
    </div>

    <div
      v-if="generationRecords.length"
      class="records-table"
      role="table"
      :aria-label="t('generationRecords')"
    >
      <div class="records-row records-head" role="row">
        <span role="columnheader">{{ t("projectName") }}</span>
        <span role="columnheader">{{ t("projectType") }}</span>
        <span role="columnheader">{{ t("delivery") }}</span>
        <span role="columnheader">{{ t("files") }}</span>
        <span role="columnheader">{{ t("createdAt") }}</span>
        <span role="columnheader">{{ t("status") }}</span>
      </div>
      <div
        v-for="record in generationRecords"
        :key="record.id"
        class="records-row"
        role="row"
      >
        <strong role="cell"><RouterLink v-if="record.projectId" :to="{name:'projects',query:{type:'source',project:record.projectId}}">{{ record.name }}</RouterLink><template v-else>{{ record.name }}</template></strong>
        <span role="cell">{{ record.template }}</span>
        <span role="cell">{{ modeLabel(record.mode) }}</span>
        <span role="cell">{{ record.fileCount }}</span>
        <span role="cell">{{
          formatRecordDate(record.createdAt)
        }}</span>
        <span
          role="cell"
          class="status-badge"
          :data-status="record.status"
          >{{ statusLabel(record.status) }}</span
        >
      </div>
    </div>
    <div v-else class="empty-state compact-empty">

      <h3>{{ t("noGenerationRecords") }}</h3>
      <p>{{ t("noGenerationRecordsDescription") }}</p>
      <RouterLink to="/generator" class="primary-action">{{ t('studio.toGenerator') }}</RouterLink>
    </div>
  </section>
</div>
</template>

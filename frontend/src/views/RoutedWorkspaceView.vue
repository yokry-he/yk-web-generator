<script setup lang="ts">
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import DeploymentView from "./DeploymentView.vue";
import GeneratorView from "./GeneratorView.vue";
import PresetsView from "./PresetsView.vue";
import ProjectsView from "./ProjectsView.vue";
import RunsView from "./RunsView.vue";
import SettingsView from "./SettingsView.vue";
import TemplatesView from "./TemplatesView.vue";
import ThemesView from "./ThemesView.vue";

const { activeView } = useWorkspaceContext();
</script>

<template>
  <GeneratorView v-if="activeView === 'generator'" />
  <ProjectsView v-else-if="activeView === 'projects'" />
  <TemplatesView v-else-if="activeView === 'templates'" />
  <ThemesView v-else-if="activeView === 'themes'" />
  <PresetsView v-else-if="activeView === 'presets'" />
  <DeploymentView v-else-if="activeView === 'deployment'" />
  <RunsView v-else-if="activeView === 'runs'" />
  <SettingsView v-else />
</template>

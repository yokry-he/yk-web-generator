<script setup lang="ts">
import { computed, ref } from "vue";
import { NTag, useMessage } from "naive-ui";
import OrganizationNodeCreateDrawer from "../../components/OrganizationNodeCreateDrawer.vue";
import OrganizationTree from "../../components/OrganizationTree.vue";
import {
  createDepartment as createDepartmentRequest,
  createEmployee as createEmployeeRequest,
  createOrganization as createOrganizationRequest,
  updateDepartment as updateDepartmentRequest,
  updateEmployee as updateEmployeeRequest,
  updateOrganization as updateOrganizationRequest,
} from "../../services/adminApiService";
import type {
  OrganizationCreatableNodeType,
  OrganizationNodeMutationMode,
  OrganizationNodeMutationPayload,
  OrganizationTreeNode,
} from "../../types/admin";

const message = useMessage();
const selectedNode = ref<OrganizationTreeNode | null>(null);
const organizationTreeRef = ref<InstanceType<typeof OrganizationTree> | null>(null);
const nodeDrawerVisible = ref(false);
const nodeDrawerSubmitting = ref(false);
const nodeDrawerMode = ref<OrganizationNodeMutationMode>("create");
const drawerParentNode = ref<OrganizationTreeNode | null>(null);
const drawerTargetNode = ref<OrganizationTreeNode | null>(null);
const drawerNodeType = ref<OrganizationCreatableNodeType>("department");

const selectedTypeText = computed(() => {
  if (!selectedNode.value) return "未选择";
  if (selectedNode.value.type === "organization") return "组织机构";
  if (selectedNode.value.type === "department") return "部门";
  return "员工";
});

const selectedTone = computed(() => {
  if (selectedNode.value?.type === "organization") return "success";
  if (selectedNode.value?.type === "department") return "info";
  return "warning";
});

const detailRows = computed(() => {
  const node = selectedNode.value;
  if (!node) return [];

  const rows = [
    { label: "名称", value: node.label },
    { label: "类型", value: selectedTypeText.value },
  ];

  if (node.code) rows.push({ label: "编码", value: node.code });
  if (node.type === "employee") {
    if (node.employeeNo) rows.push({ label: "工号", value: node.employeeNo });
    if (node.employee?.title) rows.push({ label: "岗位", value: node.employee.title });
    if (node.employee?.phone) rows.push({ label: "手机号", value: node.employee.phone });
    if (node.employee?.email) rows.push({ label: "邮箱", value: node.employee.email });
    if (node.employee?.status || node.status) {
      rows.push({ label: "员工状态", value: resolveEmployeeStatusText(node.employee?.status ?? node.status) });
    }
    rows.push({
      label: "账号状态",
      value: node.userBound ? `已绑定 · ${node.userRole}` : "仅员工档案",
    });
  }

  if (node.subtitle) rows.push({ label: "说明", value: node.subtitle });

  return rows;
});

function handleSelectNode(node: OrganizationTreeNode | null) {
  selectedNode.value = node;
}

function openAddChildDrawer(node: OrganizationTreeNode, nodeType: OrganizationCreatableNodeType) {
  if (node.type === "employee") return;

  drawerParentNode.value = node;
  drawerTargetNode.value = null;
  drawerNodeType.value = nodeType;
  nodeDrawerMode.value = "create";
  nodeDrawerVisible.value = true;
}

function openEditNodeDrawer(node: OrganizationTreeNode) {
  drawerParentNode.value = null;
  drawerTargetNode.value = node;
  drawerNodeType.value = node.type;
  nodeDrawerMode.value = "edit";
  nodeDrawerVisible.value = true;
}

async function submitNodeMutation(payload: OrganizationNodeMutationPayload) {
  if (nodeDrawerMode.value === "edit") {
    await updateCurrentNode(payload);
    return;
  }

  await createChildNode(payload);
}

async function createChildNode(payload: OrganizationNodeMutationPayload) {
  const parentNode = drawerParentNode.value;
  if (!parentNode) return;

  nodeDrawerSubmitting.value = true;
  try {
    const createdNode = await createNodeRequest(parentNode, payload);
    await reloadTreeAndFocus(toTreeNodeKey(payload.nodeType, createdNode.id));
    nodeDrawerVisible.value = false;
    message.success("节点创建成功");
  } catch (requestError) {
    message.error(requestError instanceof Error ? requestError.message : "节点创建失败");
  } finally {
    nodeDrawerSubmitting.value = false;
  }
}

async function updateCurrentNode(payload: OrganizationNodeMutationPayload) {
  const targetNode = drawerTargetNode.value;
  if (!targetNode) return;

  nodeDrawerSubmitting.value = true;
  try {
    const updatedNode = await updateNodeRequest(targetNode, payload);
    await reloadTreeAndFocus(toTreeNodeKey(targetNode.type, updatedNode.id));
    nodeDrawerVisible.value = false;
    message.success("节点保存成功");
  } catch (requestError) {
    message.error(requestError instanceof Error ? requestError.message : "节点保存失败");
  } finally {
    nodeDrawerSubmitting.value = false;
  }
}

function resolveEmployeeStatusText(status?: string) {
  if (status === "pending") return "待入职";
  if (status === "disabled") return "停用";
  if (status === "inactive") return "离职";
  return "在职";
}

async function createNodeRequest(parentNode: OrganizationTreeNode, payload: OrganizationNodeMutationPayload) {
  if (payload.nodeType === "organization") {
    return createOrganizationRequest(parentNode.rawId, payload);
  }
  if (payload.nodeType === "department") {
    return createDepartmentRequest(parentNode, payload);
  }
  return createEmployeeRequest(parentNode, payload);
}

async function updateNodeRequest(targetNode: OrganizationTreeNode, payload: OrganizationNodeMutationPayload) {
  if (targetNode.type === "organization") {
    return updateOrganizationRequest(targetNode.rawId, payload);
  }
  if (targetNode.type === "department") {
    return updateDepartmentRequest(targetNode.rawId, payload);
  }
  return updateEmployeeRequest(targetNode.rawId, payload);
}

async function reloadTreeAndFocus(nodeKey: string) {
  await organizationTreeRef.value?.reload(nodeKey);
}

function toTreeNodeKey(type: OrganizationTreeNode["type"], rawId: string) {
  return `${type}:${rawId}`;
}
</script>

<template>
  <section class="page-stack organization-page">
    <section class="organization-workspace">
      <OrganizationTree
        ref="organizationTreeRef"
        @select="handleSelectNode"
        @add-child="openAddChildDrawer"
        @edit-node="openEditNodeDrawer"
      />

      <article class="organization-detail-card">
        <header class="organization-detail-card__header">
          <span>
            <strong>节点详情</strong>
            <small>选择树节点后查看组织、部门或员工摘要</small>
          </span>
          <NTag :type="selectedTone" round>{{ selectedTypeText }}</NTag>
        </header>

        <div v-if="selectedNode" class="organization-detail-card__content">
          <section class="organization-detail-summary">
            <span
              class="organization-detail-summary__mark"
              :class="`organization-detail-summary__mark--${selectedNode.type}`"
              aria-hidden="true"
            >
              {{ selectedTypeText.slice(0, 1) }}
            </span>
            <span class="organization-detail-summary__text">
              <strong>{{ selectedNode.label }}</strong>
              <small>{{ selectedNode.subtitle || selectedTypeText }}</small>
            </span>
          </section>

          <dl class="organization-detail-list">
            <div v-for="row in detailRows" :key="row.label" class="organization-detail-list__row">
              <dt>{{ row.label }}</dt>
              <dd>{{ row.value }}</dd>
            </div>
          </dl>
        </div>

        <p v-else class="organization-detail-card__empty">请选择左侧机构树节点。</p>
      </article>
    </section>

    <OrganizationNodeCreateDrawer
      v-model:show="nodeDrawerVisible"
      :mode="nodeDrawerMode"
      :node-type="drawerNodeType"
      :parent-node="drawerParentNode"
      :target-node="drawerTargetNode"
      :submitting="nodeDrawerSubmitting"
      @submit="submitNodeMutation"
    />
  </section>
</template>

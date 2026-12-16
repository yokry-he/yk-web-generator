<script setup lang="ts">
import { computed, h, onMounted, ref, watch } from "vue";
import { NButton, NDropdown, NEmpty, NSpin, NTree } from "naive-ui";
import type { DropdownOption, TreeOption } from "naive-ui";
import { getOrganizationTree } from "../services/adminApiService";
import type {
  OrganizationCreatableNodeType,
  OrganizationTreeNode,
  OrganizationTreePayload,
} from "../types/admin";
import { normalizeTreeOptionLeafState } from "./treeOptionLeafState";

const props = withDefaults(
  defineProps<{
    organizationId?: string;
    organizationCode?: string;
    virtualScrollThreshold?: number;
  }>(),
  {
    virtualScrollThreshold: 100,
  }
);

const emit = defineEmits<{
  select: [node: OrganizationTreeNode | null];
  loaded: [payload: OrganizationTreePayload];
  addChild: [node: OrganizationTreeNode, nodeType: OrganizationCreatableNodeType];
  editNode: [node: OrganizationTreeNode];
}>();

const loading = ref(false);
const errorMessage = ref("");
const payload = ref<OrganizationTreePayload | null>(null);
const selectedKeys = ref<Array<string | number>>([]);
const showContextMenu = ref(false);
const contextMenuX = ref(0);
const contextMenuY = ref(0);
const contextNode = ref<OrganizationTreeNode | null>(null);

const nodeByKey = computed(() => {
  const store = new Map<string, OrganizationTreeNode>();
  for (const node of payload.value?.nodes ?? []) collectNode(node, store);
  return store;
});

const treeOptions = computed<TreeOption[]>(() =>
  (payload.value?.nodes ?? []).map((node) => toTreeOption(node))
);

const treeNodeCount = computed(() =>
  (payload.value?.nodes ?? []).reduce((total, node) => total + countTreeNode(node), 0)
);

const shouldUseVirtualScroll = computed(
  () => treeNodeCount.value > props.virtualScrollThreshold
);

const treeStyle = computed(() => (shouldUseVirtualScroll.value ? { height: "100%" } : undefined));

const contextMenuOptions = computed<DropdownOption[]>(() => {
  if (contextNode.value?.type === "organization") {
    return [
      { key: "edit-node", label: "编辑组织" },
      { key: "add-organization", label: "添加组织" },
      { key: "add-department", label: "添加部门" },
      { key: "add-employee", label: "添加员工" },
    ];
  }

  if (contextNode.value?.type === "department") {
    return [
      { key: "edit-node", label: "编辑部门" },
      { key: "add-department", label: "添加部门" },
      { key: "add-employee", label: "添加员工" },
    ];
  }

  return [
    {
      key: "edit-node",
      label: "编辑员工",
    },
  ];
});

onMounted(() => {
  void loadTree();
});

watch(
  () => [props.organizationId, props.organizationCode],
  () => {
    void loadTree();
  }
);

async function loadTree(preferredKey?: string) {
  loading.value = true;
  errorMessage.value = "";

  try {
    const nextPayload = await getOrganizationTree({
      organizationId: props.organizationId,
      organizationCode: props.organizationCode,
    });
    payload.value = nextPayload;
    const preferredNode = preferredKey ? findNodeById(nextPayload.nodes, preferredKey) : null;
    const firstNode = preferredNode ?? nextPayload.nodes[0] ?? null;
    selectedKeys.value = firstNode ? [firstNode.id] : [];
    emit("loaded", nextPayload);
    emit("select", firstNode);
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "机构树加载失败";
    payload.value = null;
    selectedKeys.value = [];
    emit("select", null);
  } finally {
    loading.value = false;
  }
}

function findNodeById(nodes: OrganizationTreeNode[], nodeId: string): OrganizationTreeNode | null {
  for (const node of nodes) {
    if (node.id === nodeId) return node;
    const child = findNodeById(node.children ?? [], nodeId);
    if (child) return child;
  }
  return null;
}

function collectNode(node: OrganizationTreeNode, store: Map<string, OrganizationTreeNode>) {
  store.set(node.id, node);
  for (const child of node.children ?? []) collectNode(child, store);
}

function countTreeNode(node: OrganizationTreeNode): number {
  return 1 + (node.children ?? []).reduce((total, child) => total + countTreeNode(child), 0);
}

function appendChild(parentId: string, child: OrganizationTreeNode) {
  if (!payload.value) return;

  payload.value = {
    ...payload.value,
    nodes: payload.value.nodes.map((node) => appendChildToNode(node, parentId, child)),
  };
  selectedKeys.value = [child.id];
  emit("select", child);
}

function updateNode(nodeId: string, patch: Partial<OrganizationTreeNode>) {
  if (!payload.value) return;

  const nextNode = nodeByKey.value.get(nodeId);
  if (!nextNode) return;

  const updatedNode = {
    ...nextNode,
    ...patch,
    id: nextNode.id,
    rawId: nextNode.rawId,
    type: nextNode.type,
    icon: nextNode.icon,
    children: nextNode.children,
  };

  payload.value = {
    ...payload.value,
    nodes: payload.value.nodes.map((node) => updateNodeInTree(node, nodeId, updatedNode)),
  };
  selectedKeys.value = [nodeId];
  emit("select", updatedNode);
}

function appendChildToNode(
  node: OrganizationTreeNode,
  parentId: string,
  child: OrganizationTreeNode
): OrganizationTreeNode {
  if (node.id === parentId) {
    return {
      ...node,
      children: [...(node.children ?? []), child],
    };
  }

  if (!node.children?.length) return node;

  return {
    ...node,
    children: node.children.map((item) => appendChildToNode(item, parentId, child)),
  };
}

function updateNodeInTree(
  node: OrganizationTreeNode,
  nodeId: string,
  updatedNode: OrganizationTreeNode
): OrganizationTreeNode {
  if (node.id === nodeId) return updatedNode;
  if (!node.children?.length) return node;

  return {
    ...node,
    children: node.children.map((item) => updateNodeInTree(item, nodeId, updatedNode)),
  };
}

function toTreeOption(node: OrganizationTreeNode): TreeOption {
  const children = node.children?.map((child) => toTreeOption(child)) ?? [];

  return normalizeTreeOptionLeafState({
    key: node.id,
    label: node.label,
    children,
  });
}

function handleSelectedKeys(keys: Array<string | number>) {
  if (!keys.length) {
    selectedKeys.value = [...selectedKeys.value];
    return;
  }

  selectedKeys.value = keys;
  const key = String(keys[0] ?? "");
  emit("select", nodeByKey.value.get(key) ?? null);
}

function handleContextMenu(node: OrganizationTreeNode, event: MouseEvent) {
  event.preventDefault();
  event.stopPropagation();
  contextNode.value = node;
  contextMenuX.value = event.clientX;
  contextMenuY.value = event.clientY;
  selectedKeys.value = [node.id];
  emit("select", node);
  showContextMenu.value = true;
}

function handleContextMenuSelect(key: string | number) {
  if (!contextNode.value) return;

  if (key === "edit-node") {
    showContextMenu.value = false;
    emit("editNode", contextNode.value);
    return;
  }

  if (contextNode.value.type === "employee") return;

  const nextType = resolveCreateNodeType(key);
  if (!nextType) return;

  showContextMenu.value = false;
  emit("addChild", contextNode.value, nextType);
}

function resolveCreateNodeType(key: string | number): OrganizationCreatableNodeType | null {
  if (key === "add-organization") return "organization";
  if (key === "add-department") return "department";
  if (key === "add-employee") return "employee";
  return null;
}

function resolveNodeProps({ option }: { option: TreeOption }) {
  const node = nodeByKey.value.get(String(option.key));
  if (!node) return {};

  return {
    onContextmenu: (event: MouseEvent) => handleContextMenu(node, event),
  };
}

function renderNodePrefix({ option }: { option: TreeOption }) {
  const node = nodeByKey.value.get(String(option.key));
  return h("span", {
    class: ["organization-tree-node__icon", `organization-tree-node__icon--${node?.type ?? "organization"}`],
    "aria-hidden": "true",
  });
}

function renderNodeLabel({ option }: { option: TreeOption }) {
  const node = nodeByKey.value.get(String(option.key));
  return h("span", { class: "organization-tree-node__label" }, [
    h("strong", { class: "organization-tree-node__name" }, node?.label ?? String(option.label ?? "")),
    node?.subtitle
      ? h("small", { class: "organization-tree-node__subtitle" }, node.subtitle)
      : null,
  ]);
}

function renderNodeSuffix({ option }: { option: TreeOption }) {
  const node = nodeByKey.value.get(String(option.key));
  if (!node || node.type !== "employee") return null;
  return h(
    "span",
    {
      class: [
        "organization-tree-node__badge",
        node.userBound
          ? "organization-tree-node__badge--bound"
          : "organization-tree-node__badge--plain",
      ],
    },
    node.userBound ? "账号" : "档案"
  );
}

defineExpose({
  appendChild,
  updateNode,
  reload: loadTree,
});
</script>

<template>
  <section class="organization-tree-card">
    <header class="organization-tree-card__header">
      <span>
        <strong>机构树</strong>
      </span>
      <NButton size="small" secondary :loading="loading" @click="() => loadTree()">刷新</NButton>
    </header>

    <div
      class="organization-tree-card__body"
      :class="{ 'organization-tree-card__body--virtual': shouldUseVirtualScroll }"
    >
      <NDropdown
        placement="bottom-start"
        trigger="manual"
        :x="contextMenuX"
        :y="contextMenuY"
        :options="contextMenuOptions"
        :show="showContextMenu"
        @clickoutside="showContextMenu = false"
        @select="handleContextMenuSelect"
      />

      <NSpin
        :show="loading"
        class="organization-tree-spin"
        content-class="organization-tree-spin__content"
      >
        <NEmpty v-if="errorMessage" :description="errorMessage" />
        <NEmpty v-else-if="!treeOptions.length" description="暂无机构数据" />
        <NTree
          v-else
          block-line
          selectable
          default-expand-all
          class="organization-tree"
          :style="treeStyle"
          :virtual-scroll="shouldUseVirtualScroll"
          :data="treeOptions"
          :node-props="resolveNodeProps"
          :selected-keys="selectedKeys"
          :render-prefix="renderNodePrefix"
          :render-label="renderNodeLabel"
          :render-suffix="renderNodeSuffix"
          @update:selected-keys="handleSelectedKeys"
        />
      </NSpin>
    </div>
  </section>
</template>

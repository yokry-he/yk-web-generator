<script setup lang="ts">
import { computed, reactive, watch } from "vue";
import {
  NButton,
  NDrawer,
  NDrawerContent,
  NForm,
  NFormItem,
  NInput,
  NSelect,
  NSpace,
} from "naive-ui";
import type {
  OrganizationCreatableNodeType,
  OrganizationNodeMutationMode,
  OrganizationNodeMutationPayload,
  OrganizationTreeNode,
} from "../types/admin";

const props = withDefaults(defineProps<{
  show: boolean;
  mode?: OrganizationNodeMutationMode;
  nodeType: OrganizationCreatableNodeType;
  parentNode: OrganizationTreeNode | null;
  targetNode?: OrganizationTreeNode | null;
  submitting?: boolean;
}>(), {
  mode: "create",
  targetNode: null,
  submitting: false,
});

const emit = defineEmits<{
  "update:show": [value: boolean];
  submit: [payload: OrganizationNodeMutationPayload];
}>();

const form = reactive({
  name: "",
  code: "",
  description: "",
  employeeNo: "",
  title: "",
  phone: "",
  email: "",
  status: "active",
  userBound: "unbound",
  userRole: "",
});

const nodeMeta = computed(() => {
  const actionText = props.mode === "edit" ? "编辑" : "添加";

  if (props.nodeType === "organization") {
    return {
      title: `${actionText}组织`,
      nameLabel: "组织名称",
      namePlaceholder: "请输入组织名称",
      codeLabel: "组织编码",
      codePlaceholder: "例如 10101",
      descriptionLabel: "组织说明",
      descriptionPlaceholder: "补充组织定位、区域或管理范围",
    };
  }

  if (props.nodeType === "department") {
    return {
      title: `${actionText}部门`,
      nameLabel: "部门名称",
      namePlaceholder: "请输入部门名称",
      codeLabel: "部门编码",
      codePlaceholder: "例如 101D01",
      descriptionLabel: "部门职责",
      descriptionPlaceholder: "补充部门职责、业务边界或负责范围",
    };
  }

  return {
    title: `${actionText}员工`,
    nameLabel: "员工姓名",
    namePlaceholder: "请输入员工姓名",
    codeLabel: "员工编码",
    codePlaceholder: "例如 E-1008",
    descriptionLabel: "岗位说明",
    descriptionPlaceholder: "补充岗位、职级或负责事项",
  };
});

const statusOptions = [
  { label: "在职", value: "active" },
  { label: "待入职", value: "pending" },
  { label: "停用", value: "disabled" },
  { label: "离职", value: "inactive" },
];

const userBoundOptions = [
  { label: "已绑定登录账号", value: "bound" },
  { label: "仅员工档案", value: "unbound" },
];

const canSubmit = computed(() => {
  if (!form.name.trim()) return false;
  if (props.nodeType !== "employee") return true;

  return Boolean(
    form.code.trim() &&
      form.employeeNo.trim() &&
      form.phone.trim()
  );
});

watch(
  () => [props.show, props.mode, props.nodeType, props.parentNode?.id, props.targetNode?.id],
  () => {
    if (!props.show) return;
    if (props.mode === "edit" && props.targetNode) {
      fillFormFromNode(props.targetNode);
      return;
    }

    resetCreateForm();
  }
);

function resetCreateForm() {
  form.name = "";
  form.description = "";
  form.employeeNo = "";
  form.title = "";
  form.phone = "";
  form.email = "";
  form.status = "active";
  form.userBound = "unbound";
  form.userRole = "";
  form.code = createSuggestedCode();
}

function fillFormFromNode(node: OrganizationTreeNode) {
  form.name = node.label;
  form.code = node.code ?? "";
  form.description = resolveNodeDescription(node);
  form.employeeNo = node.employeeNo ?? "";
  form.title = node.employee?.title ?? (node.type === "employee" ? node.subtitle ?? "" : "");
  form.phone = node.employee?.phone ?? "";
  form.email = node.employee?.email ?? "";
  form.status = node.employee?.status ?? node.status ?? "active";
  form.userBound = node.employee?.userBound ?? node.userBound ? "bound" : "unbound";
  form.userRole = node.employee?.userRole ?? node.userRole ?? "";
}

function resolveNodeDescription(node: OrganizationTreeNode) {
  if (!node.subtitle) return "";
  if (node.type === "employee" && node.subtitle === node.employee?.title) return "";
  if (node.subtitle === node.code || node.subtitle === node.employeeNo) return "";
  return node.subtitle;
}

function createSuggestedCode() {
  const parentCode = props.parentNode?.code ?? "";
  if (!parentCode) return "";
  if (props.nodeType === "organization") return `${parentCode}01`;
  if (props.nodeType === "department") return `${parentCode}D01`;
  return `E-${parentCode.slice(-4)}01`;
}

function closeDrawer() {
  emit("update:show", false);
}

function submitForm() {
  const name = form.name.trim();
  if (!canSubmit.value) return;

  emit("submit", {
    nodeType: props.nodeType,
    name,
    code: form.code.trim(),
    description: form.description.trim(),
    employeeNo: props.nodeType === "employee" ? form.employeeNo.trim() : undefined,
    employee:
      props.nodeType === "employee"
        ? {
            title: form.title.trim(),
            phone: form.phone.trim(),
            email: form.email.trim(),
            status: form.status,
            userBound: form.userBound === "bound",
            userRole: form.userRole.trim(),
          }
        : undefined,
  });
}
</script>

<template>
  <NDrawer :show="show" :width="420" placement="right" @update:show="emit('update:show', $event)">
    <NDrawerContent :title="nodeMeta.title" closable>
      <section class="organization-add-drawer">
        <div v-if="mode !== 'edit' && parentNode" class="organization-add-drawer__parent">
          <span>父级节点</span>
          <strong>{{ parentNode.label }}</strong>
          <small>{{ parentNode.subtitle || parentNode.code }}</small>
        </div>
        <div v-else-if="mode === 'edit' && targetNode" class="organization-add-drawer__parent">
          <span>当前节点</span>
          <strong>{{ targetNode.label }}</strong>
          <small>{{ targetNode.subtitle || targetNode.code || targetNode.employeeNo }}</small>
        </div>

        <NForm label-placement="top">
          <NFormItem :label="nodeMeta.nameLabel" required>
            <NInput v-model:value="form.name" :placeholder="nodeMeta.namePlaceholder" />
          </NFormItem>
          <NFormItem :label="nodeMeta.codeLabel" :required="nodeType === 'employee'">
            <NInput v-model:value="form.code" :placeholder="nodeMeta.codePlaceholder" />
          </NFormItem>

          <template v-if="nodeType === 'employee'">
            <div class="organization-add-drawer__section-title">员工档案</div>
            <NFormItem label="员工工号" required>
              <NInput v-model:value="form.employeeNo" placeholder="请输入员工工号" />
            </NFormItem>
            <NFormItem label="岗位 / 职务">
              <NInput v-model:value="form.title" placeholder="例如 区域审计员、重点客户经理" />
            </NFormItem>
            <NFormItem label="手机号" required>
              <NInput v-model:value="form.phone" placeholder="请输入手机号" />
            </NFormItem>
            <NFormItem label="邮箱">
              <NInput v-model:value="form.email" placeholder="请输入邮箱" />
            </NFormItem>
            <NFormItem label="员工状态">
              <NSelect v-model:value="form.status" :options="statusOptions" />
            </NFormItem>
            <NFormItem label="账号绑定">
              <NSelect v-model:value="form.userBound" :options="userBoundOptions" />
            </NFormItem>
            <NFormItem v-if="form.userBound === 'bound'" label="登录角色">
              <NInput v-model:value="form.userRole" placeholder="例如 系统所有者、运营管理员" />
            </NFormItem>
          </template>

          <NFormItem :label="nodeMeta.descriptionLabel">
            <NInput v-model:value="form.description" type="textarea" :placeholder="nodeMeta.descriptionPlaceholder" />
          </NFormItem>
        </NForm>
      </section>

      <template #footer>
        <NSpace class="organization-add-drawer__footer" justify="end">
          <NButton secondary :disabled="submitting" @click="closeDrawer">取消</NButton>
          <NButton type="primary" :disabled="!canSubmit" :loading="submitting" @click="submitForm">
            {{ mode === "edit" ? "保存修改" : "创建节点" }}
          </NButton>
        </NSpace>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>

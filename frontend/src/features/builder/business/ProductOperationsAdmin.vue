<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { NButton, NInput, NSelect } from 'naive-ui'
import { createBusinessApi, type ProductAccess, type ProductMember, type ProductActionInput } from './api'

const props = defineProps<{documentId: string; connectionOptions: Array<{label: string; value: string}>}>()
const emit = defineEmits<{created: []}>()
const api = createBusinessApi()
function emptyAction(): ProductActionInput {
  return {name:'',connectionId:'',table:'',idColumn:'',titleColumn:'',priceColumn:'',listedColumn:'',revisionColumn:''}
}
const action = reactive(emptyAction())
const fields = [
  ['name','操作名称'], ['table','商品数据表'], ['idColumn','商品主键列'], ['titleColumn','商品名称列'],
  ['priceColumn','价格列（分）'], ['listedColumn','上架状态列'], ['revisionColumn','修订号列'],
] as const
const canSave = computed(() => Object.values(action).every(value => value.trim())
  && props.connectionOptions.some(option => option.value === action.connectionId))
const saving = ref(false)
const actionError = ref('')
const actionNotice = ref('')
async function register() {
  if (saving.value || !canSave.value) return
  saving.value = true
  actionError.value = ''
  actionNotice.value = ''
  try {
    const input = {...action}
    for (const [key] of fields) input[key] = input[key].trim()
    const result = await api.createAction(props.documentId, input)
    actionNotice.value = '已注册商品操作「' + result.name + '」。'
    Object.assign(action, emptyAction())
    emit('created')
  } catch { actionError.value = '注册失败，请检查连接、表名、五个列名及数据库权限。' }
  finally { saving.value = false }
}

const search = ref('')
const members = ref<ProductMember[]>([])
const selectedID = ref<string | null>(null)
const selected = computed(() => members.value.find(member => member.id === selectedID.value))
const access = ref<ProductAccess>('none')
const levels = [{value:'read',label:'只读'}, {value:'edit',label:'可编辑'}, {value:'none',label:'无权限'}]
const memberBusy = ref(false)
const searched = ref(false)
const memberError = ref('')
const memberNotice = ref('')
async function findMembers() {
  if (memberBusy.value) return
  memberBusy.value = true
  memberError.value = ''
  memberNotice.value = ''
  searched.value = false
  selectedID.value = null
  members.value = []
  try {
    members.value = (await api.members(props.documentId, search.value.trim())).members
    searched.value = true
  } catch { memberError.value = '读取成员失败，请重新查询。' }
  finally { memberBusy.value = false }
}
function chooseMember(id: string) {
  selectedID.value = id
  access.value = selected.value?.access ?? 'none'
  memberNotice.value = ''
}
async function grant() {
  const member = selected.value
  if (memberBusy.value || !member || member.access === access.value) return
  const requested = access.value
  memberBusy.value = true
  memberError.value = ''
  memberNotice.value = ''
  try {
    await api.setAccess(props.documentId, member.id, requested)
    member.access = requested
    memberNotice.value = '已更新成员权限。'
  } catch { memberError.value = '更新权限失败，请重新查询成员后重试。' }
  finally { memberBusy.value = false }
}
</script>

<template>
  <details>
    <summary class="business-summary">注册商品操作</summary>
    <form class="business-form" @submit.prevent="register">
      <label class="business-field">商品操作连接
        <NSelect data-manage-connection :value="action.connectionId || null" :options="connectionOptions" aria-label="商品操作连接"
          placeholder="选择已启用的写入连接" @update:value="action.connectionId = $event" />
      </label>
      <p class="business-note">请在「数据库连接」中单独登记商品维护账号。此账号需能读取商品，并更新价格、上架状态与修订号。</p>
      <label v-for="[key,label] in fields" :key="key" class="business-field">{{ label }}
        <NInput v-model:value="action[key]" :data-manage-action-field="key" :input-props="{'aria-label':label}" />
      </label>
      <NButton data-manage-register attr-type="submit" :disabled="saving || !canSave" :loading="saving">注册商品操作</NButton>
      <p v-if="actionError" role="alert" class="business-note">{{ actionError }}</p>
      <p v-if="actionNotice" role="status" class="business-note">{{ actionNotice }}</p>
    </form>
  </details>
  <details>
    <summary class="business-summary">管理页成员</summary>
    <form class="business-form" @submit.prevent="findMembers">
      <label class="business-field">查找平台成员
        <NInput v-model:value="search" data-manage-search placeholder="姓名或邮箱" :input-props="{'aria-label':'成员姓名或邮箱'}" />
      </label>
      <NButton data-manage-find-members attr-type="submit" :disabled="memberBusy">查找成员</NButton>
    </form>
    <p v-if="searched && !members.length" class="business-note" role="status">没有匹配的启用成员。</p>
    <div v-if="members.length" class="business-form">
      <label class="business-field">平台成员
        <NSelect data-manage-member :value="selectedID" :disabled="memberBusy" :options="members.map(m => ({value:m.id,label:m.name + ' · ' + m.email}))"
          aria-label="平台成员" placeholder="选择成员" @update:value="chooseMember" />
      </label>
      <label v-if="selected" class="business-field">管理页权限
        <NSelect data-manage-access v-model:value="access" :options="levels" :disabled="memberBusy" aria-label="管理页权限" />
      </label>
      <NButton data-manage-grant :disabled="memberBusy || !selected || selected.access === access" @click="grant">保存成员权限</NButton>
    </div>
    <p v-if="memberError" role="alert" class="business-note">{{ memberError }}</p>
    <p v-if="memberNotice" role="status" class="business-note">{{ memberNotice }}</p>
  </details>
</template>

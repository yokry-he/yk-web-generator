<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { NButton, NCheckbox, NInput, NInputNumber, NSelect } from 'naive-ui'
import ProductOperationsAdmin from './ProductOperationsAdmin.vue'
import { createBusinessApi, type BusinessConnection, type BusinessQuery } from './api'

const props = defineProps<{ documentId: string; supportsProducts: boolean }>()
const emit = defineEmits<{ queryCreated: [query: BusinessQuery]; connectionChanged: []; actionCreated: [] }>()
const api = createBusinessApi()
const connections = ref<BusinessConnection[]>([])
const busy = ref(false)
const error = ref('')
const notice = ref('')
const connection = reactive({ name: '', host: '', port: 3306 as number | null, database: '', user: '', secretRef: '' })
const connectionFields = [
  ['name','连接名称'], ['host','MySQL 主机'], ['database','数据库名'], ['user','数据库用户名'], ['secretRef','服务端密钥引用'],
] as const
const form = reactive({ name:'',connectionId:null as string | null,table:'',columns:'',filterColumn:'',filterValue:'',orderColumn:'',public:false })
const queryFields = [
  ['name','查询名称'], ['table','数据表'], ['columns','输出列（以逗号分隔）'],
  ['filterColumn','等值筛选列（可选）'], ['filterValue','筛选值'], ['orderColumn','升序排序列（可选）'],
] as const
const connectionOptions = computed(() => connections.value.filter(item => item.enabled).map(item => ({ label:item.name, value:item.id })))
const canConnect = computed(() => connection.port && connectionFields.every(([field]) => connection[field].trim()))
const columns = computed(() => form.columns.split(/[,，]/).map(column => column.trim()).filter(Boolean))
const canRegister = computed(() => connectionOptions.value.some(item => item.value === form.connectionId)
  && form.name.trim() && form.table.trim() && columns.value.length && columns.value.length === new Set(columns.value).size)
async function perform(task: () => Promise<void>, failure: string) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try { await task() } catch { error.value = failure } finally { busy.value = false }
}
function readConnections() {
  return perform(async () => {
    connections.value = (await api.connections(props.documentId)).connections
    form.connectionId = connectionOptions.value[0]?.value ?? null
  }, '无法读取数据库连接。')
}
onMounted(readConnections)
function saveConnection() {
  if (!canConnect.value || !connection.port) return
  const input = { ...connection, port: connection.port, enabled:true }
  return perform(async () => {
    const item = await api.createConnection(props.documentId, input)
    connections.value.push(item)
    form.connectionId = item.id
    Object.assign(connection, {name:'', host:'', port:3306, database:'', user:'', secretRef:''})
    notice.value = '已保存连接。'
  }, '保存连接失败，请检查主机、账号与服务端密钥引用。')
}
function toggleConnection(item: BusinessConnection) {
  return perform(async () => {
    const updated = await api.setConnectionEnabled(props.documentId, item.id, !item.enabled)
    connections.value = connections.value.map(entry => entry.id === updated.id ? updated : entry)
    if (!connectionOptions.value.some(option => option.value === form.connectionId)) form.connectionId = connectionOptions.value[0]?.value ?? null
    emit('connectionChanged')
    notice.value = updated.enabled ? '连接已启用。' : '连接已停用。'
  }, '更改连接状态失败。')
}
function saveQuery() {
  if (!canRegister.value || !form.connectionId) return
  const input = { name:form.name.trim(), connectionId:form.connectionId, table:form.table.trim(), columns:columns.value,
    ...(form.filterColumn.trim() ? {filterColumn:form.filterColumn.trim(),filterValue:form.filterValue} : {}),
    ...(form.orderColumn.trim() ? {orderColumn:form.orderColumn.trim()} : {}), public:form.public }
  return perform(async () => {
    const item = await api.createQuery(props.documentId, input)
    emit('queryCreated', item)
    Object.assign(form, {name:'',table:'',columns:'',filterColumn:'',filterValue:'',orderColumn:'',public:false})
    notice.value = '已注册查询。'
  }, '注册查询失败，请检查连接、表名和列名。')
}
</script>

<template>
  <section data-business-management class="business-management" aria-label="业务查询管理">
    <details>
      <summary class="business-summary">数据库连接</summary>
      <div v-for="item in connections" :key="item.id" class="business-connection">
        <span class="business-note">{{ item.name }} · {{ item.enabled ? '已启用' : '已停用' }}</span>
        <NButton :data-business-toggle="item.id" size="tiny" :disabled="busy" :aria-label="(item.enabled ? '停用' : '启用') + item.name"
          @click="toggleConnection(item)">{{ item.enabled ? '停用' : '启用' }}</NButton>
      </div>
      <div class="business-form">
        <label v-for="[key,label] in connectionFields" :key="key" class="business-field">
          {{ label }}
          <NInput v-model:value="connection[key]" :data-business-connection-field="key" :input-props="{ 'aria-label': label }"
            :placeholder="key === 'secretRef' ? 'YK_BUSINESS_SECRET_CATALOG' : label" />
        </label>
        <label class="business-field">端口
          <NInputNumber v-model:value="connection.port" :min="1" :max="65535" :precision="0" :input-props="{ 'aria-label': 'MySQL 端口' }" />
        </label>
        <p class="business-note">请填写服务端保存密码的环境变量名。停用连接会立即影响使用它的查询。</p>
        <NButton data-business-create-connection :disabled="busy || !canConnect" @click="saveConnection">保存连接</NButton>
      </div>
    </details>
    <details>
      <summary class="business-summary">注册查询</summary>
      <div class="business-form">
        <label class="business-field">数据库连接
          <NSelect v-model:value="form.connectionId" :options="connectionOptions" aria-label="查询使用的数据库连接" placeholder="选择已启用的连接" />
        </label>
        <label v-for="[key,label] in queryFields" :key="key" class="business-field">
          {{ label }}
          <NInput v-model:value="form[key]" :data-business-query-field="key" :disabled="key === 'filterValue' && !form.filterColumn"
            :input-props="{ 'aria-label': label }" :placeholder="label" />
        </label>
        <NCheckbox v-model:checked="form.public" data-business-public>允许匿名访客读取结果</NCheckbox>
        <NButton data-business-create-query :disabled="busy || !canRegister" @click="saveQuery">注册命名查询</NButton>
      </div>
    </details>
    <ProductOperationsAdmin v-if="supportsProducts" :document-id="documentId" :connection-options="connectionOptions" @created="emit('actionCreated')" />
    <p v-if="notice" role="status" class="business-note">{{ notice }}</p>
    <p v-if="error" role="alert" class="business-note">{{ error }}</p>
    <NButton v-if="error === '无法读取数据库连接。'" size="small" :disabled="busy" @click="readConnections">重新读取连接</NButton>
  </section>
</template>

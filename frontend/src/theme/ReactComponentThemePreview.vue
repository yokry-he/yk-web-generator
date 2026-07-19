<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import 'antd/dist/reset.css'
import '@arco-design/web-react/dist/css/arco.css'
import '@mantine/core/styles.css'
import React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  Alert as AntAlert,
  Button as AntButton,
  Card as AntCard,
  Checkbox as AntCheckbox,
  ConfigProvider as AntConfigProvider,
  Input as AntInput,
  Pagination as AntPagination,
  Radio as AntRadio,
  Select as AntSelect,
  Switch as AntSwitch,
  Table as AntTable,
  Tabs as AntTabs,
  Tag as AntTag,
} from 'antd'
import {
  Alert as MuiAlert,
  Box,
  Button as MuiButton,
  Card as MuiCard,
  Checkbox as MuiCheckbox,
  Chip,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Pagination as MuiPagination,
  Radio as MuiRadio,
  RadioGroup,
  Select as MuiSelect,
  Switch as MuiSwitch,
  Tab,
  Table as MuiTable,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs as MuiTabs,
  TextField,
  ThemeProvider,
  createTheme,
} from '@mui/material'
import {
  Badge as ChakraBadge,
  Box as ChakraBox,
  Button as ChakraButton,
  ChakraProvider,
  HStack,
  Input as ChakraInput,
  Pagination as ChakraPagination,
  Stack as ChakraStack,
  Table as ChakraTable,
  Text as ChakraText,
  createSystem,
  defaultConfig,
  defineConfig,
} from '@chakra-ui/react'
import {
  Alert as MantineAlert,
  Badge as MantineBadge,
  Button as MantineButton,
  Card as MantineCard,
  Checkbox as MantineCheckbox,
  Group,
  MantineProvider,
  Pagination as MantinePagination,
  Radio as MantineRadio,
  Select as MantineSelect,
  Switch as MantineSwitch,
  Table as MantineTable,
  Tabs as MantineTabs,
  TextInput,
  createTheme as createMantineTheme,
} from '@mantine/core'
import {
  Alert as ArcoAlert,
  Button as ArcoButton,
  Card as ArcoCard,
  Checkbox as ArcoCheckbox,
  ConfigProvider as ArcoConfigProvider,
  Input as ArcoInput,
  Pagination as ArcoPagination,
  Radio as ArcoRadio,
  Select as ArcoSelect,
  Switch as ArcoSwitch,
  Table as ArcoTable,
  Tabs as ArcoTabs,
  Tag as ArcoTag,
} from '@arco-design/web-react'

const props = defineProps<{
  libraryId: string
  libraryLabel: string
  themeName: string
  mode: string
  colors: Record<string, string>
  variant?: 'compact' | 'full'
}>()

const host = ref<HTMLElement | null>(null)
let root: Root | null = null

const { t, locale } = useI18n()

const h = React.createElement as (...args: unknown[]) => React.ReactElement
const tableRows = [
  { key: '1', name: 'Theme tokens', status: 'Ready', value: '18' },
  { key: '2', name: 'Component preview', status: 'Live', value: '32' },
  { key: '3', name: 'Contrast checks', status: 'Pass', value: '3' },
]
const tableColumns = [
  { title: 'Name', dataIndex: 'name', key: 'name' },
  { title: 'Status', dataIndex: 'status', key: 'status' },
  { title: 'Value', dataIndex: 'value', key: 'value' },
]

const componentCoverageGroups = [
  { title: 'Basic', items: ['Button', 'Icon color', 'Link', 'Typography', 'Divider'] },
  { title: 'Form', items: ['Input', 'Select', 'Checkbox', 'Radio', 'Switch', 'Slider', 'Rate', 'Date picker'] },
  { title: 'Data', items: ['Table', 'Pagination', 'Tag', 'Badge', 'Progress', 'Descriptions'] },
  { title: 'Navigation', items: ['Tabs', 'Breadcrumb', 'Steps', 'Dropdown'] },
  { title: 'Feedback', items: ['Alert', 'Popover', 'Result', 'Empty', 'Skeleton', 'Timeline'] },
]

function renderMiniPagination() {
  return h(
    'nav',
    { className: 'real-preview-mini-pagination', 'aria-label': 'Table pagination' },
    h('button', { type: 'button', disabled: true }, 'Prev'),
    h('button', { type: 'button', className: 'is-active' }, '1'),
    h('button', { type: 'button' }, '2'),
    h('button', { type: 'button' }, '3'),
    h('button', { type: 'button' }, 'Next'),
  )
}

onMounted(() => {
  if (!host.value) return
  root = createRoot(host.value)
  renderReactPreview()
})

watch(() => [props.libraryId, props.themeName, props.mode, props.colors, locale.value], renderReactPreview, { deep: true })

onBeforeUnmount(() => {
  root?.unmount()
  root = null
})

function renderReactPreview() {
  if (!root) return
  root.render(renderPreview())
}

function renderPreview() {
  const shell = (children: React.ReactNode) =>
    h(
      'section',
      {
        className: `real-component-preview${props.variant === 'full' ? ' real-component-preview--full' : ''}`,
        style: {
          '--preview-primary': props.colors.primary,
          '--preview-primary-hover': props.colors.primaryHover,
          '--preview-on-primary': props.colors.onPrimary,
          '--preview-surface': props.colors.surface,
          '--preview-bg': props.colors.bg,
          '--preview-text': props.colors.text,
          '--preview-muted': props.colors.muted,
          '--preview-border': props.colors.border,
          backgroundColor: props.colors.bg,
          color: props.colors.text,
          borderColor: props.colors.border,
        } as React.CSSProperties,
      },
      h(
        'header',
        { className: 'real-preview-header' },
        h('div', null, h('span', { className: 'real-preview-kicker' }, props.libraryLabel), h('h3', { className: 'real-preview-title' }, t('themePreview.title'))),
        h('strong', { className: 'real-preview-live-badge', style: { backgroundColor: props.colors.info, color: props.colors.onPrimary } }, 'Live'),
      ),
      children,
      props.variant === 'full' ? renderFullCatalog() : null,
    )

  switch (props.libraryId) {
    case 'ant-design':
      return shell(renderAntDesign())
    case 'mui':
      return shell(renderMui())
    case 'chakra-ui':
      return shell(renderChakra())
    case 'mantine':
      return shell(renderMantine())
    case 'arco-react':
      return shell(renderArcoReact())
    default:
      return shell(h('div', { className: 'real-preview-surface' }, 'React preview runtime is ready.'))
  }
}

function renderFullCatalog() {
  const coverageTokens = [
    { label: 'Primary', value: props.colors.primary },
    { label: 'Primary hover', value: props.colors.primaryHover },
    { label: 'Info', value: props.colors.info },
    { label: 'Success', value: props.colors.success },
    { label: 'Warning', value: props.colors.warning },
    { label: 'Danger', value: props.colors.danger },
    { label: 'Background', value: props.colors.bg },
    { label: 'Surface', value: props.colors.surface },
    { label: 'Text', value: props.colors.text },
    { label: 'Muted', value: props.colors.muted },
    { label: 'Border', value: props.colors.border },
    { label: 'On primary', value: props.colors.onPrimary },
  ]

  return h(
    'div',
    { className: 'real-preview-catalog' },
    h(
      'article',
      { className: 'real-preview-catalog-card' },
      h('span', { className: 'real-preview-catalog-kicker' }, 'Actions'),
      h('h4', { className: 'real-preview-catalog-title' }, t('themePreview.sections.buttonsTagsStatus')),
      h(
        'div',
        { className: 'real-preview-controls' },
        h('button', { className: 'real-preview-action-button real-preview-action-button--primary', type: 'button', style: { backgroundColor: props.colors.primary, color: props.colors.onPrimary } }, 'Primary action'),
        h('button', { className: 'real-preview-action-button', type: 'button', style: { borderColor: props.colors.border, color: props.colors.text } }, 'Secondary'),
        h('strong', { className: 'real-preview-status', style: { color: props.colors.success } }, 'Success'),
        h('strong', { className: 'real-preview-status', style: { color: props.colors.warning } }, 'Warning'),
        h('strong', { className: 'real-preview-status', style: { color: props.colors.danger } }, 'Error'),
      ),
    ),
    h(
      'article',
      { className: 'real-preview-catalog-card' },
      h('span', { className: 'real-preview-catalog-kicker' }, 'Inputs'),
      h('h4', { className: 'real-preview-catalog-title' }, t('themePreview.sections.inputsSelectsSwitches')),
      h(
        'div',
        { className: 'real-preview-form-grid' },
        h('label', { className: 'real-preview-field-label' }, h('small', { className: 'real-preview-field-caption' }, 'Theme name'), h('input', { className: 'real-preview-field', value: props.themeName, readOnly: true })),
        h('label', { className: 'real-preview-field-label' }, h('small', { className: 'real-preview-field-caption' }, 'Component stack'), h('select', { className: 'real-preview-field', value: 'react', readOnly: true }, h('option', null, 'React'), h('option', null, 'Design System'))),
        h('label', { className: 'real-preview-inline-control' }, h('input', { type: 'checkbox', checked: true, readOnly: true }), h('small', { className: 'real-preview-field-caption' }, 'Checked state')),
      ),
    ),
    h(
      'article',
      { className: 'real-preview-catalog-card' },
      h('span', { className: 'real-preview-catalog-kicker' }, 'Data'),
      h('h4', { className: 'real-preview-catalog-title' }, t('themePreview.sections.tablesPaginationMetrics')),
      h(
        'div',
        { className: 'real-preview-mini-table' },
        h('div', { className: 'real-preview-mini-table-head' }, 'Name'),
        h('div', { className: 'real-preview-mini-table-head' }, 'Status'),
        h('div', { className: 'real-preview-mini-table-head' }, 'Value'),
        ...tableRows.flatMap((row) => [
          h('strong', { key: `${row.key}-name`, className: 'real-preview-mini-table-name' }, row.name),
          h('span', { key: `${row.key}-status`, className: 'real-preview-mini-table-cell' }, row.status),
          h('span', { key: `${row.key}-value`, className: 'real-preview-mini-table-cell' }, row.value),
        ]),
      ),
      renderMiniPagination(),
    ),
    h(
      'article',
      { className: 'real-preview-catalog-card' },
      h('span', { className: 'real-preview-catalog-kicker' }, 'Feedback'),
      h('h4', { className: 'real-preview-catalog-title' }, t('themePreview.sections.alertsCardsBorders')),
      h(
        'p',
        {
          className: 'real-preview-feedback-note',
          style: {
            backgroundColor: props.colors.surface,
            borderColor: props.colors.border,
          },
        },
        'Theme tokens drive surfaces, borders, text, semantic colors, and interactive states across this component library.',
      ),
    ),
    h(
      'article',
      { className: 'real-preview-catalog-card real-preview-catalog-card--wide' },
      h('span', { className: 'real-preview-catalog-kicker' }, 'Theme token coverage'),
      h('h4', { className: 'real-preview-catalog-title' }, t('themePreview.sections.semanticColors')),
      h(
        'div',
        { className: 'real-preview-token-grid' },
        coverageTokens.map((token) =>
          h(
            'div',
            { key: token.label, className: 'real-preview-token-cell' },
            h('span', { className: 'real-preview-token-swatch', style: { backgroundColor: token.value } }),
            h('strong', { className: 'real-preview-token-label' }, token.label),
            h('small', { className: 'real-preview-token-value' }, token.value),
          ),
        ),
      ),
    ),
    h(
      'article',
      { className: 'real-preview-catalog-card real-preview-catalog-card--wide' },
      h('span', { className: 'real-preview-catalog-kicker' }, 'Component coverage'),
      h('h4', { className: 'real-preview-catalog-title' }, t('themePreview.sections.coveredCategories')),
      h(
        'div',
        { className: 'real-preview-coverage-grid' },
        componentCoverageGroups.map((group) =>
          h(
            'section',
            { key: group.title, className: 'real-preview-coverage-group' },
            h('strong', { className: 'real-preview-coverage-title' }, group.title),
            h(
              'div',
              { className: 'real-preview-coverage-items' },
              group.items.map((item) =>
                h('span', { key: item, className: 'real-preview-coverage-pill', title: item, 'data-tooltip': item }, item),
              ),
            ),
          ),
        ),
      ),
    ),
  )
}

function renderAntDesign() {
  return h(
    AntConfigProvider,
    {
      theme: {
        token: {
          colorPrimary: props.colors.primary,
          colorInfo: props.colors.info,
          colorSuccess: props.colors.success,
          colorWarning: props.colors.warning,
          colorError: props.colors.danger,
          colorBgLayout: props.colors.bg,
          colorBgContainer: props.colors.surface,
          colorText: props.colors.text,
          colorTextSecondary: props.colors.muted,
          colorBorder: props.colors.border,
        },
      },
    },
    h(
      'div',
      { className: 'real-preview-surface' },
      h(AntAlert, { message: 'Theme tokens are applied', type: 'info', showIcon: true }),
      h('div', { className: 'real-preview-controls' }, h(AntButton, { type: 'primary' }, 'Primary'), h(AntButton, null, 'Secondary'), h(AntTag, { color: 'success' }, 'Success'), h(AntTag, { color: 'warning' }, 'Warning'), h(AntTag, { color: 'error' }, 'Error')),
      h(AntInput, { value: props.themeName }),
      h(AntSelect, { value: 'react', options: [{ label: 'React', value: 'react' }, { label: 'Design System', value: 'design-system' }] }),
      h('div', { className: 'real-preview-controls' }, h(AntSwitch, { checked: true }), h(AntCheckbox, { checked: true }, 'Checked'), h(AntRadio.Group, { value: 'a' }, h(AntRadio, { value: 'a' }, 'Option A'), h(AntRadio, { value: 'b' }, 'Option B'))),
      h(AntTabs, { activeKey: 'tokens', items: [{ key: 'tokens', label: 'Tokens' }, { key: 'components', label: 'Components' }] }),
      h(AntCard, { size: 'small' }, h(AntTable, { size: 'small', pagination: false, columns: tableColumns, dataSource: tableRows })),
      h(AntPagination, { className: 'component-pagination', current: 1, total: 40 }),
    ),
  )
}

function renderMui() {
  const theme = createTheme({
    palette: {
      mode: props.mode === 'dark' ? 'dark' : 'light',
      primary: { main: props.colors.primary, contrastText: props.colors.onPrimary },
      secondary: { main: props.colors.primaryHover },
      background: { default: props.colors.bg, paper: props.colors.surface },
      text: { primary: props.colors.text, secondary: props.colors.muted },
      divider: props.colors.border,
      error: { main: props.colors.danger },
      info: { main: props.colors.info },
      success: { main: props.colors.success },
      warning: { main: props.colors.warning },
    },
  })
  return h(
    ThemeProvider,
    { theme },
    h(
      Box,
      { className: 'real-preview-surface' },
      h(MuiAlert, { severity: 'info' }, 'Theme tokens are applied'),
      h(Box, { className: 'real-preview-controls' }, h(MuiButton, { variant: 'contained' }, 'Primary'), h(MuiButton, { variant: 'outlined' }, 'Secondary'), h(Chip, { color: 'success', label: 'Success' }), h(Chip, { color: 'warning', label: 'Warning' }), h(Chip, { color: 'error', label: 'Error' })),
      h(TextField, { value: props.themeName, label: 'Theme name', size: 'small' }),
      h(InputLabel, null, 'Stack'),
      h(MuiSelect, { value: 'react', size: 'small' }, h(MenuItem, { value: 'react' }, 'React'), h(MenuItem, { value: 'design-system' }, 'Design System')),
      h(Box, { className: 'real-preview-controls' }, h(MuiSwitch, { checked: true }), h(FormControlLabel, { control: h(MuiCheckbox, { checked: true }), label: 'Checked' }), h(RadioGroup, { row: true, value: 'a' }, h(FormControlLabel, { value: 'a', control: h(MuiRadio), label: 'Option A' }), h(FormControlLabel, { value: 'b', control: h(MuiRadio), label: 'Option B' }))),
      h(MuiTabs, { value: 'tokens' }, h(Tab, { value: 'tokens', label: 'Tokens' }), h(Tab, { value: 'components', label: 'Components' })),
      h(MuiCard, { variant: 'outlined' }, h(MuiTable, { size: 'small' }, h(TableHead, null, h(TableRow, null, h(TableCell, null, 'Name'), h(TableCell, null, 'Status'), h(TableCell, null, 'Value'))), h(TableBody, null, tableRows.map((row) => h(TableRow, { key: row.key }, h(TableCell, null, row.name), h(TableCell, null, row.status), h(TableCell, null, row.value)))))),
      h(MuiPagination, { className: 'component-pagination', page: 1, count: 4 }),
    ),
  )
}

function renderChakra() {
  const system = createSystem(
    defaultConfig,
    defineConfig({
      theme: {
        tokens: {
          colors: {
            brand: {
              500: { value: props.colors.primary },
              600: { value: props.colors.primaryHover },
            },
          },
        },
      },
    }),
  )
  return h(
    ChakraProvider,
    { value: system },
    h(
      ChakraStack,
      { className: 'real-preview-surface' },
      h(ChakraText, null, 'Theme tokens are applied'),
      h(HStack, { className: 'real-preview-controls' }, h(ChakraButton, { colorPalette: 'brand' }, 'Primary'), h(ChakraButton, { variant: 'outline' }, 'Secondary'), h(ChakraBadge, { colorPalette: 'green' }, 'Success'), h(ChakraBadge, { colorPalette: 'orange' }, 'Warning'), h(ChakraBadge, { colorPalette: 'red' }, 'Error')),
      h(ChakraInput, { value: props.themeName, readOnly: true }),
      h(
        ChakraBox,
        { borderWidth: '1px', borderRadius: 'md', overflow: 'hidden' },
        h(
          ChakraTable.Root,
          { size: 'sm' },
          h(
            ChakraTable.Header,
            null,
            h(
              ChakraTable.Row,
              null,
              h(ChakraTable.ColumnHeader, null, 'Name'),
              h(ChakraTable.ColumnHeader, null, 'Status'),
              h(ChakraTable.ColumnHeader, null, 'Value'),
            ),
          ),
          h(
            ChakraTable.Body,
            null,
            tableRows.map((row) =>
              h(
                ChakraTable.Row,
                { key: row.key },
                h(ChakraTable.Cell, null, row.name),
                h(ChakraTable.Cell, null, row.status),
                h(ChakraTable.Cell, null, row.value),
              ),
            ),
          ),
        ),
      ),
      h(
        ChakraPagination.Root,
        { className: 'component-pagination', count: 40, pageSize: 10, page: 1 },
        h(
          HStack,
          null,
          h(ChakraPagination.PrevTrigger, null, 'Prev'),
          h(ChakraPagination.Items, null),
          h(ChakraPagination.NextTrigger, null, 'Next'),
        ),
      ),
    ),
  )
}

function renderMantine() {
  const theme = createMantineTheme({
    primaryColor: 'brand',
    colors: {
      brand: [props.colors.bg, props.colors.surface, props.colors.border, props.colors.muted, props.colors.info, props.colors.primary, props.colors.primaryHover, props.colors.primaryHover, props.colors.text, props.colors.text],
    },
  })
  return h(
    MantineProvider,
    { theme },
    h(
      'div',
      { className: 'real-preview-surface' },
      h(MantineAlert, { color: 'brand', title: 'Theme tokens are applied' }),
      h(Group, null, h(MantineButton, null, 'Primary'), h(MantineButton, { variant: 'outline' }, 'Secondary'), h(MantineBadge, { color: 'green' }, 'Success'), h(MantineBadge, { color: 'yellow' }, 'Warning'), h(MantineBadge, { color: 'red' }, 'Error')),
      h(TextInput, { value: props.themeName, label: 'Theme name' }),
      h(MantineSelect, { value: 'react', data: ['React', 'Design System'], label: 'Stack' }),
      h(Group, null, h(MantineSwitch, { checked: true }), h(MantineCheckbox, { checked: true, label: 'Checked' }), h(MantineRadio.Group, { value: 'a' }, h(Group, null, h(MantineRadio, { value: 'a', label: 'Option A' }), h(MantineRadio, { value: 'b', label: 'Option B' })))),
      h(MantineTabs, { value: 'tokens' }, h(MantineTabs.List, null, h(MantineTabs.Tab, { value: 'tokens' }, 'Tokens'), h(MantineTabs.Tab, { value: 'components' }, 'Components'))),
      h(MantineCard, { withBorder: true }, h(MantineTable, null, h(MantineTable.Tbody, null, tableRows.map((row) => h(MantineTable.Tr, { key: row.key }, h(MantineTable.Td, null, row.name), h(MantineTable.Td, null, row.status), h(MantineTable.Td, null, row.value)))))),
      h(MantinePagination, { className: 'component-pagination', value: 1, total: 4 }),
    ),
  )
}

function renderArcoReact() {
  return h(
    ArcoConfigProvider,
    {},
    h(
      'div',
      { className: 'real-preview-surface', style: { '--color-primary-6': props.colors.primary } as React.CSSProperties },
      h(ArcoAlert, { type: 'info', content: 'Theme tokens are applied' }),
      h('div', { className: 'real-preview-controls' }, h(ArcoButton, { type: 'primary' }, 'Primary'), h(ArcoButton, null, 'Secondary'), h(ArcoTag, { color: 'green' }, 'Success'), h(ArcoTag, { color: 'orange' }, 'Warning'), h(ArcoTag, { color: 'red' }, 'Error')),
      h(ArcoInput, { value: props.themeName }),
      h(ArcoSelect, { value: 'react', options: [{ label: 'React', value: 'react' }, { label: 'Design System', value: 'design-system' }] }),
      h('div', { className: 'real-preview-controls' }, h(ArcoSwitch, { checked: true }), h(ArcoCheckbox, { checked: true }, 'Checked'), h(ArcoRadio.Group, { value: 'a' }, h(ArcoRadio, { value: 'a' }, 'Option A'), h(ArcoRadio, { value: 'b' }, 'Option B'))),
      h(ArcoTabs, { activeTab: 'tokens' }, h(ArcoTabs.TabPane, { key: 'tokens', title: 'Tokens' }), h(ArcoTabs.TabPane, { key: 'components', title: 'Components' })),
      h(ArcoCard, null, h(ArcoTable, { size: 'small', pagination: false, columns: tableColumns, data: tableRows })),
      h(ArcoPagination, { className: 'component-pagination', current: 1, total: 40 }),
    ),
  )
}
</script>

<template>
  <div ref="host" />
</template>

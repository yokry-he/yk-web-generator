export interface ResourceTableTotalTextInput {
  total: number;
  filteredTotal: number;
  filtered: boolean;
}

export function formatResourceTableTotalText(input: ResourceTableTotalTextInput) {
  if (!input.filtered) return `共 ${input.total} 条数据`;
  return `筛选结果 ${input.filteredTotal} 条 / 总计 ${input.total} 条`;
}

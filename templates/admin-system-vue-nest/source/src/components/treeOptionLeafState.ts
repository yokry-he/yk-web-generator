import type { TreeOption } from "naive-ui";

type TreeOptionWithTypedChildren<TChild extends TreeOption = TreeOption> = Omit<
  TreeOption,
  "children"
> & {
  children?: TChild[];
};

/**
 * Naive UI Tree treats a node with an empty children array as expandable in
 * some interaction states. Keep tree data normalized so terminal business
 * nodes never render an expand/collapse switch.
 */
export function normalizeTreeOptionLeafState<TOption extends TreeOptionWithTypedChildren>(
  option: TOption,
): TOption {
  const children = option.children ?? [];

  return {
    ...option,
    isLeaf: children.length === 0,
    children: children.length ? children : undefined,
  };
}

/** A reorder is only a move within the identical parent-owned child list. */
export function sameNodeList(
  sourceParentId: string | null,
  sourceSlot: string | null,
  targetParentId: string,
  targetSlot: string,
): boolean {
  return sourceParentId !== null && sourceSlot !== null
    && sourceParentId === targetParentId && sourceSlot === targetSlot
}

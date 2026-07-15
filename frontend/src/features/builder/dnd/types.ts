export interface BuilderDropOperation {
  activeNodeId: string
  targetNodeId: string
  targetSlot: string | null
  placement: 'before' | 'inside' | 'after'
}

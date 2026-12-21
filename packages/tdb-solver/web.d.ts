import type { SolverInput, Provider, Checkpoint, Result } from './index.js'
export function mountSolver(
  host: HTMLElement,
  options: {
    input: SolverInput
    model: string
    endpoint: string
    provider: Provider
    checkpoint?: Checkpoint
    save?: (checkpoint: Checkpoint) => void | Promise<void>
    onResult?: (result: Result | null) => void
    onBusy?: (busy: boolean) => void
  },
): Promise<() => void>

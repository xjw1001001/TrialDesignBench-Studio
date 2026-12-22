import { useId } from 'react'
import { difficultyLabel, type Difficulty } from './authoring'

export function DifficultySelect({
  value,
  onChange,
  compact = false,
  multiple = false,
}: {
  value: Difficulty
  onChange: (value: Difficulty) => void
  compact?: boolean
  multiple?: boolean
}) {
  const id = useId()
  const hint =
    value === 'hard'
      ? 'Ask how a changed input affects linked decisions.' +
        (multiple
          ? ' If the evidence is limited, AI may return fewer questions or none.'
          : ' AI may need more evidence to draft a question.')
      : 'Ask for a direct application of a documented rule.'
  const select = (
    <select
      className={compact ? 'compact' : undefined}
      aria-label="Question difficulty"
      aria-describedby={compact ? undefined : id}
      title={compact ? 'Question difficulty · ' + hint : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value as Difficulty)}
    >
      {(['hard', 'standard'] as const).map((level) => (
        <option key={level} value={level}>
          {difficultyLabel(level)}
        </option>
      ))}
    </select>
  )
  if (compact) return select
  return (
    <div>
      <label>
        Question difficulty
        {select}
      </label>
      <small id={id}>{hint}</small>
    </div>
  )
}

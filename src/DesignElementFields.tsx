import { useRef, useState } from 'react'
import { elements } from './core'
import { AutoText } from './AutoText'
import { designElementFields } from './domain'

type Props = {
  element: string
  category: string
  onChange: (element: string) => void
}

/** Key by question ID so a switch back to Others restores only that question's value. */
export function DesignElementFields({ element, category, onChange }: Props) {
  const previous = useRef('Others')
  const [typing, setTyping] = useState(false)
  const fields = designElementFields(element, category)
  // Keep the input mounted while entering a custom name such as "Interim analyses timing".
  const selected = typing ? 'Others' : fields.design_element
  const custom =
    !typing && element.trim().toLowerCase() === 'others' ? fields.design_element_other : element
  return (
    <div className="stack">
      <label>
        Design element
        <select
          value={selected}
          onChange={(e) => {
            if (selected === 'Others') previous.current = element
            onChange(e.target.value === 'Others' ? previous.current : e.target.value)
          }}
        >
          {elements.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      {selected === 'Others' && (
        <label>
          Specify other
          <AutoText
            rows={1}
            required
            maxLength={512}
            placeholder="e.g. Analysis populations"
            value={custom}
            aria-invalid={!custom.trim() || custom.trim().length > 512}
            onChange={(e) => {
              setTyping(true)
              onChange(e.target.value)
            }}
            onBlur={() => setTyping(false)}
          />
        </label>
      )}
    </div>
  )
}

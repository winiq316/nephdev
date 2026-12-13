import { useId } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import type { AgentSessionContinuationIntent } from '../../../../shared/agent-session/conversation-context/agent-session-continuation'

type AgentSessionHandoffExtrasProps = {
  disabled: boolean
  intent: AgentSessionContinuationIntent
  note: string
  onIntentChange: (intent: AgentSessionContinuationIntent) => void
  onNoteChange: (note: string) => void
}

export function AgentSessionHandoffExtras({
  disabled,
  intent,
  note,
  onIntentChange,
  onNoteChange
}: AgentSessionHandoffExtrasProps): React.JSX.Element {
  const intentLabelId = useId()
  const noteInputId = useId()

  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid min-w-0 gap-1.5">
        <label id={intentLabelId} className="text-[13px] font-medium">
          Handoff mode
        </label>
        <Select
          disabled={disabled}
          value={intent}
          onValueChange={(value) => {
            if (value === 'continue' || value === 'review') {
              onIntentChange(value)
            }
          }}
        >
          <SelectTrigger aria-labelledby={intentLabelId} className="min-w-0 w-full" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="continue">Continue task where previous agent stopped</SelectItem>
            <SelectItem value="review">Independent cross-agent code review (diff audit)</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid min-w-0 gap-1.5">
        <label htmlFor={noteInputId} className="text-[13px] font-medium">
          Shared memory note (optional)
        </label>
        <Textarea
          id={noteInputId}
          disabled={disabled}
          rows={2}
          value={note}
          onChange={(event) => onNoteChange(event.target.value)}
          placeholder="Next step, key decision, or focus area for the receiving agent…"
          className="min-h-[56px] resize-none"
        />
      </div>
    </div>
  )
}

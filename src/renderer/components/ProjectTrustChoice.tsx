// The trust choice in the add and clone flows (FR-605): one checkbox, off by default, with the
// plain-words risk line beneath it so the developer reads what ticking it allows.
import { CHECKBOX_BOX_CLASS, CHECKBOX_LIST_ITEM_CLASS, CheckboxIndicator, CheckboxItem } from '@/components/ui/checkbox'
import { TRUST_DEFAULT_LINE, TRUST_RISK_LINE } from '@/lib/project-trust'

interface ProjectTrustChoiceProps {
  id: string
  checked: boolean
  onCheckedChange(checked: boolean): void
}

export function ProjectTrustChoice({ id, checked, onCheckedChange }: ProjectTrustChoiceProps) {
  return (
    <div className="flex flex-col gap-1">
      <CheckboxItem
        id={id}
        className={CHECKBOX_LIST_ITEM_CLASS}
        checked={checked}
        aria-describedby={`${id}-description`}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      >
        <span className={CHECKBOX_BOX_CLASS}>
          <CheckboxIndicator />
        </span>
        <span className="min-w-0 flex-1">Trust this project's agent configuration</span>
      </CheckboxItem>
      <p id={`${id}-description`} className="text-xs text-muted-foreground">
        {TRUST_RISK_LINE} {TRUST_DEFAULT_LINE}
      </p>
    </div>
  )
}

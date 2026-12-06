// Adapted from the MIT-licensed shadcn/ui Select and Command registry components.
import React from 'react';
import { Select as SelectPrimitive } from '@base-ui/react/select';
import { Command as CommandPrimitive } from 'cmdk';

export function Select({ label, options, value, onChange }) {
  const items = options.map(option => ({ value: option, label: option }));
  return <div className="field">
    <SelectPrimitive.Root items={items} value={value || null} onValueChange={onChange}>
      <SelectPrimitive.Label>{label}</SelectPrimitive.Label>
      <SelectPrimitive.Trigger className="select-trigger">
        <SelectPrimitive.Value placeholder="Choose stock" />
        <SelectPrimitive.Icon aria-hidden>▾</SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner className="select-positioner" sideOffset={5} alignItemWithTrigger={false}>
          <SelectPrimitive.Popup className="select-content">
            <SelectPrimitive.List>
              {items.map(item => <SelectPrimitive.Item className="select-item" key={item.value} value={item.value}>
                <SelectPrimitive.ItemText>{item.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator aria-hidden> ✓</SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>)}
            </SelectPrimitive.List>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  </div>;
}

export function Command({ label, options, onSelect }) {
  return <CommandPrimitive label={label} className="command">
    <CommandPrimitive.Input aria-label={'Search ' + label.toLowerCase()} placeholder={'Search ' + label.toLowerCase()} />
    <CommandPrimitive.List>
      <CommandPrimitive.Empty>No matches.</CommandPrimitive.Empty>
      {options.map(option => <CommandPrimitive.Item key={option} value={option} onSelect={onSelect}>{option}</CommandPrimitive.Item>)}
    </CommandPrimitive.List>
  </CommandPrimitive>;
}

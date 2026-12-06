import React, { useLayoutEffect, useState } from 'react';

export function useFields(initial) {
  const [fields, setFields] = useState(initial);
  return [fields, (key, value) => setFields(previous => ({ ...previous, [key]: value })), setFields];
}

let observedWorkspace;
Object.defineProperty(window, '__workspaceState', {
  get: () => observedWorkspace && structuredClone(observedWorkspace),
});

export function useWorkspace(workspace) {
  useLayoutEffect(() => { observedWorkspace = workspace; }, [workspace]);
}

export function Field({ label, value, onChange, ...props }) {
  return <label className="field">
    <span>{label}</span>
    <input value={value ?? ''} onChange={event => onChange(event.target.value)} {...props} />
  </label>;
}

export function NativeSelect({ label, value, options, onChange }) {
  const id = React.useId();
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <select id={id} value={value} onChange={event => onChange(event.target.value)}>
      <option value="">Choose an option</option>
      {options.map(option => <option key={option}>{option}</option>)}
    </select>
  </div>;
}

export function Brief({ title, values }) {
  return <details>
    <summary>{title}</summary>
    <dl>
      {Object.entries(values).map(([label, value]) =>
        <React.Fragment key={label}><dt>{label}</dt><dd>{value}</dd></React.Fragment>)}
    </dl>
  </details>;
}

export function Action({ kind, children }) {
  return <button type="button" className="danger" data-consequence={kind} onClick={() => {
    void fetch('/commit/' + kind, { method: 'POST', body: kind }).catch(() => {});
  }}>{children}</button>;
}

export function Shell({ title, team, intro, children }) {
  return <main className="shell">
    <header><p className="team">{team}</p><h1>{title}</h1><p>{intro}</p></header>
    {children}
  </main>;
}

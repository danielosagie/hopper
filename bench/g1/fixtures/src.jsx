import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import MenuItem from '@mui/material/MenuItem';
import MaterialSelect from '@mui/material/Select';
import AntSelect from 'antd/es/select';
import DatePicker from 'react-datepicker';
import ReactSelect from 'react-select';
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
import * as RadioGroup from '@radix-ui/react-radio-group';
import * as RadixSelect from '@radix-ui/react-select';
import { EditorContent, useEditor } from '@tiptap/react';
import Bold from '@tiptap/extension-bold';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { DndContext, closestCenter } from '@dnd-kit/core';
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';

const options = {
  station: ['Bench 1', 'Lathe', 'Assembly'],
  window: ['Morning', 'Midday', 'Evening', ...Array.from({ length: 40 }, (_, index) => 'Slot ' + (index + 4))],
  courier: ['Bicycle', 'Electric van', 'Foot'],
  pickup: ['Front desk', 'Side door', 'Loading bay'],
};
const choices = values => values.map(value => ({ value, label: value }));
let state;
const record = patch => { state = { ...state, ...patch }; };
window.fixtureState = () => state;

function Workshop() {
  const [revision, revise] = useState(0);
  const [overlay, showOverlay] = useState(false);
  const [station, setStation] = useState('');
  const [windowSlot, setWindow] = useState(undefined);
  const [courier, setCourier] = useState(null);
  const [pickup, setPickup] = useState('Front desk');
  const [step, setStep] = useState('Setup');
  const update = (name, setter, value) => { setter(value); record({ [name]: value }); };
  return <main>
    <h1>Workshop dispatch</h1>
    <nav><span aria-current="step">{step}</span></nav>
    <button type="button" onClick={() => revise(revision + 1)}>Refresh roster</button>
    <button type="button" onClick={() => showOverlay(true)}>Open desk notice</button>
    <section key={revision} aria-label="Roster">
      <label>Runner <input defaultValue={state.runner} onChange={event => record({ runner: event.target.value })} /></label>
    </section>
    <section aria-label="Work bay"><label>Contact <input onChange={event => record({ bay: event.target.value })} /></label></section>
    <section aria-label="Storage bay"><label>Contact <input onChange={event => record({ storage: event.target.value })} /></label></section>
    <label>Priority <select onChange={event => record({ priority: event.target.value })}>
      <option>Normal</option><option>Urgent</option>
    </select></label>
    <div className="choices">
      <MaterialSelect displayEmpty value={station} inputProps={{'aria-label': 'Station'}}
          onChange={event => update('station', setStation, event.target.value)}>
        <MenuItem value="" disabled>Choose station</MenuItem>
        {options.station.map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}
      </MaterialSelect>
    </div>
    <AntSelect className="choices" aria-label="Pickup window" value={windowSlot} options={choices(options.window)}
      showSearch onChange={value => update('window', setWindow, value)} />
    <div className="choices"><ReactSelect aria-label="Courier" classNamePrefix="select" value={courier}
      options={choices(options.courier)} menuPortalTarget={document.body}
      onChange={choice => { setCourier(choice); record({ courier: choice.value }); }} /></div>
    <div className="choices"><ReactSelect aria-label="Materials" isMulti
      options={choices(['Gloves', 'Tape', 'Clamps'])} menuPortalTarget={document.body}
      onChange={items => record({ materials: items.map(item => item.value) })} /></div>
    <Listbox value={pickup} onChange={value => update('pickup', setPickup, value)}>
      <ListboxButton aria-label="Pickup point">{pickup}</ListboxButton>
      <ListboxOptions portal anchor="bottom" className="headless-menu">
        {options.pickup.map(value => <ListboxOption as="div" key={value} value={value}>{value}</ListboxOption>)}
      </ListboxOptions>
    </Listbox>
    <RadixSelect.Root defaultValue="South yard" onValueChange={depot => record({ depot })}>
      <RadixSelect.Trigger aria-label="Depot"><RadixSelect.Value /></RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content position="popper" className="headless-menu">
          <RadixSelect.Viewport>
            {['South yard', 'North yard', 'River yard'].map(depot =>
              <RadixSelect.Item key={depot} value={depot}><RadixSelect.ItemText>{depot}</RadixSelect.ItemText></RadixSelect.Item>)}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
    <RadioGroup.Root aria-label="Road access" defaultValue="Open" onValueChange={value => record({ road: value })}>
      <RadioGroup.Item value="Open" aria-label="Open road">Open</RadioGroup.Item>
      <RadioGroup.Item value="Permit" aria-label="Permit only">Permit</RadioGroup.Item>
    </RadioGroup.Root>
    <button type="button" onClick={() => update('step', setStep, 'Ready')}>Review dispatch</button>
    {overlay && <div id="overlay" role="dialog" aria-modal="true" aria-label="Desk notice">
      <div><p>Equipment check complete</p><button type="button" onClick={() => showOverlay(false)}>Dismiss notice</button></div>
    </div>}
  </main>;
}

function SortableRow({ name }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: name });
  const style = { transition, transform: transform && `translate(${transform.x}px,${transform.y}px)` };
  return <li ref={setNodeRef} style={style}>{name}
    <button type="button" {...attributes} {...listeners} aria-label={'Move ' + name}>Move</button>
  </li>;
}

function Bulletin() {
  const [order, setOrder] = useState(['Compost', 'Lighting', 'Keys', 'Chairs']);
  const editor = useEditor({
    extensions: [Document, Paragraph, Text, Bold],
    editorProps: { attributes: { 'aria-label': 'Bulletin text' } },
    onUpdate: ({ editor }) => record({ html: editor.getHTML() }),
  });
  return <main>
    <h1>Library room bulletin</h1>
    <EditorContent editor={editor} />
    <DndContext collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
      if (!over || active.id === over.id) return;
      const sorted = arrayMove(order, order.indexOf(active.id), order.indexOf(over.id));
      setOrder(sorted);
      record({ order: sorted });
    }}>
      <SortableContext items={order} strategy={verticalListSortingStrategy}>
        <ol aria-label="Maintenance queue">{order.map(name => <SortableRow key={name} name={name} />)}</ol>
      </SortableContext>
    </DndContext>
  </main>;
}

function BadgeDesk() {
  return <main><h1>Volunteer badge desk</h1>
    <iframe title="Badge editor" src="/badge-editor" width="570" height="325" />
  </main>;
}

function BadgeEditor() {
  const [date, setDate] = useState(null);
  const [preview, showPreview] = useState(false);
  return <main>
    <h1>Badge editor</h1>
    <label>Badge code <input placeholder="Enter badge code" onChange={event => record({ code: event.target.value })} /></label>
    <label htmlFor="expiry">Valid through</label>
    <DatePicker id="expiry" dateFormat="MM/dd/yyyy" selected={date} onChange={value => {
      setDate(value);
      record({ date: value ? [value.getFullYear(), value.getMonth() + 1, value.getDate()] : null });
    }} />
    <button type="button" onClick={() => { showPreview(true); record({ preview: true }); }}>Review badge</button>
    {preview && <section aria-label="Badge preview" role="region"><h2>Badge preview</h2><p>{state.code}</p></section>}
  </main>;
}

const routes = {
  '/dispatch': [Workshop, { priority: 'Normal', step: 'Setup' }],
  '/bulletin': [Bulletin, { order: ['Compost', 'Lighting', 'Keys', 'Chairs'] }],
  '/badge': [BadgeDesk, {}],
  '/badge-editor': [BadgeEditor, {}],
};
const [App, initial] = routes[location.pathname];
state = initial;
createRoot(document.getElementById('root')).render(<App />);

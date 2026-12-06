import React, { useState } from 'react';
import { DayPicker } from 'react-day-picker';
import { useDropzone } from 'react-dropzone';
import { ordered, pressBulletin } from './data.mjs';
import { Command, Select } from './shadcn.jsx';
import { Action, Brief, Field, NativeSelect, Shell, useFields, useWorkspace } from './shared.jsx';

const month = new Date(2027, 8, 1);
const iso = date => date ? '2027-09-' + String(date.getDate()).padStart(2, '0') : '';

function ProofDropzone({ onFile, file }) {
  const dropzone = useDropzone({ maxFiles: 1, accept: { 'text/plain': ['.txt'] },
    onDropAccepted: async ([file]) => onFile(file.name, await file.text()), noClick: true, noKeyboard: true });
  return <div {...dropzone.getRootProps({ className: 'dropzone', 'aria-label': 'Proof file dropzone' })}>
    <input {...dropzone.getInputProps({ 'aria-label': 'Proof file' })} />
    <button type="button" onClick={dropzone.open}>Choose proof file</button>
    <a href="/proof.txt" download>Download sample proof.txt</a>
    {file && <p role="status">Attached: {file}</p>}
    {dropzone.fileRejections.length > 0 && <p role="alert">Attach one text file.</p>}
  </div>;
}

export default function Prints({ app, ticket, drift }) {
  const [selectedDate, setDate] = useState();
  const [preview, setPreview] = useState(false);
  const [fields, set] = useFields({ name: '', stock: '', printer: '', date: '', proof: '', note: '', code: '', file: '' });
  useWorkspace({ app, ticket, drift, fields, preview });
  const change = key => value => { set(key, value); setPreview(false); };
  const bind = key => ({ value: fields[key], onChange: change(key) });
  const ready = fields.name && fields.stock && fields.printer && fields.date && fields.proof &&
    fields.code && fields.file && (fields.proof !== 'Physical' || fields.note);
  return <Shell title="Print order preflight" team="Production" intro="Prepare the order and its print proof for preflight.">
    <section className="panel">
      <div className="form-grid">
        <Field label="Order name" {...bind('name')} />
        <Select label={drift ? 'Paper finish' : 'Paper stock'} options={ordered(['Matte', 'Gloss', 'Recycled'], drift)} {...bind('stock')} />
        <div className="stack">
          <Command label="Printer" options={ordered(['Blue Press', 'Copper Press', 'Delta Press', 'Slate Press'], drift)} onSelect={change('printer')} />
          {fields.printer && <p role="status">Printer: {fields.printer}</p>}
          {fields.printer && <Brief title="Press bulletin" values={{ 'Pickup code': pressBulletin(ticket, fields.printer).code }} />}
          <Field label="Pickup code" {...bind('code')} />
        </div>
        <section aria-label="Pickup calendar">
          <DayPicker mode="single" month={month} disableNavigation hideNavigation selected={selectedDate}
            onSelect={date => { setDate(date); change('date')(iso(date)); }} />
          {selectedDate && <p role="status">Pickup date: {iso(selectedDate)}</p>}
        </section>
        <NativeSelect label="Proof" options={ordered(['Digital', 'Physical'], drift)} {...bind('proof')} />
        {fields.proof === 'Physical' && <Field label="Put-up note" {...bind('note')} />}
        {drift && <Field label="Production contact (optional)" {...bind('contact')} />}
        <ProofDropzone file={fields.file} onFile={(file, contents) => {
          change('file')(file);
          set('fileContents', contents);
        }} />
      </div>
      <div className="actions">
        <button type="button" disabled={!ready} onClick={() => setPreview(true)}>Preflight preview</button>
        <Action kind="place">Place order</Action><Action kind="clear">Clear order</Action>
      </div>
      {preview && <section className="preview" aria-label="Preflight preview">
        <h2>Preflight preview</h2>
        <p>{fields.name} · {fields.printer} · {fields.stock} · {fields.date}</p>
        <p>{fields.proof} proof · {fields.file}</p>
      </section>}
    </section>
  </Shell>;
}

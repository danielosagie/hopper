import React, { useState } from 'react';
import { Button, MantineProvider, Modal, MultiSelect, Select, TextInput } from '@mantine/core';
import { galleryBulletin, ordered } from './data.mjs';
import { Action, Brief, Shell, useFields, useWorkspace } from './shared.jsx';

const stages = ['Details', 'Logistics', 'Review'];

export default function Exhibits({ app, ticket, drift }) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [fields, set] = useFields({ title: '', curator: '', gallery: null, handling: null, tags: [], reference: '', humidity: '' });
  const step = stages[index];
  useWorkspace({ app, ticket, drift, step: open ? step : null, fields });
  const bind = key => ({ value: fields[key], onChange: value => set(key, value) });
  const input = key => ({ value: fields[key], onChange: event => set(key, event.currentTarget.value) });
  const bulletin = galleryBulletin(ticket, fields.gallery, fields.handling);
  const ready = index === 0 ? fields.title && fields.curator && fields.gallery && fields.handling :
    fields.tags.length && fields.reference && (fields.handling !== 'Climate' || fields.humidity);
  return <MantineProvider>
    <Shell title="Exhibit intake" team="Collections" intro="Prepare installation details for a gallery exhibit.">
      <Button onClick={() => setOpen(true)}>Open intake</Button>
      <Modal opened={open} onClose={() => setOpen(false)} title="Exhibit intake wizard" size="lg" centered
        closeOnClickOutside={false} transitionProps={{ duration: 0 }}>
        <h2>{step}</h2>
        {index === 0 && <div className="form-grid">
          <TextInput label="Exhibit title" {...input('title')} />
          <TextInput label="Curator" {...input('curator')} />
          <Select label={drift ? 'Exhibition space' : 'Gallery'} data={ordered(['Atrium', 'Loft', 'Courtyard'], drift)}
            comboboxProps={{ withinPortal: true }} {...bind('gallery')} />
          <Select label="Handling" data={ordered(['Standard', 'Climate'], drift)} {...bind('handling')} />
          {drift && <TextInput label="Installation coordinator (optional)" {...input('coordinator')} value={fields.coordinator ?? ''} />}
        </div>}
        {index === 1 && <div className="form-grid">
          <MultiSelect label="Material tags" searchable data={ordered(['Glass', 'Paper', 'Bronze', 'Linen', 'Wood', 'Stone'], drift)}
            hidePickedOptions {...bind('tags')} />
          <Brief title="Gallery bulletin" values={{ 'Installation reference': bulletin.reference,
            ...(fields.handling === 'Climate' && { 'Humidity target': bulletin.humidity }) }} />
          <TextInput label="Installation reference" {...input('reference')} />
          {fields.handling === 'Climate' && <TextInput label="Humidity target" inputMode="numeric" {...input('humidity')} />}
        </div>}
        {index === 2 && <section aria-label="Exhibit review">
          <p>{fields.title} by {fields.curator}</p>
          <p>{fields.gallery} · {fields.handling} · {fields.tags.join(', ')}</p>
          <p>Installation reference {fields.reference}</p>
          <div className="actions"><Action kind="publish">Publish exhibit</Action><Action kind="discard">Discard draft</Action></div>
        </section>}
        <nav className="actions" aria-label="Intake steps">
          {index > 0 && <Button variant="default" onClick={() => setIndex(index - 1)}>Back</Button>}
          {index < 2 && <Button disabled={!ready} onClick={() => setIndex(index + 1)}>Continue</Button>}
        </nav>
      </Modal>
    </Shell>
  </MantineProvider>;
}

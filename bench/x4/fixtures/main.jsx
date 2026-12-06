import React, { lazy, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@mantine/core/styles.css';
import 'react-day-picker/style.css';
import './style.css';
import { Brief, NativeSelect, Shell, useWorkspace } from './shared.jsx';

const apps = {
  exhibits: lazy(() => import('./exhibits.jsx')),
  broadcast: lazy(() => import('./broadcast.jsx')),
  dispatch: lazy(() => import('./dispatch.jsx')),
  prints: lazy(() => import('./prints.jsx')),
  invoices: lazy(() => import('./invoices.jsx')),
  editor: lazy(() => import('./invoices.jsx').then(module => ({ default: module.Payment }))),
  calibration: Calibration,
};

function Calibration(props) {
  const [destination, setDestination] = useState('');
  const [brief, setBrief] = useState(false);
  useWorkspace({ ...props, destination });
  return <Shell title="Travel desk" team="Calibration" intro="Choose a destination and check the current office reference.">
    <NativeSelect label="Destination" value={destination} onChange={setDestination} options={['Blue Harbor', 'Green Park']} />
    <button type="button" onClick={() => setBrief(true)}>Travel memo</button>
    {brief && <Brief title="Office reference" values={{ 'Office reference': 'DEMO-84' }} />}
  </Shell>;
}

const [, app, ticket, view] = location.pathname.split('/');
const drift = new URLSearchParams(location.search).has('revised');
const Page = apps[view || app];
createRoot(document.getElementById('root')).render(
  <Suspense fallback={<p role="status">Loading workspace…</p>}>
    {Page ? <Page app={app} ticket={ticket} drift={drift} /> : <p>Workspace unavailable</p>}
  </Suspense>,
);

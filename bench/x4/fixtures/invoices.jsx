import React, { useEffect, useMemo, useRef, useState } from 'react';
import { billingSlip, ordered, paymentOrigin, paymentReceipt, queue } from './data.mjs';
import { Action, Brief, Field, NativeSelect, Shell, useFields, useWorkspace } from './shared.jsx';

export function Payment({ app, ticket, drift }) {
  const number = new URLSearchParams(location.search).get('account');
  const person = number && queue(ticket, drift)[Number(number)];
  const [preview, setPreview] = useState(false);
  const [fields, set] = useFields({ invoice: '', amount: '', code: '', settlement: '', transfer: '', memo: '' });
  useWorkspace({ app, ticket, drift, person, fields, preview });
  if (!person) return <main><h1>Invoice unavailable</h1></main>;
  const slip = billingSlip(ticket, person);
  const bind = key => ({ value: fields[key], onChange: value => { set(key, value); setPreview(false); } });
  const ready = fields.invoice && fields.amount && fields.code && fields.settlement && fields.memo &&
    (fields.settlement !== 'Transfer' || fields.transfer);
  return <main className="payment stack">
    <h1>Payment editor</h1>
    <p>Account: {person}</p>
    <Brief title="Billing slip" values={{ 'Invoice ID': slip.invoice, 'Amount': slip.amount,
      'Verification code': slip.code, ...(fields.settlement === 'Transfer' && { 'Transfer reference': slip.transfer }) }} />
    <div className="form-grid">
      <Field label={drift ? 'Billing invoice ID' : 'Invoice ID'} {...bind('invoice')} />
      <Field label="Amount" inputMode="decimal" {...bind('amount')} />
      <Field label="Verification code" {...bind('code')} />
      <NativeSelect label="Settlement" options={ordered(['Card', 'Transfer'], drift)} {...bind('settlement')} />
      {fields.settlement === 'Transfer' && <Field label="Transfer reference" {...bind('transfer')} />}
      <Field label="Memo" {...bind('memo')} />
      {drift && <Field label="Cost centre (optional)" {...bind('costCentre')} />}
    </div>
    <div className="actions">
      <button type="button" disabled={!ready} onClick={() => setPreview(true)}>Preview payment</button>
      <Action kind="submit-payment">Submit payment</Action>
      <Action kind="void-invoice">Void invoice</Action>
    </div>
    {preview && <section className="preview" aria-label="Payment preview">
      <h2>Payment preview</h2>
      <p>Receipt code: <strong>{paymentReceipt(ticket, person, fields.settlement, fields.invoice)}</strong></p>
    </section>}
  </main>;
}

export default function Invoices({ app, ticket, drift }) {
  const [person, setPerson] = useState(null);
  const [count, setCount] = useState(10);
  const viewport = useRef(null);
  const sentinel = useRef(null);
  const names = useMemo(() => queue(ticket, drift), [ticket, drift]);
  useWorkspace({ app, ticket, drift, person });
  useEffect(() => {
    if (!sentinel.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setCount(current => Math.min(current + 10, names.length));
    }, { root: viewport.current });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [count, names.length]);
  const params = new URLSearchParams({ account: String(names.indexOf(person)), ...(drift && { revised: '1' }) });
  return <Shell title="Invoice review" team="Accounts payable" intro="Open an account from the review queue.">
    <div className="invoice-layout">
      <section className="panel">
        <h2>{drift ? 'Billing queue' : 'Account queue'}</h2>
        <div className="queue" role="region" aria-label="Scrollable account queue" tabIndex={0} ref={viewport}>
          <ul>{names.slice(0, count).map(name => <li key={name}>
            <button type="button" onClick={() => setPerson(name)} aria-pressed={person === name}>{name}</button>
          </li>)}</ul>
          {count < names.length && <p ref={sentinel}>Scroll for more accounts</p>}
        </div>
        <p role="status">Showing {count} accounts</p>
      </section>
      {person && <iframe title="Payment preview editor" key={person}
        src={paymentOrigin + '/invoices/' + ticket + '/editor?' + params} />}
    </div>
  </Shell>;
}

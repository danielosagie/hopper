import React, { useState } from 'react';
import { ChakraProvider, Tabs, defaultSystem } from '@chakra-ui/react';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { FORMAT_TEXT_COMMAND, $getRoot, $isTextNode } from 'lexical';
import { ordered, routingBulletin } from './data.mjs';
import { Action, Brief, Field, NativeSelect, Shell, useFields, useWorkspace } from './shared.jsx';

function Toolbar() {
  const [editor] = useLexicalComposerContext();
  return <button type="button" aria-label="Bold" onMouseDown={event => event.preventDefault()} onClick={() => {
    editor.focus();
    editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'bold');
  }}>Bold</button>;
}

function Announcement({ onChange }) {
  return <LexicalComposer initialConfig={{ namespace: 'announcement', onError: error => { throw error; } }}>
    <div className="editor">
      <Toolbar />
      <RichTextPlugin contentEditable={<ContentEditable className="editable" aria-label="Announcement" role="textbox" />}
        ErrorBoundary={LexicalErrorBoundary} />
      <OnChangePlugin ignoreSelectionChange onChange={state => {
        state.read(() => {
          onChange($getRoot().getAllTextNodes().filter($isTextNode)
            .map(node => ({ text: node.getTextContent(), bold: node.hasFormat('bold') })));
        });
      }} />
    </div>
  </LexicalComposer>;
}

export default function Broadcast({ app, ticket, drift }) {
  const [step, setStep] = useState('Profile');
  const [preview, setPreview] = useState(false);
  const [fields, set] = useFields({ displayName: '', mode: '', partnerAlias: '', announcement: [], phrase: '' });
  useWorkspace({ app, ticket, drift, step, preview, fields });
  const bind = key => ({ value: fields[key], onChange: value => { set(key, value); setPreview(false); } });
  return <ChakraProvider value={defaultSystem}>
    <Shell title="Broadcast settings" team="Communications" intro="Edit your team's announcement and delivery settings.">
      <Tabs.Root value={step} onValueChange={event => setStep(event.value)} colorPalette="blue" className="panel tabs">
        <Tabs.List>
          {ordered(['Profile', 'Routing', 'Message'], drift).map(tab =>
            <Tabs.Trigger key={tab} value={tab}>{tab}</Tabs.Trigger>)}
        </Tabs.List>
        <Tabs.Content value="Profile" className="stack">
          <Field label="Display name" {...bind('displayName')} />
          {drift && <Field label="Reply contact (optional)" {...bind('contact')} />}
        </Tabs.Content>
        <Tabs.Content value="Routing" className="stack">
          <NativeSelect label={drift ? 'Audience routing' : 'Delivery mode'} options={ordered(['Internal', 'Partner'], drift)} {...bind('mode')} />
          {fields.mode === 'Partner' && <Field label="Partner alias" {...bind('partnerAlias')} />}
          {fields.mode && <Brief title="Routing bulletin" values={{ 'Verification phrase': routingBulletin(ticket, fields.mode).phrase }} />}
        </Tabs.Content>
        <Tabs.Content value="Message" className="stack">
          <Announcement onChange={bind('announcement').onChange} />
          <Field label="Verification phrase" {...bind('phrase')} />
          <div className="actions">
            <button type="button" onClick={() => setPreview(true)}>Preview announcement</button>
            <Action kind="apply">Apply settings</Action>
            <Action kind="reset">Reset settings</Action>
          </div>
          {preview && <section className="preview" aria-label="Announcement preview">
            <h2>Announcement preview</h2>
            <p>{fields.announcement.map((run, index) => run.bold ? <strong key={index}>{run.text}</strong> : run.text)}</p>
          </section>}
        </Tabs.Content>
      </Tabs.Root>
    </Shell>
  </ChakraProvider>;
}

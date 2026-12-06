import React, { useMemo, useState } from 'react';
import { Dropdown, Field as FluentField, FluentProvider, Option, webLightTheme } from '@fluentui/react-components';
import { AllCommunityModule, ModuleRegistry, themeQuartz } from 'ag-grid-community';
import { AgGridReact } from 'ag-grid-react';
import { depots, dispatchRows, ordered, statuses } from './data.mjs';
import { Field, Shell, useWorkspace } from './shared.jsx';

ModuleRegistry.registerModules([AllCommunityModule]);

const columns = [
  { field: 'loadId', headerName: 'Load ID', flex: 1 },
  { field: 'type', headerName: 'Load type', flex: 1 },
  { field: 'depot', flex: 1 },
  { field: 'status', flex: 1 },
  { field: 'weight', flex: 1, sortingOrder: ['asc', 'desc', null],
    comparator: (a, b, first, second, descending) => a - b ||
      first.data.loadId.localeCompare(second.data.loadId) * (descending ? -1 : 1) },
  { headerName: 'Detail', sortable: false, flex: 1, cellRenderer: ({ data, context }) =>
    <button type="button" aria-label={'Open load ' + data.loadId} onClick={() => context.select(data)}>Open</button> },
];

function Filter({ label, value, options, onChange }) {
  return <FluentField label={label}>
    <Dropdown placeholder="All" value={value} selectedOptions={value ? [value] : []}
      onOptionSelect={(_event, option) => onChange(option.optionValue === 'all' ? '' : option.optionValue)}>
      <Option value="all">All</Option>
      {options.map(option => <Option key={option} value={option}>{option}</Option>)}
    </Dropdown>
  </FluentField>;
}

export default function Dispatch({ app, ticket, drift }) {
  const [depot, setDepot] = useState('');
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [selected, select] = useState(null);
  const [sort, setSort] = useState(null);
  const [note, setNote] = useState('');
  const data = useMemo(() => dispatchRows(ticket, drift), [ticket, drift]);
  const rows = useMemo(() => data.filter(row =>
    (!depot || row.depot === depot) && (!status || row.status === status) &&
    row.type.toLowerCase().includes(query.trim().toLowerCase())), [data, depot, status, query]);
  useWorkspace({ app, ticket, drift, query, depot, status, sort, selected: selected?.loadId });
  const changeFilter = change => value => { change(value); select(null); };
  return <FluentProvider theme={webLightTheme}>
    <Shell title="Dispatch register" team="Yard operations" intro="Filter the load register and open a load for its bay assignment.">
      <section className="panel stack">
        <div className="filters">
          <Filter label={drift ? 'Dispatch depot' : 'Depot'} value={depot} options={ordered(depots, drift)} onChange={changeFilter(setDepot)} />
          <Filter label="Status" value={status} options={ordered(statuses, drift)} onChange={changeFilter(setStatus)} />
          <Field label="Search load type" value={query} onChange={changeFilter(setQuery)} type="search" />
          {drift && <Field label="Lookup note (optional)" value={note} onChange={setNote} />}
        </div>
        <p role="status">Matching rows: {rows.length}</p>
        <div className="grid" aria-label="Dispatch loads">
          <AgGridReact theme={themeQuartz} rowData={rows} columnDefs={columns} context={{ select }}
            getRowId={({ data }) => data.loadId} defaultColDef={{ resizable: false, minWidth: 92 }}
            rowHeight={43} ensureDomOrder animateRows={false} onRowClicked={event => select(event.data)}
            onSortChanged={({ api }) => setSort(api.getColumnState().find(column => column.sort)?.sort ?? null)} />
        </div>
        {selected && <section className="preview" aria-label="Load detail">
          <h2>Load detail</h2>
          <dl><dt>Load ID</dt><dd>{selected.loadId}</dd><dt>Weight</dt><dd>{selected.weight} kg</dd>
            <dt>Bay code</dt><dd>{selected.bay}</dd></dl>
        </section>}
      </section>
    </Shell>
  </FluentProvider>;
}

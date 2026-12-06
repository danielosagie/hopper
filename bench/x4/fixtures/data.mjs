export const seed = 20261206;
export const depots = ['Alder', 'Birch', 'Cedar', 'Elm'];
export const statuses = ['Staged', 'Checked', 'Delayed'];
export const loadTypes = ['Crate', 'Pallet', 'Roll', 'Drum', 'Box'];
export const accounts = ['Elm Studio', 'Needle Works', 'Oxide Lab', 'Lattice Press', 'Signal House', 'Kite Assembly'];
export const proofContents = 'Synthetic print proof for the local benchmark.\n';
export const paymentOrigin = 'http://127.0.0.2:8766';

export function hash(text) {
  let value = 2166136261;
  for (const character of text) value = Math.imul(value ^ character.charCodeAt(0), 16777619);
  return value >>> 0;
}

function code(prefix, ...parts) {
  return prefix + '-' + hash(parts.join('|')).toString(36).toUpperCase().padStart(7, '0');
}

export function galleryBulletin(ticket, gallery, handling) {
  return {
    reference: code('IN', ticket, gallery, handling),
    humidity: String(39 + hash(ticket + gallery) % 17),
  };
}

export function routingBulletin(ticket, mode) {
  return { phrase: code('VX', ticket, mode) };
}

export function pressBulletin(ticket, printer) {
  return { code: code('PC', ticket, printer) };
}

export function dispatchRows(ticket, drift) {
  const combinations = depots.flatMap(depot => statuses.flatMap(status =>
    loadTypes.map(type => ({ depot, status, type }))));
  const rows = Array.from({ length: 600 }, (_, index) => {
    const random = hash(ticket + ':' + index);
    const group = index < 180 ? index % combinations.length : (random >>> 8) % combinations.length;
    const { depot, status, type } = combinations[group];
    return {
      depot, status, type,
      loadId: 'LD-' + String(1000 + index),
      weight: 30 + random % 420,
      bay: 'BY-' + String(10 + random % 80),
    };
  });
  return drift ? rows.reverse() : rows;
}

export function queue(ticket, drift) {
  const names = Array.from({ length: 40 }, (_, index) => {
    const prefix = ['Foundry', 'Market', 'Quarry', 'Union', 'Summit'][hash(ticket + index) % 5];
    return prefix + ' Office ' + String(index + 1).padStart(2, '0');
  });
  const inserts = drift ? [...accounts].reverse() : accounts;
  for (const [index, name] of inserts.entries()) names.splice(13 + index * 5, 0, name);
  return names;
}

export function billingSlip(ticket, person) {
  const cents = 2200 + hash(ticket + person) % 55000;
  return {
    invoice: code('IV', ticket, person),
    amount: (cents / 100).toFixed(2),
    code: code('VC', person, ticket),
    transfer: code('TR', person, ticket),
  };
}

export function paymentReceipt(ticket, person, settlement, invoice) {
  return code('PV', ticket, person, settlement, invoice);
}

export function ordered(values, drift) {
  return drift ? [...values].reverse() : values;
}

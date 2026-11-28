const earth = 'earth.google.com';
const osm = 'www.openstreetmap.org';
const googleMaps = host => host === 'www.google.com' || host === 'maps.google.com';
const bounds = ({ lat, lon, zoom }) => [lat, lon, zoom].every(Number.isFinite) &&
  Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && zoom >= 0 && zoom <= 22;
const earthRange = zoom => 2 ** (26 - zoom);
const earthZoom = range => Math.max(0, Math.min(22, 26 - Math.log2(range)));

export function observeMap(raw) {
  const url = new URL(raw);
  let state;
  if (url.hostname === osm) {
    const match = /^#map=([\d.]+)\/(-?[\d.]+)\/(-?[\d.]+)/.exec(url.hash);
    if (match) state = { zoom: Number(match[1]), lat: Number(match[2]), lon: Number(match[3]) };
  } else if (url.hostname === earth || googleMaps(url.hostname)) {
    const match = /@(-?[\d.]+),(-?[\d.]+),([^/?#]+)/.exec(url.pathname);
    if (!match) return;
    const [, lat, lon, camera] = match;
    const zoom = /(?:^|,)([\d.]+)z(?:,|$)/.exec(camera);
    const range = /(?:^|,)([\d.]+)d(?:,|$)/.exec(camera);
    state = { lat: Number(lat), lon: Number(lon), zoom: zoom ? Number(zoom[1]) :
      url.hostname === earth && Number(range?.[1]) > 0 ? earthZoom(Number(range[1])) : NaN };
  }
  if (state && bounds(state)) return state;
}

export function pannedMapUrl(raw, dx, dy) {
  const state = observeMap(raw);
  if (!state || new URL(raw).hostname === earth) return;
  const size = 256 * 2 ** state.zoom;
  const radians = Math.PI / 180;
  const limit = 85.051129;
  const lat = Math.min(limit, Math.max(-limit, state.lat)) * radians;
  const y = (1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2 - dy / size;
  const lon = ((state.lon + 180 - dx / size * 360) % 360 + 360) % 360 - 180;
  const panned = Math.atan(Math.sinh(Math.PI * (1 - 2 * Math.min(1, Math.max(0, y))))) / radians;
  return mapUrl(raw, { ...state, lat: +panned.toFixed(6), lon: +lon.toFixed(6) });
}

export function mapUrl(raw, state) {
  if (!bounds(state)) throw Error('Invalid map coordinates or zoom');
  const { lat, lon, zoom } = state;
  const url = new URL(raw);
  if (url.hostname === earth) {
    // Earth serializes camera range in meters. Preserve heading and tilt where possible.
    const match = /@[^,]+,[^,]+,([^/?#]+)/.exec(url.pathname);
    const parts = match?.[1].split(',') ?? ['0a', '0d', '35y', '0h', '0t', '0r'];
    const index = parts.findIndex(part => /^[\d.]+d$/.test(part));
    if (index >= 0) parts[index] = earthRange(zoom).toFixed(2) + 'd';
    else parts.splice(1, 0, earthRange(zoom).toFixed(2) + 'd');
    return 'https://' + earth + '/web/@' + [lat, lon, ...parts].join(',');
  }
  if (googleMaps(url.hostname)) return 'https://www.google.com/maps/@' + [lat, lon, zoom + 'z'].join(',');
  if (url.hostname === osm) {
    url.hash = 'map=' + [Math.round(zoom), lat, lon].join('/');
    return url.href;
  }
  throw Error('Map URL state is unsupported on ' + url.hostname);
}

export function placeUrl(raw, place) {
  if (place && typeof place === 'object') {
    return mapUrl(raw, { lat: place.lat, lon: place.lon, zoom: place.zoom ?? 12 });
  }
  if (typeof place !== 'string' || !place.trim() || place.length > 150) throw Error('Supply a place name or coordinates');
  const { hostname } = new URL(raw);
  if (hostname === earth) return 'https://' + earth + '/web/search/' + encodeURIComponent(place.trim()).replaceAll('%20', '+') + '/';
  if (googleMaps(hostname)) return 'https://www.google.com/maps?' + new URLSearchParams({ q: place.trim() });
  if (hostname === osm) return 'https://' + osm + '/search?' + new URLSearchParams({ query: place.trim() });
  throw Error('Map search is unsupported on ' + hostname);
}

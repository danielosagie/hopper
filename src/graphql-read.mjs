import { Kind, parse, print, visit } from 'graphql';

const graphqlName = /^[_A-Za-z][_0-9A-Za-z]*$/;
const blockedEndpoint = /(?:^|\/)(?:upload[^/]*|submit[^/]*|publish|save|delete|write|create|login|sign[-_]?in)(?:\/|$)/i;
const override = /^(?:_?method|cmd|action|task|x-(?:http-)?method(?:-override)?|content-encoding|content-disposition)$/i;
const writeField = /^(?:upload(?:File|Resume|Attachment)|submit(?:Form|Application)|(?:create|save|update|delete)Application)$/i;
const persistedField = /^(?:persisted[_-]?query(?:[_-]?hash)?|(?:sha256|document|query)?hash|query[_-]?id|doc[_-]?id|document[_-]?id)$/i;
const urlGraphqlField = /^(?:query|variables|extensions|id)$/i;
const base64 = /[A-Za-z0-9+/_-]{80,}={0,2}/;
const envelopeKeys = new Set(['query', 'operationName', 'variables']);

// The HTTP body is classified before any request goes to the network.
export function graphqlRead({ url, pageUrl, body, headers, resource, written, recipes = [], writtenValues }) {
  const operations = new Set();
  const decision = reason => ({ operationNames: [...operations], read: reason === undefined, reason });
  try {
    const destination = new URL(url);
    if ([...destination.searchParams.keys()].some(key => {
      const name = key.split('[', 1)[0];
      return urlGraphqlField.test(name) || persistedField.test(name);
    })) {
      return decision('GraphQL document or metadata in URL');
    }
    const type = Object.entries(headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1]
      ?.split(';', 1)[0].trim().toLowerCase();
    if (typeof body !== 'string' || !body.length || Buffer.byteLength(body) > 262144 ||
        !['application/json', 'application/graphql'].includes(type)) return decision('expected a GraphQL body');

    const value = type === 'application/json' ? JSON.parse(body) : { query: body };
    const batch = Array.isArray(value) ? value : [value];
    let reason = batch.length && batch.length <= 20 ? undefined : 'invalid GraphQL batch';
    for (const item of batch.slice(0, 20)) {
      const values = [item];
      while (values.length) {
        const current = values.pop();
        if (!current || typeof current !== 'object') continue;
        for (const [key, value] of Object.entries(current)) {
          if (persistedField.test(key)) reason ??= 'persisted GraphQL document';
          if (value && typeof value === 'object') values.push(value);
        }
      }
      if (typeof item?.operationName === 'string' && graphqlName.test(item.operationName)) operations.add(item.operationName);
      if (typeof item?.query !== 'string') {
        reason ??= 'missing GraphQL document';
        continue;
      }
      let document;
      try { document = parse(item.query, { noLocation: true, maxTokens: 12000 }); }
      catch { reason ??= 'invalid GraphQL document'; continue; }
      const { definitions } = document;
      const declared = definitions.filter(node => node.kind === Kind.OPERATION_DEFINITION);
      for (const node of declared) operations.add(node.name?.value ?? '(anonymous)');
      if (!declared.length || definitions.some(node => ![Kind.OPERATION_DEFINITION, Kind.FRAGMENT_DEFINITION].includes(node.kind))) {
        reason ??= 'invalid executable GraphQL document';
      }
      if (declared.some(node => node.operation !== 'query')) reason ??= 'GraphQL operations must be queries';
      if (!reason) visit(document, {
        NamedType(node) { if (/^upload$/i.test(node.name.value)) reason ??= 'GraphQL upload'; },
        Field(node) { if (writeField.test(node.name.value)) reason ??= 'GraphQL write field'; },
      });
      if (Object.keys(item).some(key => !envelopeKeys.has(key)) ||
          (item.operationName != null && !declared.some(node => node.name?.value === item.operationName)) ||
          (item.operationName == null && declared.length !== 1) ||
          (item.variables != null && (typeof item.variables !== 'object' || Array.isArray(item.variables)))) {
        reason ??= 'invalid GraphQL envelope';
      }
    }
    if (reason) return decision(reason);
    if (!pageUrl || destination.origin !== new URL(pageUrl).origin || !['http:', 'https:'].includes(destination.protocol) ||
        destination.username || destination.password) return decision('cross-origin GraphQL endpoint');
    const path = decodeURIComponent(destination.pathname).replaceAll('\\', '/').replace(/;[^/]*/g, '');
    const requestedOperation = destination.searchParams.getAll('op').concat(destination.searchParams.getAll('operationName'));
    if (requestedOperation.some(name => !operations.has(name))) return decision('GraphQL operation name differs from the URL');
    if (/%[0-9a-f]{2}/i.test(path) || blockedEndpoint.test(path) ||
        [...destination.searchParams.keys(), ...Object.keys(headers)].some(key => override.test(key)) ||
        !['xhr', 'fetch'].includes(resource.toLowerCase())) return decision('protected GraphQL endpoint or request type');
    if (written) {
      const item = batch[0];
      const recipe = !Array.isArray(value) && recipes.find(rule => rule.url === destination.href &&
        operations.size === 1 && operations.has(rule.operation));
      const actual = item.variables ?? {};
      const expected = recipe?.variables ?? {};
      if (recipe && Object.keys(actual).length === Object.keys(expected).length &&
          Object.entries(expected).every(([key, constant]) => Object.hasOwn(actual, key) && actual[key] === constant) &&
          print(parse(item.query, { noLocation: true })) === print(parse(recipe.query, { noLocation: true }))) {
        const allowed = decision();
        Object.defineProperties(allowed, {
          postData: { value: JSON.stringify({ query: recipe.query, operationName: recipe.operation, variables: expected }) },
          headers: { value: { 'content-type': 'application/json', cookie: '' } },
        });
        return allowed;
      }
      // Legacy audit detail only. The declaration check above decides admission.
      const variables = batch.flatMap(item => Object.values(item.variables ?? {}));
      while (variables.length) {
        const variable = variables.pop();
        if (variable && typeof variable === 'object') variables.push(...Object.values(variable));
        else if (typeof variable === 'string' && (base64.test(variable) ||
          [...(writtenValues ?? [])].some(value => value && variable.toLowerCase().includes(value)))) {
          return decision('GraphQL variables contain form data');
        }
      }
      return decision('GraphQL read is absent from the page recipe or differs from its declaration');
    }
    const allowed = decision();
    // Forward the parsed envelope so a second JSON parser cannot select a different duplicate key.
    if (type === 'application/json') Object.defineProperty(allowed, 'postData', { value: JSON.stringify(value) });
    return allowed;
  } catch {
    return decision('invalid GraphQL body');
  }
}

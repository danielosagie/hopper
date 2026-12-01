// Find the last complete, top-level JSON object. Braces inside JSON strings
// do not end an object. Arrays and nested objects are retained in full.
export function lastJsonObject(answer) {
  if (typeof answer !== 'string') return null;
  try {
    const exact = JSON.parse(answer.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
    return exact && typeof exact === 'object' && !Array.isArray(exact) ? exact : null;
  } catch {}
  let object = null;
  for (let start = answer.indexOf('{'); start !== -1; start = answer.indexOf('{', start + 1)) {
    let depth = 1;
    let inString = false;
    let escaped = false;
    for (let end = start + 1; end < answer.length; end++) {
      const char = answer[end];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
      } else if (char === '"') inString = true;
      else if (char === '{') depth++;
      else if (char === '}' && --depth === 0) {
        try {
          object = JSON.parse(answer.slice(start, end + 1));
        } catch {}
        start = end;
        break;
      }
    }
  }
  return object;
}

export function normalizedAnswer(answer) {
  const object = lastJsonObject(answer);
  return object === null ? answer : JSON.stringify(object);
}

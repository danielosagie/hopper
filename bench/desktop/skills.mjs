const workflows = {
  'edit-cells': { app: 'calc', steps: [
    'For a cell edit, read the target sheet and range. Take the sheet, range and values from this task.',
    'Use document with op cells and a rectangular grid, then check its verified receipt or read back the exact A1 range. Save and confirm the save receipt.',
  ] },
  'edit-paragraphs': { app: 'writer', steps: [
    'For a paragraph style change, read the paragraph numbers and available styles in this document.',
    'Use document with op paragraphs and the requested style. Check that the requested paragraphs have that style, then save and check the save receipt.',
  ] },
  'edit-replace': { app: 'writer', steps: [
    'For text replacement, find a unique exact match in this document and take the replacement from the task.',
    'Use document with op replace. Verify the updated text before saving, then check the save receipt.',
  ] },
  'edit-page': { app: 'impress', steps: [
    'To work on a specific slide, use document with op page and the slide number in this task.',
    'Check that the returned view lists the requested slide as active. After the edit, verify the requested change, then save and check the save receipt.',
  ] },
  'edit-save': { steps: [
    'To save this already named document, use document with op save and check its verified receipt. For a new filename, use Save As and check the output file.',
  ] },
};

const detailPrefixes = { calc: 'sheet ', writer: 'paragraph styles ', impress: 'slide ' };

function editor(view) {
  if (view?.error || !view?.window || view.detail?.source !== 'uno') return;
  const kind = / [–—-] LibreOffice (Calc|Writer|Impress)$/i.exec(view.title ?? '')?.[1].toLowerCase();
  if (kind && view.detail.view?.startsWith(detailPrefixes[kind])) return kind;
}

function provesOperation(input, result, view) {
  return result?.source === 'uno' && result.verified === true && !result.error && result.window === view?.window &&
    input.window === view?.window;
}

export function learnedSkills(trace) {
  const skills = new Map();
  let view = trace.initialView;
  const save = (input, result, step, action) => {
    const name = input.op === 'cell' ? 'edit-cells' : 'edit-' + input.op;
    const workflow = workflows[name];
    const app = editor(view);
    if (!workflow || !app || (workflow.app && workflow.app !== app) ||
        !provesOperation(input, result, view)) return;
    const key = app + '/' + name;
    if (!skills.has(key)) skills.set(key, { name, state: { app, window: 'document' },
      proof: { step, ...(action !== undefined && { action }) } });
  };
  for (const [index, step] of trace.steps.entries()) {
    if (step.name === 'hopper_desktop_document') save(step.input, step.result, index);
    if (step.name === 'hopper_desktop_run' && step.result.verified === true &&
        step.result.results?.length === step.input.steps.length) {
      for (const [action, input] of step.input.steps.entries()) {
        if (input.tool === 'document') save({ ...input, window: step.input.window }, step.result.results[action], index, action);
      }
    }
    if (step.view) view = step.view;
    if (step.name === 'hopper_desktop_see') view = step.result;
    // An unsuccessful action may have moved focus without returning a view.
    if (step.result.error && !step.view) view = undefined;
  }
  return [...skills.values()];
}

export function donorSkills(donor) {
  if (donor.score !== 1 || donor.evaluation?.check?.score !== 1) return [];
  const proven = learnedSkills(donor.evaluation);
  return (donor.evaluation.skills ?? []).map(saved => {
    const match = proven.find(skill => skill.name === saved.name &&
      (saved.state === undefined || (saved.state.app === skill.state.app && saved.state.window === skill.state.window)));
    return { name: saved.name, fromTask: donor.task, ...(match && { state: match.state, proof: match.proof }) };
  });
}

export function transferredSkills(task, view, candidates) {
  const counts = { candidates: 0, unverified: 0, wrongState: 0, limit: 0, offered: 0 };
  const matched = [];
  const app = editor(view);
  for (const skill of candidates) {
    if (skill.fromTask === task) continue;
    counts.candidates++;
    if (!skill.proof) counts.unverified++;
    else if (skill.state.app !== app || skill.state.window !== 'document' ||
             (skill.name === 'edit-save' && view.detail.canSave !== true)) counts.wrongState++;
    else matched.push(skill);
  }
  // Prefer a verified edit or navigation procedure to a save-only tip.
  const selected = matched.find(skill => skill.name !== 'edit-save') ?? matched[0];
  counts.offered = Number(!!selected);
  counts.limit = matched.length - counts.offered;
  return { counts, skills: selected ? [{ ...selected, steps: workflows[selected.name].steps }] : [] };
}

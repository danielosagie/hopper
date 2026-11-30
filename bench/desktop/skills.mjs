const workflows = {
  'edit-cells': ['Read the Calc sheet around the target and confirm its name.',
    'Use document with op cells and a rectangular grid of values or formulas. Read the target A1 range back, then save.'],
  'edit-paragraphs': ['Read the Writer paragraph numbers and available paragraph styles.',
    'Use document with op paragraphs and the exact style name. Read the selected paragraphs back, then save.'],
  'edit-replace': ['Use the Writer paragraph view to identify a unique piece of text.',
    'Use document with op replace and exact text, check the updated paragraph, then save.'],
  'edit-page': ['Use the Impress view to read the current slide number and available shape positions.',
    'Use document with op page to activate the requested slide before acting on a control there.'],
  'edit-save': ['Use document with op save for an already named LibreOffice file. Check the receipt and output in the task home.',
    'For a new filename, use the application Save As dialog.'],
  'use-controls': ['Find the visible control by its label in the current view. Open the parent menu first for hidden entries.',
    'Pass the current window token and control number. Check the next observation to confirm the expected change.'],
  'use-coordinates': ['Read the focused-window image and its x and y origin. Add the origin to the position in the image.',
    'Use the current window token. Check a fresh screenshot after cursor or keyboard input in an app with few accessible controls.'],
  'inspect-window': ['Read the focused window and check the added document view or image when present.',
    'Use only controls and coordinates from the current observation.'],
};

function workflow({ name, input, result }) {
  if (result.verified !== true && result.dispatched !== true) return undefined;
  if (name === 'hopper_desktop_document') return 'edit-' + input.op;
  if (input.at || name === 'hopper_desktop_ground') return 'use-coordinates';
  if (input.id) return 'use-controls';
}

export function learnedSkills(trace) {
  const skills = new Map();
  let view = trace.initialView;
  const save = (current, name) => {
    if (!current?.app || !current.windowFingerprint || !current.stateFingerprint || !workflows[name]) return;
    const { app, stateFingerprint, windowFingerprint } = current;
    skills.set(app + '/' + name, { app, name, stateFingerprint, windowFingerprint, steps: workflows[name] });
  };
  for (const step of trace.steps) {
    const name = workflow(step);
    if (name) save(view, name === 'edit-cell' ? 'edit-cells' : name);
    if (step.name === 'hopper_desktop_run') {
      step.result.results?.forEach((result, index) => {
        const input = step.input.steps[index];
        const name = workflow({ name: 'hopper_desktop_' + input.tool, input, result });
        if (name) save(view, name === 'edit-cell' ? 'edit-cells' : name);
      });
    }
    if (step.view && !step.view.error) view = step.view;
    if (step.name === 'hopper_desktop_see' && !step.result.error) view = step.result;
  }
  if (!skills.size) save(trace.initialView, 'inspect-window');
  return [...skills.values()];
}

export function transferredSkills(task, cold, donors) {
  const app = cold.evaluation?.initialView?.app;
  const skills = new Map();
  for (const donor of donors) {
    if (donor.task === task || donor.score !== 1) continue;
    for (const skill of donor.evaluation?.skills ?? []) {
      if (skill.app === app && !skills.has(skill.name)) skills.set(skill.name, { ...skill, fromTask: donor.task });
    }
  }
  return [...skills.values()];
}

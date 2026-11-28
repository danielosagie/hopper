// Queue two dry job applications and print their progress and submit controls.
import { setTimeout as pause } from 'node:timers/promises';
import { connect } from '../cli/runtime.mjs';
import { liveUrl, proved } from './lib/hopper.mjs';
import { withJobBoard } from './lib/job-board.mjs';

async function apply({ api, advanced }, board) {
  const { run } = proved(await api.run('Prepare engineering applications', {
    sources: [board],
    limit: 2,
    criteria: { titles: ['software engineer'] },
    data: { first: 'Taylor', email: 'test@example.com' },
  }));
  console.log(run.url);
  for (let attempt = 0; attempt < 120; attempt++) {
    const task = await advanced.tasks.get(run.id);
    if (task.status === 'complete') {
      const controls = task.applications.map(application => application.commitControl);
      if (!controls.length || controls.some(control => !control?.verified)) {
        throw Error('Application proof is missing. Open ' + run.url);
      }
      console.log(JSON.stringify({ progress: task.progress, controls }, null, 2));
      return;
    }
    if (task.error) throw Error(task.error.message);
    await pause(500);
  }
  throw Error('Open the task link for current progress.');
}

const url = liveUrl();
if (url) await apply(await connect(), url);
else await withJobBoard(apply);

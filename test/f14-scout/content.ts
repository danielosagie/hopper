import { prepareApply } from "./src/content/apply";
import { installCdpInput } from "./src/content/input";

const pending = new Map();
let sequence = 0;
let receive;
globalThis.chrome = {
  runtime: {
    id: "f14-synthetic",
    onMessage: { addListener(listener) { receive = listener; } },
    sendMessage(message) {
      return new Promise(resolve => {
        const id = ++sequence;
        pending.set(id, resolve);
        globalThis.__f14Send(JSON.stringify({ id, message }));
      });
    },
  },
};
installCdpInput();
globalThis.__f14Reply = (id, reply) => {
  pending.get(id)?.(reply);
  pending.delete(id);
};
globalThis.__f14Read = message => new Promise(resolve => {
  receive(message, { id: chrome.runtime.id }, resolve);
});
globalThis.__f14Fill = async () => {
  const result = await prepareApply(document, {
    queue: "owner", taskId: "synthetic-task", kind: "apply", jobId: "synthetic-job",
    applicationUrl: document.URL, auto: "no",
  });
  const { snapshot, plan, results, notice } = result;
  return { fields: snapshot.fields.map(({ id, label, kind }) => ({ id, label, kind })),
    plan, results, notice };
};

import { createConnection } from 'node:net';

const channel = createConnection(process.argv[2]);
channel.on('error', error => { console.error(error.message); process.exitCode = 1; });
process.stdin.pipe(channel);
channel.pipe(process.stdout);

import { createConnection } from 'node:net';

const connection = createConnection(process.argv[2]);
connection.on('error', () => {
  console.error('Hopper agent MCP connection closed.');
  process.exitCode = 1;
  process.stdin.pause();
});
connection.on('close', () => process.stdin.pause());
process.stdin.pipe(connection);
connection.pipe(process.stdout);

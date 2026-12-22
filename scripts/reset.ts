// npm run reset -- alley      puts a demo project back to its starting state.
// The files you worked on are moved to a .before-reset-... folder next to them. Stop the server first, or reload the page after.
import { reset } from '../server/store.ts';

const id = process.argv[2];
if (!id) { console.log('Which project? For example: npm run reset -- alley'); process.exit(1); }
console.log(`"${id}" is back to its starting state. Your earlier files are in ${await reset(id)}`);

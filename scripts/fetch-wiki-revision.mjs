// Records the OSRS Wiki's latest revision, so the site can show which wiki state its data was fetched from.
// Run by `npm run fetch-wiki-data`, so the revision always matches the data it describes.
import { writeFileSync } from 'node:fs';
import ky from 'ky';
import { API, HEADERS } from './wiki-api.mjs';

const { query } = await ky.get(API, {
  searchParams: { action: 'query', format: 'json', list: 'recentchanges', rclimit: '1', rctype: 'edit|new', rcprop: 'ids|timestamp' },
  headers: HEADERS,
}).json();
const [{ revid, timestamp }] = query.recentchanges;
writeFileSync(new URL('../src/data/wiki-revision.json', import.meta.url), `${JSON.stringify({ revid, timestamp })}\n`);
console.log(`OSRS Wiki at revision ${revid} (${timestamp})`);

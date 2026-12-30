import { start } from '../web/app.js';
import { demoApi } from './demo-api.js';

const memory = new Map(); // nothing typed into the preview is kept
// The preview's frame has no share sheet, so the sample bill is offered as a file instead.
async function shareFile(file) {
  const downloads = await globalThis.claude?.use('downloads');
  if (!downloads) throw new Error('This view cannot save files.');
  await downloads.save({ filename: file.name, data: file });
}
start(demoApi(), { get: async (k) => structuredClone(memory.get(k)), set: async (k, v) => void (v === undefined ? memory.delete(k) : memory.set(k, structuredClone(v))) }, { banner: 'Preview with invented data. Not connected to your Tally.', nativeBack: false, shareFile });

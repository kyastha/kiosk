import { createWorker } from 'tesseract.js';
import english from '@tesseract.js-data/eng';

export async function recognizeReceipt(image) {
  let worker;
  let expired = false;
  let timer;
  const task = (async () => {
    worker = await createWorker('eng', 1, { langPath: english.langPath, gzip: true, cacheMethod: 'none' });
    if (expired) { await worker.terminate(); throw new Error('OCR timed out.'); }
    const { data } = await worker.recognize(image);
    return { text: data.text, confidence: data.confidence };
  })();
  try {
    return await Promise.race([task, new Promise((_, reject) => {
      timer = setTimeout(() => { expired = true; reject(new Error('OCR timed out.')); }, 45_000);
    })]);
  } finally {
    clearTimeout(timer);
    if (worker) await worker.terminate();
  }
}

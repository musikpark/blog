// Run with a directory containing the pinned npm packages (see README).
import { mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
const source=process.argv[2], out='public/label-v1';
mkdirSync(out,{recursive:true});
for (const file of ['tesseract.min.js','worker.min.js','tesseract.min.js.LICENSE.txt','worker.min.js.LICENSE.txt'])
  copyFileSync(join(source,'tesseract.js/dist',file),join(out,file));
for (const file of ['tesseract-core-lstm.wasm.js','tesseract-core-simd-lstm.wasm.js','LICENSE'])
  copyFileSync(join(source,'tesseract.js-core',file),join(out,file));
for (const lang of ['kor','eng']) {
  const file=lang+'.traineddata.gz';
  copyFileSync(join(source,'@tesseract.js-data',lang,'4.0.0_best_int',file),join(out,file));
}

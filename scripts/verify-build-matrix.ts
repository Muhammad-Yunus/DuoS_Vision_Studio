import path from 'path';
import { deriveBigCoreBuildRequirements } from '../src/shared/codegen.ts';
import { readProjectBundle, resolveProjectDir } from '../src/server/projectStore.ts';
import {
  resolveExecContext,
  runProjectBuild,
  runSpawned,
  toTargetPath,
  wrapLinuxCommand,
} from '../src/server/toolchain.ts';

const DEFAULT_SLUGS = [
  'camera-rtsp',
  'face-detection',
  'ov5647-ai-rtsp-pwm',
  'yolo-v11-n---coco-80-class',
];

const slugs = process.argv.slice(2).length > 0 ? process.argv.slice(2) : DEFAULT_SLUGS;
const ctx = resolveExecContext();
let failures = 0;

for (const slug of slugs) {
  const bundle = readProjectBundle(slug);
  const srcContent = bundle.files['src/big_core/main.c'] ?? '';
  const req = deriveBigCoreBuildRequirements(bundle.graph.nodes ?? [], srcContent);
  console.log(
    `[REQ] ${slug}: ov5647=${req.usesOv5647} tdl=${req.usesTdl} cvi_bin=${req.usesCviBin}`
  );

  const result = await runProjectBuild(slug, 'big_core', (entry) => {
    if (entry.level === 'ERROR' || entry.level === 'CMD') {
      console.log(`  [${entry.level}] ${entry.text}`);
    }
  });
  if (!result.success) {
    failures++;
    console.log(`[FAIL] ${slug}: ${result.error ?? 'unknown error'}`);
    continue;
  }

  const elfNative = path.join(resolveProjectDir(slug), 'build', 'duos_vision_app.elf');
  const readelfLines: string[] = [];
  const wrapped = wrapLinuxCommand(ctx, 'readelf', ['-d', toTargetPath(ctx, elfNative)]);
  const rc = await runSpawned(wrapped.bin, wrapped.args, resolveProjectDir(slug), (_level, text) => {
    readelfLines.push(text);
  }, 30_000);
  const needed = readelfLines.filter((l) => l.includes('(NEEDED)')).map((l) => l.trim());
  const hasLibgccS = needed.some((l) => l.includes('libgcc_s.so.1'));
  const ok = rc === 0 && hasLibgccS;
  if (!ok) failures++;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${slug}: ${result.durationMs}ms, needed=${needed.length}, libgcc_s.so.1=${hasLibgccS}`);
  if (!ok) console.log(`[FAIL] ${slug}: readelf rc=${rc}\n${needed.join('\n')}`);
}

console.log(`MATRIX RESULT: ${slugs.length - failures}/${slugs.length} passed`);
if (failures > 0) process.exit(1);

/**
 * Isolated ONNX worker for Maia-2 (CSSLab/maia2, MIT License).
 * Runs onnxruntime-node (loaded from the Scan Pack runtime) in a child process and exits via SIGKILL
 * on disconnect, matching ppocr-worker.ts so onnxruntime threads never hang server shutdown.
 */
import { createRequire } from 'node:module';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ort = any;

interface InitMsg {
  runtime: string;
  model: string;
  threads?: number;
}

interface InferMsg {
  board: Float32Array;
  eloSelf: number;
  eloOppo: number;
}

const die = (): never => {
  process.kill(process.pid, 'SIGKILL');
  throw new Error('unreachable');
};

let ort: Ort;
let session: any;

async function init(m: InitMsg): Promise<void> {
  ort = createRequire(import.meta.url)(m.runtime);
  const opts = {
    intraOpNumThreads: Math.max(1, Math.min(4, m.threads ?? 2)),
    interOpNumThreads: 1,
    logSeverityLevel: 3,
  };
  session = await ort.InferenceSession.create(m.model, opts);
}

async function infer(m: InferMsg): Promise<{ policy: Float32Array; value: number | null }> {
  const names: string[] = session.inputNames;
  const feeds: Record<string, any> = {};
  const boardName = names.find((n) => /board/i.test(n)) ?? names[0];
  const selfName = names.find((n) => /self/i.test(n)) ?? names[1];
  const oppoName = names.find((n) => /oppo|opp/i.test(n)) ?? names[2];

  feeds[boardName] = new ort.Tensor('float32', m.board, [1, 18, 8, 8]);
  if (selfName) feeds[selfName] = new ort.Tensor('int64', BigInt64Array.from([BigInt(m.eloSelf)]), [1]);
  if (oppoName) feeds[oppoName] = new ort.Tensor('int64', BigInt64Array.from([BigInt(m.eloOppo)]), [1]);

  const out = await session.run(feeds);
  const outNames: string[] = session.outputNames;
  const polKey = outNames.find((n) => /maia|policy|move/i.test(n)) ?? outNames[0];
  const valKey = outNames.find((n) => /val/i.test(n)) ?? outNames[1];
  const polTensor = out[polKey];
  const policy = new Float32Array(polTensor.data as Float32Array);
  let value: number | null = null;
  if (valKey && out[valKey]?.data?.length) {
    const rawVal = Number(out[valKey].data[0]);
    if (Number.isFinite(rawVal)) value = rawVal;
  }
  return { policy, value };
}

if (process.send) {
  let queue: Promise<void> = Promise.resolve();
  process.on('message', (msg: { id: number; init?: InitMsg; infer?: InferMsg }) => {
    queue = queue.then(async () => {
      try {
        if (msg.init) {
          await init(msg.init);
          process.send!({ id: msg.id, ok: true });
        } else if (msg.infer) {
          const res = await infer(msg.infer);
          process.send!({ id: msg.id, ok: true, policy: res.policy, value: res.value });
        }
      } catch (err) {
        process.send!({ id: msg.id, ok: false, error: (err as Error).message });
      }
    });
  });
  process.on('disconnect', die);
}

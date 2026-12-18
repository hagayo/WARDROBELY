// U²-NetP (xuebinqin/U-2-Net), weights from rembg v0.0.0. ONNX Runtime Web 1.20.1.
importScripts('../vendor/ort.wasm.min.js');
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('../vendor/', self.location.href).href;
let session;
self.onmessage = async ({ data }) => {
  try {
    session ??= await ort.InferenceSession.create('../vendor/u2netp.onnx', {
      executionProviders: ['wasm'],
    });
    const size = 320 * 320,
      values = new Float32Array(size * 3);
    for (let c = 0; c < 3; c++) {
      const mean = [0.485, 0.456, 0.406][c],
        std = [0.229, 0.224, 0.225][c];
      for (let i = 0; i < size; i++)
        values[c * size + i] = (data[4 * i + c] / 255 - mean) / std;
    }
    const outputs = await session.run({
      [session.inputNames[0]]: new ort.Tensor(
        'float32',
        values,
        [1, 3, 320, 320],
      ),
    });
    postMessage(outputs[session.outputNames[0]].data);
  } catch (error) {
    console.error(error);
    postMessage(null);
  }
};

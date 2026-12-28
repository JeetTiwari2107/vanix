import test from "node:test";
import assert from "node:assert/strict";
import { detectWhisperLanguage } from "../src/whisper-language.js";

test("Auto requests one language token and does not pick an English default", async () => {
  let disposed = 0;
  const features = { dispose() { disposed++; } };
  const transcriber = {
    async processor(audio) {
      assert.equal(audio.length, 20 * 16000);
      return { input_features: features };
    },
    model: {
      generation_config: { decoder_start_token_id: 0, lang_to_id: { "<|en|>": 1, "<|hi|>": 2 } },
      async generate(options) {
        assert.equal(options.inputs, features);
        assert.deepEqual(options.decoder_input_ids, [[0]]);
        assert.equal(options.max_new_tokens, 1);
        const logits = { data: new Float32Array([99, 2, 3, 100]) };
        options.logits_processor[0]([], logits);
        assert.deepEqual([...logits.data], [-Infinity, 2, 3, -Infinity]);
        return { data: [0n, 2n], dispose() { disposed++; } };
      },
    },
  };
  const result = await detectWhisperLanguage(transcriber, new Float32Array(480000), Array, { scores: true });
  assert.equal(result.language, "hi");
  assert.ok(result.probabilities.hi > result.probabilities.en);
  assert.equal(result.probabilities.hi + result.probabilities.en, 1);
  assert.equal(disposed, 2);
});

test("missing language metadata reports the manual selection path", async () => {
  await assert.rejects(detectWhisperLanguage({ model: {} }, new Float32Array(10), Array), /Select the spoken language/);
});

// Whisper predicts a language token as its first decoding step.
export async function detectWhisperLanguage(transcriber, audio, LogitsProcessorList, { scores = false } = {}) {
  const { model, processor } = transcriber;
  const config = model.generation_config;
  const languages = new Map(Object.entries(config?.lang_to_id || {})
    .map(([token, id]) => [id, token.slice(2, -2)]));
  if (!languages.size || !Number.isInteger(config.decoder_start_token_id)) {
    throw new Error("Auto language detection is unavailable. Select the spoken language and retry.");
  }
  let probabilities = {};
  const filter = new LogitsProcessorList();
  filter.push((_tokens, logits) => {
    const values = logits.data;
    if (scores) {
      const top = [...languages.keys()].reduce((max, id) => Math.max(max, values[id]), -Infinity);
      const weights = [...languages].map(([id, code]) => [code, Math.exp(values[id] - top)]);
      const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
      probabilities = Object.fromEntries(weights.map(([code, weight]) => [code, weight / total]));
    }
    for (let token = 0; token < values.length; token++) {
      if (!languages.has(token)) values[token] = -Infinity;
    }
    return logits;
  });
  const { input_features: features } = await processor(audio.subarray(0, 20 * 16000));
  let predicted;
  try {
    predicted = await model.generate({
      inputs: features,
      decoder_input_ids: [[config.decoder_start_token_id]],
      logits_processor: filter,
      max_new_tokens: 1,
      num_beams: 1,
      do_sample: false,
      begin_suppress_tokens: null,
      forced_decoder_ids: null,
      forced_bos_token_id: null,
      forced_eos_token_id: null,
      return_timestamps: false,
      return_dict_in_generate: false,
    });
    const language = languages.get(Number(predicted.data.at(-1)));
    if (language) return scores ? { language, probabilities } : language;
    throw new Error("Could not detect the spoken language. Select a language and retry.");
  } finally {
    predicted?.dispose?.();
    features.dispose?.();
  }
}

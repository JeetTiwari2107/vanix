
class VanixPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Float32Array(Math.round(sampleRate * 0.12));
    this.length = 0;
    this.active = true;
    this.port.onmessage = ({ data }) => {
      if (data.type === "resume") this.active = true;
      else if (data.type === "pause" || data.type === "stop") {
        this.active = false;
        this.publish();
        this.port.postMessage({ type: "flushed", id: data.id });
      }
    };
  }

  publish() {
    if (!this.length) return;
    const pcm = this.length === this.frame.length ? this.frame : this.frame.slice(0, this.length);
    this.frame = new Float32Array(this.frame.length);
    this.length = 0;
    this.port.postMessage({ type: "pcm", pcm }, [pcm.buffer]);
  }

  process(inputs) {
    if (!this.active) return true;
    const channels = inputs[0];
    if (!channels?.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let mono = 0;
      for (const channel of channels) mono += channel[i];
      this.frame[this.length++] = mono / channels.length;
      if (this.length === this.frame.length) this.publish();
    }
    return true;
  }
}
registerProcessor("vanix-pcm", VanixPcmProcessor);

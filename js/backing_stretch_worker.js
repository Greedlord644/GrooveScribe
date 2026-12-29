import { stretchLoop } from './backing_stretch.js';
self.onmessage = ({ data }) => {
  try {
    const result = stretchLoop(data.channels, data.sampleRate, data.length);
    self.postMessage({ channels: result }, result.map(channel => channel.buffer));
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};

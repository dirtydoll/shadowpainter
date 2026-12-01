importScripts("shadow-model.js");

let source = null;
self.onmessage = ({ data }) => {
  if ("source" in data) {
    source = data.source;
    return;
  }
  const model = ShadowModel.build(data.settings, source);
  self.postMessage({ id: data.id, model }, model.masks.map(mask => mask.buffer));
};
